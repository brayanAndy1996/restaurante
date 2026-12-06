/**
 * Stock mínimo y alertas (criterios 87 y 89 de 007, entrega 7b). Reglas puras. Un saldo o mínimo que no sea entero
 * lanza `RangeError`. Fase A: solo las firmas; el cuerpo llega en la fase C (T27).
 */

/** Cómo cambió el estado de "bajo mínimo" en una operación (criterio 89). */
export type CruceDeMinimo = 'ENTRA' | 'SALE';

/**
 * Criterio 87: un producto está bajo mínimo cuando su saldo vigente es menor que su mínimo; sin mínimo (`null`) nunca.
 * Con mínimo 12: saldo 12 no, saldo 11 sí.
 */
export function bajoMinimo(saldo: number, minimo: number | null): boolean {
  void saldo;
  void minimo;
  throw new Error('No implementado');
}

/**
 * Criterio 89: `'ENTRA'` si el producto pasa de no estar bajo mínimo a estarlo, `'SALE'` si pasa de estarlo a no
 * estarlo, y `null` si no cruza (mientras sigue bajo mínimo, las ventas siguientes no vuelven a avisar). `minimo` es
 * el mismo antes y después: un cambio de mínimo se evalúa comparando `bajoMinimo(saldo, minimoAntes)` con
 * `bajoMinimo(saldo, minimoNuevo)`.
 */
export function cruzaMinimo(
  saldoAntes: number,
  saldoDespues: number,
  minimo: number | null,
): CruceDeMinimo | null {
  void saldoAntes;
  void saldoDespues;
  void minimo;
  throw new Error('No implementado');
}
