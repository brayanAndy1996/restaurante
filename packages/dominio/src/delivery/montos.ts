/**
 * Montos del pedido para llevar o delivery (historia 008, criterios 9 a 11; ruta crítica P4). Reciben y devuelven
 * montos como texto con 2 decimales y calcularán con `decimal.js` (el `Decimal.clone` de 006). **Firmas** de la fase A:
 * la lógica se implementa en la fase C (T5). Es una entrada aparte (`@restaurante/dominio/delivery/montos`) para que
 * la carta web cargue `decimal.js` solo en el carrito y el formulario.
 */
import type { TipoPedido } from './catalogos';
import type { CostoEnvioConfigurado } from './aceptacion';

/** Pasa a minúsculas, quita tildes y diéresis, recorta y junta los espacios (criterio 9). */
export function normalizarDistrito(texto: string): string {
  void texto;
  throw new Error('No implementado');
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
  void costoEnvio;
  void tipo;
  void distrito;
  throw new Error('No implementado');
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
  void totalesDeLineas;
  void costoEnvio;
  throw new Error('No implementado');
}

/** Lo que necesitan `cumplePedidoMinimo` y `faltaParaMinimo` (criterio 11). */
export interface EntradaPedidoMinimo {
  tipo: TipoPedido;
  subtotal: string;
  /** `null` si la sucursal no pide mínimo. */
  minimo: string | null;
}

/** `true` en `RECOJO`, sin mínimo o con `subtotal` mayor o igual que `minimo` (criterio 11). */
export function cumplePedidoMinimo(entrada: EntradaPedidoMinimo): boolean {
  void entrada;
  throw new Error('No implementado');
}

/** Lo que falta para el mínimo: `minimo − subtotal` si no se cumple y `"0.00"` si se cumple (criterio 11). */
export function faltaParaMinimo(entrada: EntradaPedidoMinimo): string {
  void entrada;
  throw new Error('No implementado');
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
  void entrada;
  throw new Error('No implementado');
}
