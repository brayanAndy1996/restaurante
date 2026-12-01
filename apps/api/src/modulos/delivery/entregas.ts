import { Inject, Injectable } from '@nestjs/common';
import type { FormaPagoPedido, ModoCostoEnvio } from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';

/** Lo que se guarda de la entrega de un pedido web al crearlo (criterio 21). */
export interface EntregaNueva {
  ordenId: string;
  sucursalId: string;
  nombre: string;
  /** Celular en formato E.164. */
  telefono: string;
  direccion: string | null;
  referencia: string | null;
  distrito: string | null;
  formaPago: FormaPagoPedido;
  pagaCon: string | null;
  ruc: string | null;
  nota: string | null;
  modoCostoEnvio: ModoCostoEnvio;
  /** `null` si el envío está por coordinar. */
  costoEnvio: string | null;
  consentimientoVersion: string;
  consentimientoEn: Date;
  creadoEn: Date;
}

/** La entrega de un pedido tal como la leen la bandeja, la confirmación y el ticket. */
export interface EntregaLeida {
  ordenId: string;
  sucursalId: string;
  nombre: string;
  /** Celular o fijo en formato E.164. */
  telefono: string;
  direccion: string | null;
  referencia: string | null;
  distrito: string | null;
  formaPago: FormaPagoPedido;
  pagaCon: string | null;
  ruc: string | null;
  nota: string | null;
  modoCostoEnvio: ModoCostoEnvio;
  /** `null` mientras el envío está por coordinar. */
  costoEnvio: string | null;
  tiempoEstimadoMinutos: number | null;
  clienteId: string | null;
  consentimiento: { version: string; en: Date } | null;
  /** Quién registró el pedido por teléfono; `null` en un pedido web (lo creó el actor `carta-web`) y en soporte. */
  creadoPorUsuarioId: string | null;
}

interface FilaEntrega {
  orden_id: string;
  sucursal_id: string;
  nombre: string;
  telefono: string;
  direccion: string | null;
  referencia: string | null;
  distrito: string | null;
  forma_pago: FormaPagoPedido;
  paga_con: string | null;
  ruc: string | null;
  nota: string | null;
  modo_costo_envio: ModoCostoEnvio;
  costo_envio: string | null;
  tiempo_estimado_minutos: number | null;
  cliente_id: string | null;
  consentimiento: boolean;
  consentimiento_version: string | null;
  consentimiento_en: Date | null;
  creado_por_usuario_id: string | null;
}

/**
 * Los datos de entrega de un pedido (historia 008): `entrega` es una tabla de `delivery` y este servicio es el único que
 * la toca (`plan.md` "Estructura"). Corre en la transacción de quien llama.
 */
@Injectable()
export class Entregas {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
  ) {}

  /** Los pedidos más recientes de ese celular en la sucursal (los pendientes vigentes son siempre de los últimos). */
  async ordenIdsDeTelefono(sucursalId: string, telefono: string): Promise<string[]> {
    const filas = await this.conexion.query<{ orden_id: string }>(
      `SELECT orden_id FROM entrega WHERE sucursal_id = $1 AND telefono = $2
        ORDER BY creado_en DESC LIMIT 50`,
      { bind: [sucursalId, telefono], type: QueryTypes.SELECT },
    );
    return filas.map((f) => f.orden_id);
  }

  /** Guarda la entrega del pedido web: con el consentimiento, sin cliente (la ficha solo se escribe al confirmar, criterio 71). */
  async insertarDePedidoWeb(entrega: EntregaNueva): Promise<void> {
    await this.conexion.query(
      `INSERT INTO entrega (empresa_id, orden_id, sucursal_id, nombre, telefono, direccion, referencia, distrito,
                            forma_pago, paga_con, ruc, nota, modo_costo_envio, costo_envio, cliente_id,
                            consentimiento, consentimiento_version, consentimiento_en, creado_en, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NULL, true, $15, $16, $17, $17)`,
      {
        bind: [
          this.contexto.empresaActual(),
          entrega.ordenId,
          entrega.sucursalId,
          entrega.nombre,
          entrega.telefono,
          entrega.direccion,
          entrega.referencia,
          entrega.distrito,
          entrega.formaPago,
          entrega.pagaCon,
          entrega.ruc,
          entrega.nota,
          entrega.modoCostoEnvio,
          entrega.costoEnvio,
          entrega.consentimientoVersion,
          entrega.consentimientoEn,
          entrega.creadoEn,
        ],
        type: QueryTypes.INSERT,
      },
    );
  }

  /** El tiempo estimado que quedó guardado en la entrega de la orden (`null` hasta que se confirma). */
  async tiempoEstimado(ordenId: string): Promise<number | null> {
    const filas = await this.conexion.query<{ tiempo_estimado_minutos: number | null }>(
      'SELECT tiempo_estimado_minutos FROM entrega WHERE orden_id = $1',
      { bind: [ordenId], type: QueryTypes.SELECT },
    );
    return filas[0]?.tiempo_estimado_minutos ?? null;
  }

  /** La entrega de la orden (con `FOR UPDATE` si se va a confirmar); `null` si la orden no tiene. */
  async deOrden(ordenId: string, bloquear = false): Promise<EntregaLeida | null> {
    const filas = await this.conexion.query<FilaEntrega>(
      `SELECT orden_id, sucursal_id, nombre, telefono, direccion, referencia, distrito, forma_pago,
              paga_con::text AS paga_con, ruc, nota, modo_costo_envio, costo_envio::text AS costo_envio,
              tiempo_estimado_minutos, cliente_id, consentimiento, consentimiento_version, consentimiento_en,
              creado_por_usuario_id
         FROM entrega WHERE orden_id = $1${bloquear ? ' FOR UPDATE' : ''}`,
      { bind: [ordenId], type: QueryTypes.SELECT },
    );
    const f = filas[0];
    if (f === undefined) return null;
    return {
      ordenId: f.orden_id,
      sucursalId: f.sucursal_id,
      nombre: f.nombre,
      telefono: f.telefono,
      direccion: f.direccion,
      referencia: f.referencia,
      distrito: f.distrito,
      formaPago: f.forma_pago,
      pagaCon: f.paga_con,
      ruc: f.ruc === null ? null : f.ruc.trim(),
      nota: f.nota,
      modoCostoEnvio: f.modo_costo_envio,
      costoEnvio: f.costo_envio,
      tiempoEstimadoMinutos: f.tiempo_estimado_minutos,
      clienteId: f.cliente_id,
      consentimiento:
        f.consentimiento && f.consentimiento_version !== null && f.consentimiento_en !== null
          ? { version: f.consentimiento_version, en: new Date(f.consentimiento_en) }
          : null,
      creadoPorUsuarioId: f.creado_por_usuario_id,
    };
  }

  /** El nombre, el teléfono y el distrito de la entrega de cada orden, en una sola consulta (la bandeja). */
  async contactos(
    ordenIds: readonly string[],
  ): Promise<Map<string, { nombre: string; telefono: string; distrito: string | null }>> {
    const filas = await this.conexion.query<{
      orden_id: string;
      nombre: string;
      telefono: string;
      distrito: string | null;
    }>(
      'SELECT orden_id, nombre, telefono, distrito FROM entrega WHERE orden_id = ANY($1::uuid[])',
      { bind: [[...new Set(ordenIds)]], type: QueryTypes.SELECT },
    );
    return new Map(
      filas.map((f): [string, { nombre: string; telefono: string; distrito: string | null }] => [
        f.orden_id,
        { nombre: f.nombre, telefono: f.telefono, distrito: f.distrito },
      ]),
    );
  }

  /** Al confirmar: queda el costo de envío (el que fijó el cajero con el envío "a coordinar") y el tiempo estimado. */
  async alConfirmar(
    ordenId: string,
    datos: { costoEnvio: string; tiempoEstimadoMinutos: number | null; en: Date },
  ): Promise<void> {
    await this.conexion.query(
      `UPDATE entrega SET costo_envio = $2, tiempo_estimado_minutos = $3, actualizado_en = $4
        WHERE orden_id = $1`,
      {
        bind: [ordenId, datos.costoEnvio, datos.tiempoEstimadoMinutos, datos.en],
        type: QueryTypes.UPDATE,
      },
    );
  }

  /** Al agregar el costo de envío después (criterio 60): la entrega queda con el costo que se agregó a la cuenta. */
  async fijarCostoEnvio(ordenId: string, costoEnvio: string, en: Date): Promise<void> {
    await this.conexion.query(
      'UPDATE entrega SET costo_envio = $2, actualizado_en = $3 WHERE orden_id = $1',
      { bind: [ordenId, costoEnvio, en], type: QueryTypes.UPDATE },
    );
  }
}
