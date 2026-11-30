import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AjusteEntrada,
  CargaEntrada,
  LineaOperacionStock,
  MermaEntrada,
  OperacionStockRespuesta,
} from '@restaurante/contratos';
import {
  diferenciaDeConteo,
  evaluarEntrada,
  evaluarSalida,
  type TipoOperacionStock,
} from '@restaurante/dominio/inventario';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { jsonCanonico } from '../../nucleo/idempotencia';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { AuditoriaService } from '../auditoria';
import { CartaConsultaService } from '../carta';
import { SesionActual, UsuariosConsultaService } from '../seguridad';
import { nombresDeAutores, personaDeOperacion, type AutorDeFila } from './autores';
import {
  cantidadFueraDeRango,
  idDeOperacionReutilizado,
  productosInvalidos,
  sinControlSoloEnCero,
  stockInsuficiente,
} from './errores-inventario';
import { MovimientosDeStock, type ControlConStock, type MovimientoNuevo } from './movimientos';

/** Una línea ya normalizada de cualquiera de las tres operaciones: `valor` es lo que cada tipo pide en su línea. */
interface LineaPedida {
  productoId: string;
  /** Carga: la cantidad a cargar. Ajuste: la cantidad contada. Merma: la cantidad que sale. */
  valor: number;
}

interface FilaOperacion extends AutorDeFila {
  tipo: TipoOperacionStock;
  sucursal_id: string;
  motivo: string | null;
  huella_entrada: Buffer;
  lineas: LineaOperacionStock[];
  creado_en: Date;
}

/** Lo que cada tipo dice a la auditoría (criterio 45); la carga no se audita (criterio 34). */
const ACCION_DE_AUDITORIA: Partial<Record<TipoOperacionStock, string>> = {
  AJUSTE: 'ajustar_stock',
  MERMA: 'registrar_merma',
};

const MENSAJE_SIN_CONTROL: Record<TipoOperacionStock, string> = {
  CARGA: 'Debe ser un producto por porciones de la empresa',
  AJUSTE: 'Debe ser un producto con control de stock de la empresa',
  MERMA: 'Debe ser un producto con control de stock de la empresa',
};

/**
 * Cargas, ajustes y mermas (historia 007, criterios 31 a 45): dueño de `operacion_stock`; cada línea es un movimiento de
 * `MovimientosDeStock`, que es quien toma las filas de stock, aplica el cierre pendiente y escribe el kardex.
 *
 * Las tres operaciones son idempotentes por el `id` del cliente (criterios 33 y 43), además de la `Idempotency-Key` que
 * ya resuelve el interceptor de 002: un cerrojo consultivo de transacción por `(empresa, id)` serializa las réplicas
 * simultáneas; con el mismo `id` y la misma huella (SHA-256 del tipo, el motivo y las líneas normalizadas) se devuelve lo
 * guardado sin tocar el stock; con otra huella, 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
 *
 * Orden de los cerrojos (plan): consultivo `operacion-stock:<empresaId>:<id>` → `producto` `FOR KEY SHARE` en orden de
 * id (antes de leer el tipo de control vigente) → `stock_sucursal` en orden de `producto_id` → `producto` (agotar o
 * reactivar). La auditoría del ajuste y de la merma se escribe en la misma
 * transacción, solo si la operación es nueva.
 */
@Injectable()
export class OperacionesStockService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(CartaConsultaService) private readonly carta: CartaConsultaService,
    @Inject(MovimientosDeStock) private readonly movimientos: MovimientosDeStock,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(UsuariosConsultaService) private readonly usuarios: UsuariosConsultaService,
  ) {}

  /** Criterios 31 a 34: porciones que carga Cocina. */
  cargar(entrada: CargaEntrada): Promise<OperacionStockRespuesta> {
    return this.operar(
      'CARGA',
      entrada.id,
      null,
      entrada.lineas.map((l) => ({ productoId: l.productoId.toLowerCase(), valor: l.cantidad })),
    );
  }

  /** Criterios 39 y 41 a 45: ajuste por conteo del Supervisor, con auditoría `ajustar_stock`. */
  ajustar(entrada: AjusteEntrada): Promise<OperacionStockRespuesta> {
    return this.operar(
      'AJUSTE',
      entrada.id,
      entrada.motivo,
      entrada.lineas.map((l) => ({
        productoId: l.productoId.toLowerCase(),
        valor: l.cantidadContada,
      })),
    );
  }

  /** Criterios 40 a 45: merma manual, con auditoría `registrar_merma`. */
  mermar(entrada: MermaEntrada): Promise<OperacionStockRespuesta> {
    return this.operar(
      'MERMA',
      entrada.id,
      entrada.motivo,
      entrada.lineas.map((l) => ({ productoId: l.productoId.toLowerCase(), valor: l.cantidad })),
    );
  }

  private async operar(
    tipo: TipoOperacionStock,
    idDelCliente: string,
    motivo: string | null,
    lineas: readonly LineaPedida[],
  ): Promise<OperacionStockRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
    const empresaId = this.contexto.empresaActual();
    const id = idDelCliente.toLowerCase();

    // Las réplicas simultáneas del mismo id se turnan: la segunda ve la operación que guardó la primera.
    await this.conexion.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', {
      bind: [`operacion-stock:${empresaId}:${id}`],
      type: QueryTypes.SELECT,
    });
    const huella = huellaDeOperacion(tipo, motivo, lineas);
    const previa = await this.buscar(id);
    if (previa !== undefined) {
      if (
        previa.tipo !== tipo ||
        previa.sucursal_id !== sucursalId ||
        !previa.huella_entrada.equals(huella)
      ) {
        throw idDeOperacionReutilizado();
      }
      return this.respuestaGuardada(id, previa);
    }

    // Primero el candado de los productos (ascendente por id) y recién después el tipo vigente y las filas de stock: un
    // `PATCH` de `tipoControlStock` espera a esta operación, o ella espera al `PATCH` y ve su tipo nuevo (ronda 2, falla 1).
    const controles = await this.carta.bloquearYLeerControlDeStock(lineas.map((l) => l.productoId));
    // Un producto `SIN_CONTROL` que tuvo control (tiene fila de stock) admite ajuste y merma para llevar su saldo a 0
    // (ronda 2, falla 3); uno que nunca tuvo control sigue siendo una referencia inválida.
    const sinControl = lineas
      .map((l) => l.productoId)
      .filter((id) => controles.get(id)?.tipoControlStock === 'SIN_CONTROL');
    const conSaldoPrevio =
      tipo === 'CARGA' || sinControl.length === 0
        ? new Set<string>()
        : await this.movimientos.conFilaDeStock(sucursalId, sinControl);
    const tipoDe = (productoId: string): ControlConStock | null => {
      const tipoControl = controles.get(productoId)?.tipoControlStock;
      if (tipoControl === 'PORCIONES') return 'PORCIONES';
      if (tipoControl === 'UNIDADES' && tipo !== 'CARGA') return 'UNIDADES';
      if (tipoControl === 'SIN_CONTROL' && conSaldoPrevio.has(productoId)) return 'UNIDADES';
      return null;
    };
    const invalidas = lineas.flatMap((l, i) => (tipoDe(l.productoId) === null ? [i] : []));
    if (invalidas.length > 0) throw productosInvalidos(invalidas, MENSAJE_SIN_CONTROL[tipo]);
    // Un ajuste sobre un producto `SIN_CONTROL` solo lo lleva a 0 (ronda 3): cualquier otra cantidad rechaza todo el ajuste.
    if (tipo === 'AJUSTE') {
      const noCero = lineas.flatMap((l, i) =>
        controles.get(l.productoId)?.tipoControlStock === 'SIN_CONTROL' && l.valor !== 0 ? [i] : [],
      );
      if (noCero.length > 0) throw sinControlSoloEnCero(noCero);
    }

    const dia = await this.movimientos.diaDe(sucursalId);
    const lote = await this.movimientos.abrir(
      sucursalId,
      lineas.map((l) => ({ productoId: l.productoId, tipoControlStock: tipoDe(l.productoId)! })),
      dia,
      controles,
    );
    const vigente = (productoId: string): number => lote.productos.get(productoId)?.vigente ?? 0;
    const nombre = (productoId: string): string => controles.get(productoId)?.nombre ?? '';

    const nuevos = this.movimientosDe(tipo, id, motivo, lineas, {
      vigente,
      nombre,
      tipoDe: (productoId) => tipoDe(productoId)!,
    });
    const resultados = await this.movimientos.registrar(lote, nuevos.movimientos);

    const respuestaLineas: LineaOperacionStock[] = lineas.map((l) => ({
      productoId: l.productoId,
      nombre: nombre(l.productoId),
      cantidad: nuevos.cantidades.get(l.productoId) ?? 0,
      saldoAntes: resultados.get(l.productoId)?.saldoAntes ?? 0,
      saldoDespues: resultados.get(l.productoId)?.saldoDespues ?? 0,
    }));

    const ahora = this.reloj.ahora();
    await this.conexion.query(
      `INSERT INTO operacion_stock (id, empresa_id, sucursal_id, tipo, motivo, huella_entrada, lineas,
                                    creado_en, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $8)`,
      {
        bind: [
          id,
          empresaId,
          sucursalId,
          tipo,
          motivo,
          huella,
          JSON.stringify(respuestaLineas),
          ahora,
        ],
        type: QueryTypes.INSERT,
      },
    );

    const accion = ACCION_DE_AUDITORIA[tipo];
    if (accion !== undefined) {
      await this.auditoria.registrar({
        accion,
        entidad: 'operacion_stock',
        entidadId: id,
        sucursalId,
        motivo,
        detalle: {
          motivo,
          lineas: respuestaLineas.map((l) => ({
            productoId: l.productoId,
            nombre: l.nombre,
            saldoAntes: l.saldoAntes,
            saldoDespues: l.saldoDespues,
            cantidad: l.cantidad,
          })),
        },
      });
    }

    const autor = this.autorDeLaPeticion();
    const nombres = await nombresDeAutores(this.usuarios, [autor]);
    return {
      id,
      tipo,
      motivo,
      lineas: respuestaLineas,
      registradaPor: personaDeOperacion(autor, nombres),
      registradaEn: ahora.toISOString(),
    };
  }

  /**
   * Los movimientos de cada tipo y la `cantidad` que lleva cada línea de la respuesta (con signo, la del movimiento; 0
   * en la línea de un ajuste sin diferencia, que no registra nada).
   */
  private movimientosDe(
    tipo: TipoOperacionStock,
    id: string,
    motivo: string | null,
    lineas: readonly LineaPedida[],
    saldos: {
      vigente(productoId: string): number;
      nombre(productoId: string): string;
      tipoDe(productoId: string): ControlConStock;
    },
  ): { movimientos: MovimientoNuevo[]; cantidades: Map<string, number> } {
    const movimientos: MovimientoNuevo[] = [];
    const cantidades = new Map<string, number>();

    if (tipo === 'CARGA') {
      for (const l of lineas) {
        if (!evaluarEntrada(saldos.vigente(l.productoId), l.valor).ok) throw cantidadFueraDeRango();
        cantidades.set(l.productoId, l.valor);
        movimientos.push({
          productoId: l.productoId,
          tipo: 'CARGA',
          cantidad: l.valor,
          origen: 'CARGA',
          origenId: id,
        });
      }
    } else if (tipo === 'AJUSTE') {
      for (const l of lineas) {
        const diferencia = diferenciaDeConteo(saldos.vigente(l.productoId), l.valor);
        cantidades.set(l.productoId, diferencia);
        if (diferencia === 0) continue;
        movimientos.push({
          productoId: l.productoId,
          tipo: 'AJUSTE',
          cantidad: diferencia,
          origen: 'AJUSTE',
          origenId: id,
          motivo,
        });
      }
    } else {
      // Una merma nunca deja el saldo vigente negativo, tampoco en unidades: es `evaluarSalida` con bloqueo.
      const evaluacion = evaluarSalida({
        partes: lineas.map((l) => ({
          productoId: l.productoId,
          nombre: saldos.nombre(l.productoId),
          cantidad: l.valor,
          tipoControlStock: saldos.tipoDe(l.productoId),
        })),
        saldos: new Map(lineas.map((l) => [l.productoId, saldos.vigente(l.productoId)])),
        bloquearUnidades: true,
      });
      if (!evaluacion.ok) {
        throw evaluacion.codigo === 'STOCK_INSUFICIENTE'
          ? stockInsuficiente(evaluacion.faltantes)
          : cantidadFueraDeRango();
      }
      for (const l of lineas) {
        cantidades.set(l.productoId, -l.valor);
        movimientos.push({
          productoId: l.productoId,
          tipo: 'MERMA',
          cantidad: -l.valor,
          origen: 'MERMA',
          origenId: id,
          motivo,
        });
      }
    }
    return { movimientos, cantidades };
  }

  private async buscar(id: string): Promise<FilaOperacion | undefined> {
    return (
      await this.conexion.query<FilaOperacion>(
        `SELECT tipo, sucursal_id, motivo, huella_entrada, lineas, creado_en, creado_por_usuario_id,
                creado_por_superadministrador_id, creado_por_sistema
           FROM operacion_stock WHERE id = $1`,
        { bind: [id], type: QueryTypes.SELECT },
      )
    )[0];
  }

  /** La réplica devuelve lo guardado tal como se respondió la primera vez. */
  private async respuestaGuardada(
    id: string,
    fila: FilaOperacion,
  ): Promise<OperacionStockRespuesta> {
    const nombres = await nombresDeAutores(this.usuarios, [fila]);
    return {
      id,
      tipo: fila.tipo,
      motivo: fila.motivo,
      lineas: fila.lineas,
      registradaPor: personaDeOperacion(fila, nombres),
      registradaEn: fila.creado_en.toISOString(),
    };
  }

  /** Quién hace la petición, con las mismas columnas que guardará la base (usuario, soporte o sistema). */
  private autorDeLaPeticion(): AutorDeFila {
    const principal = this.sesion.principal();
    return {
      creado_por_usuario_id: principal.usuarioId,
      creado_por_superadministrador_id: principal.superadministradorId,
      creado_por_sistema:
        principal.usuarioId === null && principal.superadministradorId === null ? 'prueba' : null,
    };
  }
}

/**
 * La huella de una operación (criterios 33 y 43): SHA-256 del tipo, el motivo y las líneas normalizadas (ids en
 * minúsculas, ordenadas por producto). Una réplica escrita en otro orden da la misma huella.
 */
export function huellaDeOperacion(
  tipo: TipoOperacionStock,
  motivo: string | null,
  lineas: readonly LineaPedida[],
): Buffer {
  const normalizadas = lineas
    .map((l) => ({ productoId: l.productoId.toLowerCase(), valor: l.valor }))
    .sort((a, b) => (a.productoId < b.productoId ? -1 : a.productoId > b.productoId ? 1 : 0));
  return createHash('sha256')
    .update(jsonCanonico({ tipo, motivo, lineas: normalizadas }), 'utf8')
    .digest();
}
