import type { AlcanceDeReporte } from './alcance';

/** Lo que traen todas las respuestas de los reportes (historia 009, criterio 9). */
export interface EncabezadoDeReporte {
  generadoEn: string;
  desde: string;
  hasta: string;
  sucursales: { id: string; nombre: string }[];
  sucursalesSinModulo: { id: string; nombre: string }[];
}

/** El encabezado común de una respuesta: el instante de la API, el rango y las sucursales incluidas o dejadas fuera. */
export function encabezadoDe(alcance: AlcanceDeReporte, ahora: Date): EncabezadoDeReporte {
  return {
    generadoEn: ahora.toISOString(),
    desde: alcance.desde,
    hasta: alcance.hasta,
    sucursales: alcance.sucursales.map((s) => ({ id: s.id, nombre: s.nombre })),
    sucursalesSinModulo: alcance.sucursalesSinModulo.map((s) => ({ id: s.id, nombre: s.nombre })),
  };
}
