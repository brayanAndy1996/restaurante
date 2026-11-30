// spec: 007-inventario (pruebas protegidas)
//
// Ronda 8 de ataque adversarial contra 7a (ruta crítica P1), falla 4 (criterio 5): `instanteDeCierre` e `inicioDeDiaOperativo`
// deben usar la misma conversión de zona horaria de Lima que `diaOperativo` (la de IANA, que conoce el horario de verano que
// Perú tuvo en 1990 y 1994) y no un desfase fijo de 5 horas. Son reglas puras: la propiedad del criterio 5 vale para
// cualquier fecha, no solo desde 2026.
// - `diaOperativo(instanteDeCierre(d, h) − 1 ms, h) = d` y `diaOperativo(instanteDeCierre(d, h), h)` es el día siguiente a `d`;
// - `diaOperativo(inicioDeDiaOperativo(d, h), h) = d` y un milisegundo antes sigue siendo el día anterior.
// Hoy falla: con el desfase fijo, en las fechas con horario de verano el instante calculado cae una hora después del cambio
// de día operativo de `diaOperativo`.
import { describe, expect, it } from 'vitest';
import { diaOperativo } from '../../src';
import { inicioDeDiaOperativo } from '../../src/dia-operativo';
import { instanteDeCierre } from '../../src/inventario';

/** El día calendario anterior o siguiente a `dia` (AAAA-MM-DD), calculado sin depender de la regla probada. */
const sumarDias = (dia: string, n: number): string => {
  const [a, m, d] = dia.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
};
const unMilisegundoAntes = (instante: Date) => new Date(instante.getTime() - 1);

// Perú tuvo horario de verano (UTC−4) del 1 de enero al 1 de abril de 1990 y de 1994; 2026 es el control sin cambios.
const CASOS = [
  { dia: '1990-01-15', hora: '05:00' },
  { dia: '1994-02-01', hora: '23:30' },
  { dia: '1994-02-01', hora: '00:30' },
  { dia: '1990-02-28', hora: '05:00' },
  { dia: '2026-11-03', hora: '05:00' },
  { dia: '2026-12-31', hora: '00:30' },
];

describe('ronda 8 · instanteDeCierre es la inversa exacta de diaOperativo, también con horario de verano histórico', () => {
  it.each(CASOS)(
    'diaOperativo(instanteDeCierre($dia, $hora) − 1 ms) es $dia y en el instante empieza el día siguiente',
    ({ dia, hora }) => {
      const cierre = instanteDeCierre(dia, hora);
      expect(diaOperativo(unMilisegundoAntes(cierre), hora)).toBe(dia);
      expect(diaOperativo(cierre, hora)).toBe(sumarDias(dia, 1));
    },
  );
});

describe('ronda 8 · inicioDeDiaOperativo es la inversa exacta de diaOperativo, también con horario de verano histórico', () => {
  it.each(CASOS)(
    'diaOperativo(inicioDeDiaOperativo($dia, $hora)) es $dia y un milisegundo antes sigue siendo el día anterior',
    ({ dia, hora }) => {
      const inicio = inicioDeDiaOperativo(dia, hora);
      expect(diaOperativo(inicio, hora)).toBe(dia);
      expect(diaOperativo(unMilisegundoAntes(inicio), hora)).toBe(sumarDias(dia, -1));
    },
  );
});
