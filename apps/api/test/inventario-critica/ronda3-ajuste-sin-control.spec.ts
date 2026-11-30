// spec: 007-inventario (pruebas protegidas)
//
// Ronda 3 de ataque adversarial contra 7a (ruta crítica P4), observación convertida en regla (criterios 39 y 42): un ajuste por
// conteo sobre un producto `SIN_CONTROL` con fila de stock (decisión de la ronda 2, para poder llevarlo a 0) solo acepta
// `cantidadContada: 0`; cualquier otro valor es un rechazo claro (422 `DATOS_INVALIDOS`, con un mensaje que explica que un
// producto sin control solo puede cerrarse a cero) y no cambia nada. Plan, "Decisiones tras la ronda 3".
// Hoy falla: el ajuste con una cantidad distinta de 0 sobre un `SIN_CONTROL` se acepta y sigue acumulando stock.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  ajustarCrudo,
  ajustarOk,
  arrancarInventario,
  auditoriaDe,
  crearMundo,
  esperarError,
  fallasDelKardex,
  fijarSaldos,
  huella,
  kardexDe,
  saldoDe,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

/** Un producto por unidades con `saldo` que después pasa a SIN_CONTROL (su fila de stock sigue existiendo). */
async function sinControlConSaldo(saldo: number): Promise<{ id: string; nombre: string }> {
  const p = await crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(c(), {
      nombre: `Sin control ${randomUUID().slice(0, 8)}`,
      precio: '3.00',
      tipoControlStock: 'UNIDADES',
    }),
  );
  await fijarSaldos(A(), { [p.id]: saldo });
  await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p.id}`, {
    tipoControlStock: 'SIN_CONTROL',
  });
  return p;
}

describe('ronda 3 · el ajuste de un producto SIN_CONTROL solo acepta contarlo en 0', () => {
  it.each([3, 5, 9])(
    'contarlo en %i (distinto de 0) se rechaza con 422 DATOS_INVALIDOS y no cambia nada',
    async (contado) => {
      const p = await sinControlConSaldo(5);
      const filasAntes = (await auditoriaDe(admin, A().empresaId, 'ajustar_stock')).length;
      const antes = await huella(admin, A().empresaId);
      const kardexAntes = await kardexDe(admin, A().S1, p.id);

      const res = await ajustarCrudo(ctx, A().t.supervisor, [
        { productoId: p.id, cantidadContada: contado },
      ]);
      esperarError(res, 422, 'DATOS_INVALIDOS');
      expect(typeof res.body.mensaje).toBe('string');

      expect(await saldoDe(admin, A().S1, p.id)).toBe(5);
      expect(await kardexDe(admin, A().S1, p.id)).toEqual(kardexAntes);
      expect(await huella(admin, A().empresaId)).toEqual(antes);
      expect((await auditoriaDe(admin, A().empresaId, 'ajustar_stock')).length).toBe(filasAntes);
      expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
    },
  );

  it('en un ajuste de varias líneas, una sola línea SIN_CONTROL con una cantidad distinta de 0 rechaza todo el ajuste', async () => {
    const sinControl = await sinControlConSaldo(4);
    const conControl = await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(c(), {
        nombre: `Con control ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    );
    await fijarSaldos(A(), { [conControl.id]: 10 });
    const antes = await huella(admin, A().empresaId);

    const res = await ajustarCrudo(ctx, A().t.supervisor, [
      { productoId: conControl.id, cantidadContada: 7 },
      { productoId: sinControl.id, cantidadContada: 2 },
    ]);
    esperarError(res, 422, 'DATOS_INVALIDOS');
    expect(await saldoDe(admin, A().S1, conControl.id)).toBe(10);
    expect(await saldoDe(admin, A().S1, sinControl.id)).toBe(4);
    expect(await huella(admin, A().empresaId)).toEqual(antes);
  });

  it('contarlo en 0 sigue funcionando: lleva el saldo a 0 y queda en el kardex', async () => {
    const p = await sinControlConSaldo(5);
    const operacion = await ajustarOk(
      ctx,
      A().t.supervisor,
      [{ productoId: p.id, cantidadContada: 0 }],
      'Se deja de controlar',
    );
    expect(operacion.lineas).toEqual([
      { productoId: p.id, nombre: p.nombre, cantidad: -5, saldoAntes: 5, saldoDespues: 0 },
    ]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(0);
    expect((await kardexDe(admin, A().S1, p.id)).at(-1)).toMatchObject({
      tipo: 'AJUSTE',
      cantidad: -5,
      saldo: 0,
    });
    await fallasDelKardex(admin, A().empresaId).then((f) => expect(f).toEqual([]));
  });

  it('un producto con control no cambia: contarlo en una cantidad distinta de 0 sigue funcionando', async () => {
    const p = await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(c(), {
        nombre: `Con control ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    );
    await fijarSaldos(A(), { [p.id]: 5 });
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p.id, cantidadContada: 8 }]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(8);
  });
});
