import type { TipoControlStock } from '../carta/catalogos';
import type { DestinoSobrantes } from './catalogos';

/**
 * Cierre del día de las porciones (criterios 4 y 5 de 007; ruta crítica P1). Firmas públicas de la fase A: la
 * implementación llega en la fase C.
 */

/** Lo que se sabe de un producto en una sucursal para decidir su cierre. */
export interface EstadoDePorciones {
  tipoControlStock: TipoControlStock;
  destinoSobrantes: DestinoSobrantes;
  /** Saldo entero; un saldo negativo de porciones es `RangeError`. */
  saldo: number;
  /** Día operativo (`AAAA-MM-DD`) al que pertenece el saldo, o `null` si nunca tuvo movimientos. */
  diaDelSaldo: string | null;
}

/** El cierre que corresponde y todavía no se registró. */
export type CierreDePorciones =
  | { accion: 'MERMA'; cantidad: number; diaCerrado: string }
  | { accion: 'PASAR'; diaCerrado: string };

/** El cierre pendiente de un producto, o `null` si no hay (criterio 4). */
export function cierrePendiente(estado: EstadoDePorciones, hoy: string): CierreDePorciones | null {
  void estado;
  void hoy;
  throw new Error('No implementado');
}

/** El saldo con el cierre pendiente aplicado: 0 si se mermea, el mismo saldo si no (criterio 5). */
export function saldoVigente(estado: EstadoDePorciones, hoy: string): number {
  void estado;
  void hoy;
  throw new Error('No implementado');
}

/**
 * El instante en que empieza el día operativo siguiente a `diaCerrado` con esa hora de corte (`HH:MM`, de Lima):
 * `('2026-11-03', '05:00')` → `2026-11-04T10:00:00.000Z` (criterio 5).
 */
export function instanteDeCierre(diaCerrado: string, horaCorte: string): Date {
  void diaCerrado;
  void horaCorte;
  throw new Error('No implementado');
}
