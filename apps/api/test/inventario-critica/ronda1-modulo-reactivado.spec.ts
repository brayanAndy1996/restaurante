// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7a (ruta crítica P2), falla 4 (criterios 10, 24, 25 y 27): el stock fantasma al
// reactivar el módulo. Con `INVENTARIO` apagado en el plan de la sucursal, un envío no descuenta nada (criterio 10). Si el
// módulo se vuelve a activar y esas órdenes se anulan, la anulación no debe registrar ninguna DEVOLUCION (ni la pareja
// DEVOLUCION + MERMA) para esas partes: nunca se les descontó (generaliza el criterio 27, "no recibe nada, no se le había
// descontado"; plan, "Decisiones tras la ronda 1 de ataque adversarial"). Lo que sí se vendió con el módulo encendido se
// sigue devolviendo con normalidad.
// Hoy falla: la anulación devuelve lo que dice la parte y deja stock que nunca existió.
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  anularItemOk,
  anularOrdenOk,
  arrancarInventario,
  cambiarPlan,
  cargarOk,
  crearMundo,
  enviarOk,
  fallasDelKardex,
  kardexDe,
  saldoDe,
  TODOS_LOS_MODULOS,
  type AppInventario,
  type FilaKardex,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

let productoId = '';
/** Las órdenes que se enviaron con el módulo apagado: una por anulación que se prueba. */
const enviadas: Record<'orden' | 'itemVuelve' | 'itemMerma', { ordenId: string; itemId: string }> =
  {
    orden: { ordenId: '', itemId: '' },
    itemVuelve: { ordenId: '', itemId: '' },
    itemMerma: { ordenId: '', itemId: '' },
  };
let kardexAntes: FilaKardex[] = [];
let saldoAntes = 0;

const linea = (cantidad: number) => ({ productoId, modificadorIds: [], cantidad });

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  const p = await crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(c(), {
      nombre: `Fantasma ${Date.now()}`,
      precio: '3.00',
      tipoControlStock: 'PORCIONES',
    }),
  );
  productoId = p.id;
  await cargarOk(ctx, A().t.cocina, [{ productoId, cantidad: 10 }]);

  // Con el módulo apagado se abren y se envían tres órdenes: no se descuenta nada.
  await cambiarPlan(
    mundo,
    'A',
    A().S1,
    TODOS_LOS_MODULOS.filter((x) => x !== 'INVENTARIO'),
  );
  for (const [clave, cantidad] of [
    ['orden', 3],
    ['itemVuelve', 2],
    ['itemMerma', 2],
  ] as const) {
    const e = await enviarOk(A(), [linea(cantidad)]);
    enviadas[clave] = { ordenId: e.ordenId, itemId: e.items[0]!.id };
  }
  expect(await saldoDe(admin, A().S1, productoId)).toBe(10);

  // Vuelve el módulo con las órdenes todavía abiertas.
  await cambiarPlan(mundo, 'A', A().S1, TODOS_LOS_MODULOS);
  expect(await kardexDe(admin, A().S1, productoId)).toHaveLength(1); // solo la carga inicial
});
// Cada caso se mide contra lo que había justo antes de él.
beforeEach(async () => {
  kardexAntes = await kardexDe(admin, A().S1, productoId);
  saldoAntes = await saldoDe(admin, A().S1, productoId);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

/** Lo único que debe haber en el kardex: lo que había antes de anular. */
async function noSeRegistroNada(): Promise<void> {
  const ahora = await kardexDe(admin, A().S1, productoId);
  expect(ahora.map((f) => [f.numero, f.tipo, f.cantidad, f.saldo])).toEqual(
    kardexAntes.map((f) => [f.numero, f.tipo, f.cantidad, f.saldo]),
  );
  expect(await saldoDe(admin, A().S1, productoId)).toBe(saldoAntes);
  expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
}

describe('falla 4 · anular lo enviado con el módulo apagado no devuelve stock que nunca se descontó', () => {
  it('anular la orden entera con "vuelve" no registra ninguna DEVOLUCION y el saldo no cambia', async () => {
    await anularOrdenOk(ctx, A().t.supervisor, enviadas.orden.ordenId, 'VUELVE');
    await noSeRegistroNada();
  });

  it('anular un ítem con "vuelve" no registra ninguna DEVOLUCION y el saldo no cambia', async () => {
    await anularItemOk(
      ctx,
      A().t.supervisor,
      enviadas.itemVuelve.ordenId,
      enviadas.itemVuelve.itemId,
      1,
      'VUELVE',
    );
    await noSeRegistroNada();
  });

  it('anular un ítem con "merma" tampoco registra la pareja DEVOLUCION + MERMA y el saldo no cambia', async () => {
    await anularItemOk(
      ctx,
      A().t.supervisor,
      enviadas.itemMerma.ordenId,
      enviadas.itemMerma.itemId,
      1,
      'MERMA',
    );
    await noSeRegistroNada();
  });

  it('lo que se vende con el módulo ya encendido sí se descuenta y sí se devuelve al anular', async () => {
    const e = await enviarOk(A(), [linea(2)]);
    expect(await saldoDe(admin, A().S1, productoId)).toBe(saldoAntes - 2);
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 1, 'VUELVE');
    const kardex = await kardexDe(admin, A().S1, productoId);
    expect(kardex.slice(kardexAntes.length).map((f) => [f.tipo, f.cantidad, f.saldo])).toEqual([
      ['VENTA', -2, saldoAntes - 2],
      ['DEVOLUCION', 1, saldoAntes - 1],
    ]);
    expect(await saldoDe(admin, A().S1, productoId)).toBe(saldoAntes - 1);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
