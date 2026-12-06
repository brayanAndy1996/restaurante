// spec: 007-inventario (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 7b, observación R2-C3 (criterio 72). El `numero` del documento de un ingreso solo
// admite letras ASCII, dígitos y guiones (en minúsculas o mayúsculas; se guarda en mayúsculas). Cualquier otro carácter,
// incluidos los que `toUpperCase` convertiría en ASCII (`ß` -> `SS`, `ı` -> `I`, `ﬁ` -> `FI`, `ſ` -> `S`), responde 400
// `DATOS_INVALIDOS` con `campos` en `documento.numero` y no guarda nada.
// Hoy falla: la mayúscula se aplica antes de validar, así que `"ß123"` se guarda como `"SS123"`, `"ı1"` como `"I1"` y
// `"ﬁ1"` como `"FI1"`.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  crearMundo,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  ingresarCrudo,
  listarIngresosCrudo,
  obtenerIngresoCrudo,
  proveedorOk,
  stockConCostos,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
let proveedorId: string;
let productoId: string;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  proveedorId = (await proveedorOk(ctx, A().t.cajero)).id as string;
  productoId = (
    await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Documento ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    )
  ).id;
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

const sufijo = () => randomUUID().slice(0, 6).toUpperCase();
const linea = () => [{ productoId, cantidad: 1, costoTotal: '1.00' }];

async function totalDeIngresos(): Promise<number> {
  const res = await listarIngresosCrudo(ctx, A().t.cajero, '?limite=200');
  expect(res.status).toBe(200);
  return (res.body.ingresos as Libre[]).length;
}

// Cada uno de estos, con un sufijo válido para que la única falla posible sea el carácter.
const NO_ASCII: [string, (s: string) => string][] = [
  ['ß (se volvería SS)', (s) => `ß${s}`],
  ['ı sin punto (se volvería I)', (s) => `ı${s}`],
  ['ﬁ ligadura (se volvería FI)', (s) => `ﬁ${s}`],
  ['ſ s larga (se volvería S)', (s) => `ſ${s}`],
  ['ﬆ ligadura (se volvería ST)', (s) => `ﬆ${s}`],
  ['é con tilde', (s) => `É-${s}`],
  ['ñ', (s) => `ñ${s}`],
  ['dígito de ancho completo', (s) => `F001-１２３${s}`],
  ['en medio del número', (s) => `F001-ß${s}`],
  ['al final del número', (s) => `F001-${s}ß`],
];

describe('R2-C3: el número del documento solo admite letras ASCII, dígitos y guiones (criterio 72)', () => {
  for (const [nombre, armar] of NO_ASCII) {
    it(`${nombre}: 400 DATOS_INVALIDOS con campos en documento.numero y no guarda nada`, async () => {
      const antes = await totalDeIngresos();
      const stockAntes = await stockConCostos(admin, A().S1, productoId);
      const res = await ingresarCrudo(ctx, A().t.cajero, proveedorId, linea(), {
        documento: { tipo: 'FACTURA', numero: armar(sufijo()) },
      });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ codigo: 'DATOS_INVALIDOS' });
      expect(res.body.campos).toEqual([{ campo: 'documento.numero', mensaje: expect.any(String) }]);
      expect((await obtenerIngresoCrudo(ctx, A().t.cajero, res.ingresoId)).status).toBe(404);
      expect(await totalDeIngresos()).toBe(antes);
      expect(await stockConCostos(admin, A().S1, productoId)).toEqual(stockAntes);
    });
  }

  it('lo mismo con otro tipo de documento (BOLETA)', async () => {
    const res = await ingresarCrudo(ctx, A().t.cajero, proveedorId, linea(), {
      documento: { tipo: 'BOLETA', numero: `ß${sufijo()}` },
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ codigo: 'DATOS_INVALIDOS' });
    expect(res.body.campos).toEqual([{ campo: 'documento.numero', mensaje: expect.any(String) }]);
  });

  it('control: en minúsculas se acepta y se guarda en mayúsculas', async () => {
    const resto = sufijo();
    const res = await ingresarCrudo(ctx, A().t.cajero, proveedorId, linea(), {
      documento: { tipo: 'FACTURA', numero: `f001-${resto.toLowerCase()}` },
    });
    expect(res.status).toBe(201);
    expect(res.body.documento).toEqual({ tipo: 'FACTURA', numero: `F001-${resto}` });
    const leido = await obtenerIngresoCrudo(ctx, A().t.cajero, res.ingresoId);
    expect(leido.body.documento.numero).toBe(`F001-${resto}`);
  });

  it('control: mayúsculas, dígitos y guiones se aceptan tal cual', async () => {
    const numero = `B-0${sufijo()}-9`;
    const res = await ingresarCrudo(ctx, A().t.cajero, proveedorId, linea(), {
      documento: { tipo: 'GUIA_REMISION', numero },
    });
    expect(res.status).toBe(201);
    expect(res.body.documento).toEqual({ tipo: 'GUIA_REMISION', numero });
  });
});
