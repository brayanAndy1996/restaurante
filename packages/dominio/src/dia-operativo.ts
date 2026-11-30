const ZONA_LIMA = 'America/Lima';
const FORMATO_HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;

const formatoFechaLima = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_LIMA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Día operativo (AAAA-MM-DD, hora de Lima) al que pertenece un instante: las ventas anteriores a la
 * hora de corte cuentan para el día anterior; a la hora exacta de corte empieza el nuevo día.
 * Se resta la hora de corte al instante y se toma la fecha calendario de Lima según la base de datos
 * de zonas IANA (que conoce el horario de verano que Perú tuvo en 1990 y 1994).
 */
export function diaOperativo(instante: Date, horaCorte: string): string {
  const coincidencia = FORMATO_HORA.exec(horaCorte);
  if (!coincidencia) {
    throw new RangeError(`Hora de corte inválida: "${horaCorte}" (se espera HH:MM)`);
  }
  if (Number.isNaN(instante.getTime())) {
    throw new RangeError('Instante inválido');
  }
  const minutosCorte = Number(coincidencia[1]) * 60 + Number(coincidencia[2]);
  const desplazado = new Date(instante.getTime() - minutosCorte * 60_000);
  return formatoFechaLima.format(desplazado);
}

const FORMATO_DIA = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_POR_HORA = 3_600_000;

/** Milisegundos (UTC) de la medianoche de un día `AAAA-MM-DD` del calendario, o `null` si no existe. */
function medianocheUtc(dia: string): number | null {
  const coincidencia = FORMATO_DIA.exec(dia);
  if (!coincidencia) return null;
  const [anio, mes, diaDelMes] = [
    Number(coincidencia[1]),
    Number(coincidencia[2]),
    Number(coincidencia[3]),
  ];
  const fecha = new Date(Date.UTC(anio, mes - 1, diaDelMes));
  // `Date.UTC` interpreta los años 0 a 99 como 1900 a 1999 y acepta días que se desbordan: se comprueba el ida y vuelta.
  fecha.setUTCFullYear(anio);
  if (
    fecha.getUTCFullYear() !== anio ||
    fecha.getUTCMonth() !== mes - 1 ||
    fecha.getUTCDate() !== diaDelMes
  ) {
    return null;
  }
  return fecha.getTime();
}

/** `true` si `dia` es una fecha `AAAA-MM-DD` que existe en el calendario. */
export function esDiaDelCalendario(dia: string): boolean {
  return typeof dia === 'string' && medianocheUtc(dia) !== null;
}

/**
 * El primer instante cuya fecha calendario en Lima es `dia` (su medianoche de Lima), según la zona IANA y
 * no un desfase fijo: es la misma conversión que usa `diaOperativo`, así que ambas son inversas exactas.
 */
function medianocheDeLima(dia: string, medianocheUtcMs: number): number {
  // Lima es UTC−5 (UTC−4 con el horario de verano histórico): la medianoche cae entre estos dos instantes.
  for (const horas of [5, 4]) {
    const candidato = medianocheUtcMs + horas * MS_POR_HORA;
    if (
      formatoFechaLima.format(new Date(candidato)) === dia &&
      formatoFechaLima.format(new Date(candidato - 1)) !== dia
    ) {
      return candidato;
    }
  }
  // Respaldo (cambios de hora a medianoche u otros desfases): búsqueda binaria del primer instante de `dia`.
  let bajo = medianocheUtcMs;
  let alto = medianocheUtcMs + 48 * MS_POR_HORA;
  while (bajo < alto) {
    const medio = Math.floor((bajo + alto) / 2);
    if (formatoFechaLima.format(new Date(medio)) >= dia) alto = medio;
    else bajo = medio + 1;
  }
  return bajo;
}

/**
 * El instante en que empieza el día operativo `dia` (`AAAA-MM-DD`) con esa hora de corte (`HH:MM`): la
 * medianoche de Lima de ese día más la hora de corte. Es la inversa de `diaOperativo`:
 * `diaOperativo(inicioDeDiaOperativo(d, h), h) === d` y un milisegundo antes sigue siendo el día anterior.
 * Un día o una hora mal formados lanzan `RangeError`.
 */
export function inicioDeDiaOperativo(dia: string, horaCorte: string): Date {
  const coincidencia = FORMATO_HORA.exec(horaCorte);
  if (!coincidencia) {
    throw new RangeError(`Hora de corte inválida: "${horaCorte}" (se espera HH:MM)`);
  }
  const medianoche = typeof dia === 'string' ? medianocheUtc(dia) : null;
  if (medianoche === null) {
    throw new RangeError(`Día inválido: "${String(dia)}" (se espera AAAA-MM-DD)`);
  }
  const minutosCorte = Number(coincidencia[1]) * 60 + Number(coincidencia[2]);
  return new Date(medianocheDeLima(dia, medianoche) + minutosCorte * 60_000);
}
