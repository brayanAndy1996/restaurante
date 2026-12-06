import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ACTOR_CIERRE,
  bajoMinimo,
  cierrePendiente,
  costoDeSalida,
  instanteDeCierre,
  LIMITE_SALDO,
  promedioCabe,
  promedioTrasAnularIngreso,
  promedioTrasIngreso,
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
import { SucursalesConsultaService, SuscripcionService } from '../plataforma';
import {
  cantidadFueraDeRango,
  costoFueraDeRango,
  movimientoConcurrente,
} from './errores-inventario';
import { EventosInventario } from './eventos-inventario';

/**
 * Tipo de control de un producto con stock. Para decidir si una venta o una devolución descuenta manda el de la parte
 * tal como la guardó la línea (criterio 27); para el cierre y el día del saldo de la fila manda el vigente de la carta.
 */
export type ControlConStock = 'PORCIONES' | 'UNIDADES';

/**
 * Qué producto se toca en una operación y con qué tipo de control lo trata quien llama (criterio 27). `abrir` no usa
 * este tipo para el cierre: lo lee de la carta.
 */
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
  /**
   * Solo en `INGRESO` y `ANULACION_INGRESO` (7b, criterios 71 y 82): lo que costó la línea (`costoTotal`, 2 decimales) y
   * su costo unitario (6 decimales). Un ingreso cambia el promedio con ellos; una anulación sale al costo de su línea,
   * no al promedio. Los demás movimientos salen o entran al promedio vigente (criterios 78 y 79).
   */
  costo?: { costoUnitario: string; costoTotal: string };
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
  /** El tipo VIGENTE del producto en la carta (no el de la parte): decide el cierre pendiente y el día del saldo. */
  tipoControlStock: ControlConStock;
  /** El saldo guardado, antes del cierre pendiente. */
  saldoGuardado: number;
  /** El saldo vigente: el guardado con el cierre pendiente aplicado (criterio 5). */
  vigente: number;
  diaSaldo: string | null;
  ultimoNumero: number;
  /** El cierre pendiente de este producto, o `null`. */
  cierre: CierreDePorciones | null;
  /** El costo promedio guardado (6 decimales), o `null` si nunca hubo un ingreso o si es una porción (7b, criterios 67 y 79). */
  costoPromedio: string | null;
  /**
   * El producto hoy es `SIN_CONTROL` (tipo vigente de la carta): nunca está bajo mínimo ni avisa (7b, criterio 87). Su
   * `tipoControlStock` es `UNIDADES` porque esa es la forma en que se trata una fila sin cierre pendiente.
   */
  sinControl: boolean;
  /** El stock mínimo de la fila, o `null` (7b, criterio 86). */
  stockMinimo: number | null;
  /** Desde cuándo está bajo su mínimo, o `null` si no lo está (7b, criterio 88). */
  bajoMinimoDesde: Date | null;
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
  /** El costo promedio después de los movimientos de la operación (7b, criterio 80), o `null` si no hay. */
  costoPromedioDespues: string | null;
}

/** Cambios que una operación hace a la fila de stock además de sus movimientos (7b). */
export interface OpcionesDeRegistro {
  /** El stock mínimo nuevo de cada producto que lo cambia (`null` lo quita; criterio 86). */
  minimos?: ReadonlyMap<string, number | null>;
  /**
   * No registra `inventario.alerta`: quien llama avisa él mismo (el `PATCH` de tipo de la carta mide el antes y el después
   * de lo que ven el stock y las alertas, historia 007, ronda 3, falla 1).
   */
  sinAvisoDeAlertas?: boolean;
}

interface FilaStock {
  producto_id: string;
  saldo: number;
  dia_saldo: string | null;
  ultimo_numero: number;
  costo_promedio: string | null;
  stock_minimo: number | null;
  bajo_minimo_desde: Date | null;
}

/** Las columnas de una fila de stock que toman `abrir` y `abrirVencidas`. */
const COLUMNAS_STOCK = `producto_id, saldo, dia_saldo::text AS dia_saldo, ultimo_numero,
              costo_promedio::text AS costo_promedio, stock_minimo, bajo_minimo_desde`;

/**
 * Costo de un movimiento y el promedio que deja (criterios 66 a 69 y 78 a 81): un `INGRESO` fija su costo y cambia el
 * promedio; una `ANULACION_INGRESO` sale al costo de su línea y recalcula el promedio; todo lo demás (ventas, mermas,
 * devoluciones, cargas, ajustes y el cierre) entra o sale al promedio vigente y no lo cambia. Sin promedio, el costo
 * de esos movimientos es `null`. Una porción nunca tiene costo ni promedio (criterio 79): `sinCosto` deja los tres en
 * `null`.
 *
 * El costo nunca rechaza una operación que el saldo admite: las columnas de costo caben el peor caso real (migración
 * `202612060002-inventario-costos-anchos`). Solo una anulación puede dar un promedio que no cabe (más de 16 enteros): es
 * 422 `CANTIDAD_FUERA_DE_RANGO` y no se guarda nada.
 */
function costosDe(
  m: MovimientoNuevo,
  saldoAntes: number,
  promedio: string | null,
  sinCosto: boolean,
): { costoUnitario: string | null; costoTotal: string | null; promedioDespues: string | null } {
  if (m.tipo === 'INGRESO' || m.tipo === 'ANULACION_INGRESO') {
    if (m.costo === undefined)
      throw new Error(`El movimiento ${m.tipo} necesita el costo de su línea`);
    const linea = { cantidad: Math.abs(m.cantidad), costoTotal: m.costo.costoTotal };
    const estado = { saldo: saldoAntes, costoPromedio: promedio };
    const promedioDespues =
      m.tipo === 'INGRESO'
        ? promedioTrasIngreso(estado, linea)
        : promedioTrasAnularIngreso(estado, linea);
    if (!promedioCabe(promedioDespues)) throw costoFueraDeRango();
    return {
      costoUnitario: m.costo.costoUnitario,
      costoTotal: m.costo.costoTotal,
      promedioDespues,
    };
  }
  if (sinCosto) return { costoUnitario: null, costoTotal: null, promedioDespues: null };
  return { ...costoDeSalida(Math.abs(m.cantidad), promedio), promedioDespues: promedio };
}

/** Las restricciones únicas del kardex que una carrera puede violar: se traducen a 409 `CONFLICTO`. */
const INDICES_DEL_KARDEX = new Set([
  'movimiento_kardex_operacion_unica',
  'movimiento_kardex_cierre_unico',
  'movimiento_kardex_numero_unico',
]);

/**
 * Tope de productos distintos con cierre pendiente que `cerrarPendientesAparte` resuelve con su conexión del pool aparte
 * (historia 007, ronda 11): por encima, no intenta nada y la venta o la anulación lo resuelve en su propia transacción.
 */
export const TOPE_CIERRES_APARTE = 50;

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
 * La fecha del movimiento que dejó un producto bajo su mínimo (criterio 88): el último movimiento de la operación que
 * lo hizo pasar de no estar bajo mínimo a estarlo y lo dejó así. Si ninguno (lo dejó así el cambio de mínimo), el
 * instante de la operación.
 */
function desdeBajoMinimo(
  saldoInicial: number,
  movimientos: readonly { cantidad: number; fecha: Date }[],
  minimo: number | null,
  ahora: Date,
): Date {
  let saldo = saldoInicial;
  let estabaBajo = bajoMinimo(saldo, minimo);
  let desde: Date | null = null;
  for (const m of movimientos) {
    saldo += m.cantidad;
    const bajo = bajoMinimo(saldo, minimo);
    if (bajo && !estabaBajo) desde = m.fecha;
    else if (!bajo) desde = null;
    estabaBajo = bajo;
  }
  return desde ?? ahora;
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
  private readonly logger = new Logger(MovimientosDeStock.name);

  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(SuscripcionService) private readonly suscripciones: SuscripcionService,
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
   * Registra el cierre pendiente de los productos (la `MERMA` del cierre, el paso del saldo al día nuevo y el agotado)
   * en su PROPIA transacción, confirmada de inmediato y a nombre del sistema, como hace el barrido (historia 007, ronda
   * 8, falla 1): el envío y la anulación la llaman antes de abrir lo suyo, de modo que si la operación se rechaza y se
   * revierte entera, el cierre ya está confirmado y no se pierde con ella. Sin cierre pendiente (la consulta de
   * arriba lo comprueba sin bloquear) no abre nada. Es una optimización y una garantía de durabilidad, no una
   * condición de corrección: la operación que sigue vuelve a tomar las filas y, si algo quedara pendiente (una fila
   * ocupada por otra operación, un fallo aquí), lo registra ella misma como siempre (criterio 36).
   *
   * La conexión sale de un pool separado y pequeño (`CONEXION_APARTE`, 2 conexiones, 2 s de espera de conexión y 1 s de espera de candados), nunca del principal:
   * pedir una segunda conexión del pool principal mientras la petición retiene la suya puede agotarlo (ronda 9). Como el pool
   * es de todas las empresas, un candado que no llega en 1 s (`lock_timeout`, SQLSTATE 55P03, ronda 10) falla y suelta la
   * conexión, para que la espera de una empresa no deje sin pool a otra. Si no
   * hay conexión a tiempo, no hay candado a tiempo, o esto falla por cualquier motivo, no espera ni reintenta: registra una advertencia y la
   * operación de afuera resuelve el cierre ella misma en su propia transacción, como antes de la ronda 8.
   *
   * Tope (ronda 11): si son más de 50 los productos distintos con cierre pendiente, no intenta nada aparte (una conexión del pool
   * compartido retenida varios segundos deja sin pool a otra empresa) y la operación de afuera resuelve todo ella misma. La
   * transacción independiente corre sin el principal de la petición: su auditoría queda con `sesion_id` nulo, como la del barrido.
   *
   * Orden de los cerrojos: la transacción de afuera tiene, a lo más, el candado `FOR KEY SHARE` de los productos y no ha
   * tomado ninguna fila de `stock_sucursal`; esta toma los mismos candados en el mismo orden y no espera nada de ella.
   */
  async cerrarPendientesAparte(
    sucursalId: string,
    productoIds: readonly string[],
    dia: { horaCorte: string; hoy: string; ahora: Date },
  ): Promise<void> {
    const ids = [...new Set(productoIds.map((id) => id.toLowerCase()))].sort();
    if (ids.length === 0) return;
    const vencidas = await this.conexion.query<{ producto_id: string }>(
      `SELECT producto_id FROM stock_sucursal
        WHERE sucursal_id = $1 AND producto_id = ANY($2::uuid[]) AND dia_saldo < $3::date
        LIMIT ${TOPE_CIERRES_APARTE + 1}`,
      { bind: [sucursalId, ids, dia.hoy], type: QueryTypes.SELECT },
    );
    if (vencidas.length === 0) return;
    if (vencidas.length > TOPE_CIERRES_APARTE) {
      // Demasiado trabajo para retener una conexión del pool compartido (ronda 11): la operación de afuera resuelve el cierre
      // ella misma, dentro de su transacción, como antes de la ronda 8.
      this.logger.warn(
        JSON.stringify({
          evento: 'inventario.cierre_aparte_omitido_por_tope',
          sucursalId,
          tope: TOPE_CIERRES_APARTE,
        }),
      );
      return;
    }
    try {
      await this.contexto.ejecutar(
        this.contexto.empresaActual(),
        async () => {
          const lote = await this.abrirVencidas(sucursalId, dia, ids);
          if (lote !== null) await this.registrar(lote, []);
        },
        { actor: { sistema: ACTOR_CIERRE }, independiente: true },
      );
    } catch (error) {
      // La operación de afuera registra el cierre ella misma si esto falla: no se frena una venta por esto.
      this.logger.warn(
        JSON.stringify({
          evento: 'inventario.cierre_aparte_fallido',
          sucursalId,
          error: error instanceof Error ? error.name : 'error desconocido',
        }),
      );
    }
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
   * Lo que pasa con las filas de stock de un producto que dejó de ser una porción (el `PATCH` de la carta lo llama en su
   * transacción, ya con el tipo nuevo escrito y el producto tomado `FOR UPDATE`; historia 007, ronda 2, falla 2).
   *
   * Primero registra el cierre pendiente que ya correspondía con el tipo que tenía (`PORCIONES`): su movimiento `MERMA`
   * de `CIERRE_DIA` con la fecha real de la hora de corte, o el paso del saldo al día nuevo, igual que cualquier otra
   * operación (criterio 36: el resultado no depende de quién lo registre ni cuándo). Solo entonces el día del saldo
   * vuelve a `NULL` (ya no hay cierre que calcular) y el producto no se agota ni se reactiva por esta vía: de eso se
   * ocupa el `PATCH`. Un producto cuyo día todavía no llega a la hora de corte solo limpia el día, sin movimiento.
   *
   * Una sucursal sin el módulo `INVENTARIO` no se toca (criterio 10; historia 007, ronda 3, falla 2): ni el cierre ni la
   * limpieza del día del saldo; la fila queda como estaba y se resuelve cuando el módulo vuelva y algo la toque, como
   * hace el barrido.
   *
   * Las filas se toman con un `FOR UPDATE` que espera: nadie tiene una fila de stock de este producto sin tener
   * antes su candado `FOR KEY SHARE` (operaciones, barrido, envío y anulación lo toman primero), y el `PATCH` ya tiene el
   * producto `FOR UPDATE`, así que nadie puede estar reteniendo la fila a la espera del producto: no hay ciclo.
   */
  async cerrarAlDejarDeSerPorcion(productoId: string): Promise<void> {
    const id = productoId.toLowerCase();
    const sucursales = await this.conexion.query<{ sucursal_id: string }>(
      `SELECT DISTINCT sucursal_id FROM stock_sucursal
        WHERE producto_id = $1 AND dia_saldo IS NOT NULL
        ORDER BY sucursal_id`,
      { bind: [id], type: QueryTypes.SELECT },
    );
    if (sucursales.length === 0) return;
    const destinos = await this.carta.controlDeStock([id]);
    for (const { sucursal_id: sucursalId } of sucursales) {
      if (!(await this.suscripciones.modulosDeSucursal(sucursalId)).includes('INVENTARIO'))
        continue;
      const dia = await this.diaDe(sucursalId);
      // El cierre se decide con el tipo que tenía (porción); lo que se escribe es ya el de un producto sin día de saldo.
      const lote = await this.abrir(
        sucursalId,
        [{ productoId: id, tipoControlStock: 'PORCIONES' }],
        dia,
        destinos,
        new Map<string, ControlConStock>([[id, 'PORCIONES']]),
      );
      for (const estado of lote.productos.values()) estado.tipoControlStock = 'UNIDADES';
      // El aviso de alerta lo da el gancho de la carta, con el antes y el después de lo que ven el stock y las alertas.
      await this.registrar(lote, [], { sinAvisoDeAlertas: true });
    }
  }

  /**
   * Si el producto está bajo su mínimo en cada sucursal con el módulo `INVENTARIO` donde tiene fila y mínimo, medido con el
   * saldo vigente de un producto de ese `tipo` (con el cierre pendiente aplicado, criterio 36) y como si tuviera control: lo
   * que el `PATCH` de la carta necesita para avisar cuando el cambio de tipo saca al producto de las alertas o lo devuelve
   * a ellas (historia 007, ronda 2, falla 2; criterios 87 a 89). Solo lee, sin bloquear: el `PATCH` ya tiene el producto
   * `FOR UPDATE` y ninguna operación del producto puede estar en curso. Léase antes de registrar el cierre pendiente.
   *
   * `destinoSobrantes` es el destino con el que se mide el cierre pendiente: para el "antes" de un `PATCH` que cambia el
   * destino junto con el tipo, el anterior (ronda 3, falla 1); sin él, el vigente de la carta.
   */
  async bajoMinimoPorSucursal(
    productoId: string,
    tipo: ControlConStock,
    destinoSobrantes?: DestinoSobrantes,
  ): Promise<Map<string, boolean>> {
    const id = productoId.toLowerCase();
    const filas = await this.conexion.query<{
      sucursal_id: string;
      saldo: number;
      dia_saldo: string | null;
      stock_minimo: number;
    }>(
      `SELECT sucursal_id, saldo, dia_saldo::text AS dia_saldo, stock_minimo
         FROM stock_sucursal
        WHERE producto_id = $1 AND stock_minimo IS NOT NULL
        ORDER BY sucursal_id`,
      { bind: [id], type: QueryTypes.SELECT },
    );
    const resultado = new Map<string, boolean>();
    if (filas.length === 0) return resultado;
    const destino =
      destinoSobrantes ??
      (await this.carta.controlDeStock([id])).get(id)?.destinoSobrantes ??
      'MERMA';
    for (const fila of filas) {
      if (!(await this.suscripciones.modulosDeSucursal(fila.sucursal_id)).includes('INVENTARIO'))
        continue;
      const { hoy } = await this.diaDe(fila.sucursal_id);
      const saldo = vigenteDe(fila.saldo, cierreDe(tipo, destino, fila.saldo, fila.dia_saldo, hoy));
      resultado.set(fila.sucursal_id, bajoMinimo(saldo, fila.stock_minimo));
    }
    return resultado;
  }

  /** Cuáles de los productos tienen una fila de stock en la sucursal (tuvieron control alguna vez). No bloquea. */
  async conFilaDeStock(sucursalId: string, productoIds: readonly string[]): Promise<Set<string>> {
    if (productoIds.length === 0) return new Set();
    const filas = await this.conexion.query<{ producto_id: string }>(
      `SELECT producto_id FROM stock_sucursal
        WHERE sucursal_id = $1 AND producto_id = ANY($2::uuid[])`,
      {
        bind: [sucursalId, [...new Set(productoIds.map((id) => id.toLowerCase()))]],
        type: QueryTypes.SELECT,
      },
    );
    return new Set(filas.map((f) => f.producto_id));
  }

  /**
   * Cuáles de los pares `envío + producto` tienen un movimiento `VENTA` en el kardex de la sucursal (la clave de cada
   * par es `envioId:productoId`, en minúsculas). Lo que un envío no descontó (el módulo apagado, o cualquier otro
   * motivo) no se devuelve al anularlo. No bloquea: las ventas ya están confirmadas.
   */
  async ventasRegistradas(
    sucursalId: string,
    pares: readonly { envioId: string; productoId: string }[],
  ): Promise<Set<string>> {
    if (pares.length === 0) return new Set();
    const filas = await this.conexion.query<{ origen_id: string; producto_id: string }>(
      `SELECT DISTINCT m.origen_id, m.producto_id
         FROM movimiento_kardex m
         JOIN jsonb_to_recordset($2::jsonb) AS x(envio_id uuid, producto_id uuid)
           ON x.envio_id = m.origen_id AND x.producto_id = m.producto_id
        WHERE m.sucursal_id = $1 AND m.tipo = 'VENTA' AND m.origen = 'ENVIO'`,
      {
        bind: [
          sucursalId,
          JSON.stringify(
            pares.map((p) => ({ envio_id: p.envioId, producto_id: p.productoId.toLowerCase() })),
          ),
        ],
        type: QueryTypes.SELECT,
      },
    );
    return new Set(filas.map((f) => `${f.origen_id}:${f.producto_id}`));
  }

  /**
   * Toma las filas de stock de los productos (las crea en 0 si faltan) en orden de `producto_id` y calcula el
   * cierre pendiente de cada porción. El destino de los sobrantes se lee de la carta solo si hay porciones.
   * `controles` permite pasar lo que ya se leyó de la carta. `tiposForzados` solo lo usa el `PATCH` que acaba de cambiar el
   * tipo de un producto: decide el cierre pendiente con el tipo anterior.
   */
  async abrir(
    sucursalId: string,
    productos: readonly ProductoDeOperacion[],
    dia: { horaCorte: string; hoy: string; ahora: Date },
    controles?: ReadonlyMap<string, ControlDeStock>,
    tiposForzados?: ReadonlyMap<string, ControlConStock>,
  ): Promise<LoteDeStock> {
    const ids = [...new Set(productos.map((p) => p.productoId.toLowerCase()))].sort();
    // El cierre pendiente y el día del saldo son de la fila y siguen al tipo VIGENTE del producto en la carta, nunca al
    // que guardó una parte histórica (plan, "Decisiones tras la ronda 1"): lectura fresca, una consulta por operación.
    const destinos: ReadonlyMap<string, ControlDeStock> =
      controles ?? (await this.carta.controlDeStock(ids));
    const tipos = new Map<string, ControlConStock>(
      ids.map((id) => [
        id,
        tiposForzados?.get(id) ??
          (destinos.get(id)?.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES'),
      ]),
    );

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
      `SELECT ${COLUMNAS_STOCK}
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
   * barrido del cierre (criterios 35 y 37), o solo las de `soloProductos` si se pasan (el envío y la anulación): las toma con `FOR UPDATE SKIP LOCKED` en orden de `producto_id`. Si una
   * operación tiene una fila, esa operación registra el cierre y el barrido no la espera (nunca frena una venta). El
   * tipo y el destino salen de la carta de ahora; lo que ya no es una porción solo limpia su día. `null` si no hay nada
   * que cerrar.
   *
   * Orden de los cerrojos (ronda 2, falla 1): primero el candado `FOR KEY SHARE` de los productos con una fila vencida
   * (en orden de id, con el tipo leído después del candado, igual que las demás operaciones) y recién después las filas de
   * stock. Así un `PATCH` de `tipoControlStock` y el barrido se turnan y el resultado no depende de quién gane. La lista
   * de candidatas se lee sin bloquear y las filas se vuelven a tomar con su condición: si un `PATCH` limpió el día
   * mientras el barrido esperaba el producto, la fila ya no está vencida y no se toca.
   */
  async abrirVencidas(
    sucursalId: string,
    dia: { horaCorte: string; hoy: string; ahora: Date },
    soloProductos?: readonly string[],
  ): Promise<LoteDeStock | null> {
    const candidatas = await this.conexion.query<{ producto_id: string }>(
      `SELECT producto_id FROM stock_sucursal
        WHERE sucursal_id = $1 AND dia_saldo < $2::date
          AND ($3::uuid[] IS NULL OR producto_id = ANY($3::uuid[]))
        ORDER BY producto_id`,
      {
        bind: [sucursalId, dia.hoy, soloProductos === undefined ? null : [...soloProductos]],
        type: QueryTypes.SELECT,
      },
    );
    if (candidatas.length === 0) return null;
    const ids = candidatas.map((f) => f.producto_id);
    const destinos = await this.carta.bloquearYLeerControlDeStock(ids);
    const filas = await this.conexion.query<FilaStock>(
      `SELECT ${COLUMNAS_STOCK}
         FROM stock_sucursal
        WHERE sucursal_id = $1 AND producto_id = ANY($3::uuid[]) AND dia_saldo < $2::date
        ORDER BY producto_id
          FOR UPDATE SKIP LOCKED`,
      { bind: [sucursalId, dia.hoy, ids], type: QueryTypes.SELECT },
    );
    if (filas.length === 0) return null;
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
        costoPromedio: fila.costo_promedio,
        sinControl: destinos.get(fila.producto_id)?.tipoControlStock === 'SIN_CONTROL',
        stockMinimo: fila.stock_minimo,
        bajoMinimoDesde: fila.bajo_minimo_desde,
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
    opciones: OpcionesDeRegistro = {},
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
    const alertas: { productoId: string; bajoMinimo: boolean }[] = [];
    // Productos cuyo agotado lo causó el cierre del día: el cierre dejó el saldo en 0 antes que cualquier movimiento de la
    // operación (historia 007, ronda 12, criterios 36, 56 y 57).
    const agotadoPorCierre = new Set<string>();
    for (const id of ids) {
      const estado = lote.productos.get(id)!;
      let saldo = estado.saldoGuardado;
      let numero = estado.ultimoNumero;
      // Una porción nunca tiene promedio (criterio 79): mientras el tipo vigente es `PORCIONES`, lo guardado se pone en `null`
      // y ningún movimiento nuevo lleva costo. Si vuelve a `UNIDADES`, el primer ingreso fija el promedio (criterio 67).
      const esPorcionAhora = estado.tipoControlStock === 'PORCIONES';
      let promedio = esPorcionAhora ? null : estado.costoPromedio;
      const lista = porProducto.get(id) ?? [];
      for (const m of lista) {
        const saldoAntes = saldo;
        saldo += m.cantidad;
        numero += 1;
        if (saldo < -LIMITE_SALDO || saldo > LIMITE_SALDO) throw cantidadFueraDeRango();
        // Cada movimiento guarda su costo y el promedio de después (criterios 78 a 81).
        const costos = costosDe(
          m,
          saldoAntes,
          promedio,
          esPorcionAhora || m.origen === 'CIERRE_DIA',
        );
        promedio = costos.promedioDespues;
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
          costo_unitario: costos.costoUnitario,
          costo_total: costos.costoTotal,
          costo_promedio: costos.promedioDespues,
        });
      }
      resultados.set(id, {
        productoId: id,
        saldoAntes: estado.vigente,
        saldoDespues: saldo,
        costoPromedioDespues: promedio,
      });
      // Stock mínimo y alertas (criterios 86 a 89): el producto "entra" o "sale" de estar bajo su mínimo comparando el
      // estado guardado con el que deja la operación (con el mínimo nuevo si esta lo cambia). `bajo_minimo_desde`
      // guarda la fecha del movimiento que lo dejó así (o la de esta operación si fue el cambio de mínimo).
      const minimo = opciones.minimos?.has(id)
        ? (opciones.minimos.get(id) ?? null)
        : estado.stockMinimo;
      const estabaBajo = bajoMinimo(estado.saldoGuardado, estado.stockMinimo);
      const quedaBajo = bajoMinimo(saldo, minimo);
      // El aviso se mide con lo que muestran el stock y las alertas, que ya tienen el cierre pendiente aplicado (ronda 3,
      // fallas 1 y 2): el "antes" es el saldo vigente. Si el cierre de esta misma operación cruza el mínimo con el saldo
      // guardado (el barrido de una porción que queda en 0), eso también se avisa, antes del cruce propio de la operación.
      const bajoTrasElCierre = bajoMinimo(estado.vigente, estado.stockMinimo);
      let bajoDesde: Date | null = null;
      if (quedaBajo) {
        bajoDesde = estabaBajo
          ? (estado.bajoMinimoDesde ?? lote.ahora)
          : desdeBajoMinimo(estado.saldoGuardado, lista, minimo, lote.ahora);
      }
      // Un `SIN_CONTROL` nunca está bajo mínimo (criterio 87): no avisa; `bajo_minimo_desde` sigue el estado "latente" para que,
      // si vuelve a tener control con el mismo saldo y mínimo, vuelva a estar bajo mínimo con su fecha.
      if (!estado.sinControl) {
        let previo = estabaBajo;
        if (bajoTrasElCierre !== previo) {
          alertas.push({ productoId: id, bajoMinimo: bajoTrasElCierre });
          previo = bajoTrasElCierre;
        }
        if (quedaBajo !== previo) alertas.push({ productoId: id, bajoMinimo: quedaBajo });
      }
      const cambioDeMinimo = minimo !== estado.stockMinimo;
      const cambioDeBajo = bajoDesde?.getTime() !== estado.bajoMinimoDesde?.getTime();
      const esPorcion = esPorcionAhora;
      // Una porción guarda el día de su saldo: si no lo tenía (era unidad, o la fila es nueva) lo fija el primer MOVIMIENTO
      // en el día de ese movimiento, sin merma retroactiva; una operación sin movimientos (fijar o quitar el mínimo) no lo
      // fija (ronda 3, falla 3). Si ya se cerró (cierre pendiente), pasa al día de esta operación: el cierre es el
      // movimiento o el paso que la operación registra. Si el reloj retrocedió, el día no se adelanta ni se atrasa: no se
      // cierra nada (criterio 38). Lo que hoy no es una porción nunca guarda día: vuelve a `NULL` en cualquier escritura.
      const vencido = estado.diaSaldo !== null && estado.diaSaldo < lote.hoy;
      const diaSaldo = esPorcion
        ? estado.diaSaldo === null
          ? lista.length > 0
            ? lote.hoy
            : null
          : vencido
            ? lote.hoy
            : estado.diaSaldo
        : null;
      if (lista.length > 0 || diaSaldo !== estado.diaSaldo || cambioDeMinimo || cambioDeBajo) {
        filasStock.push({
          producto_id: id,
          saldo,
          ultimo_numero: numero,
          dia_saldo: diaSaldo,
          // Una escritura sin movimientos (fijar o quitar el mínimo, mover el día del saldo) nunca toca el promedio guardado,
          // tampoco el de un producto que hoy es porción (ronda 2, falla 1): solo un movimiento lo cambia.
          costo_promedio: lista.length > 0 ? promedio : estado.costoPromedio,
          stock_minimo: minimo,
          bajo_minimo_desde: bajoDesde?.toISOString() ?? null,
        });
      }
      if (lista.length > 0) tocados.push(id);
      if (esPorcion) {
        // Agotado automático (criterio 15): la porción queda en 0 por esta operación o por su cierre. Reactivación
        // (criterio 17): estaba en 0 y ahora tiene. El agotado es la transición "distinto de 0 → 0": también desde un
        // saldo negativo; si ya estaba en 0 y sigue en 0 no hay transición (ronda 7, falla 2).
        if (saldo === 0 && estado.saldoGuardado !== 0) {
          agotar.push(id);
          // El cierre se resuelve primero y deja el producto en 0 (el saldo guardado era mayor que 0): el agotado es del cierre,
          // aunque después la devolución y la merma de la misma operación suban y bajen el saldo (ronda 12).
          if (estado.cierre?.accion === 'MERMA' && estado.saldoGuardado > 0)
            agotadoPorCierre.add(id);
        } else if (saldo > 0 && estado.vigente === 0) reactivar.push(id);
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
                costo_promedio = x.costo_promedio, stock_minimo = x.stock_minimo,
                bajo_minimo_desde = x.bajo_minimo_desde, actualizado_en = $3::timestamptz
           FROM jsonb_to_recordset($1::jsonb)
                  AS x(producto_id uuid, saldo int, ultimo_numero int, dia_saldo date,
                       costo_promedio numeric, stock_minimo int, bajo_minimo_desde timestamptz)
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
        // Si lo causó el cierre del día, la fila de auditoría es del sistema y no de la persona de esta transacción (la
        // base respeta el actor solo en esa fila, sin sesión); si lo causó la venta, el ajuste, la merma o la devolución, es
        // de quien la hizo, como siempre.
        await this.disponibilidad.agotarPorStock({
          sucursalId: lote.sucursalId,
          productoId: id,
          ...(agotadoPorCierre.has(id) ? { actorSistema: ACTOR_CIERRE } : {}),
        });
      }
    }
    this.eventos.stock(lote.sucursalId, tocados);
    if (opciones.sinAvisoDeAlertas !== true) {
      for (const a of alertas) this.eventos.alerta(lote.sucursalId, a.productoId, a.bajoMinimo);
    }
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
                                        costo_unitario, costo_total, costo_promedio,
                                        creado_en, actualizado_en)
         SELECT $2::uuid, $3::uuid, x.producto_id, x.numero, x.tipo, x.cantidad, x.saldo, x.fecha,
                x.dia_operativo, x.origen, x.origen_id, x.dia_cerrado, x.motivo,
                x.costo_unitario, x.costo_total, x.costo_promedio, $4::timestamptz,
                $4::timestamptz
           FROM jsonb_to_recordset($1::jsonb)
                  AS x(ord int, producto_id uuid, numero int, tipo text, cantidad int, saldo int,
                       fecha timestamptz, dia_operativo date, origen text, origen_id uuid,
                       dia_cerrado date, motivo text, costo_unitario numeric, costo_total numeric,
                       costo_promedio numeric)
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
