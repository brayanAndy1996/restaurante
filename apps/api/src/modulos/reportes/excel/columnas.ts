import type { EstadoComprobante, TipoDocumentoElectronico } from '@restaurante/dominio';

/**
 * Hojas, columnas, encabezados y formatos del Excel para el contador (historia 009, criterios 66, 67 y 69). Lo que dice
 * cada etiqueta es lo que ve el contador; el orden de `COLUMNAS_DE_COMPROBANTES` es el del archivo.
 */

export const HOJA_COMPROBANTES = 'Comprobantes';
export const HOJA_RESUMEN = 'Resumen';

/** Formato de un monto (criterio 67). */
export const FORMATO_DE_MONTO = '#,##0.00';
/** Formato de una fecha (criterio 67): la celda es una fecha de Excel, no un texto. */
export const FORMATO_DE_FECHA = 'dd/mm/yyyy';
/** Formato de la fecha y hora de generación del resumen. */
export const FORMATO_DE_FECHA_Y_HORA = 'dd/mm/yyyy hh:mm';

export const TIPO_DE_ARCHIVO = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const ETIQUETA_DE_TIPO: Record<TipoDocumentoElectronico, string> = {
  BOLETA: 'Boleta',
  FACTURA: 'Factura',
  NOTA_CREDITO_BOLETA: 'Nota de crédito (boleta)',
  NOTA_CREDITO_FACTURA: 'Nota de crédito (factura)',
};

export const ETIQUETA_DE_ESTADO: Record<EstadoComprobante, string> = {
  POR_ENVIAR: 'Por enviar',
  ENVIADO: 'Enviado',
  ACEPTADO: 'Aceptado',
  RECHAZADO: 'Rechazado',
  ANULADO: 'Anulado',
};

/** Una columna de la hoja "Comprobantes". */
export interface ColumnaDeExcel {
  encabezado: string;
  ancho: number;
}

/** Las 21 columnas de la hoja "Comprobantes", en orden (criterio 66). */
export const COLUMNAS_DE_COMPROBANTES: readonly ColumnaDeExcel[] = [
  { encabezado: 'Fecha de emisión', ancho: 16 },
  { encabezado: 'Tipo', ancho: 26 },
  { encabezado: 'Serie', ancho: 8 },
  { encabezado: 'Número', ancho: 12 },
  { encabezado: 'Tipo de documento del cliente', ancho: 16 },
  { encabezado: 'Número de documento', ancho: 18 },
  { encabezado: 'Cliente', ancho: 36 },
  { encabezado: 'Moneda', ancho: 9 },
  { encabezado: 'Op. gravadas', ancho: 14 },
  { encabezado: 'Op. exoneradas', ancho: 14 },
  { encabezado: 'Op. inafectas', ancho: 14 },
  { encabezado: 'Op. gratuitas', ancho: 14 },
  { encabezado: 'Descuentos', ancho: 13 },
  { encabezado: 'IGV', ancho: 12 },
  { encabezado: 'ICBPER', ancho: 10 },
  { encabezado: 'Total', ancho: 14 },
  { encabezado: 'Estado ante SUNAT', ancho: 18 },
  { encabezado: 'Documento que modifica o reemplaza', ancho: 34 },
  { encabezado: 'Motivo', ancho: 32 },
  { encabezado: 'Sucursal', ancho: 26 },
  { encabezado: 'RUC del emisor', ancho: 15 },
];

/** Las columnas de monto de la hoja (de la novena a la decimosexta), con su formato. */
export const PRIMERA_COLUMNA_DE_MONTO = 9;

/** Cómo se escribe un nombre de sucursal en el nombre del archivo: minúsculas sin tildes, letras, números y guiones. */
export function nombreParaArchivo(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
