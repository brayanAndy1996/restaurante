/**
 * Reglas puras de la exportación de comprobantes a Excel (historia 009, criterios 66, 67 y 69): el signo de las notas de
 * crédito y el resumen por tipo y por estado. Las sumas son con `decimal.js`, nunca con números de coma flotante, y cada
 * monto es el texto con 2 decimales que guardó la base. No conoce la hoja de cálculo: quien escribe el archivo convierte el
 * texto a número solo al escribir la celda.
 */

import Decimal from 'decimal.js';
import {
  ESTADOS_COMPROBANTE,
  TIPOS_DOCUMENTO_ELECTRONICO,
  type EstadoComprobante,
  type TipoDocumentoElectronico,
} from '../caja/catalogos';

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/** Las columnas de monto de la hoja "Comprobantes", en el orden del archivo (criterio 66). */
export const CAMPOS_DE_MONTO_DE_EXPORTACION = [
  'opGravadas',
  'opExoneradas',
  'opInafectas',
  'opGratuitas',
  'descuentos',
  'igv',
  'icbper',
  'total',
] as const;
export type CampoDeMontoDeExportacion = (typeof CAMPOS_DE_MONTO_DE_EXPORTACION)[number];

/** Los montos de un comprobante tal como se guardaron; `null` en las operaciones de un emisor Nuevo RUS. */
export type MontosDeExportacion = Record<CampoDeMontoDeExportacion, string | null>;

/** `true` para los dos tipos de nota de crédito, que van en negativo en el archivo (criterio 67). */
export function esNotaDeCredito(tipo: TipoDocumentoElectronico): boolean {
  return tipo === 'NOTA_CREDITO_BOLETA' || tipo === 'NOTA_CREDITO_FACTURA';
}

/** Texto con 2 decimales, sin "-0.00". */
function aTexto(valor: Decimal): string {
  return valor.isZero() ? '0.00' : valor.toFixed(2);
}

/**
 * El monto con el signo que lleva en el archivo: el guardado en una boleta o factura y su negativo en una nota de crédito
 * (un cero sigue siendo `"0.00"`, nunca `"-0.00"`). `null` queda `null`.
 */
export function montoDeExportacion(
  tipo: TipoDocumentoElectronico,
  monto: string | null,
): string | null {
  if (monto === null) return null;
  const valor = new D(monto);
  return aTexto(esNotaDeCredito(tipo) ? valor.neg() : valor);
}

/** Cantidad y suma de cada columna de monto de un grupo del resumen. */
export interface FilaDeResumenDeExportacion<C extends string> {
  clave: C;
  cantidad: number;
  sumas: Record<CampoDeMontoDeExportacion, string>;
}

interface Acumulado {
  cantidad: number;
  sumas: Record<CampoDeMontoDeExportacion, Decimal>;
}

const acumuladoVacio = (): Acumulado => ({
  cantidad: 0,
  sumas: Object.fromEntries(CAMPOS_DE_MONTO_DE_EXPORTACION.map((c) => [c, new D(0)])) as Record<
    CampoDeMontoDeExportacion,
    Decimal
  >,
});

/**
 * El resumen de la hoja "Resumen" (criterio 69): por tipo y por estado, la cantidad y la suma de cada columna de monto de
 * los comprobantes agregados, con los montos tal como van en la hoja "Comprobantes" (las notas, en negativo). Los `null`
 * (un emisor Nuevo RUS) suman 0. Acumula de a una fila, así que no necesita guardar los comprobantes.
 */
export class ResumenDeExportacion {
  private readonly tipos = new Map<TipoDocumentoElectronico, Acumulado>();
  private readonly estados = new Map<EstadoComprobante, Acumulado>();

  /** Agrega un comprobante con sus montos **guardados** (positivos): la nota se vuelve negativa aquí. */
  agregar(
    comprobante: { tipo: TipoDocumentoElectronico; estado: EstadoComprobante },
    montos: MontosDeExportacion,
  ): void {
    for (const [mapa, clave] of [
      [this.tipos, comprobante.tipo],
      [this.estados, comprobante.estado],
    ] as const) {
      const acumulado = (mapa as Map<string, Acumulado>).get(clave) ?? acumuladoVacio();
      acumulado.cantidad += 1;
      for (const campo of CAMPOS_DE_MONTO_DE_EXPORTACION) {
        const monto = montoDeExportacion(comprobante.tipo, montos[campo]);
        if (monto !== null) acumulado.sumas[campo] = acumulado.sumas[campo].plus(monto);
      }
      (mapa as Map<string, Acumulado>).set(clave, acumulado);
    }
  }

  /** Una fila por cada tipo de documento, en el orden del catálogo, también los que no tienen comprobantes (en cero). */
  porTipo(): FilaDeResumenDeExportacion<TipoDocumentoElectronico>[] {
    return TIPOS_DOCUMENTO_ELECTRONICO.map((tipo) => fila(tipo, this.tipos.get(tipo)));
  }

  /** Una fila por cada estado, en el orden del catálogo, también los que no tienen comprobantes (en cero). */
  porEstado(): FilaDeResumenDeExportacion<EstadoComprobante>[] {
    return ESTADOS_COMPROBANTE.map((estado) => fila(estado, this.estados.get(estado)));
  }
}

function fila<C extends string>(
  clave: C,
  acumulado: Acumulado | undefined,
): FilaDeResumenDeExportacion<C> {
  const a = acumulado ?? acumuladoVacio();
  return {
    clave,
    cantidad: a.cantidad,
    sumas: Object.fromEntries(
      CAMPOS_DE_MONTO_DE_EXPORTACION.map((campo) => [campo, aTexto(a.sumas[campo])]),
    ) as Record<CampoDeMontoDeExportacion, string>,
  };
}
