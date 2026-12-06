/**
 * Costo promedio de las compras (criterios 66 a 70 de 007, entrega 7b). Reglas puras con `decimal.js` (una copia
 * propia de `Decimal`, `precision: 40`, `ROUND_HALF_UP`). Los costos viajan como texto decimal: de entrada
 * `^\d{1,8}(\.\d{1,2})?$` (totales), los unitarios y promedios salen con 6 decimales y los totales con 2. Una entrada
 * mal formada lanza `RangeError`. Fase A: solo las firmas; el cuerpo llega en la fase C (T27).
 */

/** Saldo y costo promedio de un producto en la sucursal; `costoPromedio` es `null` si nunca hubo un ingreso. */
export interface EstadoDeCosto {
  /** Entero de ±`LIMITE_SALDO`; puede ser negativo (se vendió sin stock). */
  saldo: number;
  /** Texto decimal con 6 decimales, o `null`. */
  costoPromedio: string | null;
}

/** Lo que entra (o se anula) en una línea de ingreso. */
export interface LineaDeCosto {
  /** Entero de 1 a 99999. */
  cantidad: number;
  /** Lo que se pagó por la línea: texto decimal con hasta 2 decimales (criterio 73). */
  costoTotal: string;
}

/** Costo de un movimiento que sale: los dos `null` si no hay promedio (criterio 68). */
export interface CostoDeSalida {
  /** El promedio vigente, con 6 decimales. */
  costoUnitario: string | null;
  /** `cantidad` × promedio, con 2 decimales. */
  costoTotal: string | null;
}

/** Criterio 66: `costoTotal / cantidad` con 6 decimales. `("36.00", 12)` → `"3.000000"`. */
export function costoUnitarioDeLinea(costoTotal: string, cantidad: number): string {
  void costoTotal;
  void cantidad;
  throw new Error('No implementado');
}

/**
 * Criterio 67: promedio móvil tras un ingreso. Con `saldo` ≤ 0 o sin promedio, el promedio nuevo es el costo
 * unitario del ingreso; si no, (`saldo` × `costoPromedio` + `costoTotal`) / (`saldo` + `cantidad`) con 6 decimales.
 */
export function promedioTrasIngreso(estado: EstadoDeCosto, ingreso: LineaDeCosto): string {
  void estado;
  void ingreso;
  throw new Error('No implementado');
}

/**
 * Criterio 68: costo de una salida al promedio vigente. `(5, "2.772727")` → `{ "2.772727", "13.86" }`; sin promedio,
 * los dos `null`. `cantidad` es positiva (el valor absoluto de lo que sale).
 */
export function costoDeSalida(cantidad: number, costoPromedio: string | null): CostoDeSalida {
  void cantidad;
  void costoPromedio;
  throw new Error('No implementado');
}

/**
 * Criterio 69: promedio tras anular un ingreso. Si `saldo` − `cantidad` > 0, (`saldo` × `costoPromedio` −
 * `costoTotal`) / (`saldo` − `cantidad`) con 6 decimales y 0 si queda negativo; si no, el promedio no cambia (puede
 * ser `null` si no había).
 */
export function promedioTrasAnularIngreso(
  estado: EstadoDeCosto,
  ingreso: LineaDeCosto,
): string | null {
  void estado;
  void ingreso;
  throw new Error('No implementado');
}

/**
 * Criterio 70: `saldo` × promedio con 2 decimales si `saldo` > 0 y hay promedio; `"0.00"` si `saldo` ≤ 0; `null` sin
 * promedio.
 */
export function valorizado(saldo: number, costoPromedio: string | null): string | null {
  void saldo;
  void costoPromedio;
  throw new Error('No implementado');
}
