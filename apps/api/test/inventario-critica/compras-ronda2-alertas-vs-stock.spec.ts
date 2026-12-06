// spec: 007-inventario (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 7b, observación R2-C1 (criterios 46, 87 y 88). Precisa la decisión F5 de la ronda 1:
// las alertas incluyen exactamente los productos bajo mínimo que la lista de stock de la sucursal muestra con
// `bajoMinimo: true`. La lista de stock solo incluye productos inactivos con saldo distinto de 0 (criterio 46), así que un
// producto inactivo con saldo 0 no figura en las alertas; uno inactivo con saldo distinto de 0 y bajo mínimo sí (lo que ya
// cubre `compras-ronda1-alertas-inactivo-sin-control.spec.ts`). Un producto activo con saldo 0 y mínimo mayor sí figura en
// ambas listas.
// No se afirma nada sobre si se publica o no el aviso al desactivar un producto con saldo 0.
// Hoy falla: un producto inactivo con saldo 0 bajo su mínimo figura en las alertas pero no en el stock.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import {
  ajustarOk,
  arrancarInventario,
  crearMundo,
  mermarOk,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  alertasCrudo,
  fijarMinimoOk,
  ingresarOk,
  proveedorOk,
  stockDeSucursal,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let mundo: Mundo;
let proveedorId: string;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  proveedorId = (await proveedorOk(ctx, A().t.cajero)).id as string;
});
afterAll(async () => {
  await ctx?.cerrar();
});

async function productoNuevo(): Promise<string> {
  return (
    await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Coherencia ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    )
  ).id;
}

/** Un producto con saldo 0 (se ingresó y se mermó todo) y mínimo 10. */
async function productoEnCeroConMinimo(): Promise<string> {
  const p = await productoNuevo();
  await ingresarOk(ctx, A().t.cajero, proveedorId, [
    { productoId: p, cantidad: 5, costoTotal: '5.00' },
  ]);
  await fijarMinimoOk(ctx, A().t.supervisor, p, 10);
  await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 5 }]);
  return p;
}

/** Un producto con saldo 3 y mínimo 10. */
async function productoEnTresConMinimo(): Promise<string> {
  const p = await productoNuevo();
  await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 3 }]);
  await fijarMinimoOk(ctx, A().t.supervisor, p, 10);
  return p;
}

const darDeBaja = (p: string) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, { activo: false });
const reactivar = (p: string) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, { activo: true });

async function listas(): Promise<{ stock: Libre[]; alertas: Libre[] }> {
  const stock = (await stockDeSucursal(ctx, A().t.supervisor)).productos as Libre[];
  const res = await alertasCrudo(ctx, A().t.supervisor);
  expect(res.status).toBe(200);
  return { stock, alertas: res.body.alertas as Libre[] };
}

/** Las alertas son exactamente los productos que la lista de stock muestra con `bajoMinimo: true`. */
async function exigirCoherencia(): Promise<void> {
  const { stock, alertas } = await listas();
  const deStock = stock
    .filter((x) => x.bajoMinimo === true)
    .map((x) => x.productoId as string)
    .sort();
  const deAlertas = alertas.map((x) => x.productoId as string).sort();
  expect(deAlertas).toEqual(deStock);
}

describe('R2-C1: las alertas son los productos que la lista de stock muestra bajo mínimo (criterios 46, 87 y 88)', () => {
  it('activo con saldo 0 y mínimo 10: figura en el stock con bajoMinimo true y en las alertas', async () => {
    const p = await productoEnCeroConMinimo();
    const { stock, alertas } = await listas();
    expect(stock.find((x) => x.productoId === p)).toMatchObject({
      activo: true,
      saldo: 0,
      stockMinimo: 10,
      bajoMinimo: true,
    });
    expect(alertas.find((x) => x.productoId === p)).toMatchObject({
      saldo: 0,
      stockMinimo: 10,
    });
    await exigirCoherencia();
  });

  it('inactivo con saldo 0 y mínimo 10: no figura en el stock ni en las alertas', async () => {
    const p = await productoEnCeroConMinimo();
    await darDeBaja(p);
    const { stock, alertas } = await listas();
    expect(stock.find((x) => x.productoId === p)).toBeUndefined();
    expect(alertas.find((x) => x.productoId === p)).toBeUndefined();
    await exigirCoherencia();
  });

  it('inactivo con saldo 3 y mínimo 10: figura en el stock con bajoMinimo true y en las alertas', async () => {
    const p = await productoEnTresConMinimo();
    await darDeBaja(p);
    const { stock, alertas } = await listas();
    expect(stock.find((x) => x.productoId === p)).toMatchObject({
      activo: false,
      saldo: 3,
      stockMinimo: 10,
      bajoMinimo: true,
    });
    expect(alertas.find((x) => x.productoId === p)).toMatchObject({
      saldo: 3,
      stockMinimo: 10,
    });
  });

  it('los tres juntos: las dos listas coinciden y solo el inactivo con saldo 0 queda fuera de ambas', async () => {
    const activoEnCero = await productoEnCeroConMinimo();
    const inactivoEnCero = await productoEnCeroConMinimo();
    const inactivoEnTres = await productoEnTresConMinimo();
    await darDeBaja(inactivoEnCero);
    await darDeBaja(inactivoEnTres);

    const { alertas } = await listas();
    const ids = alertas.map((x) => x.productoId);
    expect(ids).toContain(activoEnCero);
    expect(ids).toContain(inactivoEnTres);
    expect(ids).not.toContain(inactivoEnCero);
    await exigirCoherencia();
  });

  it('reactivar el inactivo con saldo 0 lo devuelve a las dos listas, y volver a darlo de baja lo saca de las dos', async () => {
    const p = await productoEnCeroConMinimo();
    await darDeBaja(p);
    expect((await listas()).alertas.find((x) => x.productoId === p)).toBeUndefined();
    await reactivar(p);
    const { stock, alertas } = await listas();
    expect(stock.find((x) => x.productoId === p)).toMatchObject({ bajoMinimo: true });
    expect(alertas.find((x) => x.productoId === p)).toBeDefined();
    await exigirCoherencia();
    await darDeBaja(p);
    expect((await listas()).alertas.find((x) => x.productoId === p)).toBeUndefined();
  });

  it('un ingreso a un inactivo con saldo 0 (que lo deja bajo mínimo con saldo distinto de 0) lo hace figurar en las dos listas', async () => {
    const p = await productoEnCeroConMinimo();
    await darDeBaja(p);
    await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 4, costoTotal: '4.00' },
    ]);
    const { stock, alertas } = await listas();
    expect(stock.find((x) => x.productoId === p)).toMatchObject({
      activo: false,
      saldo: 4,
      bajoMinimo: true,
    });
    expect(alertas.find((x) => x.productoId === p)).toMatchObject({ saldo: 4, stockMinimo: 10 });
  });
});
