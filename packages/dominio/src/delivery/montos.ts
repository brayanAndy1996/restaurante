/**
 * Montos del pedido para llevar o delivery (historia 008, criterios 9 a 11; ruta crítica P4). Reciben y devuelven
 * montos como texto con 2 decimales y calculan con `decimal.js` (el `Decimal.clone` de 006: precisión 40, mitad hacia
 * arriba); nunca con números de coma flotante. Una entrada mal formada (más de 2 decimales, negativa, fuera de rango,
 * modos o tipos desconocidos) es un `RangeError`; una regla de negocio incumplida se devuelve como resultado con su
 * código. Es una entrada aparte (`@restaurante/dominio/delivery/montos`) para que la carta web cargue `decimal.js` solo
 * en el carrito y el formulario.
 */
import { ENTEROS_MONTO, ENTEROS_TOTAL, D, dos, monto, suma, type Dec } from '../caja/comun';
import { MONTO_MAXIMO } from '../salon/montos';
import { COSTO_ENVIO_MAXIMO, MODOS_COSTO_ENVIO, TIPOS_PEDIDO, type TipoPedido } from './catalogos';
import type { CostoEnvioConfigurado } from './aceptacion';

const MAXIMO_COSTO = new D(COSTO_ENVIO_MAXIMO);

function tipoConocido(tipo: unknown): TipoPedido {
  if (typeof tipo !== 'string' || !Object.prototype.hasOwnProperty.call(TIPOS_PEDIDO, tipo)) {
    throw new RangeError('El tipo de pedido no es válido');
  }
  return tipo as TipoPedido;
}

/** Un costo de envío (de `0.00` a `COSTO_ENVIO_MAXIMO`). */
function costo(valor: unknown, nombre: string): Dec {
  const leido = monto(valor, nombre, ENTEROS_MONTO);
  if (leido.gt(MAXIMO_COSTO)) {
    throw new RangeError(`${nombre} no puede pasar de ${COSTO_ENVIO_MAXIMO}`);
  }
  return leido;
}

/** Pasa a minúsculas, quita tildes y diéresis, recorta y junta los espacios (criterio 9). */
export function normalizarDistrito(texto: string): string {
  if (typeof texto !== 'string') throw new RangeError('El distrito debe ser un texto');
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

export type ResultadoCostoEnvio =
  | { monto: string; aCoordinar: false }
  | { monto: null; aCoordinar: true }
  | { error: 'DISTRITO_SIN_COBERTURA' };

/**
 * El costo de envío de un pedido (criterio 9): `0.00` en `RECOJO`; en `ENVIO`, el fijo, la tarifa del distrito (o
 * `DISTRITO_SIN_COBERTURA`, también si el distrito es `null`) o "a coordinar".
 */
export function costoDeEnvio(
  costoEnvio: CostoEnvioConfigurado,
  tipo: TipoPedido,
  distrito: string | null,
): ResultadoCostoEnvio {
  const tipoLeido = tipoConocido(tipo);
  if (!(MODOS_COSTO_ENVIO as readonly string[]).includes(costoEnvio.modo)) {
    throw new RangeError('El modo de costo de envío no es válido');
  }
  if (tipoLeido === 'RECOJO') return { monto: '0.00', aCoordinar: false };
  switch (costoEnvio.modo) {
    case 'FIJO':
      return { monto: dos(costo(costoEnvio.fijo, 'El costo de envío fijo')), aCoordinar: false };
    case 'A_COORDINAR':
      return { monto: null, aCoordinar: true };
    case 'POR_DISTRITO': {
      if (distrito === null) return { error: 'DISTRITO_SIN_COBERTURA' };
      const buscado = normalizarDistrito(distrito);
      const tarifa = costoEnvio.distritos.find((d) => normalizarDistrito(d.nombre) === buscado);
      if (tarifa === undefined) return { error: 'DISTRITO_SIN_COBERTURA' };
      return { monto: dos(costo(tarifa.costo, 'La tarifa del distrito')), aCoordinar: false };
    }
  }
}

export interface TotalesPedido {
  subtotal: string;
  /** `null` si el envío está por coordinar. */
  costoEnvio: string | null;
  total: string;
  envioPorCoordinar: boolean;
}

/**
 * `subtotal` (la suma de los totales de las líneas), `costoEnvio` y `total` (criterio 10); con `costoEnvio` `null`, el
 * total es el subtotal y `envioPorCoordinar` es `true`. Un total que pasa de `MONTO_MAXIMO` es
 * `{ error: 'MONTO_FUERA_DE_RANGO' }`.
 */
export function totalesDePedido(
  totalesDeLineas: readonly string[],
  costoEnvio: string | null,
): TotalesPedido | { error: 'MONTO_FUERA_DE_RANGO' } {
  const subtotal = suma(
    totalesDeLineas.map((t) => monto(t, 'El total de la línea', ENTEROS_TOTAL)),
  );
  const envio = costoEnvio === null ? null : costo(costoEnvio, 'El costo de envío');
  const total = envio === null ? subtotal : subtotal.plus(envio);
  if (total.gt(MONTO_MAXIMO)) return { error: 'MONTO_FUERA_DE_RANGO' };
  return {
    subtotal: dos(subtotal),
    costoEnvio: envio === null ? null : dos(envio),
    total: dos(total),
    envioPorCoordinar: envio === null,
  };
}

/** Lo que necesitan `cumplePedidoMinimo` y `faltaParaMinimo` (criterio 11). */
export interface EntradaPedidoMinimo {
  tipo: TipoPedido;
  subtotal: string;
  /** `null` si la sucursal no pide mínimo. */
  minimo: string | null;
}

/** Cuánto falta para el mínimo; `0` si no aplica o ya se cumple. */
function faltante(entrada: EntradaPedidoMinimo): Dec {
  const tipo = tipoConocido(entrada.tipo);
  const subtotal = monto(entrada.subtotal, 'El subtotal', ENTEROS_TOTAL);
  const minimo =
    entrada.minimo === null ? null : monto(entrada.minimo, 'El pedido mínimo', ENTEROS_MONTO);
  if (tipo === 'RECOJO' || minimo === null || subtotal.gte(minimo)) return new D(0);
  return minimo.minus(subtotal);
}

/** `true` en `RECOJO`, sin mínimo o con `subtotal` mayor o igual que `minimo` (criterio 11). */
export function cumplePedidoMinimo(entrada: EntradaPedidoMinimo): boolean {
  return faltante(entrada).isZero();
}

/** Lo que falta para el mínimo: `minimo − subtotal` si no se cumple y `"0.00"` si se cumple (criterio 11). */
export function faltaParaMinimo(entrada: EntradaPedidoMinimo): string {
  return dos(faltante(entrada));
}

/**
 * El vuelto que el cliente espera (criterio 11): `null` sin `pagaCon` o con el envío por coordinar;
 * `PAGA_CON_INSUFICIENTE` si `pagaCon` es menor que el total; si no, `pagaCon − total`.
 */
export function vueltoEstimado(entrada: {
  total: string;
  pagaCon: string | null;
  envioPorCoordinar: boolean;
}): string | null | { error: 'PAGA_CON_INSUFICIENTE' } {
  const total = monto(entrada.total, 'El total', ENTEROS_TOTAL);
  if (entrada.pagaCon === null) return null;
  const pagaCon = monto(entrada.pagaCon, 'El monto con el que paga', ENTEROS_MONTO);
  if (pagaCon.lt(total)) return { error: 'PAGA_CON_INSUFICIENTE' };
  // Con el envío por coordinar todavía no se sabe cuánto es el total: no hay vuelto que prometer.
  if (entrada.envioPorCoordinar) return null;
  return dos(pagaCon.minus(total));
}
