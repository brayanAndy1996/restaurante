/**
 * Stock mínimo y alertas (criterios 87 y 89 de 007, entrega 7b). Reglas puras. Un saldo o mínimo que no sea entero
 * lanza `RangeError`.
 */

/** Cómo cambió el estado de "bajo mínimo" en una operación (criterio 89). */
export type CruceDeMinimo = 'ENTRA' | 'SALE';

const esEntero = (valor: unknown): valor is number =>
  typeof valor === 'number' && Number.isInteger(valor);

function validarSaldo(saldo: unknown, nombre: string): asserts saldo is number {
  if (!esEntero(saldo)) throw new RangeError(`${nombre} debe ser un entero: ${String(saldo)}`);
}

function validarMinimo(minimo: unknown): asserts minimo is number | null {
  if (minimo !== null && !esEntero(minimo)) {
    throw new RangeError(`El mínimo debe ser un entero o null: ${String(minimo)}`);
  }
}

/**
 * Criterio 87: un producto está bajo mínimo cuando su saldo vigente es menor que su mínimo; sin mínimo (`null`) nunca.
 * Con mínimo 12: saldo 12 no, saldo 11 sí.
 */
export function bajoMinimo(saldo: number, minimo: number | null): boolean {
  validarSaldo(saldo, 'El saldo');
  validarMinimo(minimo);
  return minimo !== null && saldo < minimo;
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
  const antes = bajoMinimo(saldoAntes, minimo);
  const despues = bajoMinimo(saldoDespues, minimo);
  if (!antes && despues) return 'ENTRA';
  if (antes && !despues) return 'SALE';
  return null;
}
