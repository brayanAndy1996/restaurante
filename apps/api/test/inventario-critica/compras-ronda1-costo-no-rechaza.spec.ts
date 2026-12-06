// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7b: falla F4, criterios 13, 29, 39 y 68 (ruta crítica: es el envío de la
// comanda). El costo nunca rechaza una operación de stock que el saldo admite. Un producto por unidades con un solo
// ingreso de 1 unidad por "99999999.99" (promedio "99999999.990000") y una venta de 10 989 unidades (11 líneas de 999),
// un ajuste por conteo a 20 000 dejan un saldo dentro del rango (±9 999 999): la operación responde
// como en 7a (201 y 200), el kardex cuadra y cada movimiento guarda `costoTotal` = cantidad × promedio con 2 decimales
// (criterio 68), por grande que sea el producto.
// Hoy fallan: `costoTotal` desborda su columna y la operación responde 422 `CANTIDAD_FUERA_DE_RANGO` aunque el saldo es
// válido.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  ajustarCrudo,
  anularOrdenOk,
  arrancarInventario,
  crearMundo,
  enviarCrudo,
  fallasDelKardex,
  LIMITE_SALDO,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  filaDeStockHttp,
  ingresarOk,
  kardexConCostos,
  proveedorOk,
  stockConCostos,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
let proveedorId: string;
const A = (): MundoEmpresa => mundo.A;

const PROMEDIO = '99999999.990000';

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

const cuadra = async () => expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

/** `redondear(|cantidad| × promedio)` con 2 decimales, `ROUND_HALF_UP`, en BigInt (sin coma flotante; criterio 68). */
function costoDeSalida(cantidad: number, promedio: string): string {
  const [entero, decimales = ''] = promedio.split('.');
  const micros = BigInt(entero! + decimales.padEnd(6, '0').slice(0, 6));
  const centavos = (BigInt(Math.abs(cantidad)) * micros + 5_000n) / 10_000n;
  const texto = centavos.toString().padStart(3, '0');
  return `${texto.slice(0, -2)}.${texto.slice(-2)}`;
}

/** Un producto por unidades de la prueba con un ingreso de 1 por "99999999.99" (promedio "99999999.990000"). */
async function productoCaro(): Promise<string> {
  const producto = await crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(A().carta, {
      nombre: `Caro ${randomUUID().slice(0, 8)}`,
      precio: '3.00',
      tipoControlStock: 'UNIDADES',
    }),
  );
  await ingresarOk(ctx, A().t.cajero, proveedorId, [
    { productoId: producto.id, cantidad: 1, costoTotal: '99999999.99' },
  ]);
  const fila = await stockConCostos(admin, A().S1, producto.id);
  expect(fila).toMatchObject({ saldo: 1, costo_promedio: PROMEDIO });
  return producto.id;
}

/** Los movimientos que no son el ingreso: cada uno con su costo exacto, y el promedio sin tocar. */
function exigirCostos(movimientos: Libre[], tipo: string) {
  const filas = movimientos.filter((m) => m.tipo === tipo);
  expect(filas.length).toBeGreaterThan(0);
  for (const m of filas) {
    expect({
      costo_unitario: m.costo_unitario,
      costo_total: m.costo_total,
      costo_promedio: m.costo_promedio,
    }).toEqual({
      costo_unitario: PROMEDIO,
      costo_total: costoDeSalida(m.cantidad as number, PROMEDIO),
      costo_promedio: PROMEDIO,
    });
  }
  return filas;
}

/** 201 y sin código de error: si el costo rechaza la operación, el mensaje muestra el código (`CANTIDAD_FUERA_DE_RANGO`). */
const aceptada = (res: { status: number; body: Libre }) =>
  expect({ status: res.status, codigo: res.body?.codigo }).toEqual({
    status: 201,
    codigo: undefined,
  });

const lineasDe999 = (productoId: string, n = 11) =>
  Array.from({ length: n }, () => ({ productoId, modificadorIds: [] as string[], cantidad: 999 }));

describe('el costo no rechaza lo que el saldo admite (criterios 13, 29, 39 y 68)', () => {
  it('un envío de 10 989 unidades con promedio "99999999.990000" responde 201 y descuenta al costo promedio', async () => {
    const p = await productoCaro();
    const res = await enviarCrudo(A(), lineasDe999(p));
    aceptada(res);

    const fila = await stockConCostos(admin, A().S1, p);
    expect(fila).toMatchObject({ saldo: 1 - 10_989, costo_promedio: PROMEDIO });
    const kardex = await kardexConCostos(admin, A().S1, p);
    const ventas = exigirCostos(kardex, 'VENTA');
    expect(ventas.reduce((suma, m) => suma + (m.cantidad as number), 0)).toBe(-10_989);
    await cuadra();
  });

  it('un ajuste por conteo a 20 000 responde 201 y entra al promedio vigente', async () => {
    const p = await productoCaro();
    const res = await ajustarCrudo(ctx, A().t.supervisor, [
      { productoId: p, cantidadContada: 20_000 },
    ]);
    aceptada(res);

    const kardex = await kardexConCostos(admin, A().S1, p);
    const [ajuste] = exigirCostos(kardex, 'AJUSTE');
    expect(ajuste).toMatchObject({ cantidad: 19_999, saldo: 20_000 });
    expect(ajuste!.costo_total).toBe(costoDeSalida(19_999, PROMEDIO));
    // El stock valorizado también lo muestra completo (criterio 70).
    const stock = await filaDeStockHttp(ctx, A().t.supervisor, p);
    expect(stock).toMatchObject({
      saldo: 20_000,
      costoPromedio: PROMEDIO,
      valorizado: costoDeSalida(20_000, PROMEDIO),
    });
    await cuadra();
  });

  it('un ajuste hasta el límite del saldo (9 999 999) responde 201 con su costo exacto', async () => {
    const p = await productoCaro();
    const res = await ajustarCrudo(ctx, A().t.supervisor, [
      { productoId: p, cantidadContada: LIMITE_SALDO },
    ]);
    aceptada(res);
    const kardex = await kardexConCostos(admin, A().S1, p);
    const [ajuste] = exigirCostos(kardex, 'AJUSTE');
    expect(ajuste).toMatchObject({ cantidad: LIMITE_SALDO - 1, saldo: LIMITE_SALDO });
    await cuadra();
  });

  it('la devolución por anular la orden entera devuelve las 10 989 unidades al costo promedio vigente', async () => {
    const p = await productoCaro();
    const envio = await enviarCrudo(A(), lineasDe999(p));
    // Si el envío se rechaza por el costo, esta prueba falla aquí por la misma falla de arriba.
    aceptada(envio);
    await anularOrdenOk(ctx, A().t.supervisor, envio.ordenId, 'VUELVE');

    const fila = await stockConCostos(admin, A().S1, p);
    expect(fila).toMatchObject({ saldo: 1, costo_promedio: PROMEDIO });
    const kardex = await kardexConCostos(admin, A().S1, p);
    const devoluciones = exigirCostos(kardex, 'DEVOLUCION');
    expect(devoluciones.reduce((suma, m) => suma + (m.cantidad as number), 0)).toBe(10_989);
    await cuadra();
  });

  it('control: una venta pequeña con el mismo promedio guarda su costo (pasa hoy)', async () => {
    const p = await productoCaro();
    const res = await enviarCrudo(
      A(),
      lineasDe999(p, 1).map((l) => ({ ...l, cantidad: 3 })),
    );
    aceptada(res);
    const kardex = await kardexConCostos(admin, A().S1, p);
    const [venta] = exigirCostos(kardex, 'VENTA');
    expect(venta!.costo_total).toBe('299999999.97');
    await cuadra();
  });
});
