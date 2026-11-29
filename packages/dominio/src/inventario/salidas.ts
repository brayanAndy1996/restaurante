import type { ParteDeStock } from '../salon';

/**
 * Evaluación de salidas y entradas de stock (criterios 6 a 8 de 007; ruta crítica P1). Firmas públicas de la
 * fase A: la implementación llega en la fase C. Una entrada mal formada lanza `RangeError`; una regla de negocio
 * incumplida se devuelve como resultado.
 */

/** Saldo vigente por `productoId`: un `Map` (como el que devuelve `disponibles`) o un objeto plano. */
export type SaldosPorProducto = ReadonlyMap<string, number> | Readonly<Record<string, number>>;

export interface EvaluarSalidaEntrada {
  /** Sin productos repetidos; `cantidad` de 1 a `LIMITE_SALDO`. */
  partes: readonly ParteDeStock[];
  /** El saldo vigente de cada producto de las partes; uno sin saldo es `RangeError`. */
  saldos: SaldosPorProducto;
  bloquearUnidades: boolean;
}

export interface ResultadoDeParte {
  productoId: string;
  saldoAntes: number;
  saldoDespues: number;
  /** Es `PORCIONES` y `saldoDespues` es 0. */
  seAgota: boolean;
}

export interface FaltanteDeStock {
  productoId: string;
  nombre: string;
  /** El saldo si es positivo y 0 si no. */
  disponible: number;
  pedido: number;
}

export type ResultadoDeSalida =
  | { ok: true; resultado: ResultadoDeParte[] }
  | { ok: false; codigo: 'STOCK_INSUFICIENTE'; faltantes: FaltanteDeStock[] }
  | { ok: false; codigo: 'CANTIDAD_FUERA_DE_RANGO'; productoIds: string[] };

export type ResultadoDeEntrada =
  | { ok: true; saldoDespues: number }
  | { ok: false; codigo: 'CANTIDAD_FUERA_DE_RANGO' };

/** Qué le pasa al stock con un envío: lo que queda de cada parte o por qué se rechaza (criterio 6). */
export function evaluarSalida(entrada: EvaluarSalidaEntrada): ResultadoDeSalida {
  void entrada;
  throw new Error('No implementado');
}

/** Cargas, devoluciones, ajustes e ingresos: el saldo después o fuera de rango (criterio 7). */
export function evaluarEntrada(saldo: number, cantidad: number): ResultadoDeEntrada {
  void saldo;
  void cantidad;
  throw new Error('No implementado');
}

/** `contada` − `saldoVigente`; `contada` de 0 a `LIMITE_SALDO`, entera (criterio 7). */
export function diferenciaDeConteo(saldoVigente: number, contada: number): number {
  void saldoVigente;
  void contada;
  throw new Error('No implementado');
}
