// spec: 007-inventario (pruebas protegidas)
//
// P1 · Criterio 8: las entradas mal formadas de `evaluarSalida`, `evaluarEntrada` y `diferenciaDeConteo` lanzan
// `RangeError` (no se devuelven como resultado): cantidades no enteras o fuera de rango, saldos fuera de
// ±`LIMITE_SALDO`, tipos de control desconocidos, productos repetidos y un producto sin saldo. Los de `cierrePendiente`
// y compañía están en `porciones.spec.ts`.
import { describe, expect, it } from 'vitest';
import type { ParteDeStock } from '../../src';
import {
  diferenciaDeConteo,
  evaluarEntrada,
  evaluarSalida,
  LIMITE_SALDO,
} from '../../src/inventario';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const parte = (parcial: Partial<ParteDeStock> = {}): ParteDeStock => ({
  productoId: A,
  nombre: 'Hamburguesa clásica',
  cantidad: 1,
  tipoControlStock: 'PORCIONES',
  ...parcial,
});

const salida = (
  partes: readonly ParteDeStock[],
  saldos: Record<string, number> | Map<string, number> = { [A]: 10, [B]: 10 },
  bloquearUnidades = false,
) => evaluarSalida({ partes, saldos, bloquearUnidades });

describe('evaluarSalida · RangeError · criterio 8', () => {
  it('una parte que es válida no lanza (control del resto de las pruebas)', () => {
    expect(() => salida([parte()])).not.toThrow();
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, LIMITE_SALDO + 1])(
    'la cantidad %s de una parte es RangeError',
    (cantidad) => {
      expect(() => salida([parte({ cantidad })])).toThrow(RangeError);
    },
  );

  it('la cantidad máxima de una parte (9 999 999) es válida', () => {
    expect(() => salida([parte({ cantidad: LIMITE_SALDO })], { [A]: LIMITE_SALDO })).not.toThrow();
  });

  it('un tipo de control desconocido es RangeError', () => {
    const raro = { tipoControlStock: 'LITROS' } as unknown as Partial<ParteDeStock>;
    expect(() => salida([parte(raro)])).toThrow(RangeError);
  });

  it('un producto repetido en las partes es RangeError', () => {
    expect(() => salida([parte(), parte({ cantidad: 2 })])).toThrow(RangeError);
  });

  it('un producto de las partes sin saldo es RangeError (con objeto plano y con Map)', () => {
    expect(() => salida([parte(), parte({ productoId: B })], { [A]: 10 })).toThrow(RangeError);
    expect(() => salida([parte()], new Map([[B, 10]]))).toThrow(RangeError);
    expect(() => salida([parte()], {})).toThrow(RangeError);
  });

  it.each([LIMITE_SALDO + 1, -(LIMITE_SALDO + 1), 2.5, Number.NaN])(
    'un saldo %s (no entero o fuera de ±9 999 999) es RangeError',
    (saldo) => {
      expect(() => salida([parte()], { [A]: saldo })).toThrow(RangeError);
    },
  );

  it('los saldos en los extremos ±9 999 999 son válidos', () => {
    expect(() =>
      salida([parte({ tipoControlStock: 'UNIDADES' })], { [A]: -LIMITE_SALDO }),
    ).not.toThrow();
    expect(() => salida([parte()], { [A]: LIMITE_SALDO })).not.toThrow();
  });

  it('una regla de negocio incumplida se devuelve como resultado, no como excepción', () => {
    expect(() => salida([parte({ cantidad: 5 })], { [A]: 1 })).not.toThrow();
    expect(salida([parte({ cantidad: 5 })], { [A]: 1 }).ok).toBe(false);
  });
});

describe('evaluarEntrada · RangeError · criterio 8', () => {
  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'la cantidad %s no entera es RangeError',
    (cantidad) => {
      expect(() => evaluarEntrada(10, cantidad)).toThrow(RangeError);
    },
  );

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, LIMITE_SALDO + 1, -(LIMITE_SALDO + 1)])(
    'el saldo %s no entero o fuera de ±9 999 999 es RangeError',
    (saldo) => {
      expect(() => evaluarEntrada(saldo, 1)).toThrow(RangeError);
    },
  );
});

describe('diferenciaDeConteo · RangeError · criterio 8', () => {
  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, LIMITE_SALDO + 1, -(LIMITE_SALDO + 1)])(
    'el saldo vigente %s no entero o fuera de ±9 999 999 es RangeError',
    (saldo) => {
      expect(() => diferenciaDeConteo(saldo, 5)).toThrow(RangeError);
    },
  );

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, LIMITE_SALDO + 1])(
    'la cantidad contada %s no entera o fuera de 0 a 9 999 999 es RangeError',
    (contada) => {
      expect(() => diferenciaDeConteo(5, contada)).toThrow(RangeError);
    },
  );
});
