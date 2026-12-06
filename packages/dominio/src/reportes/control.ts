/**
 * Reporte de control (historia 009, criterios 33 a 36): los siete tipos de evento que salen de la auditoría y las
 * funciones puras que leen su `detalle`. La auditoría es inmutable y guarda el monto y los datos del momento del evento:
 * el reporte no recalcula nada. Las funciones de lectura son tolerantes con las filas viejas: si falta un campo del
 * `detalle` devuelven `null`.
 */

/** Los tipos de evento del reporte de control, en el orden de `totales` (criterio 36). */
export const TIPOS_EVENTO_CONTROL = [
  'ANULACION_ITEM',
  'ANULACION_ORDEN',
  'DESCUENTO',
  'DESCUENTO_QUITADO',
  'CORTESIA',
  'CORTESIA_QUITADA',
  'NOTA_CREDITO',
] as const;
export type TipoEventoControl = (typeof TIPOS_EVENTO_CONTROL)[number];

/** Las acciones de auditoría que cuentan como eventos de control, en el mismo orden que `TIPOS_EVENTO_CONTROL`. */
export const ACCIONES_DE_CONTROL = [
  'anular_item',
  'anular_orden',
  'aplicar_descuento',
  'quitar_descuento',
  'aplicar_cortesia',
  'quitar_cortesia',
  'emitir_nota_credito',
] as const;
export type AccionDeControl = (typeof ACCIONES_DE_CONTROL)[number];

const TIPO_POR_ACCION: Readonly<Record<AccionDeControl, TipoEventoControl>> = {
  anular_item: 'ANULACION_ITEM',
  anular_orden: 'ANULACION_ORDEN',
  aplicar_descuento: 'DESCUENTO',
  quitar_descuento: 'DESCUENTO_QUITADO',
  aplicar_cortesia: 'CORTESIA',
  quitar_cortesia: 'CORTESIA_QUITADA',
  emitir_nota_credito: 'NOTA_CREDITO',
};

const ACCION_POR_TIPO: Readonly<Record<TipoEventoControl, AccionDeControl>> = {
  ANULACION_ITEM: 'anular_item',
  ANULACION_ORDEN: 'anular_orden',
  DESCUENTO: 'aplicar_descuento',
  DESCUENTO_QUITADO: 'quitar_descuento',
  CORTESIA: 'aplicar_cortesia',
  CORTESIA_QUITADA: 'quitar_cortesia',
  NOTA_CREDITO: 'emitir_nota_credito',
};

/** `true` si la acción de auditoría es una de las siete de control. */
export function esAccionDeControl(accion: string): accion is AccionDeControl {
  return Object.prototype.hasOwnProperty.call(TIPO_POR_ACCION, accion);
}

/** El tipo de evento de una acción de auditoría, o `null` si la acción no es de control. */
export function tipoDeAccion(accion: string): TipoEventoControl | null {
  return esAccionDeControl(accion) ? TIPO_POR_ACCION[accion] : null;
}

/** La acción de auditoría de un tipo de evento. */
export function accionDeTipo(tipo: TipoEventoControl): AccionDeControl {
  return ACCION_POR_TIPO[tipo];
}

/** Las acciones de auditoría de unos tipos (sin repetir, en el orden de `TIPOS_EVENTO_CONTROL`). */
export function accionesDeTipos(tipos: readonly TipoEventoControl[]): AccionDeControl[] {
  const pedidos = new Set(tipos);
  return TIPOS_EVENTO_CONTROL.filter((tipo) => pedidos.has(tipo)).map(
    (tipo) => ACCION_POR_TIPO[tipo],
  );
}

/**
 * El monto del evento, tal como lo guardó la auditoría en el `detalle` (criterio 36): `totalAnulado` en las anulaciones,
 * `monto` en los descuentos, `valorReferencial` en las cortesías y `total` en las notas de crédito. Texto decimal con 2
 * decimales, o `null` si la acción no es de control o el `detalle` no trae el monto (filas viejas).
 */
export function montoDeDetalle(accion: string, detalle: unknown): string | null {
  void accion;
  void detalle;
  throw new Error('No implementado');
}

/**
 * La cantidad del evento (criterio 36): `cantidadAnulada` en la anulación de un ítem y `cantidad` en las cortesías;
 * `null` en los descuentos, la anulación de una orden y las notas de crédito, o si el `detalle` está incompleto.
 */
export function cantidadDeDetalle(accion: string, detalle: unknown): number | null {
  void accion;
  void detalle;
  throw new Error('No implementado');
}

/**
 * Lo que se muestra del evento (criterio 36): el nombre del producto; "Toda la cuenta" en un descuento por cuenta;
 * "Orden de Mesa 4" (con las mesas) o "Venta de mostrador" en la anulación de una orden; el número de la nota
 * (`BC01-00000003`) en una nota de crédito. `null` si el `detalle` está incompleto.
 */
export function descripcionDeDetalle(accion: string, detalle: unknown): string | null {
  void accion;
  void detalle;
  throw new Error('No implementado');
}
