// spec: 009-reportes (pruebas protegidas)
//
// Ronda 1 de ataque adversarial de 9a, falla F1 (009, criterio 6): ningún rango que el contrato acepta puede hacer
// fallar el cálculo de instantes. `GET /reportes/control` respondía 500 con `hasta` en los últimos días del calendario
// (9999-12-29 a 9999-12-31) porque el día siguiente al último del calendario no existe. Aquí se fija desde el contrato
// público de `@restaurante/dominio/reportes` (`intervaloDeDiasOperativos`, `validarRango`, `diasDelRango`): una fecha
// válida del calendario nunca lanza, aunque sea la última.
//
// Lectura de la especificación: del resultado solo se afirma que son fechas válidas y que `desde` < `hasta` (el
// intervalo es medio abierto y no vacío); no se fija cómo se resuelve el borde del calendario.
import { describe, expect, it } from 'vitest';
import {
  diasDelRango,
  intervaloDeDiasOperativos,
  sumarDias,
  validarRango,
} from '../../src/reportes';

const ULTIMOS_DIAS = ['9999-12-29', '9999-12-30', '9999-12-31'] as const;

describe('F1 · el último día del calendario no rompe el cálculo de instantes', () => {
  it.each(ULTIMOS_DIAS)(
    'intervaloDeDiasOperativos(%s, "05:00") no lanza y da un intervalo válido y no vacío',
    (dia) => {
      let intervalo: { desde: Date; hasta: Date } | undefined;
      expect(() => {
        intervalo = intervaloDeDiasOperativos(dia, dia, '05:00');
      }).not.toThrow();
      const { desde, hasta } = intervalo!;
      expect(Number.isFinite(desde.getTime())).toBe(true);
      expect(Number.isFinite(hasta.getTime())).toBe(true);
      expect(hasta.getTime()).toBeGreaterThan(desde.getTime());
    },
  );

  it('con otra hora de corte (00:00 y 23:59) tampoco lanza con el 9999-12-31', () => {
    for (const corte of ['00:00', '23:59']) {
      expect(() => intervaloDeDiasOperativos('9999-12-31', '9999-12-31', corte)).not.toThrow();
    }
  });

  it('un rango que termina en el último día del calendario tampoco lanza', () => {
    const { desde, hasta } = intervaloDeDiasOperativos('9999-12-20', '9999-12-31', '05:00');
    expect(hasta.getTime()).toBeGreaterThan(desde.getTime());
  });

  it('el inicio del último día sigue siendo el corte de ese día (05:00 de Lima = 10:00 UTC)', () => {
    const { desde } = intervaloDeDiasOperativos('9999-12-31', '9999-12-31', '05:00');
    expect(desde.toISOString()).toBe('9999-12-31T10:00:00.000Z');
  });

  it('validarRango acepta el último día y diasDelRango lo lista', () => {
    expect(validarRango('9999-12-31', '9999-12-31')).toEqual({ valido: true, dias: 1 });
    expect(validarRango('9999-12-29', '9999-12-31')).toEqual({ valido: true, dias: 3 });
    expect(diasDelRango('9999-12-29', '9999-12-31')).toEqual([
      '9999-12-29',
      '9999-12-30',
      '9999-12-31',
    ]);
  });

  it('sumarDias de los días anteriores al último sigue funcionando', () => {
    expect(sumarDias('9999-12-29', 1)).toBe('9999-12-30');
    expect(sumarDias('9999-12-30', 1)).toBe('9999-12-31');
  });
});
