/**
 * Catálogos y límites del inventario (historia 007). Son datos puros: los comparten la API (validación y base
 * de datos), los contratos (esquemas zod) y la PWA (etiquetas). Los de la entrega 7b (compras) se agregan aquí.
 */

/** Tipos de movimiento del kardex (glosario de `spec.md`). `INGRESO` y `ANULACION_INGRESO` son de la entrega 7b. */
export const TIPOS_MOVIMIENTO = [
  'VENTA',
  'DEVOLUCION',
  'CARGA',
  'AJUSTE',
  'MERMA',
  'INGRESO',
  'ANULACION_INGRESO',
] as const;
export type TipoMovimiento = (typeof TIPOS_MOVIMIENTO)[number];

/** La operación que causó un movimiento. */
export const ORIGENES_MOVIMIENTO = [
  'ENVIO',
  'ANULACION',
  'CARGA',
  'AJUSTE',
  'MERMA',
  'CIERRE_DIA',
  'INGRESO',
  'ANULACION_INGRESO',
] as const;
export type OrigenMovimiento = (typeof ORIGENES_MOVIMIENTO)[number];

/** Qué pasa con las porciones que sobran al cambiar el día operativo (RF-73). */
export const DESTINOS_SOBRANTES = ['MERMA', 'DIA_SIGUIENTE'] as const;
export type DestinoSobrantes = (typeof DESTINOS_SOBRANTES)[number];

/** Operaciones de stock que guarda `operacion_stock` y que el cliente envía con su propio `id` (7a). */
export const TIPOS_OPERACION_STOCK = ['CARGA', 'AJUSTE', 'MERMA'] as const;
export type TipoOperacionStock = (typeof TIPOS_OPERACION_STOCK)[number];

/**
 * Tipos de documento de un ingreso de mercadería (entrega 7b, criterio 72). Con `SIN_DOCUMENTO` no hay número; con
 * los demás es obligatorio.
 */
export const TIPOS_DOCUMENTO_INGRESO = [
  'FACTURA',
  'BOLETA',
  'GUIA_REMISION',
  'NOTA_VENTA',
  'SIN_DOCUMENTO',
] as const;
export type TipoDocumentoIngreso = (typeof TIPOS_DOCUMENTO_INGRESO)[number];

/** Mayor saldo (en valor absoluto) y mayor cantidad de un movimiento (criterio 6 de 007). */
export const LIMITE_SALDO = 9999999;

/** Autor de los movimientos que registra el cierre del día de las porciones (criterio 35 de 007). */
export const ACTOR_CIERRE = 'sistema:cierre-porciones';
