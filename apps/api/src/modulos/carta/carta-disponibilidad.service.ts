import { Inject, Injectable } from '@nestjs/common';
import type { AgotadoRespuesta } from '@restaurante/contratos';
import {
  agotadoVigente,
  diaOperativo,
  type HastaAgotado,
  type OrigenAgotado,
} from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { AuditoriaService } from '../auditoria';
import { SucursalesConsultaService } from '../plataforma';
import { noEncontrado } from './errores-carta';
import { EventosCarta } from './eventos-carta';
import { aIso, esUuid } from './util-carta';

/** Entrada de `CartaDisponibilidadService.marcarAgotado` (criterio 53). */
export interface MarcarAgotadoEntrada {
  sucursalId: string;
  productoId: string;
  hasta: HastaAgotado;
  origen: OrigenAgotado;
}

/** Entrada de `CartaDisponibilidadService.reactivar` (criterio 53). */
export interface ReactivarEntrada {
  sucursalId: string;
  productoId: string;
}

/** Entrada de `agotarPorStock` y `reactivarPorStock` (historia 007, criterios 15 y 17). */
export interface CambioPorStockEntrada {
  sucursalId: string;
  productoId: string;
  /**
   * Solo `agotarPorStock`: el actor de sistema al que se atribuye la fila de auditoría `marcar_agotado` (sin sesión) cuando el
   * agotado lo causó una operación del sistema y no la persona de la transacción (historia 007, ronda 12: el cierre del día).
   */
  actorSistema?: string;
}

interface FilaAgotado {
  id: string;
  desde: Date;
  dia_operativo: string;
  hasta: HastaAgotado;
  origen: OrigenAgotado;
}

/** Lo que dice un agotado en la auditoría. */
const paraAuditoria = (a: {
  diaOperativo: string;
  hasta: HastaAgotado;
  origen: OrigenAgotado;
}) => ({
  hasta: a.hasta,
  origen: a.origen,
  diaOperativo: a.diaOperativo,
});

/**
 * Agotados (86) con la sucursal y el origen explícitos: lo usan los controladores (la sucursal activa, origen
 * `MANUAL`) y la sección 6 (agotado automático por falta de stock, `SIN_STOCK`). Corren dentro de un contexto de
 * empresa con actor (de persona o de sistema) y no usan el principal de la sesión.
 *
 * La vigencia se calcula siempre al leer, con `agotadoVigente` y el día operativo de la sucursal según el reloj de
 * la API (nunca `now()` de la base): no hay tareas programadas. Cada cambio real deja una fila de auditoría y,
 * después de confirmar, un `carta.disponibilidad`; un no-op no deja ninguna de las dos (criterios 40, 41 y 46).
 */
@Injectable()
export class CartaDisponibilidadService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(EventosCarta) private readonly eventos: EventosCarta,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
  ) {}

  /**
   * Día operativo actual de la sucursal (404 si no es de la empresa) y el id del producto (404 si no es de la
   * empresa). El producto queda bloqueado `FOR NO KEY UPDATE` hasta el fin de la transacción: es lo que
   * serializa dos cambios del agotado del mismo producto aunque todavía no haya fila en `producto_agotado`
   * (la primera marca, o la siguiente a una reactivación), donde `FOR UPDATE` sobre esa tabla no bloquea nada.
   * Es el mismo bloqueo que toman los ajustes por sucursal y el armado del menú del día, y va antes de leer
   * el estado (orden del módulo: producto y después sus filas hijas; nadie bloquea `producto_agotado` antes
   * que el producto).
   */
  private async preparar(sucursalId: string, productoId: string) {
    const sucursal = sucursalId.toLowerCase();
    const producto = productoId.toLowerCase();
    if (!esUuid(sucursal)) throw noEncontrado('La sucursal');
    if (!esUuid(producto)) throw noEncontrado('El producto');
    const horaCorte = await this.sucursales.horaCorte(sucursal);
    if (horaCorte === null) throw noEncontrado('La sucursal');
    const existe = await this.conexion.query<{ id: string }>(
      'SELECT id FROM producto WHERE id = $1 FOR NO KEY UPDATE',
      { bind: [producto], type: QueryTypes.SELECT },
    );
    if (existe[0] === undefined) throw noEncontrado('El producto');
    return { sucursal, producto, dia: diaOperativo(this.reloj.ahora(), horaCorte) };
  }

  /**
   * El agotado guardado (vigente o vencido), para decidir el no-op y el antes. Se lee después de que `preparar`
   * bloqueó el producto; el `FOR UPDATE` de la fila (si existe) es redundante pero inocuo.
   */
  private async leerBloqueado(
    producto: string,
    sucursal: string,
  ): Promise<FilaAgotado | undefined> {
    return (
      await this.conexion.query<FilaAgotado>(
        `SELECT id, desde, dia_operativo::text AS dia_operativo, hasta, origen
           FROM producto_agotado WHERE producto_id = $1 AND sucursal_id = $2 FOR UPDATE`,
        { bind: [producto, sucursal], type: QueryTypes.SELECT },
      )
    )[0];
  }

  /**
   * Criterios 39, 40 y 46: marca el producto como agotado en la sucursal, o actualiza el agotado vigente si
   * cambia `hasta` o `origen`. Con el mismo agotado vigente responde lo guardado sin escribir, auditar ni
   * publicar. Si el agotado anterior ya había vencido, es uno nuevo. 404 si el producto o la sucursal no son
   * de la empresa.
   */
  async marcarAgotado(entrada: MarcarAgotadoEntrada): Promise<AgotadoRespuesta> {
    const { sucursal, producto, dia } = await this.preparar(entrada.sucursalId, entrada.productoId);
    const actual = await this.leerBloqueado(producto, sucursal);
    const vigente =
      actual !== undefined &&
      agotadoVigente({ diaOperativo: actual.dia_operativo, hasta: actual.hasta }, dia);

    if (vigente && actual.hasta === entrada.hasta && actual.origen === entrada.origen) {
      return aRespuesta(producto, sucursal, actual);
    }

    return this.escribirAgotado(
      { sucursal, producto, dia },
      { hasta: entrada.hasta, origen: entrada.origen },
      vigente ? actual : undefined,
    );
  }

  /**
   * Escribe el agotado (alta o cambio de `hasta` u `origen`), deja la fila de auditoría `marcar_agotado` y registra
   * `carta.disponibilidad`. `anterior` es el agotado vigente que se reemplaza, si había.
   */
  private async escribirAgotado(
    { sucursal, producto, dia }: { sucursal: string; producto: string; dia: string },
    nuevo: { hasta: HastaAgotado; origen: OrigenAgotado },
    anterior: FilaAgotado | undefined,
    actorSistema?: string,
  ): Promise<AgotadoRespuesta> {
    const ahora = this.reloj.ahora();
    // Si el agotado lo causa el cierre del día, la fila misma también queda a nombre del sistema: la columna
    // `causado_por_sistema` es la señal que lee el trigger `trazabilidad_cierre_agotado` (migración 202611300003).
    // Se escribe siempre, también en el `DO UPDATE`, para no heredar la señal de un agotado anterior.
    await this.conexion.query(
      `INSERT INTO producto_agotado (empresa_id, producto_id, sucursal_id, desde, dia_operativo, hasta,
                                     origen, creado_en, actualizado_en, causado_por_sistema)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $4, $4, $8)
       ON CONFLICT (producto_id, sucursal_id)
       DO UPDATE SET desde = EXCLUDED.desde, dia_operativo = EXCLUDED.dia_operativo,
                     hasta = EXCLUDED.hasta, origen = EXCLUDED.origen,
                     creado_en = EXCLUDED.creado_en, actualizado_en = EXCLUDED.actualizado_en,
                     causado_por_sistema = EXCLUDED.causado_por_sistema`,
      {
        bind: [
          this.contexto.empresaActual(),
          producto,
          sucursal,
          ahora,
          dia,
          nuevo.hasta,
          nuevo.origen,
          actorSistema ?? null,
        ],
      },
    );
    await this.auditoria.registrar({
      accion: 'marcar_agotado',
      entidad: 'producto',
      entidadId: producto,
      sucursalId: sucursal,
      detalle: {
        antes:
          anterior === undefined
            ? null
            : paraAuditoria({ ...anterior, diaOperativo: anterior.dia_operativo }),
        despues: paraAuditoria({ diaOperativo: dia, hasta: nuevo.hasta, origen: nuevo.origen }),
      },
      actorSistema,
    });
    this.eventos.disponibilidad({
      sucursalId: sucursal,
      productoId: producto,
      agotado: true,
      hasta: nuevo.hasta,
      origen: nuevo.origen,
    });
    return {
      productoId: producto,
      sucursalId: sucursal,
      desde: aIso(ahora),
      hasta: nuevo.hasta,
      diaOperativo: dia,
      origen: nuevo.origen,
    };
  }

  /** Borra un agotado vigente, deja `reactivar_agotado` y registra `carta.disponibilidad` con `agotado: false`. */
  private async quitarAgotadoVigente(
    sucursal: string,
    producto: string,
    actual: FilaAgotado,
  ): Promise<void> {
    await this.conexion.query('DELETE FROM producto_agotado WHERE id = $1', {
      bind: [actual.id],
    });
    await this.auditoria.registrar({
      accion: 'reactivar_agotado',
      entidad: 'producto',
      entidadId: producto,
      sucursalId: sucursal,
      detalle: {
        antes: paraAuditoria({ ...actual, diaOperativo: actual.dia_operativo }),
        despues: null,
      },
    });
    this.eventos.disponibilidad({
      sucursalId: sucursal,
      productoId: producto,
      agotado: false,
      hasta: null,
      origen: null,
    });
  }

  /**
   * Criterio 41: reactiva el producto en la sucursal. Si había un agotado vigente, borra la fila, audita y
   * publica; si no lo había, o ya había vencido, borra la fila vencida (si existe) sin auditar ni publicar.
   */
  async reactivar(entrada: ReactivarEntrada): Promise<void> {
    const { sucursal, producto, dia } = await this.preparar(entrada.sucursalId, entrada.productoId);
    const actual = await this.leerBloqueado(producto, sucursal);
    if (actual === undefined) return;
    if (!agotadoVigente({ diaOperativo: actual.dia_operativo, hasta: actual.hasta }, dia)) {
      await this.conexion.query('DELETE FROM producto_agotado WHERE id = $1', {
        bind: [actual.id],
      });
      return;
    }
    await this.quitarAgotadoVigente(sucursal, producto, actual);
  }

  /**
   * Agotado automático del inventario (historia 007, criterio 15): marca el producto agotado en la sucursal con
   * `origen: 'SIN_STOCK'` y `hasta: 'REACTIVAR'`, sin pisar un agotado vigente (manual o del sistema); audita
   * `marcar_agotado` y registra `carta.disponibilidad`. Bloquea el producto `FOR NO KEY UPDATE` como `marcarAgotado`.
   * Devuelve `true` si agotó el producto y `false` si ya tenía un agotado vigente.
   */
  async agotarPorStock(entrada: CambioPorStockEntrada): Promise<boolean> {
    const { sucursal, producto, dia } = await this.preparar(entrada.sucursalId, entrada.productoId);
    const actual = await this.leerBloqueado(producto, sucursal);
    if (
      actual !== undefined &&
      agotadoVigente({ diaOperativo: actual.dia_operativo, hasta: actual.hasta }, dia)
    ) {
      return false;
    }
    await this.escribirAgotado(
      { sucursal, producto, dia },
      { hasta: 'REACTIVAR', origen: 'SIN_STOCK' },
      undefined,
      entrada.actorSistema,
    );
    return true;
  }

  /**
   * Reactivación automática del inventario (historia 007, criterio 17): si el producto tiene un agotado vigente
   * con `origen: 'SIN_STOCK'`, lo reactiva (borra la fila, audita `reactivar_agotado` y registra
   * `carta.disponibilidad`); un agotado `MANUAL` no se toca nunca. Devuelve `true` si reactivó.
   */
  async reactivarPorStock(entrada: CambioPorStockEntrada): Promise<boolean> {
    const { sucursal, producto, dia } = await this.preparar(entrada.sucursalId, entrada.productoId);
    const actual = await this.leerBloqueado(producto, sucursal);
    if (
      actual === undefined ||
      actual.origen !== 'SIN_STOCK' ||
      !agotadoVigente({ diaOperativo: actual.dia_operativo, hasta: actual.hasta }, dia)
    ) {
      return false;
    }
    await this.quitarAgotadoVigente(sucursal, producto, actual);
    return true;
  }

  /**
   * Reactiva el producto en todas las sucursales donde tenga un agotado vigente con `origen: 'SIN_STOCK'` (historia 007,
   * criterios 16 y 17): lo usa el `PATCH` del producto cuando deja de ser una porción. Cada sucursal sigue las
   * reglas de `reactivarPorStock` (fila `reactivar_agotado` y evento `carta.disponibilidad`); un agotado `MANUAL` no se
   * toca. Las sucursales se recorren en orden de id.
   */
  async reactivarSinStockDeProducto(productoId: string): Promise<void> {
    const filas = await this.conexion.query<{ sucursal_id: string }>(
      `SELECT sucursal_id FROM producto_agotado
        WHERE producto_id = $1 AND origen = 'SIN_STOCK' ORDER BY sucursal_id`,
      { bind: [productoId], type: QueryTypes.SELECT },
    );
    for (const { sucursal_id: sucursalId } of filas) {
      await this.reactivarPorStock({ sucursalId, productoId });
    }
  }

  /**
   * Cuáles de los productos pedidos tienen hoy un agotado vigente en la sucursal, de cualquier origen (historia 007,
   * criterio 30), en una consulta de agotados y una de la hora de corte. Sin bloquear nada. Un producto de otra
   * empresa o inexistente no aparece.
   */
  async agotadosVigentes(
    sucursalId: string,
    productoIds: readonly string[],
  ): Promise<ReadonlySet<string>> {
    const ids = [...new Set(productoIds.map((id) => id.toLowerCase()))];
    if (ids.length === 0) return new Set();
    const horaCorte = await this.sucursales.horaCorte(sucursalId);
    if (horaCorte === null) return new Set();
    const dia = diaOperativo(this.reloj.ahora(), horaCorte);
    const filas = await this.conexion.query<{
      producto_id: string;
      dia_operativo: string;
      hasta: HastaAgotado;
    }>(
      `SELECT producto_id, dia_operativo::text AS dia_operativo, hasta
         FROM producto_agotado WHERE sucursal_id = $1 AND producto_id = ANY($2::uuid[])`,
      { bind: [sucursalId, ids], type: QueryTypes.SELECT },
    );
    return new Set(
      filas
        .filter((f) => agotadoVigente({ diaOperativo: f.dia_operativo, hasta: f.hasta }, dia))
        .map((f) => f.producto_id),
    );
  }

  /**
   * Las sucursales donde el producto tiene hoy un agotado vigente (criterio 18: `agotado` de cada sucursal en
   * los ajustes del producto). Una consulta de agotados y una hora de corte por cada sucursal con fila.
   */
  async sucursalesAgotadas(productoId: string): Promise<ReadonlySet<string>> {
    const filas = await this.conexion.query<{
      sucursal_id: string;
      dia_operativo: string;
      hasta: HastaAgotado;
    }>(
      `SELECT sucursal_id, dia_operativo::text AS dia_operativo, hasta
         FROM producto_agotado WHERE producto_id = $1`,
      { bind: [productoId], type: QueryTypes.SELECT },
    );
    const agotadas = new Set<string>();
    for (const fila of filas) {
      const horaCorte = await this.sucursales.horaCorte(fila.sucursal_id);
      if (horaCorte === null) continue;
      const dia = diaOperativo(this.reloj.ahora(), horaCorte);
      if (agotadoVigente({ diaOperativo: fila.dia_operativo, hasta: fila.hasta }, dia)) {
        agotadas.add(fila.sucursal_id);
      }
    }
    return agotadas;
  }
}

function aRespuesta(producto: string, sucursal: string, fila: FilaAgotado): AgotadoRespuesta {
  return {
    productoId: producto,
    sucursalId: sucursal,
    desde: aIso(fila.desde),
    hasta: fila.hasta,
    diaOperativo: fila.dia_operativo,
    origen: fila.origen,
  };
}
