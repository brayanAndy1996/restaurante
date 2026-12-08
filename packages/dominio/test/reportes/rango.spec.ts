import { describe, expect, it } from 'vitest';
import {
  MAXIMO_DIAS_REPORTE,
  diasDelRango,
  periodosRapidos,
  sumarDias,
  validarRango,
} from '../../src/reportes';

// Rango de los reportes (historia 009, criterios 6, 15 y 47): soporte, no protegido.

describe('validarRango', () => {
  it('acepta un día, un rango común y el máximo de 93 días', () => {
    expect(validarRango('2026-12-03', '2026-12-03')).toEqual({ valido: true, dias: 1 });
    expect(validarRango('2026-12-01', '2026-12-31')).toEqual({ valido: true, dias: 31 });
    expect(validarRango('2026-09-01', '2026-12-02')).toEqual({ valido: true, dias: 93 });
    expect(MAXIMO_DIAS_REPORTE).toBe(93);
  });

  it('rechaza 94 días', () => {
    const r = validarRango('2026-09-01', '2026-12-03');
    expect(r.valido).toBe(false);
    if (!r.valido) expect(r.errores.map((e) => e.campo)).toEqual(['hasta']);
  });

  it('rechaza un rango invertido', () => {
    const r = validarRango('2026-12-04', '2026-12-03');
    expect(r).toMatchObject({ valido: false, errores: [{ campo: 'hasta' }] });
  });

  it('rechaza fechas que no existen, indicando el campo', () => {
    expect(validarRango('2026-02-30', '2026-03-01')).toMatchObject({
      valido: false,
      errores: [{ campo: 'desde' }],
    });
    const dos = validarRango('2026-13-01', 'no es fecha');
    expect(dos.valido).toBe(false);
    if (!dos.valido) expect(dos.errores.map((e) => e.campo)).toEqual(['desde', 'hasta']);
  });

  it('cruza el fin de año y el año bisiesto', () => {
    expect(validarRango('2025-12-30', '2026-01-02')).toEqual({ valido: true, dias: 4 });
    expect(validarRango('2028-02-28', '2028-03-01')).toEqual({ valido: true, dias: 3 });
  });
});

describe('diasDelRango', () => {
  it('lista cada día en orden, inclusive', () => {
    expect(diasDelRango('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(diasDelRango('2026-12-03', '2026-12-03')).toEqual(['2026-12-03']);
  });

  it('lanza RangeError con un rango inválido', () => {
    expect(() => diasDelRango('2026-12-04', '2026-12-03')).toThrow(RangeError);
    expect(() => diasDelRango('2026-01-01', '2026-12-31')).toThrow(RangeError);
  });
});

describe('sumarDias', () => {
  it('suma y resta días del calendario', () => {
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28');
    expect(sumarDias('2028-03-01', -1)).toBe('2028-02-29');
  });
});

describe('periodosRapidos', () => {
  it('a mitad de semana y de mes', () => {
    // 2026-12-03 es jueves.
    expect(periodosRapidos('2026-12-03')).toEqual([
      { clave: 'HOY', etiqueta: 'Hoy', desde: '2026-12-03', hasta: '2026-12-03' },
      { clave: 'AYER', etiqueta: 'Ayer', desde: '2026-12-02', hasta: '2026-12-02' },
      { clave: 'ESTA_SEMANA', etiqueta: 'Esta semana', desde: '2026-11-30', hasta: '2026-12-03' },
      { clave: 'ESTE_MES', etiqueta: 'Este mes', desde: '2026-12-01', hasta: '2026-12-03' },
      { clave: 'MES_ANTERIOR', etiqueta: 'Mes anterior', desde: '2026-11-01', hasta: '2026-11-30' },
    ]);
  });

  it('en lunes la semana es solo hoy; en domingo, desde el lunes anterior', () => {
    const lunes = periodosRapidos('2026-12-07').find((p) => p.clave === 'ESTA_SEMANA');
    expect(lunes).toMatchObject({ desde: '2026-12-07', hasta: '2026-12-07' });
    const domingo = periodosRapidos('2026-12-06').find((p) => p.clave === 'ESTA_SEMANA');
    expect(domingo).toMatchObject({ desde: '2026-11-30', hasta: '2026-12-06' });
  });

  it('el primer día del año: ayer y el mes anterior cruzan el año', () => {
    const p = periodosRapidos('2027-01-01');
    expect(p.find((x) => x.clave === 'AYER')).toMatchObject({ desde: '2026-12-31' });
    expect(p.find((x) => x.clave === 'MES_ANTERIOR')).toMatchObject({
      desde: '2026-12-01',
      hasta: '2026-12-31',
    });
  });

  it('marzo mira el febrero bisiesto', () => {
    expect(periodosRapidos('2028-03-10').find((x) => x.clave === 'MES_ANTERIOR')).toMatchObject({
      desde: '2028-02-01',
      hasta: '2028-02-29',
    });
  });

  it('todos los periodos son rangos válidos', () => {
    for (const p of periodosRapidos('2026-12-03')) {
      expect(validarRango(p.desde, p.hasta).valido, p.clave).toBe(true);
    }
  });

  it('lanza RangeError con un día inexistente', () => {
    expect(() => periodosRapidos('2026-02-30')).toThrow(RangeError);
  });
});
