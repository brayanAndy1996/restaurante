import type { ParteDeStock } from '../salon';
import { LIMITE_SALDO } from './catalogos';

/**
 * Evaluación de salidas y entradas de stock (criterios 6 a 8 de 007; ruta crítica P1). Reglas puras. Una entrada
 * mal formada lanza `RangeError`; una regla de negocio incumplida se devuelve como resultado.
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
  { ok: true; saldoDespues: number } | { ok: false; codigo: 'CANTIDAD_FUERA_DE_RANGO' };

const esEntero = (valor: unknown): valor is number =>
  typeof valor === 'number' && Number.isInteger(valor);

function validarSaldo(saldo: unknown, nombre: string): asserts saldo is number {
  if (!esEntero(saldo) || saldo < -LIMITE_SALDO || saldo > LIMITE_SALDO) {
    throw new RangeError(`${nombre} debe ser un entero de ±${LIMITE_SALDO}: ${String(saldo)}`);
  }
}

function saldoDe(saldos: SaldosPorProducto, productoId: string): unknown {
  if (saldos instanceof Map) return saldos.get(productoId);
  return Object.hasOwn(saldos, productoId)
    ? (saldos as Record<string, number>)[productoId]
    : undefined;
}

const comparar = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Qué le pasa al stock con un envío: lo que queda de cada parte o por qué se rechaza (criterio 6). */
export function evaluarSalida(entrada: EvaluarSalidaEntrada): ResultadoDeSalida {
  const { partes, saldos, bloquearUnidades } = entrada;
  const vistos = new Set<string>();
  const evaluadas = partes.map((parte) => {
    if (parte.tipoControlStock !== 'PORCIONES' && parte.tipoControlStock !== 'UNIDADES') {
      throw new RangeError(
        `Tipo de control de stock desconocido: ${String(parte.tipoControlStock)}`,
      );
    }
    if (!esEntero(parte.cantidad) || parte.cantidad < 1 || parte.cantidad > LIMITE_SALDO) {
      throw new RangeError(
        `La cantidad de una parte debe ser un entero de 1 a ${LIMITE_SALDO}: ${String(parte.cantidad)}`,
      );
    }
    if (vistos.has(parte.productoId)) {
      throw new RangeError(`Producto repetido en las partes: ${parte.productoId}`);
    }
    vistos.add(parte.productoId);
    const saldoAntes = saldoDe(saldos, parte.productoId);
    if (saldoAntes === undefined) {
      throw new RangeError(`Falta el saldo del producto ${parte.productoId}`);
    }
    validarSaldo(saldoAntes, `El saldo del producto ${parte.productoId}`);
    return { parte, saldoAntes, saldoDespues: saldoAntes - parte.cantidad };
  });

  const faltantes: FaltanteDeStock[] = evaluadas
    .filter(
      ({ parte, saldoDespues }) =>
        saldoDespues < 0 && (parte.tipoControlStock === 'PORCIONES' || bloquearUnidades),
    )
    .map(({ parte, saldoAntes }) => ({
      productoId: parte.productoId,
      nombre: parte.nombre,
      disponible: Math.max(0, saldoAntes),
      pedido: parte.cantidad,
    }))
    .sort((a, b) => comparar(a.nombre, b.nombre) || comparar(a.productoId, b.productoId));
  if (faltantes.length > 0) return { ok: false, codigo: 'STOCK_INSUFICIENTE', faltantes };

  const fueraDeRango = evaluadas.filter(({ saldoDespues }) => saldoDespues < -LIMITE_SALDO);
  if (fueraDeRango.length > 0) {
    return {
      ok: false,
      codigo: 'CANTIDAD_FUERA_DE_RANGO',
      productoIds: fueraDeRango.map(({ parte }) => parte.productoId),
    };
  }

  return {
    ok: true,
    resultado: evaluadas.map(({ parte, saldoAntes, saldoDespues }) => ({
      productoId: parte.productoId,
      saldoAntes,
      saldoDespues,
      seAgota: parte.tipoControlStock === 'PORCIONES' && saldoDespues === 0,
    })),
  };
}

/**
 * Cargas, devoluciones, ajustes e ingresos: el saldo después o fuera de rango (criterio 7). `cantidad` es un
 * entero de 1 a 2 × `LIMITE_SALDO` (un ajuste puede subir un saldo de −`LIMITE_SALDO` a `LIMITE_SALDO`).
 */
export function evaluarEntrada(saldo: number, cantidad: number): ResultadoDeEntrada {
  validarSaldo(saldo, 'El saldo');
  if (!esEntero(cantidad) || cantidad < 1 || cantidad > 2 * LIMITE_SALDO) {
    throw new RangeError(
      `La cantidad debe ser un entero de 1 a ${2 * LIMITE_SALDO}: ${String(cantidad)}`,
    );
  }
  const saldoDespues = saldo + cantidad;
  if (saldoDespues > LIMITE_SALDO) return { ok: false, codigo: 'CANTIDAD_FUERA_DE_RANGO' };
  return { ok: true, saldoDespues };
}

/** `contada` − `saldoVigente`; `contada` de 0 a `LIMITE_SALDO`, entera (criterio 7). */
export function diferenciaDeConteo(saldoVigente: number, contada: number): number {
  validarSaldo(saldoVigente, 'El saldo vigente');
  if (!esEntero(contada) || contada < 0 || contada > LIMITE_SALDO) {
    throw new RangeError(
      `La cantidad contada debe ser un entero de 0 a ${LIMITE_SALDO}: ${String(contada)}`,
    );
  }
  return contada - saldoVigente;
}
