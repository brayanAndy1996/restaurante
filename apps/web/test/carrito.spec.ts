import { describe, expect, it } from 'vitest';
import {
  CARRITO_VACIO,
  agregarLineaCarrito,
  guardarCarrito,
  leerCarrito,
  quitarLineaCarrito,
  reemplazarLineaCarrito,
  type LineaPedido,
} from '../lib/carrito';

// El carrito del pedido web de la carta de la sucursal (historia 008, 8b, criterio 96): persistencia en
// `localStorage` por sucursal, su vigencia de 24 horas y la regla de armar líneas (reusada de `lib/reglas.ts`).

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PRODUCTO = id(1);
const OPCION = id(2);

const linea = (extra: Partial<LineaPedido> = {}): Omit<LineaPedido, 'clave'> => ({
  productoId: PRODUCTO,
  modificadorIds: [],
  cantidad: 1,
  observacion: '',
  ...extra,
});

describe('leerCarrito y guardarCarrito', () => {
  it('sin nada guardado, el carrito está vacío', () => {
    expect(leerCarrito('sabor', 'miraflores')).toEqual(CARRITO_VACIO);
  });

  it('guarda y vuelve a leer las mismas líneas', () => {
    const resultado = agregarLineaCarrito(CARRITO_VACIO, linea({ cantidad: 2 }));
    if (!('carrito' in resultado)) throw new Error('se esperaba el carrito');
    guardarCarrito('sabor', 'miraflores', resultado.carrito, Date.parse('2026-12-05T10:00:00Z'));
    const leido = leerCarrito('sabor', 'miraflores', Date.parse('2026-12-05T10:05:00Z'));
    expect(leido.lineas).toHaveLength(1);
    expect(leido.lineas[0]!.cantidad).toBe(2);
  });

  it('usa una clave propia por empresa y sucursal: no se mezcla con la de otra sucursal', () => {
    const resultado = agregarLineaCarrito(CARRITO_VACIO, linea());
    if (!('carrito' in resultado)) throw new Error('se esperaba el carrito');
    guardarCarrito('sabor', 'miraflores', resultado.carrito, Date.parse('2026-12-05T10:00:00Z'));
    expect(leerCarrito('sabor', 'surco', Date.parse('2026-12-05T10:05:00Z'))).toEqual(
      CARRITO_VACIO,
    );
    expect(leerCarrito('otro', 'miraflores', Date.parse('2026-12-05T10:05:00Z'))).toEqual(
      CARRITO_VACIO,
    );
  });

  it('un carrito vacío se borra de `localStorage` (no deja una fila con `actualizadoEn` y nada más)', () => {
    guardarCarrito('sabor', 'miraflores', { lineas: [linea() as LineaPedido] });
    expect(localStorage.getItem('pedido:sabor/miraflores')).not.toBeNull();
    guardarCarrito('sabor', 'miraflores', CARRITO_VACIO);
    expect(localStorage.getItem('pedido:sabor/miraflores')).toBeNull();
  });

  it('sobrevive a 24 horas menos un segundo desde el último cambio', () => {
    const resultado = agregarLineaCarrito(CARRITO_VACIO, linea());
    if (!('carrito' in resultado)) throw new Error('se esperaba el carrito');
    const t0 = Date.parse('2026-12-05T00:00:00Z');
    guardarCarrito('sabor', 'miraflores', resultado.carrito, t0);
    const limite = t0 + 24 * 60 * 60 * 1000 - 1000;
    expect(leerCarrito('sabor', 'miraflores', limite).lineas).toHaveLength(1);
  });

  it('se descarta (se trata como vacío) pasadas 24 horas de su último cambio', () => {
    const resultado = agregarLineaCarrito(CARRITO_VACIO, linea());
    if (!('carrito' in resultado)) throw new Error('se esperaba el carrito');
    const t0 = Date.parse('2026-12-05T00:00:00Z');
    guardarCarrito('sabor', 'miraflores', resultado.carrito, t0);
    const pasadas24h = t0 + 24 * 60 * 60 * 1000 + 1;
    expect(leerCarrito('sabor', 'miraflores', pasadas24h)).toEqual(CARRITO_VACIO);
  });

  it('un cambio más reciente renueva la vigencia de otras 24 horas', () => {
    const uno = agregarLineaCarrito(CARRITO_VACIO, linea());
    if (!('carrito' in uno)) throw new Error('se esperaba el carrito');
    const t0 = Date.parse('2026-12-05T00:00:00Z');
    guardarCarrito('sabor', 'miraflores', uno.carrito, t0);
    // 20 horas después se agrega otra línea: el reloj de vigencia vuelve a empezar desde ahí.
    const t1 = t0 + 20 * 60 * 60 * 1000;
    const dos = agregarLineaCarrito(uno.carrito, linea({ productoId: OPCION }));
    if (!('carrito' in dos)) throw new Error('se esperaba el carrito');
    guardarCarrito('sabor', 'miraflores', dos.carrito, t1);
    // 23 horas después de `t1` (43 h después de `t0`, más de 24 h desde el primer cambio) sigue vigente.
    const t2 = t1 + 23 * 60 * 60 * 1000;
    expect(leerCarrito('sabor', 'miraflores', t2).lineas).toHaveLength(2);
  });

  it('un valor corrupto en `localStorage` se lee como carrito vacío, sin lanzar', () => {
    localStorage.setItem('pedido:sabor/miraflores', '{"lineas": "no es una lista"}');
    expect(leerCarrito('sabor', 'miraflores')).toEqual(CARRITO_VACIO);
    localStorage.setItem('pedido:sabor/miraflores', 'no es json');
    expect(leerCarrito('sabor', 'miraflores')).toEqual(CARRITO_VACIO);
  });
});

describe('agregarLineaCarrito, reemplazarLineaCarrito y quitarLineaCarrito', () => {
  it('suma la cantidad de una línea igual, igual que el modo mesa', () => {
    let r = agregarLineaCarrito(CARRITO_VACIO, linea({ modificadorIds: [OPCION] }));
    if (!('carrito' in r)) throw new Error('se esperaba el carrito');
    r = agregarLineaCarrito(r.carrito, linea({ modificadorIds: [OPCION], cantidad: 2 }));
    if (!('carrito' in r)) throw new Error('se esperaba el carrito');
    expect(r.carrito.lineas).toHaveLength(1);
    expect(r.carrito.lineas[0]!.cantidad).toBe(3);
  });

  it('reemplaza una línea por su clave, sin tocar las demás', () => {
    const uno = agregarLineaCarrito(CARRITO_VACIO, linea());
    if (!('carrito' in uno)) throw new Error('se esperaba el carrito');
    const clave = uno.carrito.lineas[0]!.clave;
    const cambiado = reemplazarLineaCarrito(uno.carrito, clave, linea({ cantidad: 5 }));
    expect(cambiado.lineas).toHaveLength(1);
    expect(cambiado.lineas[0]!.cantidad).toBe(5);
    expect(cambiado.lineas[0]!.clave).toBe(clave);
  });

  it('quita una línea por su clave', () => {
    const uno = agregarLineaCarrito(CARRITO_VACIO, linea());
    if (!('carrito' in uno)) throw new Error('se esperaba el carrito');
    const clave = uno.carrito.lineas[0]!.clave;
    expect(quitarLineaCarrito(uno.carrito, clave).lineas).toHaveLength(0);
  });
});
