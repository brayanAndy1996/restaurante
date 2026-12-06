// Historia 007, entrega 7b (T27, no protegida): reglas puras de alertas de stock mínimo, criterios 87 y 89.
import { describe, expect, it } from 'vitest';
import { bajoMinimo, cruzaMinimo } from '../../src/inventario';

describe('criterio 87 · bajoMinimo', () => {
  it('con mínimo 12: saldo 12 no está bajo mínimo y saldo 11 sí', () => {
    expect(bajoMinimo(12, 12)).toBe(false);
    expect(bajoMinimo(11, 12)).toBe(true);
    expect(bajoMinimo(13, 12)).toBe(false);
  });

  it('sin mínimo nunca está bajo mínimo', () => {
    expect(bajoMinimo(0, null)).toBe(false);
    expect(bajoMinimo(-50, null)).toBe(false);
  });

  it('un saldo negativo o 0 está bajo cualquier mínimo', () => {
    expect(bajoMinimo(0, 1)).toBe(true);
    expect(bajoMinimo(-5, 1)).toBe(true);
  });

  it.each([
    [1.5, 12],
    [Number.NaN, 12],
    [Number.POSITIVE_INFINITY, 12],
    [5, 1.5],
    [5, Number.NaN],
    ['5', 12],
    [5, '12'],
    [5, undefined],
    [undefined, 12],
  ])('entradas mal formadas (%j, %j) lanzan RangeError', (saldo, minimo) => {
    expect(() => bajoMinimo(saldo as never, minimo as never)).toThrow(RangeError);
  });
});

describe('criterio 89 · cruzaMinimo', () => {
  it('ENTRA cuando pasa de no estar bajo mínimo a estarlo', () => {
    expect(cruzaMinimo(12, 11, 12)).toBe('ENTRA');
    expect(cruzaMinimo(30, 0, 12)).toBe('ENTRA');
  });

  it('SALE cuando pasa de estarlo a no estarlo', () => {
    expect(cruzaMinimo(11, 12, 12)).toBe('SALE');
    expect(cruzaMinimo(-3, 24, 12)).toBe('SALE');
  });

  it('mientras sigue bajo mínimo, no vuelve a avisar', () => {
    expect(cruzaMinimo(11, 10, 12)).toBeNull();
    expect(cruzaMinimo(0, -4, 12)).toBeNull();
    expect(cruzaMinimo(5, 6, 12)).toBeNull();
  });

  it('mientras sigue sobre el mínimo, tampoco avisa', () => {
    expect(cruzaMinimo(30, 20, 12)).toBeNull();
    expect(cruzaMinimo(12, 13, 12)).toBeNull();
  });

  it('sin mínimo, nunca cruza', () => {
    expect(cruzaMinimo(30, -2, null)).toBeNull();
    expect(cruzaMinimo(-2, 30, null)).toBeNull();
  });

  it('un cambio de mínimo se evalúa comparando bajoMinimo con cada mínimo', () => {
    // Saldo 10: con mínimo 5 no está bajo; con 12 sí → el cambio de mínimo lo deja bajo.
    expect(bajoMinimo(10, 5)).toBe(false);
    expect(bajoMinimo(10, 12)).toBe(true);
  });

  it('un saldo que no es entero lanza RangeError', () => {
    expect(() => cruzaMinimo(1.5, 2, 12)).toThrow(RangeError);
    expect(() => cruzaMinimo(1, Number.NaN, 12)).toThrow(RangeError);
    expect(() => cruzaMinimo(1, 2, 1.5)).toThrow(RangeError);
  });
});
