import { Inject, Injectable } from '@nestjs/common';
import type { DestinoSobrantes, TipoControlStock } from '@restaurante/dominio';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';

/** Nombre y familia vigentes de un producto para el reporte de ventas (historia 009, criterio 26). */
export interface ProductoParaReporte {
  id: string;
  nombre: string;
  /** `null` si el producto ya no tiene familia. */
  familia: { id: string; nombre: string } | null;
}

/** Una estación de producción vista por otros módulos. */
export interface EstacionVisible {
  id: string;
  nombre: string;
}

/**
 * Lo que inventario lee de un producto (historia 007): su tipo de control, el destino de sus sobrantes, su nombre, si
 * está activo y su familia. Inventario no consulta las tablas de la carta.
 */
export interface ControlDeStock {
  tipoControlStock: TipoControlStock;
  destinoSobrantes: DestinoSobrantes;
  nombre: string;
  activo: boolean;
  familia: { id: string; nombre: string };
}

/** Un producto con control de stock (`UNIDADES` o `PORCIONES`) visto por el inventario (historia 007, criterios 30 y 46). */
export interface ProductoConControl extends ControlDeStock {
  productoId: string;
}

/** Filtros de `productosConControl`. */
export interface FiltroProductosConControl {
  /** Solo los de ese tipo de control; sin él, `UNIDADES` y `PORCIONES`. */
  control?: Exclude<TipoControlStock, 'SIN_CONTROL'>;
  /** Filtra por nombre sin distinguir mayúsculas ni tildes. */
  buscar?: string;
  /**
   * Además de los activos y disponibles en la sucursal, estos productos aunque estén inactivos o, si no se pide un
   * `control`, aunque hoy sean `SIN_CONTROL` (los que conservan saldo: historia 007, ronda 1, falla 6).
   */
  incluirIds?: readonly string[];
  /**
   * `CARTA` (por defecto): familias y productos en el orden de la carta (criterio 30). `NOMBRE`: las familias en el
   * orden de la carta y dentro de cada una por nombre (criterio 46).
   */
  orden?: 'CARTA' | 'NOMBRE';
}

interface FilaControl {
  id: string;
  nombre: string;
  tipo_control_stock: TipoControlStock;
  destino_sobrantes: DestinoSobrantes;
  activo: boolean;
  familia_id: string;
  familia_nombre: string;
}

const COLUMNAS_CONTROL = `p.id, p.nombre, p.tipo_control_stock, p.destino_sobrantes, p.activo, p.familia_id,
            f.nombre AS familia_nombre`;

const aControl = (f: FilaControl): ControlDeStock => ({
  tipoControlStock: f.tipo_control_stock,
  destinoSobrantes: f.destino_sobrantes,
  nombre: f.nombre,
  activo: f.activo,
  familia: { id: f.familia_id, nombre: f.familia_nombre },
});

/**
 * Texto sin diacríticos y en minúsculas: descompone en NFD, quita las marcas combinantes (`U+0300`-`U+036F`) y pasa a
 * minúsculas, en ese orden. Es el mismo algoritmo que aplica la consulta al nombre guardado
 * (`lower(regexp_replace(normalize(p.nombre, NFD), '[\u0300-\u036f]', '', 'g'))`), así que coinciden para cualquier
 * letra y también cuando el nombre se guardó en forma descompuesta, sin mantener una lista de caracteres.
 */
const normalizarBusqueda = (texto: string): string =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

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
   * El producto de envío de una sucursal (historia 008, criterio 2): `{ id, nombre }` si el producto es de la empresa del
   * contexto, está activo, es `SIMPLE`, no tiene estación y es `SIN_CONTROL`; si no (uno de otra empresa, inexistente, o
   * que dejó de servir porque lo desactivaron o le pusieron estación o control), `null`.
   */
  async productoDeEnvio(
    productoId: string,
    transaccion?: Transaction,
  ): Promise<{ id: string; nombre: string } | null> {
    const filas = await this.conexion.query<{ id: string; nombre: string }>(
      `SELECT id, nombre FROM producto
        WHERE id = $1 AND activo AND tipo = 'SIMPLE' AND estacion_id IS NULL
          AND tipo_control_stock = 'SIN_CONTROL'`,
      { bind: [productoId], type: QueryTypes.SELECT, transaction: transaccion },
    );
    return filas[0] ?? null;
  }

  /** `true` si el producto puede ser el producto de envío de una sucursal (ver `productoDeEnvio`). */
  async esProductoDeEnvioValido(productoId: string, transaccion?: Transaction): Promise<boolean> {
    return (await this.productoDeEnvio(productoId, transaccion)) !== null;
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
   * El tipo de control, el destino de los sobrantes, el nombre, si está activo y la familia de cada producto pedido
   * (historia 007, plan paso 4), en una sola consulta. Un producto de otra empresa o inexistente no aparece.
   */
  async controlDeStock(
    productoIds: readonly string[],
    transaccion?: Transaction,
  ): Promise<Map<string, ControlDeStock>> {
    const ids = [...new Set(productoIds.map((id) => id.toLowerCase()))];
    if (ids.length === 0) return new Map();
    const filas = await this.conexion.query<FilaControl>(
      `SELECT ${COLUMNAS_CONTROL}
         FROM producto p JOIN familia f ON f.id = p.familia_id
        WHERE p.id = ANY($1::uuid[])`,
      { bind: [ids], type: QueryTypes.SELECT, transaction: transaccion },
    );
    return new Map(filas.map((f) => [f.id, aControl(f)]));
  }

  /**
   * Lo mismo que `controlDeStock`, pero antes toma el candado `FOR KEY SHARE` de los productos, en una sola pasada
   * ordenada por id (historia 007, ronda 2 de ataque, falla 1). Es el mismo candado y el mismo orden ascendente que
   * toman el envío y la anulación (`bloquearProductosDeLineas`) y con el que los `PATCH` de la carta bloquean sus
   * productos (`bloquearEnOrden`, `FOR UPDATE`): el `PATCH` y quien opera sobre el stock se turnan, y el tipo de control
   * que se lee después del candado es el que seguirá vigente hasta que la transacción termine. Hay que llamarlo antes
   * de tomar cualquier fila de `stock_sucursal` (orden de los cerrojos: producto, stock, producto). Los ids que no
   * existen o son de otra empresa no se bloquean ni aparecen.
   */
  async bloquearYLeerControlDeStock(
    productoIds: readonly string[],
    transaccion?: Transaction,
  ): Promise<Map<string, ControlDeStock>> {
    const ids = [...new Set(productoIds.map((id) => id.toLowerCase()))].sort();
    if (ids.length === 0) return new Map();
    await this.conexion.query(
      'SELECT id FROM producto WHERE id = ANY($1::uuid[]) ORDER BY id FOR KEY SHARE',
      { bind: [ids], type: QueryTypes.SELECT, transaction: transaccion },
    );
    return this.controlDeStock(ids, transaccion);
  }

  /**
   * Los productos con control de la empresa que están activos y disponibles en la sucursal (más los de
   * `incluirIds`), por familia y nombre, con su familia y el destino de sus sobrantes (historia 007, criterios 30 y
   * 46), en una sola consulta.
   */
  async productosConControl(
    sucursalId: string,
    filtro: FiltroProductosConControl = {},
    transaccion?: Transaction,
  ): Promise<ProductoConControl[]> {
    const incluir = [...new Set((filtro.incluirIds ?? []).map((id) => id.toLowerCase()))];
    const buscar = filtro.buscar === undefined ? '' : normalizarBusqueda(filtro.buscar.trim());
    const orden =
      filtro.orden === 'NOMBRE'
        ? 'f.orden, f.id, lower(p.nombre), p.id'
        : 'f.orden, f.id, p.orden, p.id';
    const filas = await this.conexion.query<FilaControl>(
      `SELECT ${COLUMNAS_CONTROL}
         FROM producto p
         JOIN familia f ON f.id = p.familia_id
         LEFT JOIN producto_sucursal ps ON ps.producto_id = p.id AND ps.sucursal_id = $1
        WHERE (p.tipo_control_stock = ANY($2::text[]) OR (p.id = ANY($3::uuid[]) AND NOT $5::boolean))
          AND ((p.activo AND coalesce(ps.disponible, true)) OR p.id = ANY($3::uuid[]))
          AND ($4 = '' OR strpos(
                lower(regexp_replace(normalize(p.nombre, NFD), '[\\u0300-\\u036f]', '', 'g')), $4) > 0)
        ORDER BY ${orden}`,
      {
        bind: [
          sucursalId.toLowerCase(),
          filtro.control === undefined ? ['UNIDADES', 'PORCIONES'] : [filtro.control],
          incluir,
          buscar,
          filtro.control !== undefined,
        ],
        type: QueryTypes.SELECT,
        transaction: transaccion,
      },
    );
    return filas.map((f) => ({ productoId: f.id, ...aControl(f) }));
  }

  /**
   * El nombre y la familia vigentes de cada producto pedido, también de los desactivados (historia 009, criterio 26). Un
   * producto de otra empresa o inexistente no aparece. Una sola consulta por lote de ids.
   */
  async productosParaReporte(productoIds: readonly string[]): Promise<ProductoParaReporte[]> {
    const ids = [...new Set(productoIds)];
    if (ids.length === 0) return [];
    const filas = await this.conexion.query<{
      id: string;
      nombre: string;
      familia_id: string | null;
      familia_nombre: string | null;
    }>(
      `SELECT p.id, p.nombre, f.id AS familia_id, f.nombre AS familia_nombre
         FROM producto p LEFT JOIN familia f ON f.id = p.familia_id AND f.empresa_id = p.empresa_id
        WHERE p.id = ANY($1::uuid[])`,
      { bind: [ids], type: QueryTypes.SELECT },
    );
    return filas.map((f) => ({
      id: f.id,
      nombre: f.nombre,
      familia:
        f.familia_id === null || f.familia_nombre === null
          ? null
          : { id: f.familia_id, nombre: f.familia_nombre },
    }));
  }
}
