import { inicioDeDiaOperativo } from '../dia-operativo';
import { sumarDias } from './rango';

/**
 * El intervalo de instantes que cubren los días operativos `desde` a `hasta` (inclusive) con la hora de corte de una
 * sucursal (historia 009, criterio 37): `[inicioDeDiaOperativo(desde), inicioDeDiaOperativo(hasta + 1))`. `hasta` del
 * resultado es **exclusivo**. Una fecha o una hora mal formadas lanzan `RangeError`.
 */
export function intervaloDeDiasOperativos(
  desde: string,
  hasta: string,
  horaCorte: string,
): { desde: Date; hasta: Date } {
  return {
    desde: inicioDeDiaOperativo(desde, horaCorte),
    hasta: inicioDeDiaOperativo(sumarDias(hasta, 1), horaCorte),
  };
}
