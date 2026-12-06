// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7b: falla F3, criterios 79 y 85 ("las porciones nunca tienen promedio").
// Decisión del orquestador: mientras el tipo vigente de un producto es `PORCIONES`, todo movimiento nuevo (carga, venta,
// devolución, merma, ajuste y cierre del día) guarda `costoUnitario`, `costoTotal` y el promedio después en `null`;
// `GET /inventario/stock` y el kardex muestran `costoPromedio: null` y `valorizado: null` para ese producto y este no
// aporta a `totalValorizado`. Los movimientos anteriores al cambio conservan sus costos. Lo que pasa con el promedio si el
// producto vuelve a `UNIDADES` no está decidido y no se prueba.
// Hoy fallan: un producto por unidades con un ingreso que pasa a `PORCIONES` sigue arrastrando su promedio: la `CARGA`
// queda con costo unitario "2.500000" y total "12.50", y el stock lo valoriza.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  anularItemOk,
  arrancarInventario,
  ajustarOk,
  cargarOk,
  crearMundo,
  enviarOk,
  fallasDelKardex,
  INICIO_HOY,
  llamar,
  mermarOk,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  ingresarOk,
  kardexConCostos,
  proveedorOk,
  stockDeSucursal,
  filaDeStockHttp,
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
  ctx.reloj.fijar(INICIO_HOY);
  await ctx?.cerrar();
  await admin?.end();
});

const cuadra = async () => expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

/** Pesos con 2 decimales a centavos (BigInt), para sumar sin coma flotante. */
const centavos = (monto: string): bigint => {
  const [entero, decimales = ''] = monto.split('.');
  return BigInt(entero! + decimales.padEnd(2, '0').slice(0, 2));
};

/**
 * Un producto por unidades con un ingreso de 10 por "25.00" (promedio "2.500000") que pasa a `PORCIONES`. Devuelve su
 * id y cuántos movimientos tenía antes del cambio (solo el ingreso).
 */
async function porcionConHistoria(): Promise<string> {
  const producto = await crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(A().carta, {
      nombre: `Porcion costo ${randomUUID().slice(0, 8)}`,
      precio: '3.00',
      tipoControlStock: 'UNIDADES',
    }),
  );
  await ingresarOk(ctx, A().t.cajero, proveedorId, [
    { productoId: producto.id, cantidad: 10, costoTotal: '25.00' },
  ]);
  const antes = await kardexConCostos(admin, A().S1, producto.id);
  expect(antes).toHaveLength(1);
  expect(antes[0]).toMatchObject({
    tipo: 'INGRESO',
    costo_unitario: '2.500000',
    costo_total: '25.00',
    costo_promedio: '2.500000',
  });
  await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${producto.id}`, {
    tipoControlStock: 'PORCIONES',
  });
  return producto.id;
}

/** Los movimientos posteriores al ingreso (el único anterior al cambio de tipo) de un producto. */
async function movimientosNuevos(productoId: string): Promise<Libre[]> {
  return (await kardexConCostos(admin, A().S1, productoId)).slice(1);
}

function sinCostos(movimientos: Libre[]) {
  expect(movimientos.length).toBeGreaterThan(0);
  for (const m of movimientos) {
    expect({
      tipo: m.tipo,
      costo_unitario: m.costo_unitario,
      costo_total: m.costo_total,
      costo_promedio: m.costo_promedio,
    }).toEqual({
      tipo: m.tipo,
      costo_unitario: null,
      costo_total: null,
      costo_promedio: null,
    });
  }
}

/** El movimiento del ingreso, anterior al cambio de tipo, conserva sus costos. */
async function elIngresoConservaSusCostos(productoId: string) {
  const [ingreso] = await kardexConCostos(admin, A().S1, productoId);
  expect(ingreso).toMatchObject({
    tipo: 'INGRESO',
    costo_unitario: '2.500000',
    costo_total: '25.00',
    costo_promedio: '2.500000',
  });
}

describe('los movimientos nuevos de un producto por porciones no llevan costo (criterio 79)', () => {
  it('la carga de Cocina queda con costoUnitario, costoTotal y promedio nulos', async () => {
    const p = await porcionConHistoria();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);
    const nuevos = await movimientosNuevos(p);
    expect(nuevos.map((m) => [m.tipo, m.cantidad, m.saldo])).toEqual([['CARGA', 5, 15]]);
    sinCostos(nuevos);
    await elIngresoConservaSusCostos(p);
    await cuadra();
  });

  it('la venta (envío de la comanda) queda sin costo', async () => {
    const p = await porcionConHistoria();
    await enviarOk(A(), [{ productoId: p, modificadorIds: [], cantidad: 2 }]);
    const nuevos = await movimientosNuevos(p);
    expect(nuevos.map((m) => [m.tipo, m.cantidad, m.saldo])).toEqual([['VENTA', -2, 8]]);
    sinCostos(nuevos);
    await elIngresoConservaSusCostos(p);
    await cuadra();
  });

  it('la devolución por anulación de un ítem queda sin costo', async () => {
    const p = await porcionConHistoria();
    const e = await enviarOk(A(), [{ productoId: p, modificadorIds: [], cantidad: 2 }]);
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 1, 'VUELVE');
    const nuevos = await movimientosNuevos(p);
    expect(nuevos.map((m) => [m.tipo, m.cantidad, m.saldo])).toEqual([
      ['VENTA', -2, 8],
      ['DEVOLUCION', 1, 9],
    ]);
    sinCostos(nuevos);
    await cuadra();
  });

  it('la merma queda sin costo', async () => {
    const p = await porcionConHistoria();
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 3 }]);
    const nuevos = await movimientosNuevos(p);
    expect(nuevos.map((m) => [m.tipo, m.cantidad, m.saldo])).toEqual([['MERMA', -3, 7]]);
    sinCostos(nuevos);
    await cuadra();
  });

  it('el ajuste por conteo, positivo y negativo, queda sin costo', async () => {
    const p = await porcionConHistoria();
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 12 }]);
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 4 }]);
    const nuevos = await movimientosNuevos(p);
    expect(nuevos.map((m) => [m.tipo, m.cantidad, m.saldo])).toEqual([
      ['AJUSTE', 2, 12],
      ['AJUSTE', -8, 4],
    ]);
    sinCostos(nuevos);
    await cuadra();
  });

  it('GET /inventario/stock muestra costoPromedio y valorizado nulos y el producto no aporta a totalValorizado', async () => {
    // Un producto por unidades valorizado en la sucursal, para que el total no sea 0 por casualidad.
    const unidades = await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Unidades costo ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    );
    await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: unidades.id, cantidad: 4, costoTotal: '8.00' },
    ]);
    const p = await porcionConHistoria();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);

    const stock = await stockDeSucursal(ctx, A().t.supervisor);
    const fila = await filaDeStockHttp(ctx, A().t.supervisor, p);
    expect(fila).toMatchObject({ saldo: 15, tipoControlStock: 'PORCIONES' });
    expect(fila.costoPromedio).toBeNull();
    expect(fila.valorizado).toBeNull();

    const filaUnidades = (stock.productos as Libre[]).find((x) => x.productoId === unidades.id)!;
    expect(filaUnidades).toMatchObject({ costoPromedio: '2.000000', valorizado: '8.00' });

    // El total es la suma de lo valorizado que se ve: los productos por porciones no suman.
    const suma = (stock.productos as Libre[]).reduce(
      (acc, x) => acc + (x.valorizado === null ? 0n : centavos(x.valorizado as string)),
      0n,
    );
    expect(centavos(stock.totalValorizado as string)).toBe(suma);
    // El producto por porciones tenía 10 unidades a "2.500000" ("25.00"): ese valor ya no está en el total.
    expect(
      (stock.productos as Libre[]).filter(
        (x) => x.tipoControlStock === 'PORCIONES' && x.valorizado !== null,
      ),
    ).toEqual([]);
  });

  it('el kardex HTTP muestra el promedio y el valorizado nulos, los movimientos nuevos sin costo y el ingreso con el suyo', async () => {
    const p = await porcionConHistoria();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);
    const res = await llamar(ctx, A().t.supervisor, {
      metodo: 'get',
      ruta: `/inventario/productos/${p}/kardex`,
    });
    expect(res.status).toBe(200);
    const kardex = res.body as Libre;
    expect(kardex).toMatchObject({ saldo: 15 });
    expect(kardex.costoPromedio).toBeNull();
    expect(kardex.valorizado).toBeNull();
    const movimientos = kardex.movimientos as Libre[];
    const carga = movimientos.find((m) => m.tipo === 'CARGA')!;
    expect(carga).toMatchObject({ costoUnitario: null, costoTotal: null, costoPromedio: null });
    const ingreso = movimientos.find((m) => m.tipo === 'INGRESO')!;
    expect(ingreso).toMatchObject({
      costoUnitario: '2.500000',
      costoTotal: '25.00',
      costoPromedio: '2.500000',
    });
  });

  it('el cierre del día del producto por porciones (merma de sobrantes) queda sin costo', async () => {
    const p = await porcionConHistoria();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);
    // Al día siguiente, pasada la hora de corte, la siguiente operación registra primero el cierre del día anterior.
    ctx.reloj.fijar('2026-11-04T06:00:00-05:00');
    await A().refrescarSesiones();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 1 }]);
    const nuevos = await movimientosNuevos(p);
    expect(nuevos.map((m) => [m.tipo, m.origen])).toEqual([
      ['CARGA', 'CARGA'],
      ['MERMA', 'CIERRE_DIA'],
      ['CARGA', 'CARGA'],
    ]);
    sinCostos(nuevos);
    await elIngresoConservaSusCostos(p);
    await cuadra();
  });
});
