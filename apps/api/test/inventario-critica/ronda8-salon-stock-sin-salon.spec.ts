// spec: 007-inventario (pruebas protegidas)
//
// Ronda 8 de ataque adversarial contra 7a (ruta crítica P2/P4), falla 3 (criterio 49): `GET /salon/stock` ya no exige el módulo
// `SALON`. Plan, "Decisiones tras la ronda 8": su único módulo es `INVENTARIO` (que ya responde `{ productos: [] }` cuando falta,
// criterio 49) y el mostrador de caja (006) puede estar en una sucursal con plan `CAJA` sin `SALON` y necesita los saldos para
// mostrar "Quedan N" y topar las cantidades.
// - Plan `CAJA` + `INVENTARIO` (sin `SALON`): 200 con los saldos, no 403 `MODULO_NO_INCLUIDO`;
// - plan `CAJA` (ni `SALON` ni `INVENTARIO`): 200 `{ productos: [] }`;
// - plan `SALON` + `CAJA` (sin `INVENTARIO`): sigue respondiendo 200 `{ productos: [] }` (guarda).
// Hoy falla: la ruta exige `SALON` y responde 403 `MODULO_NO_INCLUIDO` en los dos primeros planes.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  cambiarPlan,
  crearMundo,
  disponibles,
  exigirEstado,
  llamar,
  stockInicial,
  TODOS_LOS_MODULOS,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  await stockInicial(A());
});
afterAll(async () => {
  await cambiarPlan(mundo, 'A', A().S1, TODOS_LOS_MODULOS).catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
});

const ruta = () =>
  `/salon/stock?productoIds=${[A().carta.hamburguesa, A().carta.gaseosa].join(',')}`;

describe('falla 3 · GET /salon/stock solo depende del módulo INVENTARIO', () => {
  it('con el plan CAJA + INVENTARIO (sin SALON) responde 200 con los saldos, y el comandero los lee igual', async () => {
    await cambiarPlan(mundo, 'A', A().S1, ['CAJA', 'INVENTARIO']);
    const res = await llamar(ctx, A().t.mozo, { metodo: 'get', ruta: ruta() });
    exigirEstado(res, 200, 'GET /salon/stock sin el módulo SALON');
    expect(res.body).toEqual({
      productos: expect.arrayContaining([
        { productoId: A().carta.hamburguesa, disponible: 10 },
        { productoId: A().carta.gaseosa, disponible: 12 },
      ]),
    });
    expect(await disponibles(A(), [A().carta.hamburguesa, A().carta.gaseosa])).toEqual({
      [A().carta.hamburguesa]: 10,
      [A().carta.gaseosa]: 12,
    });
  });

  it('con el plan CAJA (ni SALON ni INVENTARIO) responde 200 { productos: [] }', async () => {
    await cambiarPlan(mundo, 'A', A().S1, ['CAJA']);
    const res = await llamar(ctx, A().t.mozo, { metodo: 'get', ruta: ruta() });
    exigirEstado(res, 200, 'GET /salon/stock sin SALON ni INVENTARIO');
    expect(res.body).toEqual({ productos: [] });
  });

  it('guarda: con SALON + CAJA y sin INVENTARIO sigue respondiendo 200 { productos: [] }', async () => {
    await cambiarPlan(mundo, 'A', A().S1, ['SALON', 'CAJA']);
    const res = await llamar(ctx, A().t.mozo, { metodo: 'get', ruta: ruta() });
    exigirEstado(res, 200, 'GET /salon/stock sin INVENTARIO');
    expect(res.body).toEqual({ productos: [] });
  });
});
