import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import { MENSAJE_OPERACION_CONCURRENTE } from '../../nucleo/errores/filtro-global-errores';

/**
 * 404 con un mensaje fijo por entidad. Un id de otra empresa y uno inexistente dan exactamente el mismo cuerpo
 * (criterio 61 de 007): el mensaje nunca lleva el id.
 */
export const noEncontrado = (que: string): ErrorAplicacion =>
  new ErrorAplicacion(404, 'NO_ENCONTRADO', `${que} no existe`);

/** Lo que no alcanza de un envío o de una merma, en el cuerpo de `STOCK_INSUFICIENTE` (criterios 6 y 12). */
export interface FaltanteDeStock {
  productoId: string;
  nombre: string;
  disponible: number;
  pedido: number;
}

/**
 * 422 `STOCK_INSUFICIENTE` (criterio 12): el mensaje nombra lo que falta y lo que queda ("No alcanza: Hamburguesa
 * clásica (quedan 2)") y `faltantes` lo trae en el orden recibido (el de `evaluarSalida`: por nombre y producto).
 */
export const stockInsuficiente = (faltantes: readonly FaltanteDeStock[]): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'STOCK_INSUFICIENTE',
    `No alcanza: ${faltantes.map((f) => `${f.nombre} (quedan ${f.disponible})`).join(', ')}`,
    undefined,
    undefined,
    { faltantes: faltantes.map((f) => ({ ...f })) },
  );

/** 422 `CANTIDAD_FUERA_DE_RANGO` (criterio 29): un saldo quedaría fuera de ±9 999 999. */
export const cantidadFueraDeRango = (): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'CANTIDAD_FUERA_DE_RANGO',
    'La cantidad deja un saldo fuera del rango permitido (±9 999 999)',
  );

/**
 * 409 `CONFLICTO` cuando la base rechaza un movimiento por unicidad (el índice de la operación única del kardex o
 * el del cierre del día): otra transacción ya registró lo mismo. Mismo mensaje que la traducción de un abrazo mortal
 * (`MENSAJE_OPERACION_CONCURRENTE`), así el cliente repite y recibe el envío ya guardado.
 */
export const movimientoConcurrente = (): ErrorAplicacion =>
  new ErrorAplicacion(409, 'CONFLICTO', MENSAJE_OPERACION_CONCURRENTE);
