// spec: 007-inventario (pruebas protegidas)
//
// Ronda 3 de ataque adversarial contra 7b, observación R3-C4 (criterio 72). El `numero` del documento de un ingreso debe tener
// al menos una letra o un dígito: `"-"` o `"---"` (solo guiones) no identifican ningún documento y responden 400
// `DATOS_INVALIDOS` con `campos` en `documento.numero`, sin guardar nada. `"F-1"`, `"001"` y `"A"` se aceptan.
// Hoy falla: `"-"` se acepta y se guarda.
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
        nombre: `Guion ${randomUUID().slice(0, 8)}`,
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

const linea = () => [{ productoId, cantidad: 1, costoTotal: '1.00' }];

async function totalDeIngresos(): Promise<number> {
  const res = await listarIngresosCrudo(ctx, A().t.cajero, '?limite=200');
  expect(res.status).toBe(200);
  return (res.body.ingresos as Libre[]).length;
}

describe('R3-C4: el número del documento necesita al menos una letra o un dígito (criterio 72)', () => {
  for (const numero of ['-', '---', '-'.repeat(30)]) {
    it(`"${numero}" responde 400 DATOS_INVALIDOS con campos en documento.numero y no guarda nada`, async () => {
      const antes = await totalDeIngresos();
      const stockAntes = await stockConCostos(admin, A().S1, productoId);

      const res = await ingresarCrudo(ctx, A().t.cajero, proveedorId, linea(), {
        documento: { tipo: 'FACTURA', numero },
      });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ codigo: 'DATOS_INVALIDOS' });
      expect(res.body.campos).toEqual([{ campo: 'documento.numero', mensaje: expect.any(String) }]);
      expect((await obtenerIngresoCrudo(ctx, A().t.cajero, res.ingresoId)).status).toBe(404);
      expect(await totalDeIngresos()).toBe(antes);
      expect(await stockConCostos(admin, A().S1, productoId)).toEqual(stockAntes);
    });
  }

  it('lo mismo con otro tipo de documento (NOTA_VENTA) y con espacios alrededor (se recortan)', async () => {
    for (const numero of ['-', '  --  ']) {
      const res = await ingresarCrudo(ctx, A().t.cajero, proveedorId, linea(), {
        documento: { tipo: 'NOTA_VENTA', numero },
      });
      expect(res.status, numero).toBe(400);
      expect(res.body.campos).toEqual([{ campo: 'documento.numero', mensaje: expect.any(String) }]);
    }
  });

  for (const base of ['F-1', '001', 'A']) {
    it(`control: "${base}" se acepta`, async () => {
      // Con un sufijo único para no chocar con otro ingreso del mismo proveedor y tipo.
      const numero = `${base}-${randomUUID().slice(0, 6).toUpperCase()}`;
      const res = await ingresarCrudo(ctx, A().t.cajero, proveedorId, linea(), {
        documento: { tipo: 'FACTURA', numero },
      });
      expect(res.status).toBe(201);
      expect(res.body.documento).toEqual({ tipo: 'FACTURA', numero });
    });
  }

  it('control: un documento de un solo carácter válido ("A") y uno de un solo dígito ("7") se aceptan tal cual', async () => {
    for (const [tipo, numero] of [
      ['GUIA_REMISION', 'A'],
      ['BOLETA', '7'],
    ] as const) {
      const res = await ingresarCrudo(ctx, A().t.cajero, proveedorId, linea(), {
        documento: { tipo, numero },
      });
      // Otro archivo de la misma base puede haber usado ya el mismo número con este proveedor: aquí el proveedor es nuevo.
      expect(res.status, numero).toBe(201);
      expect(res.body.documento).toEqual({ tipo, numero });
    }
  });
});
