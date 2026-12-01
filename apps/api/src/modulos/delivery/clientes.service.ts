import { Inject, Injectable } from '@nestjs/common';
import type { ClienteConsulta, ClienteRespuesta } from '@restaurante/contratos';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';

/**
 * Los clientes de la empresa (historia 008, criterios 40, 52 y 70 a 74; ruta crítica P1 en su aislamiento): búsqueda
 * exacta por teléfono, guardar al confirmar y olvidar. Dueño de `cliente` y `cliente_direccion`. **Firmas** de la fase A:
 * la lógica se implementa en el grupo C4 (T17); solo `conocidoDe` (la lectura del detalle del pedido, T13) ya existe.
 */
@Injectable()
export class ClientesService {
  constructor(@Inject(CONEXION_API) private readonly conexion: Sequelize) {}

  /**
   * El cliente guardado de la empresa con ese teléfono (E.164), para el detalle del pedido (criterio 34): su id, cuántos
   * pedidos suyos se confirmaron y cuándo fue el último. `null` si no hay ficha (sin consentimiento no se guarda).
   * Solo lee; la ficha se escribe al confirmar (T17).
   */
  async conocidoDe(
    telefono: string,
  ): Promise<{ id: string; pedidosConfirmados: number; ultimoPedidoEn: Date | null } | null> {
    const filas = await this.conexion.query<{
      id: string;
      pedidos: number;
      ultimo: Date | null;
    }>(
      `SELECT c.id, count(e.id)::int AS pedidos, max(e.creado_en) AS ultimo
         FROM cliente c LEFT JOIN entrega e ON e.cliente_id = c.id AND e.empresa_id = c.empresa_id
        WHERE c.telefono = $1
        GROUP BY c.id`,
      { bind: [telefono], type: QueryTypes.SELECT },
    );
    const f = filas[0];
    if (f === undefined) return null;
    return {
      id: f.id,
      pedidosConfirmados: f.pedidos,
      ultimoPedidoEn: f.ultimo === null ? null : new Date(f.ultimo),
    };
  }

  /** `GET /clientes?telefono=` (criterio 52): 404 si no hay; 400 si el teléfono no se puede normalizar. */
  buscar(consulta: ClienteConsulta): Promise<ClienteRespuesta> {
    void consulta;
    throw new Error('No implementado');
  }

  /** `DELETE /clientes/:id` (criterio 73): deja la fila `olvidar_cliente`. */
  olvidar(clienteId: string): Promise<void> {
    void clienteId;
    throw new Error('No implementado');
  }
}
