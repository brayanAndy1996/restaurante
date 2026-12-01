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

/**
 * Los datos de entrega de un pedido (historia 008): `entrega` es una tabla de `delivery` y este servicio es el único que
 * la toca (`plan.md` "Estructura"). Corre en la transacción de quien llama. Hasta el grupo C3 solo escribe y lee lo que
 * necesita la creación del pedido web y su estado público.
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
}
