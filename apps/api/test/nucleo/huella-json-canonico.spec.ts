// Pruebas del desarrollador (no protegidas): `jsonCanonico` y `huellaDeEntrada` de la idempotencia. El texto canónico de
// los cuerpos legítimos no puede cambiar (hay claves guardadas 24 h y huellas persistidas por varios módulos), y un
// cuerpo muy anidado se rechaza con 400 `DATOS_INVALIDOS` en lugar de desbordar la pila.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ErrorAplicacion } from '../../src/nucleo/errores/error-aplicacion';
import {
  PROFUNDIDAD_MAXIMA_JSON_CANONICO,
  huellaDeEntrada,
  jsonCanonico,
} from '../../src/nucleo/idempotencia';

/** Copia literal de la implementación anterior (recursiva y sin límite): la referencia de "byte a byte". */
function jsonCanonicoAnterior(valor: unknown): string {
  if (valor === null || typeof valor !== 'object') return JSON.stringify(valor ?? null);
  if (Array.isArray(valor)) return `[${valor.map((v) => jsonCanonicoAnterior(v)).join(',')}]`;
  const objeto = valor as Record<string, unknown>;
  const claves = Object.keys(objeto)
    .filter((clave) => objeto[clave] !== undefined)
    .sort();
  return `{${claves.map((clave) => `${JSON.stringify(clave)}:${jsonCanonicoAnterior(objeto[clave])}`).join(',')}}`;
}

const anidar = (n: number): unknown => {
  let valor: unknown = 1;
  for (let i = 0; i < n; i++) valor = [valor];
  return valor;
};

const anidarObjetos = (n: number): unknown => {
  let valor: unknown = 'x';
  for (let i = 0; i < n; i++) valor = { a: valor };
  return valor;
};

const CASOS: [string, unknown][] = [
  ['null', null],
  ['undefined', undefined],
  ['número', 12.5],
  ['texto con comillas y tildes', 'ñandú "uno"\n'],
  ['booleano', false],
  ['arreglo vacío', []],
  ['objeto vacío', {}],
  ['arreglo con undefined y null', [undefined, null, 1]],
  ['claves desordenadas', { z: 1, a: { y: [3, { b: 2, a: 1 }], x: null }, m: 'texto' }],
  [
    'orden de comanda típica',
    {
      id: '0b6f3c2e-0000-4000-8000-000000000001',
      lineas: [
        { productoId: 'p1', cantidad: 2, modificadores: [{ id: 'm2' }, { id: 'm1' }], nota: null },
        { cantidad: 1, productoId: 'p2', nota: 'sin cebolla' },
      ],
      mesaId: undefined,
    },
  ],
  ['claves con caracteres especiales', { 'a"b': 1, ñ: 2, '': 3 }],
];

describe('jsonCanonico', () => {
  it.each(CASOS)('da el mismo texto que la implementación anterior: %s', (_nombre, valor) => {
    expect(jsonCanonico(valor)).toBe(jsonCanonicoAnterior(valor));
  });

  it('textos canónicos fijos (no deben cambiar nunca)', () => {
    expect(jsonCanonico(undefined)).toBe('null');
    expect(jsonCanonico({ b: 1, a: [2, { d: 4, c: 3 }] })).toBe('{"a":[2,{"c":3,"d":4}],"b":1}');
    expect(jsonCanonico([undefined, 'x'])).toBe('[null,"x"]');
  });

  it('ordena las claves: el mismo contenido en otro orden da el mismo texto', () => {
    expect(jsonCanonico({ a: 1, b: { c: 2, d: 3 } })).toBe(
      jsonCanonico({ b: { d: 3, c: 2 }, a: 1 }),
    );
  });

  it('omite las claves con undefined, pero conserva null', () => {
    expect(jsonCanonico({ a: undefined, b: null, c: 1 })).toBe('{"b":null,"c":1}');
  });

  it('admite exactamente la profundidad máxima y rechaza una más', () => {
    const limite = PROFUNDIDAD_MAXIMA_JSON_CANONICO;
    expect(jsonCanonico(anidar(limite))).toBe(jsonCanonicoAnterior(anidar(limite)));
    expect(jsonCanonico(anidarObjetos(limite))).toBe(jsonCanonicoAnterior(anidarObjetos(limite)));
    expect(() => jsonCanonico(anidar(limite + 1))).toThrow(ErrorAplicacion);
    expect(() => jsonCanonico(anidarObjetos(limite + 1))).toThrow(ErrorAplicacion);
  });

  it('el límite es holgado frente a cualquier contrato real (decenas de niveles, no unidades)', () => {
    expect(PROFUNDIDAD_MAXIMA_JSON_CANONICO).toBeGreaterThanOrEqual(32);
  });

  it('un cuerpo anidado miles de niveles se rechaza con 400 DATOS_INVALIDOS, no con RangeError', () => {
    for (const cuerpo of [anidar(5_000), anidar(20_000), anidarObjetos(10_000)]) {
      let error: unknown;
      try {
        jsonCanonico(cuerpo);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ErrorAplicacion);
      const e = error as ErrorAplicacion;
      expect(e.getStatus()).toBe(400);
      expect(e.codigo).toBe('DATOS_INVALIDOS');
    }
  });

  it('el rechazo no depende de la rama: un objeto profundo dentro de un arreglo ancho también se rechaza', () => {
    const ancho = Array.from({ length: 50 }, (_, i) => (i === 49 ? anidarObjetos(200) : i));
    expect(() => jsonCanonico({ lineas: ancho })).toThrow(ErrorAplicacion);
  });
});

describe('huellaDeEntrada', () => {
  const clave = Buffer.from('clave-de-prueba-de-32-bytes-xxxxx');

  it('es el HMAC-SHA256 de `ruta\\nactor\\ncuerpo canónico` (misma huella que antes)', () => {
    const cuerpo = { z: [1, { b: 1, a: undefined }], a: 'x' };
    const esperado = createHmac('sha256', clave)
      .update(`POST /x\nusuario:u1\n${jsonCanonicoAnterior(cuerpo)}`)
      .digest('hex');
    expect(huellaDeEntrada(clave, 'POST /x', 'usuario:u1', cuerpo)).toBe(esperado);
  });

  it('el mismo cuerpo en otro orden de claves da la misma huella; otro cuerpo, otra', () => {
    const a = huellaDeEntrada(clave, 'POST /x', 'u', { a: 1, b: 2 });
    expect(huellaDeEntrada(clave, 'POST /x', 'u', { b: 2, a: 1 })).toBe(a);
    expect(huellaDeEntrada(clave, 'POST /x', 'u', { a: 1, b: 3 })).not.toBe(a);
  });

  it('un cuerpo demasiado anidado lanza 400 DATOS_INVALIDOS antes de calcular nada', () => {
    expect(() => huellaDeEntrada(clave, 'POST /x', 'u', anidar(5_000))).toThrow(ErrorAplicacion);
    try {
      huellaDeEntrada(clave, 'POST /x', 'u', anidar(5_000));
    } catch (e) {
      expect((e as ErrorAplicacion).codigo).toBe('DATOS_INVALIDOS');
      expect((e as ErrorAplicacion).getStatus()).toBe(400);
    }
  });
});
