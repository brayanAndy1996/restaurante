import { sumarMontosPorClave } from '@restaurante/dominio/reportes';

/**
 * Sumas de montos de los reportes: texto con 2 decimales, con `decimal.js` (por `sumarMontosPorClave` de dominio), nunca
 * con números de coma flotante. Los montos de entrada ya son los guardados; aquí solo se combinan.
 */

/** La suma de los montos, `"0.00"` si no hay ninguno. */
export function sumar(montos: Iterable<string>): string {
  const filas = [...montos].map((monto) => ({ clave: 'suma', monto }));
  return sumarMontosPorClave(filas).get('suma') ?? '0.00';
}

/** La suma de los montos de cada clave. */
export function sumarPorClave(
  filas: Iterable<{ clave: string; monto: string }>,
): Map<string, string> {
  return sumarMontosPorClave([...filas]);
}

/** Un monto en céntimos enteros, solo para ordenar (la aritmética de dinero no pasa por aquí). */
export function centimos(monto: string): bigint {
  const negativo = monto.startsWith('-');
  const [enteros = '0', decimales = ''] = monto.replace('-', '').split('.');
  const valor = BigInt(enteros) * 100n + BigInt(decimales.padEnd(2, '0').slice(0, 2));
  return negativo ? -valor : valor;
}
