import type { DestinoStock, ParteDeStock } from '@restaurante/dominio';

/**
 * Punto de enganche del inventario (historia 004, decisión 2; criterios 72 y 73). El envío y las anulaciones
 * llaman a este puerto **dentro de su transacción**, con las partes de stock ya calculadas por
 * `packages/dominio`; si lanza un `ErrorAplicacion` (por ejemplo 422 `STOCK_INSUFICIENTE` en la sección 6), la
 * respuesta es ese error y nada queda guardado ni publicado. La sección 6 lo reemplaza sin tocar el envío.
 */

/** Token de Nest del puerto de inventario. */
export const INVENTARIO = Symbol('INVENTARIO');

export interface AlEnviarEntrada {
  sucursalId: string;
  envioId: string;
  /** La suma de `partesDeStockDeEnvio` de las líneas del envío. */
  partes: readonly ParteDeStock[];
}

export interface AlAnularEntrada {
  sucursalId: string;
  /** El id de la anulación del ítem; al anular una orden, el id de la orden. */
  anulacionId: string;
  /** Las partes por la cantidad anulada (`partesDeStock`). */
  partes: readonly ParteDeStock[];
  destino: DestinoStock;
}

/**
 * Una anulación con las partes agrupadas por el envío que las vendió (historia 007, ronda 1 de ataque): el inventario solo
 * devuelve lo que ese envío descontó.
 */
export interface AlAnularDeEnviosEntrada extends AlAnularEntrada {
  porEnvio: readonly PartesDeUnEnvio[];
}

/** Las partes de stock que una anulación toma de un mismo envío. */
export interface PartesDeUnEnvio {
  envioId: string;
  partes: readonly ParteDeStock[];
}

export interface DisponiblesEntrada {
  sucursalId: string;
  productoIds: readonly string[];
}

export interface InventarioPuerto {
  /** Llamado una vez por envío, nunca en una réplica. */
  alEnviar(entrada: AlEnviarEntrada): Promise<void>;
  /** Llamado una vez por anulación de ítem o de orden. */
  alAnular(entrada: AlAnularEntrada): Promise<void>;
  /**
   * Opcional: si el puerto lo tiene, las anulaciones lo llaman en lugar de `alAnular`, con las partes agrupadas por envío
   * (el puerto real descuenta de la devolución lo que el envío de origen nunca descontó). Los puertos de prueba de 004
   * solo tienen `alAnular` y reciben la misma entrada de siempre.
   */
  alAnularDeEnvios?(entrada: AlAnularDeEnviosEntrada): Promise<void>;
  /** Producto a cantidad disponible; vacío si no hay datos. */
  disponibles(entrada: DisponiblesEntrada): Promise<ReadonlyMap<string, number>>;
}

/**
 * Anula en el inventario por la vía que el puerto tenga: `alAnularDeEnvios` (con el envío de origen de cada parte) o, si
 * el puerto es uno de prueba, el `alAnular` de siempre con la misma entrada.
 */
export function anularEnInventario(
  puerto: InventarioPuerto,
  entrada: AlAnularEntrada,
  porEnvio: readonly PartesDeUnEnvio[],
): Promise<void> {
  return puerto.alAnularDeEnvios === undefined
    ? puerto.alAnular(entrada)
    : puerto.alAnularDeEnvios({ ...entrada, porEnvio });
}

/** Puerto por defecto hasta la sección 6: no hace nada y no tiene datos de stock. */
export class InventarioNulo implements InventarioPuerto {
  async alEnviar(entrada: AlEnviarEntrada): Promise<void> {
    void entrada;
  }

  async alAnular(entrada: AlAnularEntrada): Promise<void> {
    void entrada;
  }

  async disponibles(entrada: DisponiblesEntrada): Promise<ReadonlyMap<string, number>> {
    void entrada;
    return new Map();
  }
}
