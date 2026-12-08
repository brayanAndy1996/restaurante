import { inicioDeDiaOperativo } from '../dia-operativo';
import { sumarDias } from './rango';

const ULTIMO_DIA_DEL_CALENDARIO = '9999-12-31';
const MS_POR_DIA = 86_400_000;

/**
 * El intervalo de instantes que cubren los días operativos `desde` a `hasta` (inclusive) con la hora de corte de una
 * sucursal (historia 009, criterio 37): `[inicioDeDiaOperativo(desde), inicioDeDiaOperativo(hasta + 1))`. `hasta` del
 * resultado es **exclusivo**. Una fecha o una hora mal formadas lanzan `RangeError`.
 *
 * El último día del calendario de 4 cifras (`9999-12-31`) no tiene día siguiente en `AAAA-MM-DD`: su fin es el inicio de ese
 * mismo día más 24 horas (no hay horario de verano en esa fecha), y así un rango válido para el contrato nunca lanza.
 */
export function intervaloDeDiasOperativos(
  desde: string,
  hasta: string,
  horaCorte: string,
): { desde: Date; hasta: Date } {
  const inicio = inicioDeDiaOperativo(desde, horaCorte);
  if (hasta === ULTIMO_DIA_DEL_CALENDARIO) {
    const inicioDelUltimo = inicioDeDiaOperativo(hasta, horaCorte);
    return { desde: inicio, hasta: new Date(inicioDelUltimo.getTime() + MS_POR_DIA) };
  }
  return { desde: inicio, hasta: inicioDeDiaOperativo(sumarDias(hasta, 1), horaCorte) };
}
