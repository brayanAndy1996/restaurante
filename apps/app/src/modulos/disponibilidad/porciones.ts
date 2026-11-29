import {
  operacionStockRespuestaSchema,
  porcionesRespuestaSchema,
  type CargaEntrada,
  type OperacionStockRespuesta,
  type PorcionesRespuesta,
} from '@restaurante/contratos';
import { api } from '../../lib/api';
import type { ExtraDeEscritura } from '../../lib/envios';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';

/**
 * Porciones del día de Cocina (historia 007, criterios 30 a 34 y 52): la lista de lo que hay, lo cargado y lo vendido
 * hoy, y la carga de varios productos a la vez. El saldo y el cierre del día los decide la API; aquí solo se pide y se
 * muestra, y la única suma que se hace es la de "quedarán" de la hoja, que la API vuelve a calcular al guardar.
 */

/** Cuelga de `['inventario']`: lo invalida `inventario.stock` y se renueva con cada carga, venta, ajuste o cierre. */
export const clavePorciones = (sucursalId: string) =>
  [...CLAVES_TIEMPO_REAL.inventario, 'porciones', sucursalId] as const;

/** `GET /inventario/porciones` (criterio 30): los productos por porciones de la sucursal activa. */
export const consultarPorciones = (senal?: AbortSignal): Promise<PorcionesRespuesta> =>
  api.get('/inventario/porciones', {
    esquema: porcionesRespuestaSchema,
    ...(senal ? { senal } : {}),
  });

/** `POST /inventario/cargas` (criterio 31): el `id` lo genera la PWA y se conserva en los reintentos. */
export const cargarPorciones = (
  entrada: CargaEntrada,
  extra?: ExtraDeEscritura,
): Promise<OperacionStockRespuesta> =>
  api.post('/inventario/cargas', entrada, { esquema: operacionStockRespuestaSchema, ...extra });

/** La carga más grande de un producto en una operación (criterio 31). */
export const MAXIMO_POR_CARGA = 9999;

/** "Se mermea al cierre" o "Pasa a mañana": qué pasa con lo que sobra al terminar el día. */
export const textoDeDestino = (destino: 'MERMA' | 'DIA_SIGUIENTE'): string =>
  destino === 'MERMA' ? 'Se mermea al cierre' : 'Pasa a mañana';

/** Escribe un dígito en la cantidad de la carga: hasta 9999, sin ceros a la izquierda. */
export function conDigito(actual: string, digito: string): string {
  const nuevo = actual === '0' ? digito : actual + digito;
  return Number(nuevo) > MAXIMO_POR_CARGA ? actual : nuevo;
}

/** Quita el último dígito. */
export const sinUltimoDigito = (actual: string): string => actual.slice(0, -1);
