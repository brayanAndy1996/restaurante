// Pruebas del desarrollador (no protegidas) · Historia 008, grupo C2 (T10), criterios 25 y 29: la huella de la entrada de
// un pedido web (la misma entrada escrita de otra forma da la misma huella) y el tope de creaciones en curso por
// sucursal (las réplicas exactas no ocupan lugar; lo demás, hasta cinco a la vez). Unitarias, sin base de datos.
import type { PedidoWebEntradaValidada } from '@restaurante/contratos';
import { describe, expect, it } from 'vitest';
import { huellaDeEntradaWeb, normalizarEntradaWeb } from '../../src/modulos/delivery/replica';
import {
  MAXIMO_CREACIONES_POR_SUCURSAL,
  TopeDeCreaciones,
} from '../../src/modulos/delivery/tope-de-creaciones';

const PRODUCTO = '11111111-1111-4111-8111-111111111111';
const MOD_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MOD_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function entrada(cambio: Partial<PedidoWebEntradaValidada> = {}): PedidoWebEntradaValidada {
  return {
    id: ID,
    tipo: 'ENVIO',
    lineas: [{ productoId: PRODUCTO, modificadorIds: [MOD_A, MOD_B], cantidad: 2 }],
    cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' },
    entrega: { direccion: 'Av. Larco 345', referencia: 'Frente al parque', distrito: 'Miraflores' },
    pago: { forma: 'EFECTIVO', pagaCon: '100' },
    consentimiento: true,
    ...cambio,
  } as PedidoWebEntradaValidada;
}

const huella = (e: PedidoWebEntradaValidada, e164 = '+51987111222') =>
  huellaDeEntradaWeb(normalizarEntradaWeb(e, e164)).toString('hex');

describe('criterio 25 · la huella de la entrada del pedido web', () => {
  it('es la misma con el id en mayúsculas, los modificadores en otro orden y "paga con" sin decimales', () => {
    const base = huella(entrada());
    const otra = entrada({
      id: ID.toUpperCase(),
      lineas: [
        {
          productoId: PRODUCTO.toUpperCase(),
          modificadorIds: [MOD_B.toUpperCase(), MOD_A],
          cantidad: 2,
        },
      ],
      pago: { forma: 'EFECTIVO', pagaCon: '100.00' },
    });
    expect(huella(otra)).toBe(base);
  });

  it('cambia con cualquier dato del pedido: cantidad, nota, forma de pago, entrega o celular', () => {
    const base = huella(entrada());
    const linea = (cantidad: number) => [
      { productoId: PRODUCTO, modificadorIds: [MOD_A, MOD_B], cantidad },
    ];
    expect(huella(entrada({ lineas: linea(3) }))).not.toBe(base);
    expect(huella(entrada({ nota: 'sin ají' }))).not.toBe(base);
    expect(huella(entrada({ pago: { forma: 'YAPE' } }))).not.toBe(base);
    expect(
      huella(
        entrada({
          entrega: {
            direccion: 'Av. Larco 346',
            referencia: 'Frente al parque',
            distrito: 'Miraflores',
          },
        }),
      ),
    ).not.toBe(base);
    expect(huella(entrada(), '+51987111223')).not.toBe(base);
  });

  it('no depende del id ni del consentimiento (se compara aparte)', () => {
    const base = huella(entrada());
    expect(huella(entrada({ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }))).toBe(base);
    expect(huella(entrada({ consentimiento: undefined }))).toBe(base);
  });
});

describe('plan · el tope de creaciones en curso por sucursal', () => {
  it('rechaza con 429 DEMASIADOS_PEDIDOS de 1 segundo la sexta creación distinta y libera al soltar', () => {
    const tope = new TopeDeCreaciones();
    const soltar: (() => void)[] = [];
    for (let i = 0; i < MAXIMO_CREACIONES_POR_SUCURSAL; i += 1) {
      soltar.push(tope.entrar('a/s1', `id-${i}`, `h${i}`));
    }
    expect(() => tope.entrar('a/s1', 'id-extra', 'hx')).toThrowError(
      expect.objectContaining({ codigo: 'DEMASIADOS_PEDIDOS', reintentarEnSegundos: 1 }),
    );
    // Otra sucursal no cuenta.
    expect(() => tope.entrar('a/s2', 'id-extra', 'hx')()).not.toThrow();
    soltar[0]!();
    expect(() => tope.entrar('a/s1', 'id-extra', 'hx')).not.toThrow();
  });

  it('una réplica exacta en curso no ocupa un lugar; el mismo id con otro cuerpo, sí', () => {
    const tope = new TopeDeCreaciones();
    const soltar: (() => void)[] = [];
    for (let i = 0; i < MAXIMO_CREACIONES_POR_SUCURSAL; i += 1) {
      soltar.push(tope.entrar('a/s1', `id-${i}`, `h${i}`));
    }
    // Diez réplicas del primero: todas entran aunque el tope esté lleno.
    for (let i = 0; i < 10; i += 1) soltar.push(tope.entrar('a/s1', 'id-0', 'h0'));
    // Un cuerpo distinto con el mismo id es otra creación y no cabe.
    expect(() => tope.entrar('a/s1', 'id-0', 'otro')).toThrowError(
      expect.objectContaining({ codigo: 'DEMASIADOS_PEDIDOS' }),
    );
    for (const s of soltar) s();
    // Todo suelto: la sucursal vuelve a tener lugar.
    expect(() => tope.entrar('a/s1', 'nuevo', 'hn')).not.toThrow();
  });
});
