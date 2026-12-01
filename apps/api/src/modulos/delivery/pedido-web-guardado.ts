import { Inject, Injectable } from '@nestjs/common';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import type { Principal } from '../../nucleo/principal';
import type { LineaGuardada } from './lineas-del-pedido';

/** Quién hizo algo con el pedido: lo que guardan `confirmado_por_*` y `rechazado_por_*`. */
export interface AutorDelPedido {
  usuarioId: string | null;
  equipoId: string | null;
  sesionId: string | null;
}

/** El `pedido_web` de una orden tal como lo leen la bandeja y la confirmación. */
export interface PedidoWebLeido {
  ordenId: string;
  /** Las líneas que vio el cliente, con sus precios de entonces (nunca cambian). */
  lineas: LineaGuardada[];
  subtotal: string;
  total: string;
  confirmadoPor: AutorDelPedido;
  confirmadoEn: Date | null;
  lineasConfirmadas: { posicion: number; cantidad: number }[] | null;
  huellaConfirmacion: Buffer | null;
  respuestaConfirmacion: unknown;
  rechazadoPor: AutorDelPedido;
  rechazadoEn: Date | null;
  motivoRechazo: string | null;
}

interface FilaPedidoWeb {
  orden_id: string;
  lineas: LineaGuardada[];
  subtotal: string;
  total: string;
  confirmado_por_usuario_id: string | null;
  confirmado_por_equipo_id: string | null;
  confirmado_por_sesion_id: string | null;
  confirmado_en: Date | null;
  lineas_confirmadas: { posicion: number; cantidad: number }[] | null;
  huella_confirmacion: Buffer | null;
  respuesta_confirmacion: unknown;
  rechazado_por_usuario_id: string | null;
  rechazado_por_equipo_id: string | null;
  rechazado_por_sesion_id: string | null;
  rechazado_en: Date | null;
  motivo_rechazo: string | null;
}

/** La persona de una sesión: usuario y equipo (el equipo solo con usuario) y su sesión; en soporte, solo la sesión. */
export function autorDe(principal: Principal): AutorDelPedido {
  return {
    usuarioId: principal.usuarioId,
    equipoId: principal.usuarioId === null ? null : principal.equipoId,
    sesionId: principal.sesionId,
  };
}

/**
 * Lo que `pedido_web` guarda de un pedido que llegó por la web (historia 008, criterios 41, 47 y 78): las líneas que vio
 * el cliente y quién lo confirmó o lo rechazó. `pedido_web` es una tabla de `delivery`; este servicio es el único que la
 * lee y la escribe fuera de la creación (`PedidosWebService`). Corre en la transacción de quien llama.
 */
@Injectable()
export class PedidoWebGuardado {
  constructor(@Inject(CONEXION_API) private readonly conexion: Sequelize) {}

  /** El pedido web de la orden, con `FOR UPDATE` si se va a confirmar o rechazar; `null` si la orden no es un pedido web. */
  async leer(ordenId: string, bloquear = false): Promise<PedidoWebLeido | null> {
    const filas = await this.conexion.query<FilaPedidoWeb>(
      `SELECT orden_id, lineas, subtotal::text AS subtotal, total::text AS total,
              confirmado_por_usuario_id, confirmado_por_equipo_id, confirmado_por_sesion_id, confirmado_en,
              lineas_confirmadas, huella_confirmacion, respuesta_confirmacion,
              rechazado_por_usuario_id, rechazado_por_equipo_id, rechazado_por_sesion_id, rechazado_en,
              motivo_rechazo
         FROM pedido_web WHERE orden_id = $1${bloquear ? ' FOR UPDATE' : ''}`,
      { bind: [ordenId], type: QueryTypes.SELECT },
    );
    const f = filas[0];
    if (f === undefined) return null;
    return {
      ordenId: f.orden_id,
      lineas: f.lineas,
      subtotal: f.subtotal,
      total: f.total,
      confirmadoPor: {
        usuarioId: f.confirmado_por_usuario_id,
        equipoId: f.confirmado_por_equipo_id,
        sesionId: f.confirmado_por_sesion_id,
      },
      confirmadoEn: f.confirmado_en === null ? null : new Date(f.confirmado_en),
      lineasConfirmadas: f.lineas_confirmadas,
      huellaConfirmacion: f.huella_confirmacion,
      respuestaConfirmacion: f.respuesta_confirmacion,
      rechazadoPor: {
        usuarioId: f.rechazado_por_usuario_id,
        equipoId: f.rechazado_por_equipo_id,
        sesionId: f.rechazado_por_sesion_id,
      },
      rechazadoEn: f.rechazado_en === null ? null : new Date(f.rechazado_en),
      motivoRechazo: f.motivo_rechazo,
    };
  }

  /** El total que vio el cliente y el instante de confirmación de cada pedido web (una consulta, para la bandeja). */
  async resumenes(
    ordenIds: readonly string[],
  ): Promise<Map<string, { total: string; confirmadoEn: Date | null }>> {
    const filas = await this.conexion.query<{
      orden_id: string;
      total: string;
      confirmado_en: Date | null;
    }>(
      `SELECT orden_id, total::text AS total, confirmado_en FROM pedido_web
        WHERE orden_id = ANY($1::uuid[])`,
      { bind: [[...new Set(ordenIds)]], type: QueryTypes.SELECT },
    );
    return new Map(
      filas.map((f): [string, { total: string; confirmadoEn: Date | null }] => [
        f.orden_id,
        {
          total: f.total,
          confirmadoEn: f.confirmado_en === null ? null : new Date(f.confirmado_en),
        },
      ]),
    );
  }

  /**
   * Guarda quién confirmó el pedido (usuario, equipo y sesión), cuándo, las líneas que quedaron y la huella de lo pedido
   * (criterios 41 y 78). La respuesta se guarda después (`guardarRespuestaDeConfirmacion`); mientras tanto va vacía porque
   * el `CHECK` de la tabla exige las cuatro columnas juntas.
   */
  async marcarConfirmado(datos: {
    ordenId: string;
    autor: AutorDelPedido;
    en: Date;
    lineasConfirmadas: readonly { posicion: number; cantidad: number }[];
    huella: Buffer;
  }): Promise<void> {
    await this.conexion.query(
      `UPDATE pedido_web
          SET confirmado_por_usuario_id = $2, confirmado_por_equipo_id = $3, confirmado_por_sesion_id = $4,
              confirmado_en = $5, lineas_confirmadas = $6::jsonb, huella_confirmacion = $7,
              respuesta_confirmacion = '{}'::jsonb, actualizado_en = $5
        WHERE orden_id = $1`,
      {
        bind: [
          datos.ordenId,
          datos.autor.usuarioId,
          datos.autor.equipoId,
          datos.autor.sesionId,
          datos.en,
          JSON.stringify(datos.lineasConfirmadas),
          datos.huella,
        ],
        type: QueryTypes.UPDATE,
      },
    );
  }

  /** La respuesta de la confirmación, para repetirla a la misma persona (criterio 42). */
  async guardarRespuestaDeConfirmacion(ordenId: string, respuesta: unknown): Promise<void> {
    await this.conexion.query(
      'UPDATE pedido_web SET respuesta_confirmacion = $2::jsonb WHERE orden_id = $1',
      { bind: [ordenId, JSON.stringify(respuesta)], type: QueryTypes.UPDATE },
    );
  }

  /** Guarda quién rechazó el pedido, cuándo y el motivo (criterios 47 y 78). */
  async marcarRechazado(datos: {
    ordenId: string;
    autor: AutorDelPedido;
    en: Date;
    motivo: string;
  }): Promise<void> {
    await this.conexion.query(
      `UPDATE pedido_web
          SET rechazado_por_usuario_id = $2, rechazado_por_equipo_id = $3, rechazado_por_sesion_id = $4,
              rechazado_en = $5, motivo_rechazo = $6, actualizado_en = $5
        WHERE orden_id = $1`,
      {
        bind: [
          datos.ordenId,
          datos.autor.usuarioId,
          datos.autor.equipoId,
          datos.autor.sesionId,
          datos.en,
          datos.motivo,
        ],
        type: QueryTypes.UPDATE,
      },
    );
  }
}
