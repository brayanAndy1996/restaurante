import { TIPOS_CONTROL_STOCK, type TipoControlStock } from '../carta/catalogos';
import { esDiaDelCalendario, inicioDeDiaOperativo } from '../dia-operativo';
import { DESTINOS_SOBRANTES, LIMITE_SALDO, type DestinoSobrantes } from './catalogos';

/**
 * Cierre del día de las porciones (criterios 4 y 5 de 007; ruta crítica P1). Reglas puras: sin reloj, sin base
 * de datos. Una entrada mal formada lanza `RangeError`.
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

function validarDia(dia: unknown, nombre: string): asserts dia is string {
  if (typeof dia !== 'string' || !esDiaDelCalendario(dia)) {
    throw new RangeError(`${nombre} debe ser un día AAAA-MM-DD válido: ${String(dia)}`);
  }
}

function validarEstado(estado: EstadoDePorciones, hoy: string): void {
  if (!(TIPOS_CONTROL_STOCK as readonly string[]).includes(estado.tipoControlStock)) {
    throw new RangeError(
      `Tipo de control de stock desconocido: ${String(estado.tipoControlStock)}`,
    );
  }
  if (!(DESTINOS_SOBRANTES as readonly string[]).includes(estado.destinoSobrantes)) {
    throw new RangeError(`Destino de sobrantes desconocido: ${String(estado.destinoSobrantes)}`);
  }
  if (
    !Number.isInteger(estado.saldo) ||
    estado.saldo < -LIMITE_SALDO ||
    estado.saldo > LIMITE_SALDO
  ) {
    throw new RangeError(
      `El saldo debe ser un entero de ±${LIMITE_SALDO}: ${String(estado.saldo)}`,
    );
  }
  if (estado.tipoControlStock === 'PORCIONES' && estado.saldo < 0) {
    throw new RangeError('Un saldo de porciones no puede ser negativo');
  }
  validarDia(hoy, 'hoy');
  if (estado.diaDelSaldo !== null) validarDia(estado.diaDelSaldo, 'diaDelSaldo');
}

/** El cierre pendiente de un producto, o `null` si no hay (criterio 4). */
export function cierrePendiente(estado: EstadoDePorciones, hoy: string): CierreDePorciones | null {
  validarEstado(estado, hoy);
  const { diaDelSaldo } = estado;
  if (estado.tipoControlStock !== 'PORCIONES' || diaDelSaldo === null || diaDelSaldo >= hoy) {
    return null;
  }
  if (estado.destinoSobrantes === 'MERMA' && estado.saldo > 0) {
    return { accion: 'MERMA', cantidad: estado.saldo, diaCerrado: diaDelSaldo };
  }
  return { accion: 'PASAR', diaCerrado: diaDelSaldo };
}

/** El saldo con el cierre pendiente aplicado: 0 si se mermea, el mismo saldo si no (criterio 5). */
export function saldoVigente(estado: EstadoDePorciones, hoy: string): number {
  return cierrePendiente(estado, hoy)?.accion === 'MERMA' ? 0 : estado.saldo;
}

/**
 * El instante en que empieza el día operativo siguiente a `diaCerrado` con esa hora de corte (`HH:MM`, de Lima):
 * `('2026-11-03', '05:00')` → `2026-11-04T10:00:00.000Z` (criterio 5).
 */
export function instanteDeCierre(diaCerrado: string, horaCorte: string): Date {
  validarDia(diaCerrado, 'diaCerrado');
  // Lima no tiene horario de verano: el día siguiente empieza exactamente 24 horas después.
  const inicio = inicioDeDiaOperativo(diaCerrado, horaCorte);
  return new Date(inicio.getTime() + 86_400_000);
}
