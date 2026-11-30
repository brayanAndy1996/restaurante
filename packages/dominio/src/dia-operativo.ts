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
  // `Date.UTC` interpretaría los años 0 a 99 como 1900 a 1999 (y `0000-02-29` como `1900-03-01`): se parte de la época y se
  // fija el año, el mes y el día juntos. El día puede desbordarse, así que se comprueba el ida y vuelta.
  const fecha = new Date(0);
  fecha.setUTCFullYear(anio, mes - 1, diaDelMes);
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
 * La fecha de Lima de un instante como un número que ordena igual que el calendario (`año × 10 000 + mes × 100 + día`).
 * Se compara siempre como número: el texto de `Intl` no rellena el año a 4 cifras (`'999-12-31'`), y como texto
 * `'999-…' > '1000-…'`.
 */
function claveDeFechaLima(instante: number): number {
  let anio = 0;
  let mes = 0;
  let dia = 0;
  for (const parte of formatoFechaLima.formatToParts(new Date(instante))) {
    if (parte.type === 'year') anio = Number(parte.value);
    else if (parte.type === 'month') mes = Number(parte.value);
    else if (parte.type === 'day') dia = Number(parte.value);
  }
  return anio * 10_000 + mes * 100 + dia;
}

/**
 * El primer instante cuya fecha calendario en Lima es `dia` (su medianoche de Lima), según la zona IANA y
 * no un desfase fijo: es la misma conversión que usa `diaOperativo`, así que ambas son inversas exactas.
 */
function medianocheDeLima(dia: string, medianocheUtcMs: number): number {
  const [anioDia, mesDia, diaDelMes] = dia.split('-').map(Number) as [number, number, number];
  const claveDia = anioDia * 10_000 + mesDia * 100 + diaDelMes;
  // Lima es UTC−5 (UTC−4 con el horario de verano histórico): la medianoche cae entre estos dos instantes.
  for (const horas of [5, 4]) {
    const candidato = medianocheUtcMs + horas * MS_POR_HORA;
    if (claveDeFechaLima(candidato) === claveDia && claveDeFechaLima(candidato - 1) !== claveDia) {
      return candidato;
    }
  }
  // Respaldo (cambios de hora a medianoche u otros desfases): búsqueda binaria del primer instante de `dia`.
  let bajo = medianocheUtcMs;
  let alto = medianocheUtcMs + 48 * MS_POR_HORA;
  while (bajo < alto) {
    const medio = Math.floor((bajo + alto) / 2);
    if (claveDeFechaLima(medio) >= claveDia) alto = medio;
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
