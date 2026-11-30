// spec: 007-inventario (pruebas protegidas)
//
// Ronda 9 de ataque adversarial contra 7a (ruta crítica P1), fallas 2 y 3 (criterio 5). Plan, "Decisiones tras la ronda 9":
// - `instanteDeCierre` calcula el inicio del día operativo SIGUIENTE con `inicioDeDiaOperativo`, no suma 24 horas fijas: un
//   día de cambio de huso dura 23 o 25 horas. Propiedad: `diaOperativo(instanteDeCierre(d, h))` es el día siguiente a `d` y un
//   milisegundo antes sigue siendo `d`, también en las fechas donde Lima cambió de huso (1990 y 1994).
// - La búsqueda del huso horario compara las fechas numéricamente y no como texto sin rellenar: la misma propiedad vale para
//   los años de menos de 4 cifras que `esDiaDelCalendario` declara válidos, y `0000-02-29` (el año 0 es bisiesto en el
//   calendario gregoriano extendido) se acepta en vez de dar `RangeError`.
// `diaOperativo` devuelve el año sin rellenar para los años de menos de 4 cifras (`'999-12-31'`): aquí se rellena a 4 cifras
// para comparar y aislar lo que corrigen estas dos funciones. Los años 0000 y 0001 se dejan fuera de la propiedad porque el
// formato de `Intl` no distingue el año 0 (1 a. C.) del año 1 sin la era.
// Hoy fallan: la suma fija de 24 horas en las fechas de cambio de huso y el desfase fijo en los años antiguos.
import { describe, expect, it } from 'vitest';
import { diaOperativo } from '../../src';
import { esDiaDelCalendario, inicioDeDiaOperativo } from '../../src/dia-operativo';
import { instanteDeCierre } from '../../src/inventario';

/** El año de `diaOperativo` rellenado a 4 cifras (`'999-12-31'` → `'0999-12-31'`). */
const relleno = (dia: string): string =>
  dia.replace(/^(\d+)-/, (_, anio: string) => `${anio.padStart(4, '0')}-`);
const diaDe = (instante: Date, hora: string) => relleno(diaOperativo(instante, hora));
const unMilisegundoAntes = (instante: Date) => new Date(instante.getTime() - 1);

/** Pares (día, día siguiente) escritos a mano: no dependen de ninguna de las funciones probadas. */
const PARES_DE_DIAS: readonly (readonly [string, string])[] = [
  ['0002-12-31', '0003-01-01'],
  ['0003-02-28', '0003-03-01'],
  ['0004-02-28', '0004-02-29'],
  ['0004-02-29', '0004-03-01'],
  ['0099-12-31', '0100-01-01'],
  ['0100-02-28', '0100-03-01'],
  ['0999-12-31', '1000-01-01'],
  ['1000-02-28', '1000-03-01'],
  ['1000-01-01', '1000-01-02'],
];

describe('ronda 9 · instanteDeCierre no suma 24 horas fijas: respeta los cambios de huso de Lima', () => {
  it.each([
    { dia: '1990-01-01', siguiente: '1990-01-02', hora: '05:00' },
    { dia: '1990-03-31', siguiente: '1990-04-01', hora: '05:00' },
    { dia: '1994-03-31', siguiente: '1994-04-01', hora: '23:59' },
    { dia: '1990-04-01', siguiente: '1990-04-02', hora: '05:00' },
    { dia: '2026-11-03', siguiente: '2026-11-04', hora: '05:00' },
  ])(
    'instanteDeCierre($dia, $hora): en el instante empieza $siguiente y un milisegundo antes sigue siendo $dia',
    ({ dia, siguiente, hora }) => {
      const cierre = instanteDeCierre(dia, hora);
      expect(diaOperativo(cierre, hora)).toBe(siguiente);
      expect(diaOperativo(unMilisegundoAntes(cierre), hora)).toBe(dia);
    },
  );
});

describe('ronda 9 · la conversión de huso funciona en los años de menos de 4 cifras', () => {
  it.each(PARES_DE_DIAS)(
    'instanteDeCierre(%s, 05:00): en el instante empieza %s y un milisegundo antes sigue siendo el día cerrado',
    (dia, siguiente) => {
      const cierre = instanteDeCierre(dia, '05:00');
      expect(diaDe(cierre, '05:00')).toBe(siguiente);
      expect(diaDe(unMilisegundoAntes(cierre), '05:00')).toBe(dia);
    },
  );

  it.each(PARES_DE_DIAS)(
    'inicioDeDiaOperativo(%s, 05:00) es el primer instante del día y un milisegundo antes es el día anterior',
    (dia) => {
      const inicio = inicioDeDiaOperativo(dia, '05:00');
      expect(diaDe(inicio, '05:00')).toBe(dia);
      const anterior = PARES_DE_DIAS.find(([, siguiente]) => siguiente === dia)?.[0];
      if (anterior !== undefined) expect(diaDe(unMilisegundoAntes(inicio), '05:00')).toBe(anterior);
    },
  );

  it("'0000-02-29' se acepta (el año 0 es bisiesto en el calendario gregoriano extendido) en vez de dar RangeError", () => {
    expect(esDiaDelCalendario('0000-02-29')).toBe(true);
    expect(() => inicioDeDiaOperativo('0000-02-29', '05:00')).not.toThrow();
    expect(() => instanteDeCierre('0000-02-29', '05:00')).not.toThrow();
    expect(Number.isNaN(instanteDeCierre('0000-02-29', '05:00').getTime())).toBe(false);
  });

  it('guarda: los días que no existen siguen dando RangeError (0100-02-29 y 0001-02-29 no existen)', () => {
    for (const dia of ['0100-02-29', '0001-02-29', '1900-02-29', '2026-02-29']) {
      expect(esDiaDelCalendario(dia), dia).toBe(false);
      expect(() => inicioDeDiaOperativo(dia, '05:00'), dia).toThrow(RangeError);
      expect(() => instanteDeCierre(dia, '05:00'), dia).toThrow(RangeError);
    }
  });
});
