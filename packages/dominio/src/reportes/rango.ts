import { esDiaDelCalendario } from '../dia-operativo';

/**
 * Rango de los reportes (historia 009, criterio 6): `desde` y `hasta` son días operativos `AAAA-MM-DD`, inclusive, y el
 * rango no pasa de 93 días (pregunta 9). Es una regla pura que comparten la API (validación de la entrada) y la PWA
 * (selector de periodo), sin `decimal.js`.
 */
export const MAXIMO_DIAS_REPORTE = 93;

const MS_POR_DIA = 86_400_000;

export interface ErrorDeRango {
  campo: 'desde' | 'hasta';
  mensaje: string;
}

export type ResultadoDeRango =
  { valido: true; dias: number } | { valido: false; errores: ErrorDeRango[] };

/** Claves de los periodos rápidos de la pantalla (criterio 47). */
export const PERIODOS_RAPIDOS = ['HOY', 'AYER', 'ESTA_SEMANA', 'ESTE_MES', 'MES_ANTERIOR'] as const;
export type PeriodoRapido = (typeof PERIODOS_RAPIDOS)[number];

export interface PeriodoRapidoCalculado {
  clave: PeriodoRapido;
  etiqueta: string;
  desde: string;
  hasta: string;
}

const ETIQUETAS: Record<PeriodoRapido, string> = {
  HOY: 'Hoy',
  AYER: 'Ayer',
  ESTA_SEMANA: 'Esta semana',
  ESTE_MES: 'Este mes',
  MES_ANTERIOR: 'Mes anterior',
};

/** Milisegundos (UTC) de la medianoche de un día del calendario ya validado. */
function medianocheUtc(dia: string): number {
  const [anio, mes, diaDelMes] = dia.split('-').map(Number) as [number, number, number];
  const fecha = new Date(0);
  fecha.setUTCFullYear(anio, mes - 1, diaDelMes);
  return fecha.getTime();
}

/** `AAAA-MM-DD` de unos milisegundos UTC (años de 4 cifras). */
function textoDeDia(milisegundos: number): string {
  const fecha = new Date(milisegundos);
  const anio = String(fecha.getUTCFullYear()).padStart(4, '0');
  const mes = String(fecha.getUTCMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getUTCDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

/** El día siguiente (o anterior, con `dias` negativo) a un día del calendario. Lanza `RangeError` si el día no existe. */
export function sumarDias(dia: string, dias: number): string {
  if (!esDiaDelCalendario(dia)) {
    throw new RangeError(`Día inválido: "${String(dia)}" (se espera AAAA-MM-DD)`);
  }
  return textoDeDia(medianocheUtc(dia) + dias * MS_POR_DIA);
}

/**
 * Valida un rango de días operativos: las dos fechas deben existir en el calendario, `desde` no puede ser posterior a
 * `hasta` y el rango no puede pasar de `MAXIMO_DIAS_REPORTE` días (inclusive). Los errores de orden y de máximo van en
 * `hasta`. Si es válido devuelve la cantidad de días del rango.
 */
export function validarRango(desde: string, hasta: string): ResultadoDeRango {
  const errores: ErrorDeRango[] = [];
  const desdeValido = esDiaDelCalendario(desde);
  const hastaValido = esDiaDelCalendario(hasta);
  if (!desdeValido) errores.push({ campo: 'desde', mensaje: 'La fecha no existe' });
  if (!hastaValido) errores.push({ campo: 'hasta', mensaje: 'La fecha no existe' });
  if (desdeValido && hastaValido) {
    const dias = Math.round((medianocheUtc(hasta) - medianocheUtc(desde)) / MS_POR_DIA) + 1;
    if (dias < 1) {
      errores.push({ campo: 'hasta', mensaje: 'No puede ser anterior a la fecha inicial' });
    } else if (dias > MAXIMO_DIAS_REPORTE) {
      errores.push({
        campo: 'hasta',
        mensaje: `El rango no puede pasar de ${MAXIMO_DIAS_REPORTE} días`,
      });
    } else {
      return { valido: true, dias };
    }
  }
  return { valido: false, errores };
}

/**
 * Todos los días `AAAA-MM-DD` del rango, en orden, de `desde` a `hasta` inclusive (para `porDia` con los días sin ventas
 * en cero, criterio 15). Lanza `RangeError` si el rango no es válido (`validarRango`).
 */
export function diasDelRango(desde: string, hasta: string): string[] {
  const resultado = validarRango(desde, hasta);
  if (!resultado.valido) {
    throw new RangeError(resultado.errores.map((e) => `${e.campo}: ${e.mensaje}`).join('; '));
  }
  const inicio = medianocheUtc(desde);
  return Array.from({ length: resultado.dias }, (_, i) => textoDeDia(inicio + i * MS_POR_DIA));
}

/**
 * Los periodos rápidos de la pantalla (criterio 47) a partir de `hoy` (el día operativo actual de la sucursal): Hoy, Ayer,
 * Esta semana (del lunes a hoy), Este mes (del día 1 a hoy) y Mes anterior (completo), en ese orden. Lanza `RangeError`
 * si `hoy` no existe.
 */
export function periodosRapidos(hoy: string): PeriodoRapidoCalculado[] {
  if (!esDiaDelCalendario(hoy)) {
    throw new RangeError(`Día inválido: "${String(hoy)}" (se espera AAAA-MM-DD)`);
  }
  const fecha = new Date(medianocheUtc(hoy));
  // getUTCDay: 0 = domingo … 6 = sábado; los días desde el lunes son (dia + 6) % 7.
  const desdeElLunes = (fecha.getUTCDay() + 6) % 7;
  const primeroDelMes = `${hoy.slice(0, 7)}-01`;
  const ultimoDelMesAnterior = sumarDias(primeroDelMes, -1);
  const primeroDelMesAnterior = `${ultimoDelMesAnterior.slice(0, 7)}-01`;
  const ayer = sumarDias(hoy, -1);
  const periodos: Record<PeriodoRapido, { desde: string; hasta: string }> = {
    HOY: { desde: hoy, hasta: hoy },
    AYER: { desde: ayer, hasta: ayer },
    ESTA_SEMANA: { desde: sumarDias(hoy, -desdeElLunes), hasta: hoy },
    ESTE_MES: { desde: primeroDelMes, hasta: hoy },
    MES_ANTERIOR: { desde: primeroDelMesAnterior, hasta: ultimoDelMesAnterior },
  };
  return PERIODOS_RAPIDOS.map((clave) => ({
    clave,
    etiqueta: ETIQUETAS[clave],
    ...periodos[clave],
  }));
}
