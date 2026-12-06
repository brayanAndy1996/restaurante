// spec: 007-inventario (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 7b, falla R2-F1 (glosario; criterios 78, 80, 84 y 85). Una operación que no
// registra movimiento (fijar o quitar el stock mínimo, criterio 86) nunca cambia el costo promedio guardado de un
// producto. Decisión del orquestador: con o sin el `PUT …/minimo` mientras el producto es `PORCIONES`, al volver a
// `UNIDADES` el costo promedio es el mismo (el del último movimiento) y la merma siguiente sale con ese costo.
// Invariante: para un producto `UNIDADES`, el `costoPromedio` de la cabecera del kardex (y el de `GET
// /inventario/stock`) coincide con el promedio-después de su último movimiento.
// No se afirma qué promedio queda cuando SÍ hubo movimientos de stock mientras era porción.
// Hoy falla: fijar el mínimo mientras es `PORCIONES` deja el promedio en `null` (cabecera y valorizado `null`, y la
// merma siguiente con costos `null`), aunque el último movimiento (`INGRESO`) dice `"2.500000"`.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  crearMundo,
  llamar,
  mermarOk,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  fijarMinimoOk,
  ingresarOk,
  kardexConCostos,
  proveedorOk,
  stockConCostos,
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

/** Un producto por unidades con 10 unidades ingresadas por "25.00" (promedio "2.500000"). */
async function productoConPromedio(): Promise<string> {
  const p = (
    await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Promedio ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    )
  ).id;
  await ingresarOk(ctx, A().t.cajero, proveedorId, [
    { productoId: p, cantidad: 10, costoTotal: '25.00' },
  ]);
  return p;
}

const tipo = (p: string, t: string) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, { tipoControlStock: t });

async function kardexHttp(p: string): Promise<Libre> {
  const res = await llamar(ctx, A().t.supervisor, {
    metodo: 'get',
    ruta: `/inventario/productos/${p}/kardex`,
  });
  expect(res.status).toBe(200);
  return res.body as Libre;
}

async function filaHttp(p: string): Promise<Libre> {
  const stock = await stockDeSucursal(ctx, A().t.supervisor);
  const fila = (stock.productos as Libre[]).find((x) => x.productoId === p);
  expect(fila).toBeDefined();
  return fila!;
}

/** El promedio es el del último movimiento en la cabecera del kardex, en el stock HTTP y en la fila guardada. */
async function verificarInvariante(p: string, promedio: string, valorizado: string): Promise<void> {
  const k = await kardexHttp(p);
  expect(k.producto.tipoControlStock).toBe('UNIDADES');
  expect(k.movimientos[0].costoPromedio).toBe(promedio);
  expect(k.costoPromedio).toBe(k.movimientos[0].costoPromedio);
  expect(k.costoPromedio).toBe(promedio);
  expect(k.valorizado).toBe(valorizado);
  const fila = await filaHttp(p);
  expect(fila.costoPromedio).toBe(promedio);
  expect(fila.valorizado).toBe(valorizado);
  expect((await stockConCostos(admin, A().S1, p))?.costo_promedio).toBe(promedio);
}

describe('R2-F1: fijar o quitar el mínimo no cambia el costo promedio guardado (criterios 78, 80 y 86)', () => {
  it('control: UNIDADES -> PORCIONES -> UNIDADES sin tocar el mínimo conserva el promedio y la merma sale a 2.500000', async () => {
    const p = await productoConPromedio();
    await tipo(p, 'PORCIONES');
    await tipo(p, 'UNIDADES');
    await verificarInvariante(p, '2.500000', '25.00');
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 1 }]);
    const ultima = (await kardexConCostos(admin, A().S1, p)).at(-1)!;
    expect(ultima).toMatchObject({
      tipo: 'MERMA',
      costo_unitario: '2.500000',
      costo_total: '2.50',
      costo_promedio: '2.500000',
    });
  });

  it('fijar el mínimo mientras es PORCIONES: al volver a UNIDADES el promedio es el mismo que sin fijarlo', async () => {
    const p = await productoConPromedio();
    await tipo(p, 'PORCIONES');
    await fijarMinimoOk(ctx, A().t.supervisor, p, 3);
    await tipo(p, 'UNIDADES');
    await verificarInvariante(p, '2.500000', '25.00');
  });

  it('fijar el mínimo mientras es PORCIONES: la merma siguiente sale a 2.500000 / 2.50 y el kardex cuadra', async () => {
    const p = await productoConPromedio();
    await tipo(p, 'PORCIONES');
    await fijarMinimoOk(ctx, A().t.supervisor, p, 3);
    await tipo(p, 'UNIDADES');
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 1 }]);
    const filas = await kardexConCostos(admin, A().S1, p);
    expect(filas.at(-1)).toMatchObject({
      tipo: 'MERMA',
      cantidad: -1,
      saldo: 9,
      costo_unitario: '2.500000',
      costo_total: '2.50',
      costo_promedio: '2.500000',
    });
    await verificarInvariante(p, '2.500000', '22.50');
  });

  it('cambiar y luego quitar el mínimo mientras es PORCIONES tampoco borra el promedio', async () => {
    const p = await productoConPromedio();
    await tipo(p, 'PORCIONES');
    await fijarMinimoOk(ctx, A().t.supervisor, p, 3);
    await fijarMinimoOk(ctx, A().t.supervisor, p, 5);
    await fijarMinimoOk(ctx, A().t.supervisor, p, null);
    await tipo(p, 'UNIDADES');
    await verificarInvariante(p, '2.500000', '25.00');
  });

  it('fijar el mínimo con el producto en UNIDADES (sin pasar por PORCIONES) tampoco cambia el promedio', async () => {
    const p = await productoConPromedio();
    await fijarMinimoOk(ctx, A().t.supervisor, p, 3);
    await fijarMinimoOk(ctx, A().t.supervisor, p, null);
    await verificarInvariante(p, '2.500000', '25.00');
  });

  it('con o sin el PUT del mínimo, dos productos iguales terminan con la misma cabecera del kardex', async () => {
    const sin = await productoConPromedio();
    const con = await productoConPromedio();
    for (const [p, fijar] of [
      [sin, false],
      [con, true],
    ] as const) {
      await tipo(p, 'PORCIONES');
      if (fijar) await fijarMinimoOk(ctx, A().t.supervisor, p, 3);
      await tipo(p, 'UNIDADES');
    }
    const ks = await kardexHttp(sin);
    const kc = await kardexHttp(con);
    expect([kc.saldo, kc.costoPromedio, kc.valorizado]).toEqual([
      ks.saldo,
      ks.costoPromedio,
      ks.valorizado,
    ]);
  });
});
