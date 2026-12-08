import { describe, expect, it } from 'vitest';
import { diaOperativo } from '../../src';
import { intervaloDeDiasOperativos } from '../../src/reportes';

// Intervalo de instantes de un rango de días operativos (historia 009, criterio 37): soporte, no protegido.

describe('intervaloDeDiasOperativos', () => {
  it('con corte 05:00, el día 3 va de las 05:00 del 3 a las 05:00 del 4 (Lima)', () => {
    const { desde, hasta } = intervaloDeDiasOperativos('2026-12-03', '2026-12-03', '05:00');
    expect(desde.toISOString()).toBe('2026-12-03T10:00:00.000Z');
    expect(hasta.toISOString()).toBe('2026-12-04T10:00:00.000Z');
  });

  it('una anulación de las 02:00 del 4 queda en el día 3 y no en el 4', () => {
    const instante = new Date('2026-12-04T02:00:00-05:00');
    const d3 = intervaloDeDiasOperativos('2026-12-03', '2026-12-03', '05:00');
    const d4 = intervaloDeDiasOperativos('2026-12-04', '2026-12-04', '05:00');
    expect(instante >= d3.desde && instante < d3.hasta).toBe(true);
    expect(instante >= d4.desde && instante < d4.hasta).toBe(false);
  });

  it('es medio abierto: el instante exacto del corte siguiente ya es del día siguiente', () => {
    const { hasta } = intervaloDeDiasOperativos('2026-12-03', '2026-12-03', '05:00');
    expect(diaOperativo(hasta, '05:00')).toBe('2026-12-04');
    expect(diaOperativo(new Date(hasta.getTime() - 1), '05:00')).toBe('2026-12-03');
  });

  it('un rango de varios días cruza el fin de año', () => {
    const { desde, hasta } = intervaloDeDiasOperativos('2026-12-31', '2027-01-01', '00:00');
    expect(desde.toISOString()).toBe('2026-12-31T05:00:00.000Z');
    expect(hasta.toISOString()).toBe('2027-01-02T05:00:00.000Z');
  });

  it('lanza RangeError con una fecha o una hora inválidas', () => {
    expect(() => intervaloDeDiasOperativos('2026-02-30', '2026-03-01', '05:00')).toThrow(
      RangeError,
    );
    expect(() => intervaloDeDiasOperativos('2026-03-01', '2026-03-02', '5')).toThrow(RangeError);
  });
});
