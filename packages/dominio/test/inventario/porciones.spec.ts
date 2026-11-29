// spec: 007-inventario (pruebas protegidas)
//
// P1 · Criterios 4 y 5 (y 8 en lo que toca a estas funciones): `cierrePendiente`, `saldoVigente` e
// `instanteDeCierre`. Cada ejemplo de la especificación, los bordes de la hora de corte (1 ms antes y en el
// instante), varios días sin movimientos, el reloj hacia atrás y los `RangeError` de entradas mal formadas.
import { describe, expect, it } from 'vitest';
import { diaOperativo } from '../../src';
import {
  cierrePendiente,
  instanteDeCierre,
  LIMITE_SALDO,
  saldoVigente,
  type EstadoDePorciones,
} from '../../src/inventario';

const estado = (parcial: Partial<EstadoDePorciones> = {}): EstadoDePorciones => ({
  tipoControlStock: 'PORCIONES',
  destinoSobrantes: 'MERMA',
  saldo: 6,
  diaDelSaldo: '2026-11-03',
  ...parcial,
});

/** El día calendario siguiente a `dia` (AAAA-MM-DD), calculado sin depender de la regla probada. */
const diaSiguiente = (dia: string): string => {
  const [a, m, d] = dia.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10);
};

describe('cierrePendiente · criterio 4', () => {
  it('PORCIONES con destino MERMA y saldo 6 del día 3, hoy el día 4: MERMA de 6 del día 3', () => {
    expect(cierrePendiente(estado(), '2026-11-04')).toEqual({
      accion: 'MERMA',
      cantidad: 6,
      diaCerrado: '2026-11-03',
    });
  });

  it('el mismo día del saldo no hay cierre pendiente', () => {
    expect(cierrePendiente(estado(), '2026-11-03')).toBeNull();
  });

  it('con destino DIA_SIGUIENTE el cierre es PASAR, sin cantidad', () => {
    expect(cierrePendiente(estado({ destinoSobrantes: 'DIA_SIGUIENTE' }), '2026-11-04')).toEqual({
      accion: 'PASAR',
      diaCerrado: '2026-11-03',
    });
  });

  it('con saldo 0 y destino MERMA el cierre es PASAR (no hay nada que mermar)', () => {
    expect(cierrePendiente(estado({ saldo: 0 }), '2026-11-04')).toEqual({
      accion: 'PASAR',
      diaCerrado: '2026-11-03',
    });
  });

  it('con saldo 0 y destino DIA_SIGUIENTE también es PASAR', () => {
    expect(
      cierrePendiente(estado({ saldo: 0, destinoSobrantes: 'DIA_SIGUIENTE' }), '2026-11-04'),
    ).toEqual({ accion: 'PASAR', diaCerrado: '2026-11-03' });
  });

  it('un producto por UNIDADES no se cierra nunca, ni con saldo positivo ni negativo', () => {
    expect(cierrePendiente(estado({ tipoControlStock: 'UNIDADES' }), '2026-11-04')).toBeNull();
    expect(
      cierrePendiente(estado({ tipoControlStock: 'UNIDADES', saldo: -2 }), '2026-11-04'),
    ).toBeNull();
  });

  it('un producto SIN_CONTROL no se cierra', () => {
    expect(cierrePendiente(estado({ tipoControlStock: 'SIN_CONTROL' }), '2026-11-04')).toBeNull();
  });

  it('con tres días sin movimientos (hoy el día 7) hay una sola MERMA de 6, del día del saldo', () => {
    expect(cierrePendiente(estado(), '2026-11-07')).toEqual({
      accion: 'MERMA',
      cantidad: 6,
      diaCerrado: '2026-11-03',
    });
  });

  it('con diaDelSaldo null no hay cierre pendiente', () => {
    expect(cierrePendiente(estado({ diaDelSaldo: null }), '2026-11-04')).toBeNull();
    expect(cierrePendiente(estado({ diaDelSaldo: null, saldo: 0 }), '2026-11-04')).toBeNull();
  });

  it('con diaDelSaldo posterior a hoy (el reloj retrocedió) no hay cierre pendiente', () => {
    expect(cierrePendiente(estado({ diaDelSaldo: '2026-11-05' }), '2026-11-04')).toBeNull();
    expect(
      cierrePendiente(
        estado({ diaDelSaldo: '2026-11-05', destinoSobrantes: 'DIA_SIGUIENTE' }),
        '2026-11-04',
      ),
    ).toBeNull();
  });

  it('cruza el cambio de mes y de año: saldo del 31 de diciembre, hoy 1 de enero', () => {
    expect(cierrePendiente(estado({ diaDelSaldo: '2026-12-31', saldo: 3 }), '2027-01-01')).toEqual({
      accion: 'MERMA',
      cantidad: 3,
      diaCerrado: '2026-12-31',
    });
  });

  it('acepta el 29 de febrero de un año bisiesto', () => {
    expect(cierrePendiente(estado({ diaDelSaldo: '2028-02-29', saldo: 1 }), '2028-03-01')).toEqual({
      accion: 'MERMA',
      cantidad: 1,
      diaCerrado: '2028-02-29',
    });
  });

  it('un saldo de porciones en el límite (9 999 999) se mermea completo', () => {
    expect(cierrePendiente(estado({ saldo: LIMITE_SALDO }), '2026-11-04')).toEqual({
      accion: 'MERMA',
      cantidad: LIMITE_SALDO,
      diaCerrado: '2026-11-03',
    });
  });

  it('no modifica el estado recibido', () => {
    const e = Object.freeze(estado());
    expect(() => cierrePendiente(e, '2026-11-04')).not.toThrow();
  });

  it('un saldo negativo de porciones es RangeError', () => {
    expect(() => cierrePendiente(estado({ saldo: -1 }), '2026-11-04')).toThrow(RangeError);
  });
});

describe('saldoVigente · criterio 5', () => {
  it('con un cierre MERMA pendiente el saldo vigente es 0', () => {
    expect(saldoVigente(estado(), '2026-11-04')).toBe(0);
  });

  it('con tres días sin movimientos también es 0', () => {
    expect(saldoVigente(estado(), '2026-11-07')).toBe(0);
  });

  it('sin cierre pendiente es el mismo saldo', () => {
    expect(saldoVigente(estado(), '2026-11-03')).toBe(6);
  });

  it('con destino DIA_SIGUIENTE el saldo pasa intacto al día nuevo', () => {
    expect(saldoVigente(estado({ destinoSobrantes: 'DIA_SIGUIENTE' }), '2026-11-04')).toBe(6);
  });

  it('con saldo 0 sigue en 0', () => {
    expect(saldoVigente(estado({ saldo: 0 }), '2026-11-04')).toBe(0);
  });

  it('las unidades conservan su saldo, también el negativo', () => {
    expect(saldoVigente(estado({ tipoControlStock: 'UNIDADES', saldo: 24 }), '2026-11-04')).toBe(
      24,
    );
    expect(saldoVigente(estado({ tipoControlStock: 'UNIDADES', saldo: -2 }), '2026-11-04')).toBe(
      -2,
    );
  });

  it('con diaDelSaldo null o posterior a hoy es el mismo saldo', () => {
    expect(saldoVigente(estado({ diaDelSaldo: null }), '2026-11-04')).toBe(6);
    expect(saldoVigente(estado({ diaDelSaldo: '2026-11-05' }), '2026-11-04')).toBe(6);
  });

  it('un saldo negativo de porciones es RangeError', () => {
    expect(() => saldoVigente(estado({ saldo: -3 }), '2026-11-04')).toThrow(RangeError);
  });
});

describe('instanteDeCierre · criterio 5', () => {
  it("('2026-11-03', '05:00') es las 05:00 de Lima del día 4: 2026-11-04T10:00:00.000Z", () => {
    expect(instanteDeCierre('2026-11-03', '05:00').toISOString()).toBe('2026-11-04T10:00:00.000Z');
  });

  it("('2026-12-31', '00:30') cruza el año: 2027-01-01T05:30:00.000Z", () => {
    expect(instanteDeCierre('2026-12-31', '00:30').toISOString()).toBe('2027-01-01T05:30:00.000Z');
  });

  it('con hora de corte 00:00 el día siguiente empieza a medianoche de Lima (05:00 UTC)', () => {
    expect(instanteDeCierre('2026-11-03', '00:00').toISOString()).toBe('2026-11-04T05:00:00.000Z');
  });

  it('con hora de corte 23:59 sigue siendo el día siguiente a las 23:59 de Lima', () => {
    expect(instanteDeCierre('2026-11-03', '23:59').toISOString()).toBe('2026-11-05T04:59:00.000Z');
  });

  it('cruza fin de mes y el 29 de febrero', () => {
    expect(instanteDeCierre('2026-11-30', '05:00').toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(instanteDeCierre('2028-02-28', '05:00').toISOString()).toBe('2028-02-29T10:00:00.000Z');
    expect(instanteDeCierre('2028-02-29', '05:00').toISOString()).toBe('2028-03-01T10:00:00.000Z');
  });

  it('devuelve un Date nuevo con milisegundos en cero', () => {
    const instante = instanteDeCierre('2026-11-03', '05:00');
    expect(instante).toBeInstanceOf(Date);
    expect(instante.getUTCMilliseconds()).toBe(0);
  });

  describe('bordes de la hora de corte', () => {
    const casos: Array<[string, string]> = [
      ['2026-11-03', '05:00'],
      ['2026-12-31', '00:30'],
      ['2026-11-03', '00:00'],
      ['2026-11-03', '23:59'],
      ['2028-02-28', '04:15'],
      ['2026-03-01', '12:00'],
    ];

    it.each(casos)(
      '(%s, %s): en el instante empieza el día siguiente y 1 ms antes sigue el día cerrado',
      (d, h) => {
        const instante = instanteDeCierre(d, h);
        expect(diaOperativo(instante, h)).toBe(diaSiguiente(d));
        expect(diaOperativo(new Date(instante.getTime() - 1), h)).toBe(d);
      },
    );

    it('para 60 días y todas las horas de corte de un ciclo, cumple las dos igualdades', () => {
      const horas = ['00:00', '00:01', '03:30', '05:00', '11:59', '12:00', '18:45', '23:59'];
      for (let i = 0; i < 60; i += 1) {
        const dia = new Date(Date.UTC(2026, 10, 1 + i * 7)).toISOString().slice(0, 10);
        for (const hora of horas) {
          const instante = instanteDeCierre(dia, hora);
          expect(diaOperativo(instante, hora)).toBe(diaSiguiente(dia));
          expect(diaOperativo(new Date(instante.getTime() - 1), hora)).toBe(dia);
        }
      }
    });
  });
});

describe('entradas mal formadas · criterio 8 (porciones)', () => {
  it.each([
    '2026-02-30',
    '2026-13-01',
    '2026-11-3',
    '2026-11-00',
    '03-11-2026',
    '',
    'hoy',
    '2026-11-03T05:00',
  ])(
    'el día "%s" mal formado es RangeError en hoy, en el día del saldo y en instanteDeCierre',
    (malo) => {
      expect(() => cierrePendiente(estado(), malo)).toThrow(RangeError);
      expect(() => saldoVigente(estado(), malo)).toThrow(RangeError);
      expect(() => cierrePendiente(estado({ diaDelSaldo: malo }), '2026-11-04')).toThrow(
        RangeError,
      );
      expect(() => saldoVigente(estado({ diaDelSaldo: malo }), '2026-11-04')).toThrow(RangeError);
      expect(() => instanteDeCierre(malo, '05:00')).toThrow(RangeError);
    },
  );

  it('el 29 de febrero de un año no bisiesto es RangeError', () => {
    expect(() => cierrePendiente(estado(), '2027-02-29')).toThrow(RangeError);
    expect(() => instanteDeCierre('2027-02-29', '05:00')).toThrow(RangeError);
  });

  it.each(['5:00', '24:00', '05:60', '05', '', 'cinco', '05:00:00'])(
    'la hora de corte "%s" mal formada es RangeError',
    (mala) => {
      expect(() => instanteDeCierre('2026-11-03', mala)).toThrow(RangeError);
    },
  );

  it('un tipo de control desconocido es RangeError', () => {
    const raro = { tipoControlStock: 'LITROS' } as unknown as Partial<EstadoDePorciones>;
    expect(() => cierrePendiente(estado(raro), '2026-11-04')).toThrow(RangeError);
    expect(() => saldoVigente(estado(raro), '2026-11-04')).toThrow(RangeError);
  });

  it('un destino de sobrantes desconocido es RangeError', () => {
    const raro = { destinoSobrantes: 'REGALAR' } as unknown as Partial<EstadoDePorciones>;
    expect(() => cierrePendiente(estado(raro), '2026-11-04')).toThrow(RangeError);
    expect(() => saldoVigente(estado(raro), '2026-11-04')).toThrow(RangeError);
  });

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, LIMITE_SALDO + 1, -(LIMITE_SALDO + 1)])(
    'un saldo %s (no entero o fuera de ±9 999 999) es RangeError',
    (saldo) => {
      expect(() => cierrePendiente(estado({ saldo }), '2026-11-04')).toThrow(RangeError);
      expect(() => saldoVigente(estado({ saldo }), '2026-11-04')).toThrow(RangeError);
    },
  );
});
