/**
 * Costo promedio de las compras (criterios 66 a 70 de 007, entrega 7b). Reglas puras con `decimal.js` (una copia
 * propia de `Decimal`, `precision: 40`, `ROUND_HALF_UP`). Los costos viajan como texto decimal: de entrada
 * `^\d{1,8}(\.\d{1,2})?$` (totales), los unitarios y promedios salen con 6 decimales (hasta 16 enteros: una anulación
 * puede dejar un promedio de más de 8) y los totales con 2. Una entrada
 * mal formada lanza `RangeError`; nunca se usa coma flotante.
 */
import Decimal from 'decimal.js';
import { LIMITE_SALDO } from './catalogos';

/**
 * Copia propia de `Decimal`: la configuración (precisión y redondeo) no depende de la que otro código haya fijado en
 * el `Decimal` global. Con totales de hasta 8 enteros y 2 decimales y cantidades de hasta 7 cifras, todo producto es
 * exacto en 40 dígitos; solo la división redondea (a 6 decimales).
 */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

const DECIMALES_UNITARIO = 6;
const DECIMALES_TOTAL = 2;

/** Mayor cantidad de una línea de ingreso (criterio 73). */
const CANTIDAD_MAXIMA_LINEA = 99999;
/** Mayor cantidad de una salida o entrada que no es compra: un conteo puede mover dos veces el límite del saldo. */
const CANTIDAD_MAXIMA_MOVIMIENTO = 2 * LIMITE_SALDO;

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

const FORMATO_TOTAL = /^\d{1,8}(\.\d{1,2})?$/;
/** Enteros que caben en un costo promedio guardado (`numeric(22, 6)`): una anulación puede dejar uno de más de 8. */
export const ENTEROS_MAXIMOS_PROMEDIO = 16;
const FORMATO_PROMEDIO = new RegExp(`^\\d{1,${ENTEROS_MAXIMOS_PROMEDIO}}(\\.\\d{1,6})?$`);

/**
 * `true` si el promedio (texto con 6 decimales, o `null`) cabe en lo que se guarda: hasta 16 enteros. Una anulación de
 * ingreso (criterio 69) puede dar uno que no; quien la registra responde entonces 422 en vez de guardarlo.
 */
export function promedioCabe(promedio: string | null): boolean {
  return promedio === null || FORMATO_PROMEDIO.test(promedio);
}

function leerTotal(valor: unknown, nombre: string): Decimal {
  if (typeof valor !== 'string' || !FORMATO_TOTAL.test(valor)) {
    throw new RangeError(
      `${nombre} no es un costo válido: se esperaba un texto decimal con hasta 2 decimales (${String(valor)})`,
    );
  }
  return new D(valor);
}

function leerPromedio(valor: unknown, nombre: string): Decimal {
  if (typeof valor !== 'string' || !FORMATO_PROMEDIO.test(valor)) {
    throw new RangeError(
      `${nombre} no es un costo válido: se esperaba un texto decimal con hasta 6 decimales (${String(valor)})`,
    );
  }
  return new D(valor);
}

function leerEntero(valor: unknown, nombre: string, minimo: number, maximo: number): number {
  if (typeof valor !== 'number' || !Number.isInteger(valor) || valor < minimo || valor > maximo) {
    throw new RangeError(`${nombre} debe ser un entero de ${minimo} a ${maximo}: ${String(valor)}`);
  }
  return valor;
}

const leerSaldo = (valor: unknown): number =>
  leerEntero(valor, 'saldo', -LIMITE_SALDO, LIMITE_SALDO);

function leerLinea(linea: unknown): { cantidad: number; costoTotal: Decimal } {
  if (typeof linea !== 'object' || linea === null) {
    throw new RangeError('La línea debe ser un objeto { cantidad, costoTotal }');
  }
  const { cantidad, costoTotal } = linea as Partial<LineaDeCosto>;
  return {
    cantidad: leerEntero(cantidad, 'cantidad', 1, CANTIDAD_MAXIMA_LINEA),
    costoTotal: leerTotal(costoTotal, 'costoTotal'),
  };
}

function leerEstado(estado: unknown): { saldo: number; costoPromedio: string | null } {
  if (typeof estado !== 'object' || estado === null) {
    throw new RangeError('El estado debe ser un objeto { saldo, costoPromedio }');
  }
  const { saldo, costoPromedio } = estado as Partial<EstadoDeCosto>;
  const leido = leerSaldo(saldo);
  if (costoPromedio === null) return { saldo: leido, costoPromedio: null };
  leerPromedio(costoPromedio, 'costoPromedio');
  return { saldo: leido, costoPromedio: costoPromedio as string };
}

/** Un costo unitario o promedio con sus 6 decimales; el cero negativo no existe. */
const unitario = (valor: Decimal): string =>
  valor.toDecimalPlaces(DECIMALES_UNITARIO, D.ROUND_HALF_UP).toFixed(DECIMALES_UNITARIO);

const total = (valor: Decimal): string =>
  valor.toDecimalPlaces(DECIMALES_TOTAL, D.ROUND_HALF_UP).toFixed(DECIMALES_TOTAL);

/** Criterio 66: `costoTotal / cantidad` con 6 decimales. `("36.00", 12)` → `"3.000000"`. */
export function costoUnitarioDeLinea(costoTotal: string, cantidad: number): string {
  const lineaLeida = leerLinea({ cantidad, costoTotal });
  return unitario(lineaLeida.costoTotal.div(lineaLeida.cantidad));
}

/**
 * Criterio 67: promedio móvil tras un ingreso. Con `saldo` ≤ 0 o sin promedio, el promedio nuevo es el costo
 * unitario del ingreso; si no, (`saldo` × `costoPromedio` + `costoTotal`) / (`saldo` + `cantidad`) con 6 decimales.
 */
export function promedioTrasIngreso(estado: EstadoDeCosto, ingreso: LineaDeCosto): string {
  const { saldo, costoPromedio } = leerEstado(estado);
  const linea = leerLinea(ingreso);
  if (saldo <= 0 || costoPromedio === null) return unitario(linea.costoTotal.div(linea.cantidad));
  const valorActual = new D(saldo).mul(costoPromedio);
  return unitario(valorActual.add(linea.costoTotal).div(new D(saldo).add(linea.cantidad)));
}

/**
 * Criterio 68: costo de una salida al promedio vigente. `(5, "2.772727")` → `{ "2.772727", "13.86" }`; sin promedio,
 * los dos `null`. `cantidad` es positiva (el valor absoluto de lo que sale).
 */
export function costoDeSalida(cantidad: number, costoPromedio: string | null): CostoDeSalida {
  const leida = leerEntero(cantidad, 'cantidad', 1, CANTIDAD_MAXIMA_MOVIMIENTO);
  if (costoPromedio === null) return { costoUnitario: null, costoTotal: null };
  const promedio = leerPromedio(costoPromedio, 'costoPromedio');
  return { costoUnitario: unitario(promedio), costoTotal: total(promedio.mul(leida)) };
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
  const { saldo, costoPromedio } = leerEstado(estado);
  const linea = leerLinea(ingreso);
  const restante = saldo - linea.cantidad;
  if (restante <= 0 || costoPromedio === null) return costoPromedio;
  const valorRestante = new D(saldo).mul(costoPromedio).sub(linea.costoTotal);
  if (valorRestante.isNegative()) return unitario(new D(0));
  return unitario(valorRestante.div(restante));
}

/**
 * Criterio 70: `saldo` × promedio con 2 decimales si `saldo` > 0 y hay promedio; `"0.00"` si `saldo` ≤ 0; `null` sin
 * promedio.
 */
export function valorizado(saldo: number, costoPromedio: string | null): string | null {
  const leido = leerSaldo(saldo);
  if (costoPromedio !== null) leerPromedio(costoPromedio, 'costoPromedio');
  if (leido <= 0) return total(new D(0));
  if (costoPromedio === null) return null;
  return total(new D(costoPromedio).mul(leido));
}

/**
 * Un total ya calculado: un valorizado puede llegar a 24 cifras enteras (el saldo máximo por un promedio de 16 enteros), y
 * la suma de los de una sucursal a unas pocas más.
 */
const FORMATO_TOTAL_SUMABLE = /^\d{1,30}(\.\d{1,2})?$/;

/**
 * Suma de totales (texto decimal con hasta 2 decimales) con 2 decimales: el `total` de un ingreso (suma de los
 * `costoTotal` de sus líneas, criterio 71) y el `totalValorizado` de la sucursal (criterio 85). Una lista vacía suma
 * `"0.00"`; un texto mal formado lanza `RangeError`.
 */
export function sumarTotales(totales: readonly string[]): string {
  let suma = new D(0);
  for (const valor of totales) {
    if (typeof valor !== 'string' || !FORMATO_TOTAL_SUMABLE.test(valor)) {
      throw new RangeError(
        `El total no es válido: se esperaba un texto decimal con hasta 2 decimales (${String(valor)})`,
      );
    }
    suma = suma.add(valor);
  }
  return total(suma);
}
