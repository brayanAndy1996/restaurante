import type { CampoError } from '@restaurante/contratos';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';

/**
 * Errores del módulo de delivery (historia 008). Los mensajes son fijos por entidad: un id de otra empresa y uno
 * inexistente dan exactamente el mismo cuerpo, y el mensaje nunca lleva el id (criterio 84).
 */

/** 404 `NO_ENCONTRADO` con un mensaje fijo por entidad. */
export const noEncontrado = (que: string): ErrorAplicacion =>
  new ErrorAplicacion(404, 'NO_ENCONTRADO', `${que} no existe`);

/** 422 `REFERENCIA_INVALIDA` (criterio 2): el producto de envío no existe, es de otra empresa o no sirve para cobrar el envío. */
export const referenciaInvalida = (campos: CampoError[]): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'REFERENCIA_INVALIDA',
    'Una de las referencias no existe o no está activa',
    campos,
  );

/** 422 `DATOS_INVALIDOS` por una regla entre campos que el esquema no ve (criterio 2). */
export const datosInvalidos = (mensaje: string, campos: CampoError[]): ErrorAplicacion =>
  new ErrorAplicacion(422, 'DATOS_INVALIDOS', mensaje, campos);
