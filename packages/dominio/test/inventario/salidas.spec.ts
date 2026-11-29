// spec: 007-inventario (pruebas protegidas)
//
// P1 · Criterios 6 y 7: `evaluarSalida` (E1 y E2 con el stock inicial, bloqueo de porciones, unidades con y sin
// bloqueo, saldos negativos, varios faltantes en orden, qué se agota, `CANTIDAD_FUERA_DE_RANGO`), `evaluarEntrada`
// y `diferenciaDeConteo`; y una propiedad con semilla fija sobre partes y saldos al azar.
import { describe, expect, it } from 'vitest';
import type { ParteDeStock } from '../../src';
import {
  diferenciaDeConteo,
  evaluarEntrada,
  evaluarSalida,
  LIMITE_SALDO,
  type ResultadoDeSalida,
} from '../../src/inventario';

const ID = {
  hamburguesa: '11111111-1111-4111-8111-111111111111',
  cerveza: '22222222-2222-4222-8222-222222222222',
  huevo: '33333333-3333-4333-8333-333333333333',
  gaseosa: '44444444-4444-4444-8444-444444444444',
  menu: '55555555-5555-4555-8555-555555555555',
  refresco: '66666666-6666-4666-8666-666666666666',
  sopa: '77777777-7777-4777-8777-777777777777',
  aji: '88888888-8888-4888-8888-888888888888',
  chicha: '99999999-9999-4999-8999-999999999999',
  incaKola: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
};

const porcion = (productoId: string, nombre: string, cantidad: number): ParteDeStock => ({
  productoId,
  nombre,
  cantidad,
  tipoControlStock: 'PORCIONES',
});
const unidad = (productoId: string, nombre: string, cantidad: number): ParteDeStock => ({
  productoId,
  nombre,
  cantidad,
  tipoControlStock: 'UNIDADES',
});

/** Stock inicial de S1 de la especificación (después de la carga y del conteo). */
const STOCK_INICIAL: Record<string, number> = {
  [ID.hamburguesa]: 10,
  [ID.chicha]: 10,
  [ID.menu]: 20,
  [ID.refresco]: 20,
  [ID.sopa]: 15,
  [ID.aji]: 8,
  [ID.incaKola]: 24,
  [ID.cerveza]: 24,
  [ID.huevo]: 30,
  [ID.gaseosa]: 12,
};

// Envío E1: Combo hamburguesa (Cerveza, Ensalada) × 3, Lomo saltado (3/4, Huevo) × 1, Gaseosa 1 L × 2. Las partes
// con control, ya sumadas por producto.
const PARTES_E1: ParteDeStock[] = [
  porcion(ID.hamburguesa, 'Hamburguesa clásica', 3),
  unidad(ID.cerveza, 'Cerveza Pilsen', 3),
  unidad(ID.huevo, 'Huevo frito', 1),
  unidad(ID.gaseosa, 'Gaseosa 1 L', 2),
];
// Envío E2: Menú del día (Sopa, Ají de gallina) × 2.
const PARTES_E2: ParteDeStock[] = [
  porcion(ID.menu, 'Menú del día', 2),
  porcion(ID.refresco, 'Refresco del día', 2),
  porcion(ID.sopa, 'Sopa de casa', 2),
  porcion(ID.aji, 'Ají de gallina', 2),
];

const evaluar = (
  partes: readonly ParteDeStock[],
  saldos: Readonly<Record<string, number>>,
  bloquearUnidades = false,
): ResultadoDeSalida => evaluarSalida({ partes, saldos, bloquearUnidades });

describe('evaluarSalida · ejemplos con el stock inicial · criterio 6', () => {
  it('E1: Hamburguesa 10 → 7, Cerveza 24 → 21, Huevo frito 30 → 29, Gaseosa 12 → 10; ninguno se agota', () => {
    expect(evaluar(PARTES_E1, STOCK_INICIAL)).toEqual({
      ok: true,
      resultado: [
        { productoId: ID.hamburguesa, saldoAntes: 10, saldoDespues: 7, seAgota: false },
        { productoId: ID.cerveza, saldoAntes: 24, saldoDespues: 21, seAgota: false },
        { productoId: ID.huevo, saldoAntes: 30, saldoDespues: 29, seAgota: false },
        { productoId: ID.gaseosa, saldoAntes: 12, saldoDespues: 10, seAgota: false },
      ],
    });
  });

  it('E1 con bloqueo de unidades da lo mismo (alcanza)', () => {
    expect(evaluar(PARTES_E1, STOCK_INICIAL, true)).toEqual(
      evaluar(PARTES_E1, STOCK_INICIAL, false),
    );
  });

  it('E2: Menú 20 → 18, Refresco 20 → 18, Sopa 15 → 13, Ají 8 → 6', () => {
    expect(evaluar(PARTES_E2, STOCK_INICIAL)).toEqual({
      ok: true,
      resultado: [
        { productoId: ID.menu, saldoAntes: 20, saldoDespues: 18, seAgota: false },
        { productoId: ID.refresco, saldoAntes: 20, saldoDespues: 18, seAgota: false },
        { productoId: ID.sopa, saldoAntes: 15, saldoDespues: 13, seAgota: false },
        { productoId: ID.aji, saldoAntes: 8, saldoDespues: 6, seAgota: false },
      ],
    });
  });

  it('el resultado sigue el orden de las partes, no el de los saldos ni el alfabético', () => {
    const partes = [
      unidad(ID.gaseosa, 'Gaseosa 1 L', 1),
      porcion(ID.hamburguesa, 'Hamburguesa clásica', 1),
      unidad(ID.cerveza, 'Cerveza Pilsen', 1),
    ];
    const r = evaluar(partes, STOCK_INICIAL);
    expect(r).toEqual({
      ok: true,
      resultado: [
        { productoId: ID.gaseosa, saldoAntes: 12, saldoDespues: 11, seAgota: false },
        { productoId: ID.hamburguesa, saldoAntes: 10, saldoDespues: 9, seAgota: false },
        { productoId: ID.cerveza, saldoAntes: 24, saldoDespues: 23, seAgota: false },
      ],
    });
  });

  it('partes vacías: { ok: true, resultado: [] }', () => {
    expect(evaluar([], {})).toEqual({ ok: true, resultado: [] });
    expect(evaluar([], STOCK_INICIAL, true)).toEqual({ ok: true, resultado: [] });
  });

  it('acepta los saldos como Map o como objeto plano, con el mismo resultado', () => {
    const mapa = new Map(Object.entries(STOCK_INICIAL));
    expect(evaluarSalida({ partes: PARTES_E1, saldos: mapa, bloquearUnidades: false })).toEqual(
      evaluar(PARTES_E1, STOCK_INICIAL),
    );
  });

  it('no modifica las partes ni los saldos recibidos', () => {
    const partes = Object.freeze(PARTES_E1.map((p) => Object.freeze({ ...p })));
    const saldos = Object.freeze({ ...STOCK_INICIAL });
    expect(() => evaluarSalida({ partes, saldos, bloquearUnidades: true })).not.toThrow();
    expect(saldos[ID.hamburguesa]).toBe(10);
  });
});

describe('evaluarSalida · bloqueo de porciones · criterio 6', () => {
  it('Hamburguesa con saldo 2 y pedido 3 → STOCK_INSUFICIENTE con un faltante { disponible 2, pedido 3 }', () => {
    expect(evaluar(PARTES_E1, { ...STOCK_INICIAL, [ID.hamburguesa]: 2 })).toEqual({
      ok: false,
      codigo: 'STOCK_INSUFICIENTE',
      faltantes: [
        { productoId: ID.hamburguesa, nombre: 'Hamburguesa clásica', disponible: 2, pedido: 3 },
      ],
    });
  });

  it('Hamburguesa con saldo 3 y pedido 3 → saldoDespues 0 y seAgota true', () => {
    const r = evaluar(PARTES_E1, { ...STOCK_INICIAL, [ID.hamburguesa]: 3 });
    expect(r).toEqual({
      ok: true,
      resultado: [
        { productoId: ID.hamburguesa, saldoAntes: 3, saldoDespues: 0, seAgota: true },
        { productoId: ID.cerveza, saldoAntes: 24, saldoDespues: 21, seAgota: false },
        { productoId: ID.huevo, saldoAntes: 30, saldoDespues: 29, seAgota: false },
        { productoId: ID.gaseosa, saldoAntes: 12, saldoDespues: 10, seAgota: false },
      ],
    });
  });

  it('una porción que nunca se cargó (saldo 0) y pedido 1 es un faltante con disponible 0', () => {
    expect(evaluar([porcion(ID.chicha, 'Chicha morada', 1)], { [ID.chicha]: 0 })).toEqual({
      ok: false,
      codigo: 'STOCK_INSUFICIENTE',
      faltantes: [{ productoId: ID.chicha, nombre: 'Chicha morada', disponible: 0, pedido: 1 }],
    });
  });

  it('Hamburguesa 2 y Chicha 0 en el mismo envío → dos faltantes, Chicha morada primero (por nombre)', () => {
    const partes = [
      porcion(ID.hamburguesa, 'Hamburguesa clásica', 3),
      porcion(ID.chicha, 'Chicha morada', 1),
    ];
    expect(evaluar(partes, { [ID.hamburguesa]: 2, [ID.chicha]: 0 })).toEqual({
      ok: false,
      codigo: 'STOCK_INSUFICIENTE',
      faltantes: [
        { productoId: ID.chicha, nombre: 'Chicha morada', disponible: 0, pedido: 1 },
        { productoId: ID.hamburguesa, nombre: 'Hamburguesa clásica', disponible: 2, pedido: 3 },
      ],
    });
  });

  it('con el mismo nombre se ordenan por productoId', () => {
    const a = '00000000-0000-4000-8000-00000000000a';
    const b = 'ffffffff-ffff-4fff-8fff-fffffffffffe';
    const partes = [porcion(b, 'Sopa de casa', 2), porcion(a, 'Sopa de casa', 2)];
    const r = evaluar(partes, { [a]: 1, [b]: 0 });
    expect(r).toEqual({
      ok: false,
      codigo: 'STOCK_INSUFICIENTE',
      faltantes: [
        { productoId: a, nombre: 'Sopa de casa', disponible: 1, pedido: 2 },
        { productoId: b, nombre: 'Sopa de casa', disponible: 0, pedido: 2 },
      ],
    });
  });

  it('un faltante de porciones rechaza todo: no hay resultado parcial', () => {
    const r = evaluar(PARTES_E2, { ...STOCK_INICIAL, [ID.aji]: 1 });
    expect(r).toEqual({
      ok: false,
      codigo: 'STOCK_INSUFICIENTE',
      faltantes: [{ productoId: ID.aji, nombre: 'Ají de gallina', disponible: 1, pedido: 2 }],
    });
    expect(r).not.toHaveProperty('resultado');
  });
});

describe('evaluarSalida · unidades con y sin bloqueo · criterio 6', () => {
  const gaseosa3 = [unidad(ID.gaseosa, 'Gaseosa 1 L', 3)];

  it('Gaseosa con saldo 1 y pedido 3, sin bloqueo: saldoDespues −2 y no se agota', () => {
    expect(evaluar(gaseosa3, { [ID.gaseosa]: 1 }, false)).toEqual({
      ok: true,
      resultado: [{ productoId: ID.gaseosa, saldoAntes: 1, saldoDespues: -2, seAgota: false }],
    });
  });

  it('Gaseosa con saldo 1 y pedido 3, con bloqueo: faltante { disponible 1, pedido 3 }', () => {
    expect(evaluar(gaseosa3, { [ID.gaseosa]: 1 }, true)).toEqual({
      ok: false,
      codigo: 'STOCK_INSUFICIENTE',
      faltantes: [{ productoId: ID.gaseosa, nombre: 'Gaseosa 1 L', disponible: 1, pedido: 3 }],
    });
  });

  it('Gaseosa con saldo −2, pedido 1, con bloqueo: faltante con disponible 0', () => {
    expect(evaluar([unidad(ID.gaseosa, 'Gaseosa 1 L', 1)], { [ID.gaseosa]: -2 }, true)).toEqual({
      ok: false,
      codigo: 'STOCK_INSUFICIENTE',
      faltantes: [{ productoId: ID.gaseosa, nombre: 'Gaseosa 1 L', disponible: 0, pedido: 1 }],
    });
  });

  it('Gaseosa con saldo −2, pedido 1, sin bloqueo: saldoDespues −3', () => {
    expect(evaluar([unidad(ID.gaseosa, 'Gaseosa 1 L', 1)], { [ID.gaseosa]: -2 }, false)).toEqual({
      ok: true,
      resultado: [{ productoId: ID.gaseosa, saldoAntes: -2, saldoDespues: -3, seAgota: false }],
    });
  });

  it('una unidad que llega justo a 0 no se agota, con o sin bloqueo (solo las porciones se agotan)', () => {
    const partes = [unidad(ID.gaseosa, 'Gaseosa 1 L', 3)];
    for (const bloquear of [false, true]) {
      expect(evaluar(partes, { [ID.gaseosa]: 3 }, bloquear)).toEqual({
        ok: true,
        resultado: [{ productoId: ID.gaseosa, saldoAntes: 3, saldoDespues: 0, seAgota: false }],
      });
    }
  });

  it('con bloqueo, el faltante de unidades y el de porciones salen juntos, ordenados por nombre', () => {
    const partes = [
      porcion(ID.hamburguesa, 'Hamburguesa clásica', 3),
      unidad(ID.gaseosa, 'Gaseosa 1 L', 5),
      unidad(ID.cerveza, 'Cerveza Pilsen', 1),
    ];
    expect(
      evaluar(partes, { [ID.hamburguesa]: 2, [ID.gaseosa]: 4, [ID.cerveza]: 24 }, true),
    ).toEqual({
      ok: false,
      codigo: 'STOCK_INSUFICIENTE',
      faltantes: [
        { productoId: ID.gaseosa, nombre: 'Gaseosa 1 L', disponible: 4, pedido: 5 },
        { productoId: ID.hamburguesa, nombre: 'Hamburguesa clásica', disponible: 2, pedido: 3 },
      ],
    });
  });

  it('sin bloqueo, solo la porción es faltante: las unidades que avisan no aparecen', () => {
    const partes = [
      porcion(ID.hamburguesa, 'Hamburguesa clásica', 3),
      unidad(ID.gaseosa, 'Gaseosa 1 L', 5),
    ];
    expect(evaluar(partes, { [ID.hamburguesa]: 2, [ID.gaseosa]: 4 }, false)).toEqual({
      ok: false,
      codigo: 'STOCK_INSUFICIENTE',
      faltantes: [
        { productoId: ID.hamburguesa, nombre: 'Hamburguesa clásica', disponible: 2, pedido: 3 },
      ],
    });
  });
});

describe('evaluarSalida · CANTIDAD_FUERA_DE_RANGO · criterio 6', () => {
  it('un saldoDespues por debajo de −9 999 999 devuelve los productos fuera de rango', () => {
    const partes = [unidad(ID.gaseosa, 'Gaseosa 1 L', 10)];
    expect(evaluar(partes, { [ID.gaseosa]: -9_999_990 }, false)).toEqual({
      ok: false,
      codigo: 'CANTIDAD_FUERA_DE_RANGO',
      productoIds: [ID.gaseosa],
    });
  });

  it('justo en −9 999 999 todavía es válido', () => {
    const partes = [unidad(ID.gaseosa, 'Gaseosa 1 L', 9)];
    expect(evaluar(partes, { [ID.gaseosa]: -9_999_990 }, false)).toEqual({
      ok: true,
      resultado: [
        {
          productoId: ID.gaseosa,
          saldoAntes: -9_999_990,
          saldoDespues: -LIMITE_SALDO,
          seAgota: false,
        },
      ],
    });
  });

  it('un solo punto más allá del límite ya es fuera de rango', () => {
    const partes = [unidad(ID.gaseosa, 'Gaseosa 1 L', 10)];
    expect(evaluar(partes, { [ID.gaseosa]: -9_999_990 }, false)).toEqual({
      ok: false,
      codigo: 'CANTIDAD_FUERA_DE_RANGO',
      productoIds: [ID.gaseosa],
    });
  });

  it('con varios productos fuera de rango trae a todos, y no a los que están bien', () => {
    const partes = [
      unidad(ID.gaseosa, 'Gaseosa 1 L', 10),
      unidad(ID.cerveza, 'Cerveza Pilsen', 1),
      unidad(ID.huevo, 'Huevo frito', 5),
    ];
    const r = evaluar(
      partes,
      { [ID.gaseosa]: -LIMITE_SALDO, [ID.cerveza]: 24, [ID.huevo]: -LIMITE_SALDO },
      false,
    );
    expect(r.ok).toBe(false);
    if (r.ok || r.codigo !== 'CANTIDAD_FUERA_DE_RANGO')
      throw new Error('Se esperaba CANTIDAD_FUERA_DE_RANGO');
    expect([...r.productoIds].sort()).toEqual([ID.gaseosa, ID.huevo].sort());
  });
});

describe('evaluarSalida · propiedades con semilla fija · criterio 6', () => {
  // mulberry32: generador pseudoaleatorio determinista.
  const semilla = (valor: number): (() => number) => {
    let a = valor >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const entero = (rnd: () => number, min: number, max: number): number =>
    min + Math.floor(rnd() * (max - min + 1));

  it('para 500 envíos y saldos al azar, el resultado cumple las reglas del criterio 6', () => {
    const rnd = semilla(20261129);
    for (let vuelta = 0; vuelta < 500; vuelta += 1) {
      const cuantas = entero(rnd, 0, 8);
      const partes: ParteDeStock[] = [];
      const saldos: Record<string, number> = {};
      for (let i = 0; i < cuantas; i += 1) {
        const productoId = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
        const esPorcion = rnd() < 0.5;
        const nombre = `Producto ${String.fromCharCode(65 + entero(rnd, 0, 5))}`;
        const cantidad = entero(rnd, 1, 12);
        partes.push(
          esPorcion ? porcion(productoId, nombre, cantidad) : unidad(productoId, nombre, cantidad),
        );
        saldos[productoId] = entero(rnd, -5, 14);
      }
      const bloquearUnidades = rnd() < 0.5;
      const r = evaluarSalida({ partes, saldos, bloquearUnidades });

      const quedaNegativo = partes.filter(
        (p) =>
          (p.tipoControlStock === 'PORCIONES' || bloquearUnidades) &&
          (saldos[p.productoId] as number) - p.cantidad < 0,
      );
      if (quedaNegativo.length === 0) {
        if (!r.ok) throw new Error(`Vuelta ${vuelta}: se esperaba ok y se obtuvo ${r.codigo}`);
        expect(r.resultado).toHaveLength(partes.length);
        r.resultado.forEach((res, i) => {
          const parte = partes[i] as ParteDeStock;
          const antes = saldos[parte.productoId] as number;
          expect(res.productoId).toBe(parte.productoId);
          expect(res.saldoAntes).toBe(antes);
          expect(res.saldoDespues).toBe(antes - parte.cantidad);
          expect(res.seAgota).toBe(
            parte.tipoControlStock === 'PORCIONES' && antes - parte.cantidad === 0,
          );
          if (parte.tipoControlStock === 'PORCIONES')
            expect(res.saldoDespues).toBeGreaterThanOrEqual(0);
        });
      } else {
        if (r.ok || r.codigo !== 'STOCK_INSUFICIENTE') {
          throw new Error(`Vuelta ${vuelta}: se esperaba STOCK_INSUFICIENTE`);
        }
        expect(r.faltantes.map((f) => f.productoId).sort()).toEqual(
          quedaNegativo.map((p) => p.productoId).sort(),
        );
        for (const f of r.faltantes) {
          const parte = partes.find((p) => p.productoId === f.productoId) as ParteDeStock;
          expect(f.nombre).toBe(parte.nombre);
          expect(f.pedido).toBe(parte.cantidad);
          expect(f.disponible).toBe(Math.max(0, saldos[f.productoId] as number));
          expect(f.disponible).toBeLessThan(f.pedido);
        }
        const ordenados = [...r.faltantes].sort((x, y) =>
          x.nombre < y.nombre ? -1 : x.nombre > y.nombre ? 1 : x.productoId < y.productoId ? -1 : 1,
        );
        expect(r.faltantes).toEqual(ordenados);
      }
    }
  });
});

describe('evaluarEntrada · criterio 7', () => {
  it('suma la cantidad al saldo', () => {
    expect(evaluarEntrada(10, 5)).toEqual({ ok: true, saldoDespues: 15 });
    expect(evaluarEntrada(0, 20)).toEqual({ ok: true, saldoDespues: 20 });
  });

  it('sobre un saldo negativo (unidades vendidas de más) sigue sumando', () => {
    expect(evaluarEntrada(-2, 7)).toEqual({ ok: true, saldoDespues: 5 });
    expect(evaluarEntrada(-LIMITE_SALDO, 1)).toEqual({ ok: true, saldoDespues: -LIMITE_SALDO + 1 });
  });

  it('llegar justo a 9 999 999 es válido', () => {
    expect(evaluarEntrada(LIMITE_SALDO - 1, 1)).toEqual({ ok: true, saldoDespues: LIMITE_SALDO });
    expect(evaluarEntrada(0, LIMITE_SALDO)).toEqual({ ok: true, saldoDespues: LIMITE_SALDO });
  });

  it('pasar de 9 999 999 es CANTIDAD_FUERA_DE_RANGO', () => {
    expect(evaluarEntrada(LIMITE_SALDO, 1)).toEqual({
      ok: false,
      codigo: 'CANTIDAD_FUERA_DE_RANGO',
    });
    expect(evaluarEntrada(5_000_000, 5_000_000)).toEqual({
      ok: false,
      codigo: 'CANTIDAD_FUERA_DE_RANGO',
    });
    expect(evaluarEntrada(1, LIMITE_SALDO)).toEqual({
      ok: false,
      codigo: 'CANTIDAD_FUERA_DE_RANGO',
    });
  });
});

describe('diferenciaDeConteo · criterio 7', () => {
  it('(10, 7) → −3', () => {
    expect(diferenciaDeConteo(10, 7)).toBe(-3);
  });

  it('(−2, 5) → 7', () => {
    expect(diferenciaDeConteo(-2, 5)).toBe(7);
  });

  it('(4, 4) → 0 (sin diferencia)', () => {
    expect(diferenciaDeConteo(4, 4)).toBe(0);
  });

  it('contar 0 y contar el máximo son válidos', () => {
    expect(diferenciaDeConteo(12, 0)).toBe(-12);
    expect(diferenciaDeConteo(0, LIMITE_SALDO)).toBe(LIMITE_SALDO);
  });

  it('una contada fuera de 0 a 9 999 999 o no entera es RangeError', () => {
    expect(() => diferenciaDeConteo(10, -1)).toThrow(RangeError);
    expect(() => diferenciaDeConteo(10, LIMITE_SALDO + 1)).toThrow(RangeError);
    expect(() => diferenciaDeConteo(10, 2.5)).toThrow(RangeError);
    expect(() => diferenciaDeConteo(10, Number.NaN)).toThrow(RangeError);
  });
});
