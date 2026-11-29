import { Inject, Injectable } from '@nestjs/common';
import {
  cierrePendiente,
  instanteDeCierre,
  LIMITE_SALDO,
  type CierreDePorciones,
  type DestinoSobrantes,
  type OrigenMovimiento,
  type TipoMovimiento,
} from '@restaurante/dominio/inventario';
import { diaOperativo } from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API, SQLSTATE, restriccionDe, sqlstateDe } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { CartaConsultaService, CartaDisponibilidadService } from '../carta';
import type { ControlDeStock } from '../carta';
import { SucursalesConsultaService } from '../plataforma';
import { cantidadFueraDeRango, movimientoConcurrente } from './errores-inventario';
import { EventosInventario } from './eventos-inventario';

/** Tipo de control de un producto con stock. Manda el de la parte tal como la guardó la línea (criterio 27). */
export type ControlConStock = 'PORCIONES' | 'UNIDADES';

/** Qué producto se toca en una operación y con qué tipo de control se trata (criterio 27). */
export interface ProductoDeOperacion {
  productoId: string;
  tipoControlStock: ControlConStock;
}

/** Un movimiento que pide una operación. El cierre pendiente lo agrega `MovimientosDeStock` solo. */
export interface MovimientoNuevo {
  productoId: string;
  tipo: TipoMovimiento;
  /** Con signo: negativa si resta; nunca 0. */
  cantidad: number;
  origen: OrigenMovimiento;
  /** La operación que lo causó; `null` solo en el cierre del día. */
  origenId: string | null;
  motivo?: string | null;
}

/** Un movimiento ya completo, listo para el `INSERT` (el cierre lleva su propia fecha y día). */
interface MovimientoCompleto extends MovimientoNuevo {
  fecha: Date;
  diaOperativo: string;
  diaCerrado: string | null;
}

/** Lo que una operación sabe de un producto después de tomar su fila y aplicar el cierre pendiente. */
export interface EstadoDeProducto {
  productoId: string;
  tipoControlStock: ControlConStock;
  /** El saldo guardado, antes del cierre pendiente. */
  saldoGuardado: number;
  /** El saldo vigente: el guardado con el cierre pendiente aplicado (criterio 5). */
  vigente: number;
  diaSaldo: string | null;
  ultimoNumero: number;
  /** El cierre pendiente de este producto, o `null`. */
  cierre: CierreDePorciones | null;
}

/** Las filas tomadas de una operación y su día operativo: lo que `registrar` necesita para escribir. */
export interface LoteDeStock {
  sucursalId: string;
  /** Día operativo de `ahora` en la sucursal. */
  hoy: string;
  horaCorte: string;
  ahora: Date;
  productos: Map<string, EstadoDeProducto>;
}

/** Lo que dejó cada producto después de `registrar`. */
export interface ResultadoDeProducto {
  productoId: string;
  /** Saldo vigente antes de los movimientos de la operación (con el cierre pendiente ya aplicado). */
  saldoAntes: number;
  saldoDespues: number;
}

interface FilaStock {
  producto_id: string;
  saldo: number;
  dia_saldo: string | null;
  ultimo_numero: number;
}

/** Las restricciones únicas del kardex que una carrera puede violar: se traducen a 409 `CONFLICTO`. */
const INDICES_DEL_KARDEX = new Set([
  'movimiento_kardex_operacion_unica',
  'movimiento_kardex_cierre_unico',
  'movimiento_kardex_numero_unico',
]);

/**
 * El cierre pendiente de una porción con su saldo. Un saldo negativo de porciones (una unidad que pasó a porciones
 * después de venderse de más) se trata como 0 para decidir el cierre: no hay nada que mermear.
 */
export function cierreDe(
  tipo: ControlConStock,
  destino: DestinoSobrantes,
  saldo: number,
  diaSaldo: string | null,
  hoy: string,
): CierreDePorciones | null {
  if (tipo !== 'PORCIONES') return null;
  return cierrePendiente(
    {
      tipoControlStock: 'PORCIONES',
      destinoSobrantes: destino,
      saldo: Math.max(0, saldo),
      diaDelSaldo: diaSaldo,
    },
    hoy,
  );
}

/** El saldo con el cierre pendiente aplicado: 0 si se mermea, el mismo saldo si no (criterio 5). */
export function vigenteDe(saldo: number, cierre: CierreDePorciones | null): number {
  return cierre?.accion === 'MERMA' ? 0 : saldo;
}

/**
 * El único componente que escribe `stock_sucursal` y `movimiento_kardex` (historia 007, plan "Estructura"): toma las
 * filas en el orden de los cerrojos, aplica el cierre pendiente, inserta los movimientos con su número correlativo,
 * agota y reactiva productos en la carta y registra el evento `inventario.stock`. Lo usan el puerto del envío y las
 * anulaciones y, en la fase C3, las cargas, los ajustes, las mermas y el barrido: así el orden de cerrojos, el
 * cierre pendiente y el invariante del kardex (criterio 22) son uno solo.
 *
 * Orden de los cerrojos (plan, "Orden de los cerrojos"): `stock_sucursal` en orden de `producto_id` (inserción y
 * `FOR UPDATE`) y, después, `producto` para agotar o reactivar, también en orden de `producto_id`. Nadie toma
 * `stock_sucursal` después de `producto`, ni una orden después de `stock_sucursal`.
 *
 * El cierre pendiente se escribe junto con los movimientos de la operación (en `registrar`) y no al tomar las filas:
 * si la operación se rechaza, no hay nada que revertir y el resultado es el mismo (criterio 36).
 */
@Injectable()
export class MovimientosDeStock {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(CartaConsultaService) private readonly carta: CartaConsultaService,
    @Inject(CartaDisponibilidadService) private readonly disponibilidad: CartaDisponibilidadService,
    @Inject(EventosInventario) private readonly eventos: EventosInventario,
  ) {}

  /** La hora de corte de la sucursal y el día operativo de ahora (con el reloj de la API, nunca el de la base). */
  async diaDe(sucursalId: string): Promise<{ horaCorte: string; hoy: string; ahora: Date }> {
    const horaCorte = (await this.sucursales.horaCorte(sucursalId)) ?? '00:00';
    const ahora = this.reloj.ahora();
    return { horaCorte, hoy: diaOperativo(ahora, horaCorte), ahora };
  }

  /**
   * El saldo vigente de cada producto con control pedido, sin bloquear ni escribir (criterio 36: toda lectura
   * muestra el cierre pendiente aplicado). Un producto sin fila vale 0. `productos` trae el tipo y el destino de
   * cada uno, de la carta de ahora.
   */
  async leerVigentes(
    sucursalId: string,
    productos: ReadonlyMap<string, ControlDeStock>,
    dia: { hoy: string },
  ): Promise<Map<string, number>> {
    const ids = [...productos.keys()].sort();
    const filas = await this.conexion.query<FilaStock>(
      `SELECT producto_id, saldo, dia_saldo::text AS dia_saldo, ultimo_numero
         FROM stock_sucursal
        WHERE sucursal_id = $1 AND producto_id = ANY($2::uuid[])`,
      { bind: [sucursalId, ids], type: QueryTypes.SELECT },
    );
    const guardado = new Map(filas.map((f) => [f.producto_id, f]));
    const vigentes = new Map<string, number>();
    for (const id of ids) {
      const control = productos.get(id)!;
      const fila = guardado.get(id);
      if (fila === undefined) {
        vigentes.set(id, 0);
        continue;
      }
      const tipo = control.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';
      vigentes.set(
        id,
        vigenteDe(
          fila.saldo,
          cierreDe(tipo, control.destinoSobrantes, fila.saldo, fila.dia_saldo, dia.hoy),
        ),
      );
    }
    return vigentes;
  }

  /**
   * Toma las filas de stock de los productos (las crea en 0 si faltan) en orden de `producto_id` y calcula el
   * cierre pendiente de cada porción. El destino de los sobrantes se lee de la carta solo si hay porciones.
   * `controles` permite pasar lo que ya se leyó de la carta.
   */
  async abrir(
    sucursalId: string,
    productos: readonly ProductoDeOperacion[],
    dia: { horaCorte: string; hoy: string; ahora: Date },
    controles?: ReadonlyMap<string, ControlDeStock>,
  ): Promise<LoteDeStock> {
    const ids = [...new Set(productos.map((p) => p.productoId.toLowerCase()))].sort();
    const tipos = new Map(productos.map((p) => [p.productoId.toLowerCase(), p.tipoControlStock]));
    const hayPorciones = [...tipos.values()].some((t) => t === 'PORCIONES');
    const destinos: ReadonlyMap<string, ControlDeStock> =
      controles ?? (hayPorciones ? await this.carta.controlDeStock(ids) : new Map());

    const empresaId = this.contexto.empresaActual();
    await this.conexion.query(
      `INSERT INTO stock_sucursal (empresa_id, sucursal_id, producto_id, creado_en, actualizado_en)
       SELECT $1::uuid, $2::uuid, p.id, $3::timestamptz, $3::timestamptz
         FROM unnest($4::uuid[]) AS p(id)
        ORDER BY p.id
       ON CONFLICT (producto_id, sucursal_id, empresa_id) DO NOTHING`,
      { bind: [empresaId, sucursalId, dia.ahora, ids], type: QueryTypes.INSERT },
    );
    const filas = await this.conexion.query<FilaStock>(
      `SELECT producto_id, saldo, dia_saldo::text AS dia_saldo, ultimo_numero
         FROM stock_sucursal
        WHERE sucursal_id = $1 AND producto_id = ANY($2::uuid[])
        ORDER BY producto_id
          FOR UPDATE`,
      { bind: [sucursalId, ids], type: QueryTypes.SELECT },
    );
    return this.armarLote(sucursalId, filas, tipos, destinos, dia);
  }

  /**
   * Las filas de la sucursal con un día de saldo anterior a `hoy` (un cierre que nadie registró todavía) para el
   * barrido del cierre (criterios 35 y 37): las toma con `FOR UPDATE SKIP LOCKED` en orden de `producto_id`. Si una
   * operación tiene una fila, esa operación registra el cierre y el barrido no la espera (nunca frena una venta). El
   * tipo y el destino salen de la carta de ahora; lo que ya no es una porción solo limpia su día. `null` si no hay nada
   * que cerrar.
   */
  async abrirVencidas(
    sucursalId: string,
    dia: { horaCorte: string; hoy: string; ahora: Date },
  ): Promise<LoteDeStock | null> {
    const filas = await this.conexion.query<FilaStock>(
      `SELECT producto_id, saldo, dia_saldo::text AS dia_saldo, ultimo_numero
         FROM stock_sucursal
        WHERE sucursal_id = $1 AND dia_saldo < $2::date
        ORDER BY producto_id
          FOR UPDATE SKIP LOCKED`,
      { bind: [sucursalId, dia.hoy], type: QueryTypes.SELECT },
    );
    if (filas.length === 0) return null;
    const destinos = await this.carta.controlDeStock(filas.map((f) => f.producto_id));
    const tipos = new Map<string, ControlConStock>(
      filas.map((f) => [
        f.producto_id,
        destinos.get(f.producto_id)?.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES',
      ]),
    );
    return this.armarLote(sucursalId, filas, tipos, destinos, dia);
  }

  /** El lote de una operación: el estado de cada fila tomada con su cierre pendiente. */
  private armarLote(
    sucursalId: string,
    filas: readonly FilaStock[],
    tipos: ReadonlyMap<string, ControlConStock>,
    destinos: ReadonlyMap<string, ControlDeStock>,
    dia: { horaCorte: string; hoy: string; ahora: Date },
  ): LoteDeStock {
    const estados = new Map<string, EstadoDeProducto>();
    for (const fila of filas) {
      const tipo = tipos.get(fila.producto_id) ?? 'UNIDADES';
      const destino = destinos.get(fila.producto_id)?.destinoSobrantes ?? 'MERMA';
      const cierre = cierreDe(tipo, destino, fila.saldo, fila.dia_saldo, dia.hoy);
      estados.set(fila.producto_id, {
        productoId: fila.producto_id,
        tipoControlStock: tipo,
        saldoGuardado: fila.saldo,
        vigente: vigenteDe(fila.saldo, cierre),
        diaSaldo: fila.dia_saldo,
        ultimoNumero: fila.ultimo_numero,
        cierre,
      });
    }
    return {
      sucursalId,
      hoy: dia.hoy,
      horaCorte: dia.horaCorte,
      ahora: dia.ahora,
      productos: estados,
    };
  }

  /**
   * Escribe los movimientos de la operación, precedidos por el cierre pendiente de cada producto (criterio 36):
   * numera cada movimiento (`ultimo_numero + 1`, sin saltos), guarda el saldo de cada fila y el día de las
   * porciones, agota o reactiva en la carta y registra `inventario.stock`. Devuelve el saldo vigente antes y el saldo
   * después de cada producto de la operación.
   *
   * Un saldo que saldría de ±9 999 999 (la base lo rechazaría con un `CHECK`) responde 422
   * `CANTIDAD_FUERA_DE_RANGO`; el resto de las reglas de negocio las evalúa quien llama antes de escribir.
   */
  async registrar(
    lote: LoteDeStock,
    movimientos: readonly MovimientoNuevo[],
  ): Promise<Map<string, ResultadoDeProducto>> {
    const ids = [...lote.productos.keys()].sort();
    const porProducto = new Map<string, MovimientoCompleto[]>();
    for (const id of ids) {
      const estado = lote.productos.get(id)!;
      const lista: MovimientoCompleto[] = [];
      if (estado.cierre?.accion === 'MERMA') {
        lista.push({
          productoId: id,
          tipo: 'MERMA',
          cantidad: -estado.cierre.cantidad,
          origen: 'CIERRE_DIA',
          origenId: null,
          motivo: `Sobrantes del día ${estado.cierre.diaCerrado}`,
          fecha: instanteDeCierre(estado.cierre.diaCerrado, lote.horaCorte),
          diaOperativo: estado.cierre.diaCerrado,
          diaCerrado: estado.cierre.diaCerrado,
        });
      }
      porProducto.set(id, lista);
    }
    for (const movimiento of movimientos) {
      const lista = porProducto.get(movimiento.productoId.toLowerCase());
      if (lista === undefined) {
        throw new Error(`El producto ${movimiento.productoId} no está en la operación`);
      }
      lista.push({ ...movimiento, fecha: lote.ahora, diaOperativo: lote.hoy, diaCerrado: null });
    }

    const resultados = new Map<string, ResultadoDeProducto>();
    const filasKardex: Record<string, unknown>[] = [];
    const filasStock: Record<string, unknown>[] = [];
    const agotar: string[] = [];
    const reactivar: string[] = [];
    const tocados: string[] = [];
    for (const id of ids) {
      const estado = lote.productos.get(id)!;
      let saldo = estado.saldoGuardado;
      let numero = estado.ultimoNumero;
      const lista = porProducto.get(id) ?? [];
      for (const m of lista) {
        saldo += m.cantidad;
        numero += 1;
        if (saldo < -LIMITE_SALDO || saldo > LIMITE_SALDO) throw cantidadFueraDeRango();
        filasKardex.push({
          ord: filasKardex.length,
          producto_id: id,
          numero,
          tipo: m.tipo,
          cantidad: m.cantidad,
          saldo,
          fecha: m.fecha.toISOString(),
          dia_operativo: m.diaOperativo,
          origen: m.origen,
          origen_id: m.origenId,
          dia_cerrado: m.diaCerrado,
          motivo: m.motivo ?? null,
        });
      }
      resultados.set(id, { productoId: id, saldoAntes: estado.vigente, saldoDespues: saldo });
      const esPorcion = estado.tipoControlStock === 'PORCIONES';
      // Si el reloj retrocedió, el día del saldo no se adelanta ni se atrasa: no se cierra nada (criterio 38).
      // Lo que ya no es una porción (cambió de tipo después de guardarse) solo limpia su día vencido.
      const vencido = estado.diaSaldo !== null && estado.diaSaldo < lote.hoy;
      const diaSaldo = esPorcion
        ? estado.diaSaldo === null || vencido
          ? lote.hoy
          : estado.diaSaldo
        : vencido
          ? null
          : estado.diaSaldo;
      if (lista.length > 0 || diaSaldo !== estado.diaSaldo) {
        filasStock.push({ producto_id: id, saldo, ultimo_numero: numero, dia_saldo: diaSaldo });
      }
      if (lista.length > 0) tocados.push(id);
      if (esPorcion) {
        // Agotado automático (criterio 15): la porción queda en 0 por esta operación o por su cierre. Reactivación
        // (criterio 17): estaba en 0 y ahora tiene.
        if (saldo === 0 && estado.saldoGuardado > 0) agotar.push(id);
        else if (saldo > 0 && estado.vigente === 0) reactivar.push(id);
      }
      estado.ultimoNumero = numero;
    }

    if (filasKardex.length > 0) {
      await this.insertarMovimientos(lote, filasKardex);
    }
    if (filasStock.length > 0) {
      await this.conexion.query(
        `UPDATE stock_sucursal s
            SET saldo = x.saldo, ultimo_numero = x.ultimo_numero, dia_saldo = x.dia_saldo,
                actualizado_en = $3::timestamptz
           FROM jsonb_to_recordset($1::jsonb)
                  AS x(producto_id uuid, saldo int, ultimo_numero int, dia_saldo date)
          WHERE s.sucursal_id = $2::uuid AND s.producto_id = x.producto_id`,
        {
          bind: [JSON.stringify(filasStock), lote.sucursalId, lote.ahora],
          type: QueryTypes.UPDATE,
        },
      );
    }

    // Después de las filas de stock, el producto de la carta, siempre en orden de `producto_id` (plan, cerrojos).
    const aReactivar = new Set(reactivar);
    const aAgotar = new Set(agotar);
    for (const id of ids) {
      if (aReactivar.has(id)) {
        await this.disponibilidad.reactivarPorStock({
          sucursalId: lote.sucursalId,
          productoId: id,
        });
      } else if (aAgotar.has(id)) {
        await this.disponibilidad.agotarPorStock({ sucursalId: lote.sucursalId, productoId: id });
      }
    }
    this.eventos.stock(lote.sucursalId, tocados);
    return resultados;
  }

  private async insertarMovimientos(
    lote: LoteDeStock,
    filas: readonly Record<string, unknown>[],
  ): Promise<void> {
    try {
      await this.conexion.query(
        `INSERT INTO movimiento_kardex (empresa_id, sucursal_id, producto_id, numero, tipo, cantidad, saldo,
                                        fecha, dia_operativo, origen, origen_id, dia_cerrado, motivo,
                                        creado_en, actualizado_en)
         SELECT $2::uuid, $3::uuid, x.producto_id, x.numero, x.tipo, x.cantidad, x.saldo, x.fecha,
                x.dia_operativo, x.origen, x.origen_id, x.dia_cerrado, x.motivo, $4::timestamptz,
                $4::timestamptz
           FROM jsonb_to_recordset($1::jsonb)
                  AS x(ord int, producto_id uuid, numero int, tipo text, cantidad int, saldo int,
                       fecha timestamptz, dia_operativo date, origen text, origen_id uuid,
                       dia_cerrado date, motivo text)
          ORDER BY x.ord`,
        {
          bind: [JSON.stringify(filas), this.contexto.empresaActual(), lote.sucursalId, lote.ahora],
          type: QueryTypes.INSERT,
        },
      );
    } catch (error) {
      // La base es la red de la idempotencia (criterio 19): un segundo intento de registrar lo mismo se revierte y
      // se responde como una carrera perdida, que al repetirse devuelve lo ya guardado.
      if (
        sqlstateDe(error) === SQLSTATE.VIOLACION_UNICIDAD &&
        INDICES_DEL_KARDEX.has(restriccionDe(error) ?? '')
      ) {
        throw movimientoConcurrente();
      }
      throw error;
    }
  }
}
