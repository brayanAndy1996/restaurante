// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7b: falla C3, criterio 86. Fijar el mínimo sin cambio (`PUT
// /inventario/productos/:productoId/minimo` que deja el mínimo como estaba) responde 200 sin fila de auditoría y sin
// crear ni modificar ninguna fila. Hoy `{ stockMinimo: null }` sobre un producto con control que no tiene fila de stock
// responde 200 y sin auditoría, pero crea una fila de `stock_sucursal` en 0.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  ajustarOk,
  arrancarInventario,
  auditoriaDe,
  conEventos,
  crearMundo,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  fijarMinimoCrudo,
  fijarMinimoOk,
  huellaCompras,
  stockConCostos,
  totalAuditoria,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

async function productoNuevo(): Promise<string> {
  return (
    await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Minimo ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    )
  ).id;
}

describe('fijar el mínimo sin cambio no escribe (criterio 86)', () => {
  it('quitar el mínimo de un producto con control que no tiene fila de stock: 200, sin auditoría y sin crear la fila', async () => {
    const p = await productoNuevo();
    expect(await stockConCostos(admin, A().S1, p)).toBeNull();
    const antes = await huellaCompras(admin, A().empresaId);
    const auditoriaAntes = await totalAuditoria(admin, A().empresaId);

    const { resultado: res, eventos } = await conEventos(ctx, () =>
      fijarMinimoCrudo(ctx, A().t.supervisor, p, null),
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      productoId: p,
      saldo: 0,
      stockMinimo: null,
      bajoMinimo: false,
    });
    expect(await auditoriaDe(admin, A().empresaId, 'configurar_stock_minimo')).toHaveLength(0);
    expect(await totalAuditoria(admin, A().empresaId)).toBe(auditoriaAntes);
    expect(await stockConCostos(admin, A().S1, p)).toBeNull();
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antes);
    expect(eventos.filter((ev) => ev.nombre === 'inventario.alerta')).toEqual([]);
  });

  it('quitar el mínimo de un producto con fila de stock y sin mínimo: 200 y la fila queda idéntica', async () => {
    const p = await productoNuevo();
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 5 }]);
    const fila = await stockConCostos(admin, A().S1, p);
    const antes = await huellaCompras(admin, A().empresaId);

    const res = await fijarMinimoCrudo(ctx, A().t.supervisor, p, null);

    expect(res.status).toBe(200);
    expect(await auditoriaDe(admin, A().empresaId, 'configurar_stock_minimo')).toHaveLength(0);
    expect(await stockConCostos(admin, A().S1, p)).toEqual(fila);
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antes);
  });

  it('repetir el mismo mínimo: la segunda vez responde 200 sin fila de auditoría ni cambios', async () => {
    const p = await productoNuevo();
    await fijarMinimoOk(ctx, A().t.supervisor, p, 5);
    const filasDe = async (): Promise<Libre[]> =>
      (await auditoriaDe(admin, A().empresaId, 'configurar_stock_minimo')).filter(
        (f) => f.entidad_id === p,
      );
    expect(await filasDe()).toHaveLength(1);
    const antes = await huellaCompras(admin, A().empresaId);

    const res = await fijarMinimoCrudo(ctx, A().t.supervisor, p, 5);

    expect(res.status).toBe(200);
    expect(await filasDe()).toHaveLength(1);
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antes);
  });
});
