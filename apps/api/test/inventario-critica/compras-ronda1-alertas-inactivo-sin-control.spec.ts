// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7b: fallas F5 y F6, criterios 86 a 89 (stock mínimo, bajo mínimo, alertas y aviso).
// - F5 (decisión del orquestador): el criterio 88 no excluye productos inactivos y un ingreso los acepta, así que un
//   producto inactivo bajo su mínimo figura en `GET /inventario/alertas`, coherente con `stock.bajoMinimo` y con el aviso
//   `inventario.alerta` que se publicó. Hoy el stock dice `bajoMinimo: true`, se publica el aviso, pero las alertas no
//   lo incluyen.
// - F6 (decisión del orquestador): un producto `SIN_CONTROL` nunca está bajo mínimo: si `GET /inventario/stock` lo
//   lista, es con `bajoMinimo: false`; no figura en las alertas; el `PUT …/minimo` sigue respondiendo 422
//   `REFERENCIA_INVALIDA` (criterio 86). Si vuelve a tener control con el mismo saldo y mínimo, vuelve a estar bajo
//   mínimo y a figurar en las alertas. Hoy el stock lo sigue mostrando `bajoMinimo: true` y las alertas lo excluyen.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  ajustarOk,
  arrancarInventario,
  conEventos,
  crearMundo,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  alertasCrudo,
  fijarMinimoCrudo,
  fijarMinimoOk,
  ingresarOk,
  proveedorOk,
  stockDeSucursal,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
let proveedorId: string;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  proveedorId = (await proveedorOk(ctx, A().t.cajero)).id as string;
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
        nombre: `Alerta ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    )
  ).id;
}

/** Un producto por unidades con saldo 3 y mínimo 10 (bajo mínimo). */
async function productoBajoMinimo(): Promise<string> {
  const p = await productoNuevo();
  await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 3 }]);
  await fijarMinimoOk(ctx, A().t.supervisor, p, 10);
  return p;
}

const patchProducto = (p: string, cuerpo: Libre) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, cuerpo);

async function filaDeStock(p: string): Promise<Libre | undefined> {
  const stock = await stockDeSucursal(ctx, A().t.supervisor);
  return (stock.productos as Libre[]).find((x) => x.productoId === p);
}

async function alertaDe(p: string): Promise<Libre | undefined> {
  const res = await alertasCrudo(ctx, A().t.supervisor);
  expect(res.status).toBe(200);
  return (res.body.alertas as Libre[]).find((x) => x.productoId === p);
}

describe('F5: un producto inactivo bajo su mínimo figura en las alertas (criterios 87 a 89)', () => {
  it('con saldo 3, mínimo 10 y el producto desactivado: stock.bajoMinimo, el aviso y las alertas coinciden', async () => {
    const p = await productoBajoMinimo();
    await patchProducto(p, { activo: false });

    const fila = await filaDeStock(p);
    expect(fila).toMatchObject({ activo: false, saldo: 3, stockMinimo: 10, bajoMinimo: true });

    const alerta = await alertaDe(p);
    expect(alerta).toMatchObject({ productoId: p, saldo: 3, stockMinimo: 10 });
    expect(Number.isNaN(Date.parse(alerta!.desde as string))).toBe(false);
  });

  it('el aviso inventario.alerta true del producto que luego se desactiva coincide con su alerta', async () => {
    const p = await productoNuevo();
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 3 }]);
    const { eventos } = await conEventos(ctx, async () => {
      await fijarMinimoOk(ctx, A().t.supervisor, p, 10);
      await patchProducto(p, { activo: false });
    });
    const avisos = eventos.filter(
      (ev) => ev.nombre === 'inventario.alerta' && ev.datos.productoId === p,
    );
    expect(avisos.map((ev) => ev.datos.bajoMinimo)).toEqual([true]);
    expect(await alertaDe(p)).toBeDefined();
  });

  it('un ingreso a un producto inactivo que lo saca del mínimo lo quita de las alertas y avisa bajoMinimo false', async () => {
    const p = await productoBajoMinimo();
    await patchProducto(p, { activo: false });
    expect(await alertaDe(p)).toBeDefined();

    const { eventos } = await conEventos(ctx, async () => {
      await ingresarOk(ctx, A().t.cajero, proveedorId, [
        { productoId: p, cantidad: 7, costoTotal: '14.00' },
      ]);
    });
    expect(await filaDeStock(p)).toMatchObject({ saldo: 10, bajoMinimo: false });
    expect(await alertaDe(p)).toBeUndefined();
    const avisos = eventos.filter(
      (ev) => ev.nombre === 'inventario.alerta' && ev.datos.productoId === p,
    );
    expect(avisos.map((ev) => ev.datos.bajoMinimo)).toEqual([false]);
  });

  it('reactivar el producto no cambia la alerta (sigue una sola vez)', async () => {
    const p = await productoBajoMinimo();
    await patchProducto(p, { activo: false });
    await patchProducto(p, { activo: true });
    const res = await alertasCrudo(ctx, A().t.supervisor);
    expect((res.body.alertas as Libre[]).filter((x) => x.productoId === p)).toHaveLength(1);
  });
});

describe('F6: un producto SIN_CONTROL nunca está bajo mínimo (criterios 86 y 87)', () => {
  it('al pasar a SIN_CONTROL deja de figurar bajo mínimo en el stock y en las alertas', async () => {
    const p = await productoBajoMinimo();
    expect(await alertaDe(p)).toBeDefined();

    await patchProducto(p, { tipoControlStock: 'SIN_CONTROL' });

    // El stock puede listarlo (tiene saldo distinto de 0), pero nunca "bajo mínimo".
    const fila = await filaDeStock(p);
    if (fila !== undefined) expect(fila.bajoMinimo).toBe(false);
    expect(await alertaDe(p)).toBeUndefined();
  });

  it('quitar o fijar el mínimo de un SIN_CONTROL sigue respondiendo 422 REFERENCIA_INVALIDA', async () => {
    const p = await productoBajoMinimo();
    await patchProducto(p, { tipoControlStock: 'SIN_CONTROL' });
    for (const minimo of [null, 5]) {
      const res = await fijarMinimoCrudo(ctx, A().t.supervisor, p, minimo);
      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ codigo: 'REFERENCIA_INVALIDA' });
    }
    // Tampoco "se queda" bajo mínimo por no poder quitar el mínimo.
    const fila = await filaDeStock(p);
    if (fila !== undefined) expect(fila.bajoMinimo).toBe(false);
  });

  it('si vuelve a tener control con el mismo saldo y mínimo, vuelve a estar bajo mínimo y en las alertas', async () => {
    const p = await productoBajoMinimo();
    await patchProducto(p, { tipoControlStock: 'SIN_CONTROL' });
    // Mientras no tiene control, ni bajo mínimo ni alerta.
    const mientras = await filaDeStock(p);
    if (mientras !== undefined) expect(mientras.bajoMinimo).toBe(false);
    expect(await alertaDe(p)).toBeUndefined();

    await patchProducto(p, { tipoControlStock: 'UNIDADES' });
    expect(await filaDeStock(p)).toMatchObject({ saldo: 3, stockMinimo: 10, bajoMinimo: true });
    const alerta = await alertaDe(p);
    expect(alerta).toMatchObject({ productoId: p, saldo: 3, stockMinimo: 10 });
    expect(Number.isNaN(Date.parse(alerta!.desde as string))).toBe(false);
  });

  it('control: un producto con control y saldo bajo sigue figurando (pasa hoy)', async () => {
    const p = await productoBajoMinimo();
    expect(await filaDeStock(p)).toMatchObject({ bajoMinimo: true });
    expect(await alertaDe(p)).toMatchObject({ productoId: p, saldo: 3, stockMinimo: 10 });
  });
});
