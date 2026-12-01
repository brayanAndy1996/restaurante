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

// ---------------------------------------------------------------------------------------------------
// Crear un pedido web (criterios 16 a 30)
// ---------------------------------------------------------------------------------------------------

/** 400 `DATOS_INVALIDOS` de `cliente.telefono`: el pedido web exige un celular (criterio 18). */
export const celularInvalido = (): ErrorAplicacion =>
  new ErrorAplicacion(400, 'DATOS_INVALIDOS', 'Los datos enviados no son válidos', [
    { campo: 'cliente.telefono', mensaje: 'Escribe un celular de 9 dígitos' },
  ]);

/** 409 `PEDIDOS_NO_DISPONIBLES` (criterio 20): la sucursal no está recibiendo pedidos por la web. */
export const pedidosNoDisponibles = (): ErrorAplicacion =>
  new ErrorAplicacion(
    409,
    'PEDIDOS_NO_DISPONIBLES',
    'Este local no está recibiendo pedidos por la web',
  );

/** 409 `FUERA_DE_HORARIO` (criterio 20): el local está cerrado. */
export const fueraDeHorario = (): ErrorAplicacion =>
  new ErrorAplicacion(
    409,
    'FUERA_DE_HORARIO',
    'El local está cerrado. Vuelve a pedir en nuestro horario',
  );

/** 422 `CONSENTIMIENTO_REQUERIDO` (criterio 18, RF-43): sin el consentimiento no se guarda nada. */
export const consentimientoRequerido = (): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'CONSENTIMIENTO_REQUERIDO',
    'Acepta el tratamiento de tus datos personales para enviar el pedido',
    [{ campo: 'consentimiento', mensaje: 'Debes aceptar el tratamiento de tus datos personales' }],
  );

/** 422 `MODALIDAD_NO_DISPONIBLE` (criterio 18): la sucursal no tiene recojo o envío disponible. */
export const modalidadNoDisponible = (): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'MODALIDAD_NO_DISPONIBLE',
    'Este local no tiene disponible esa forma de entrega',
    [{ campo: 'tipo', mensaje: 'Elige otra forma de entrega' }],
  );

/** 409 `PEDIDO_PENDIENTE` (criterio 26): el mismo celular ya tiene un pedido pendiente en la sucursal. */
export const pedidoPendiente = (): ErrorAplicacion =>
  new ErrorAplicacion(
    409,
    'PEDIDO_PENDIENTE',
    'Ya recibimos un pedido con este celular. Escríbenos por WhatsApp si quieres cambiarlo',
  );

/** 429 `DEMASIADOS_PEDIDOS` (criterios 27 y 28): lleva `reintentarEnSegundos` y el filtro pone `Retry-After`. */
export const demasiadosPedidos = (
  reintentarEnSegundos: number,
  mensaje = 'Enviaste muchos pedidos seguidos. Espera un momento o escríbenos por WhatsApp',
): ErrorAplicacion =>
  new ErrorAplicacion(429, 'DEMASIADOS_PEDIDOS', mensaje, undefined, reintentarEnSegundos);

/** 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA` (criterio 25): el mismo `id` con otra entrada o con otra sucursal. */
export const idReutilizado = (): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'CLAVE_IDEMPOTENCIA_REUTILIZADA',
    'Ese pedido ya se envió con otro contenido. Vuelve a armarlo',
  );

/** 409 `CONFLICTO` por dos escrituras que chocaron (criterio 25: repetida, responde 201). */
export const conflictoDeCreacion = (): ErrorAplicacion =>
  new ErrorAplicacion(
    409,
    'CONFLICTO',
    'Otra operación se estaba aplicando a los mismos datos. Intenta de nuevo',
  );

/** 422 de las líneas rechazadas por la carta: el código de la primera y una entrada de `campos` por línea (criterio 17). */
export const lineasRechazadas = (
  primera: { codigo: ErrorAplicacion['codigo']; mensaje: string },
  campos: CampoError[],
): ErrorAplicacion => new ErrorAplicacion(422, primera.codigo, primera.mensaje, campos);

/** 422 `MONTO_FUERA_DE_RANGO` (criterio 19): `lineas.<i>` por línea que pasa del tope, o `lineas` por el total. */
export const montoFueraDeRango = (campos: CampoError[]): ErrorAplicacion =>
  new ErrorAplicacion(422, 'MONTO_FUERA_DE_RANGO', 'El monto supera el máximo permitido', campos);

/** 422 `DISTRITO_SIN_COBERTURA` (criterio 19). */
export const distritoSinCobertura = (): ErrorAplicacion =>
  new ErrorAplicacion(422, 'DISTRITO_SIN_COBERTURA', 'No llegamos a ese distrito', [
    { campo: 'entrega.distrito', mensaje: 'No llegamos a ese distrito' },
  ]);

/** 422 `PEDIDO_MINIMO` (criterio 19): lleva `faltante`, lo que falta para llegar al mínimo. */
export const pedidoMinimo = (minimo: string, faltante: string): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'PEDIDO_MINIMO',
    `El pedido mínimo para delivery es S/ ${minimo}. Te faltan S/ ${faltante}`,
    undefined,
    undefined,
    { faltante },
  );

/** 422 `PAGA_CON_INSUFICIENTE` (criterio 19): `pago.pagaCon` es menor que lo que se paga. */
export const pagaConInsuficiente = (): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'PAGA_CON_INSUFICIENTE',
    'El monto con el que pagas no alcanza para el total',
    [{ campo: 'pago.pagaCon', mensaje: 'Debe ser por lo menos el total del pedido' }],
  );
