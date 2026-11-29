import { Inject, Injectable } from '@nestjs/common';
import type { DestinoSobrantes, TipoControlStock } from '@restaurante/dominio';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';

/** Una estación de producción vista por otros módulos. */
export interface EstacionVisible {
  id: string;
  nombre: string;
}

/** El control de stock de un producto (historia 007): su tipo y el destino de sus sobrantes. */
export interface ControlDeStock {
  tipoControlStock: TipoControlStock;
  destinoSobrantes: DestinoSobrantes;
}

/** Un producto con control de stock (`UNIDADES` o `PORCIONES`) visto por el inventario (historia 007, criterios 30 y 46). */
export interface ProductoConControl extends ControlDeStock {
  productoId: string;
  nombre: string;
  familia: { id: string; nombre: string };
  activo: boolean;
}

/** Filtros de `productosConControl`. */
export interface FiltroProductosConControl {
  /** Solo los de ese tipo de control; sin él, `UNIDADES` y `PORCIONES`. */
  control?: Exclude<TipoControlStock, 'SIN_CONTROL'>;
  /** Filtra por nombre sin distinguir mayúsculas ni tildes. */
  buscar?: string;
  /** Además de los activos y disponibles en la sucursal, estos productos aunque estén inactivos (los que tienen saldo). */
  incluirIds?: readonly string[];
}

/**
 * Lecturas de las estaciones para otros módulos (historia 004): `carta` es dueño de `estacion` y nadie más la
 * consulta. Corren en la transacción de la empresa del contexto activo, así que la RLS limita todo a la propia
 * empresa.
 */
@Injectable()
export class CartaConsultaService {
  constructor(@Inject(CONEXION_API) private readonly conexion: Sequelize) {}

  /** Las estaciones activas de la empresa del contexto, por nombre y luego por id (el KDS sin filtro y 3b). */
  estaciones(transaccion?: Transaction): Promise<EstacionVisible[]> {
    return this.conexion.query<EstacionVisible>(
      'SELECT id, nombre FROM estacion WHERE activa ORDER BY nombre, id',
      { type: QueryTypes.SELECT, transaction: transaccion },
    );
  }

  /**
   * El nombre de cada estación pedida, activa o no (una comanda enviada sigue mostrando su estación aunque
   * se desactive después), en una sola consulta. Un id de otra empresa o inexistente no aparece.
   */
  async nombres(
    estacionIds: readonly string[],
    transaccion?: Transaction,
  ): Promise<Map<string, string>> {
    const ids = [...new Set(estacionIds.map((id) => id.toLowerCase()))];
    const filas = await this.conexion.query<EstacionVisible>(
      'SELECT id, nombre FROM estacion WHERE id = ANY($1::uuid[])',
      { bind: [ids], type: QueryTypes.SELECT, transaction: transaccion },
    );
    return new Map(filas.map((f) => [f.id, f.nombre]));
  }

  /**
   * El tipo de control y el destino de los sobrantes de cada producto pedido (historia 007, plan paso 4), en una sola
   * consulta. Un producto de otra empresa o inexistente no aparece. Fase A: sin implementar.
   */
  async controlDeStock(
    productoIds: readonly string[],
    transaccion?: Transaction,
  ): Promise<Map<string, ControlDeStock>> {
    void productoIds;
    void transaccion;
    throw new Error('No implementado');
  }

  /**
   * Los productos con control de la empresa que están activos y disponibles en la sucursal (más los de
   * `incluirIds`), por familia y nombre, con su familia y el destino de sus sobrantes (historia 007, criterios 30 y
   * 46), en una sola consulta. Fase A: sin implementar.
   */
  async productosConControl(
    sucursalId: string,
    filtro?: FiltroProductosConControl,
    transaccion?: Transaction,
  ): Promise<ProductoConControl[]> {
    void sucursalId;
    void filtro;
    void transaccion;
    throw new Error('No implementado');
  }
}
