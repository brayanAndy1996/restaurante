// Historia 007, entrega 7b (T27, no protegida): reglas puras de costos, criterios 66 a 70.
import { describe, expect, it } from 'vitest';
import {
  costoDeSalida,
  costoUnitarioDeLinea,
  LIMITE_SALDO,
  promedioCabe,
  promedioTrasAnularIngreso,
  promedioTrasIngreso,
  sumarTotales,
  valorizado,
} from '../../src/inventario';

describe('criterio 66 · costoUnitarioDeLinea', () => {
  it.each([
    ['36.00', 12, '3.000000'],
    ['10.00', 7, '1.428571'],
    ['0.00', 5, '0.000000'],
  ])('(%s, %i) → %s', (costoTotal, cantidad, esperado) => {
    expect(costoUnitarioDeLinea(costoTotal, cantidad)).toBe(esperado);
  });

  it('redondea la mitad hacia arriba al sexto decimal', () => {
    // 1 / 8 = 0.125 (exacto); 0.01 / 16 = 0.000625 (exacto); 0.05 / 32 = 0.0015625 → 0.001563
    expect(costoUnitarioDeLinea('0.05', 32)).toBe('0.001563');
    expect(costoUnitarioDeLinea('1.00', 8)).toBe('0.125000');
  });

  it('acepta los extremos del formato: 8 enteros y 2 decimales, cantidad de 1 a 99999', () => {
    expect(costoUnitarioDeLinea('99999999.99', 1)).toBe('99999999.990000');
    expect(costoUnitarioDeLinea('99999999.99', 99999)).toBe('1000.010000');
    expect(costoUnitarioDeLinea('5', 2)).toBe('2.500000');
  });

  it.each([
    ['', 1],
    ['1.234', 1],
    ['-1.00', 1],
    ['123456789.00', 1],
    ['1,00', 1],
    [' 1.00', 1],
    ['1e3', 1],
    ['10.00', 0],
    ['10.00', -1],
    ['10.00', 1.5],
    ['10.00', 100000],
    ['10.00', Number.NaN],
    ['10.00', Number.POSITIVE_INFINITY],
  ])('(%j, %j) lanza RangeError', (costoTotal, cantidad) => {
    expect(() => costoUnitarioDeLinea(costoTotal, cantidad)).toThrow(RangeError);
  });

  it('un costo que no es texto lanza RangeError', () => {
    expect(() => costoUnitarioDeLinea(10 as unknown as string, 1)).toThrow(RangeError);
    expect(() => costoUnitarioDeLinea(null as unknown as string, 1)).toThrow(RangeError);
  });
});

describe('criterio 67 · promedioTrasIngreso', () => {
  it('con saldo y promedio: (saldo × promedio + costoTotal) / (saldo + cantidad)', () => {
    expect(
      promedioTrasIngreso(
        { saldo: 10, costoPromedio: '2.500000' },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBe('2.772727');
  });

  it('sin promedio, el promedio nuevo es el costo unitario del ingreso', () => {
    expect(
      promedioTrasIngreso({ saldo: 0, costoPromedio: null }, { cantidad: 24, costoTotal: '60.00' }),
    ).toBe('2.500000');
    // Sin promedio pero con saldo positivo (stock de 7a): también el costo del ingreso.
    expect(
      promedioTrasIngreso(
        { saldo: 12, costoPromedio: null },
        { cantidad: 24, costoTotal: '60.00' },
      ),
    ).toBe('2.500000');
  });

  it('con saldo negativo, el promedio nuevo es el costo unitario del ingreso (no mezcla la deuda)', () => {
    expect(
      promedioTrasIngreso(
        { saldo: -3, costoPromedio: '2.500000' },
        { cantidad: 24, costoTotal: '72.00' },
      ),
    ).toBe('3.000000');
  });

  it('con saldo 0 y promedio, también el costo unitario del ingreso', () => {
    expect(
      promedioTrasIngreso(
        { saldo: 0, costoPromedio: '9.000000' },
        { cantidad: 4, costoTotal: '10.00' },
      ),
    ).toBe('2.500000');
  });

  it('un ingreso con costo 0 (bonificación) baja el promedio', () => {
    expect(
      promedioTrasIngreso(
        { saldo: 5, costoPromedio: '2.000000' },
        { cantidad: 5, costoTotal: '0.00' },
      ),
    ).toBe('1.000000');
  });

  it('el ejemplo de la Gaseosa del criterio 80: (34 × 2.5 + 36) / 46', () => {
    expect(
      promedioTrasIngreso(
        { saldo: 34, costoPromedio: '2.500000' },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBe('2.630435');
  });

  it('acepta los extremos del saldo', () => {
    expect(
      promedioTrasIngreso(
        { saldo: LIMITE_SALDO, costoPromedio: '99999999.990000' },
        { cantidad: 99999, costoTotal: '99999999.99' },
      ),
    ).toMatch(/^\d{1,8}\.\d{6}$/);
    expect(
      promedioTrasIngreso(
        { saldo: -LIMITE_SALDO, costoPromedio: '1.000000' },
        { cantidad: 1, costoTotal: '7.00' },
      ),
    ).toBe('7.000000');
  });

  it.each([
    [
      { saldo: 1.5, costoPromedio: '2.000000' },
      { cantidad: 1, costoTotal: '1.00' },
    ],
    [
      { saldo: LIMITE_SALDO + 1, costoPromedio: '2.000000' },
      { cantidad: 1, costoTotal: '1.00' },
    ],
    [
      { saldo: 1, costoPromedio: '2.0000001' },
      { cantidad: 1, costoTotal: '1.00' },
    ],
    [
      { saldo: 1, costoPromedio: '-2.000000' },
      { cantidad: 1, costoTotal: '1.00' },
    ],
    [
      { saldo: 1, costoPromedio: undefined },
      { cantidad: 1, costoTotal: '1.00' },
    ],
    [
      { saldo: 1, costoPromedio: '2.000000' },
      { cantidad: 0, costoTotal: '1.00' },
    ],
    [
      { saldo: 1, costoPromedio: '2.000000' },
      { cantidad: 1, costoTotal: '1.001' },
    ],
    [
      { saldo: 1, costoPromedio: '2.000000' },
      { cantidad: 1, costoTotal: '-1.00' },
    ],
  ])('entrada mal formada lanza RangeError (%j, %j)', (estado, ingreso) => {
    expect(() => promedioTrasIngreso(estado as never, ingreso as never)).toThrow(RangeError);
  });

  it('un estado o una línea que no son objetos lanza RangeError', () => {
    expect(() => promedioTrasIngreso(null as never, { cantidad: 1, costoTotal: '1.00' })).toThrow(
      RangeError,
    );
    expect(() =>
      promedioTrasIngreso({ saldo: 1, costoPromedio: null }, undefined as never),
    ).toThrow(RangeError);
  });
});

describe('criterio 68 · costoDeSalida', () => {
  it('(5, "2.772727") → { "2.772727", "13.86" }', () => {
    expect(costoDeSalida(5, '2.772727')).toEqual({
      costoUnitario: '2.772727',
      costoTotal: '13.86',
    });
  });

  it('sin promedio, los dos null', () => {
    expect(costoDeSalida(5, null)).toEqual({ costoUnitario: null, costoTotal: null });
  });

  it('los ejemplos del criterio 80: 2 × 2.5 = 5.00 y 1 × 2.630435 = 2.63', () => {
    expect(costoDeSalida(2, '2.500000')).toEqual({ costoUnitario: '2.500000', costoTotal: '5.00' });
    expect(costoDeSalida(1, '2.630435')).toEqual({ costoUnitario: '2.630435', costoTotal: '2.63' });
  });

  it('redondea el total a 2 decimales, la mitad hacia arriba', () => {
    // 3 × 0.171667 = 0.515001 → 0.52 ; 1 × 0.005000 = 0.005 → 0.01
    expect(costoDeSalida(3, '0.171667').costoTotal).toBe('0.52');
    expect(costoDeSalida(1, '0.005000').costoTotal).toBe('0.01');
    expect(costoDeSalida(1, '0.004999').costoTotal).toBe('0.00');
  });

  it('un promedio de 0 da costo 0', () => {
    expect(costoDeSalida(7, '0.000000')).toEqual({ costoUnitario: '0.000000', costoTotal: '0.00' });
  });

  it('normaliza el promedio a 6 decimales', () => {
    expect(costoDeSalida(2, '2.5').costoUnitario).toBe('2.500000');
  });

  it('acepta una cantidad de hasta el doble del límite del saldo (un conteo que cruza de un extremo al otro)', () => {
    expect(costoDeSalida(2 * LIMITE_SALDO, '1.000000').costoTotal).toBe('19999998.00');
  });

  it.each([0, -1, 1.5, 2 * LIMITE_SALDO + 1, Number.NaN, Number.POSITIVE_INFINITY])(
    'una cantidad %j lanza RangeError',
    (cantidad) => {
      expect(() => costoDeSalida(cantidad, '1.000000')).toThrow(RangeError);
    },
  );

  it.each(['', '-1.000000', '1.0000001', 'abc', '12345678901234567.000000'])(
    'un promedio %j lanza RangeError',
    (promedio) => {
      expect(() => costoDeSalida(1, promedio)).toThrow(RangeError);
    },
  );
});

describe('criterio 69 · promedioTrasAnularIngreso', () => {
  it('({ 22, "2.772727" }, { 12, "36.00" }) → "2.499999" (el redondeo se acepta)', () => {
    expect(
      promedioTrasAnularIngreso(
        { saldo: 22, costoPromedio: '2.772727' },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBe('2.499999');
  });

  it('si el saldo no queda positivo, el promedio no cambia', () => {
    expect(
      promedioTrasAnularIngreso(
        { saldo: 12, costoPromedio: '3.000000' },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBe('3.000000');
    // Lo vendido mientras tanto deja el saldo por debajo de la cantidad anulada.
    expect(
      promedioTrasAnularIngreso(
        { saldo: 5, costoPromedio: '3.000000' },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBe('3.000000');
    expect(
      promedioTrasAnularIngreso(
        { saldo: -4, costoPromedio: '3.000000' },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBe('3.000000');
  });

  it('sin promedio, no cambia (null)', () => {
    expect(
      promedioTrasAnularIngreso(
        { saldo: 30, costoPromedio: null },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBeNull();
    expect(
      promedioTrasAnularIngreso(
        { saldo: 5, costoPromedio: null },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBeNull();
  });

  it('si el valor que queda sería negativo, el promedio es 0', () => {
    // 20 × 1.00 = 20 menos 36 = -16 → 0.000000
    expect(
      promedioTrasAnularIngreso(
        { saldo: 20, costoPromedio: '1.000000' },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBe('0.000000');
  });

  it('un valor restante exactamente 0 da 0.000000', () => {
    expect(
      promedioTrasAnularIngreso(
        { saldo: 20, costoPromedio: '1.800000' },
        { cantidad: 12, costoTotal: '36.00' },
      ),
    ).toBe('0.000000');
  });

  it('anular un ingreso que se compró al promedio vigente no lo mueve', () => {
    expect(
      promedioTrasAnularIngreso(
        { saldo: 34, costoPromedio: '3.000000' },
        { cantidad: 10, costoTotal: '30.00' },
      ),
    ).toBe('3.000000');
  });

  it.each([
    [
      { saldo: 22.5, costoPromedio: '2.000000' },
      { cantidad: 1, costoTotal: '1.00' },
    ],
    [
      { saldo: 22, costoPromedio: 'x' },
      { cantidad: 1, costoTotal: '1.00' },
    ],
    [
      { saldo: 22, costoPromedio: '2.000000' },
      { cantidad: 100000, costoTotal: '1.00' },
    ],
    [
      { saldo: 22, costoPromedio: '2.000000' },
      { cantidad: 1, costoTotal: '1.0' + '0'.repeat(3) },
    ],
  ])('entrada mal formada lanza RangeError (%j, %j)', (estado, ingreso) => {
    expect(() => promedioTrasAnularIngreso(estado as never, ingreso as never)).toThrow(RangeError);
  });
});

describe('criterio 70 · valorizado', () => {
  it('saldo × promedio con 2 decimales si el saldo es positivo y hay promedio', () => {
    expect(valorizado(24, '2.500000')).toBe('60.00');
    expect(valorizado(34, '2.630435')).toBe('89.43');
    expect(valorizado(3, '0.171667')).toBe('0.52');
  });

  it('"0.00" si el saldo es 0 o negativo (con promedio)', () => {
    expect(valorizado(0, '2.500000')).toBe('0.00');
    expect(valorizado(-3, '2.500000')).toBe('0.00');
  });

  it('null si hay saldo positivo y no hay promedio', () => {
    expect(valorizado(10, null)).toBeNull();
  });

  it('con saldo ≤ 0 y sin promedio, "0.00" (el valorizado de un saldo negativo es 0)', () => {
    expect(valorizado(-3, null)).toBe('0.00');
    expect(valorizado(0, null)).toBe('0.00');
  });

  it('el mayor saldo con el mayor promedio es exacto', () => {
    expect(valorizado(LIMITE_SALDO, '99999999.999999')).toBe('999999899999990.00');
  });

  it.each([1.5, LIMITE_SALDO + 1, -LIMITE_SALDO - 1, Number.NaN])(
    'un saldo %j lanza RangeError',
    (saldo) => {
      expect(() => valorizado(saldo, '1.000000')).toThrow(RangeError);
    },
  );

  it.each(['', '-1.000000', '1.0000001', 'abc'])('un promedio %j lanza RangeError', (promedio) => {
    expect(() => valorizado(1, promedio)).toThrow(RangeError);
  });
});

describe('sumarTotales (el total de un ingreso y el valorizado de la sucursal, criterios 71 y 85)', () => {
  it('suma con 2 decimales sin errores de coma flotante', () => {
    expect(sumarTotales(['0.10', '0.20'])).toBe('0.30');
    expect(sumarTotales(['60.00', '30.5', '1'])).toBe('91.50');
    expect(sumarTotales([])).toBe('0.00');
    expect(sumarTotales(['99999999.99', '99999999.99'])).toBe('199999999.98');
  });

  it.each(['', '-1.00', '1.001', 'abc', '1e3'])('un total %j lanza RangeError', (total) => {
    expect(() => sumarTotales([total])).toThrow(RangeError);
  });
});

describe('promedios de hasta 16 enteros (ronda 1 de 7b, falla F4: el costo nunca rechaza lo que el saldo admite)', () => {
  it('una salida de dos veces el límite del saldo a un promedio de 16 enteros es exacta', () => {
    // 19 999 998 × (10^16 − 10^-6) = 199 999 980 000 000 000 000 000 − 19.999998 = …980.000002
    expect(costoDeSalida(2 * LIMITE_SALDO, '9999999999999999.999999')).toEqual({
      costoUnitario: '9999999999999999.999999',
      costoTotal: '199999979999999999999980.00',
    });
  });

  it('el mayor saldo con un promedio de 16 enteros se valoriza sin lanzar', () => {
    expect(valorizado(LIMITE_SALDO, '9999999999999999.999999')).toBe('99999989999999999999990.00');
  });

  it('anular un ingreso puede dar un promedio de más de 8 enteros: el ejemplo de la prueba protegida', () => {
    // (2 × 99999999.99 − 0.00) / (2 − 1)
    expect(
      promedioTrasAnularIngreso(
        { saldo: 2, costoPromedio: '99999999.990000' },
        { cantidad: 1, costoTotal: '0.00' },
      ),
    ).toBe('199999999.980000');
  });

  it('promedioCabe: hasta 16 enteros y 6 decimales, o null', () => {
    expect(promedioCabe(null)).toBe(true);
    expect(promedioCabe('0.000000')).toBe(true);
    expect(promedioCabe('9999999999999999.999999')).toBe(true);
    expect(promedioCabe('10000000000000000.000000')).toBe(false);
  });

  it('la suma de valorizados enormes no lanza', () => {
    expect(sumarTotales(['99999989999999999999990.00', '99999989999999999999990.00'])).toBe(
      '199999979999999999999980.00',
    );
  });
});
