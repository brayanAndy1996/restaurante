// spec: 007-inventario (pruebas protegidas)
//
// P2 · Criterios 9 y 10 (ruta crítica): el puerto `INVENTARIO` real y el plan sin el módulo.
// - 9: `InventarioService` es el puerto por defecto de la aplicación fuera de `test`; en `NODE_ENV=test` el valor por
//   defecto sigue siendo `InventarioNulo` (para que las suites de 001 a 006 no cambien) y `crearAplicacion({ inventario:
//   'real' })` instala el real; un objeto sigue siendo ese puerto;
// - 10: si el plan de la sucursal no incluye `INVENTARIO`, el envío y las anulaciones no descuentan, no bloquean ni
//   marcan agotados, `disponibles` devuelve vacío, el stock guardado no cambia y, al volver el módulo, rige desde la
//   siguiente petición con los saldos que había.
// Hoy falla: el puerto real lanza "No implementado" (500) en cada envío.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { InventarioService } from '../../src/modulos/inventario/inventario.service';
import { INVENTARIO, InventarioNulo } from '../../src/modulos/pedidos/inventario';
import { PuertoInventarioModule } from '../../src/modulos/pedidos/inventario/inventario.module';
import { InventarioDePrueba } from '../soporte';
import { abrirCliente } from '../utilidades';
import {
  anularItemOk,
  arrancarInventario,
  cambiarPlan,
  crearMundo,
  disponibles,
  enviarCrudo,
  enviarOk,
  esperarError,
  exigirEstado,
  filaDeStock,
  huella,
  kardexDe,
  lineas,
  lineasE1,
  llamar,
  saldoDe,
  stockInicial,
  TODOS_LOS_MODULOS,
  ultimoNumero,
  type AppInventario,
  type Mundo,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

/** El proveedor del token `INVENTARIO` que arma `PuertoInventarioModule.registrar(...)`. */
function proveedorDelToken(modulo: ReturnType<typeof PuertoInventarioModule.registrar>) {
  const proveedor = (modulo.providers ?? []).find(
    (p) => typeof p === 'object' && p !== null && 'provide' in p && p.provide === INVENTARIO,
  );
  if (!proveedor || typeof proveedor !== 'object')
    throw new Error('El módulo no provee INVENTARIO');
  return proveedor as { provide: symbol; useExisting?: unknown; useValue?: unknown };
}

describe('criterio 9 · el puerto por defecto de la aplicación', () => {
  it('en NODE_ENV=test, sin la opción, el puerto es el InventarioNulo', () => {
    expect(process.env.NODE_ENV).toBe('test');
    const proveedor = proveedorDelToken(PuertoInventarioModule.registrar());
    expect(proveedor.useValue).toBeInstanceOf(InventarioNulo);
    expect(proveedor.useExisting).toBeUndefined();
  });

  it('fuera de test, sin la opción, el puerto es el InventarioService real', () => {
    const anterior = process.env.NODE_ENV;
    try {
      for (const entorno of ['production', 'development']) {
        process.env.NODE_ENV = entorno;
        const proveedor = proveedorDelToken(PuertoInventarioModule.registrar());
        expect(proveedor.useExisting, `NODE_ENV=${entorno}`).toBe(InventarioService);
        expect(proveedor.useValue).toBeUndefined();
      }
    } finally {
      process.env.NODE_ENV = anterior;
    }
  });

  it("'real' instala el InventarioService y un objeto sigue siendo ese puerto, también en test", () => {
    expect(proveedorDelToken(PuertoInventarioModule.registrar('real')).useExisting).toBe(
      InventarioService,
    );
    const propio = new InventarioDePrueba();
    expect(proveedorDelToken(PuertoInventarioModule.registrar(propio)).useValue).toBe(propio);
  });
});

describe('criterio 9 · la aplicación completa con y sin la opción', () => {
  let porDefecto: AppInventario;
  let real: AppInventario;
  let admin: Client;
  let mundoPorDefecto: Mundo;
  let mundoReal: Mundo;

  beforeAll(async () => {
    admin = await abrirCliente('admin');
    porDefecto = await arrancarInventario({ puerto: 'por-defecto' });
    real = await arrancarInventario({ puerto: 'real' });
    mundoPorDefecto = await crearMundo(porDefecto);
    mundoReal = await crearMundo(real);
  });
  afterAll(async () => {
    await porDefecto?.cerrar();
    await real?.cerrar();
    await admin?.end();
  });

  it('sin la opción (puerto nulo) un producto por porciones nunca cargado se vende y no se guarda stock', async () => {
    const A = mundoPorDefecto.A;
    const L = lineas(A);
    const res = await enviarCrudo(A, [L.combo(['Inca Kola', 'Papas'], 3)]);
    exigirEstado(res, 201, 'envío con el puerto nulo de test');
    const filas = await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE empresa_id = $1`,
      [A.empresaId],
    );
    expect(filas.rows[0].n).toBe(0);
    expect(await disponibles(A, [A.carta.hamburguesa, A.carta.gaseosa])).toEqual({});
  });

  it("con 'real' el mismo envío se rechaza: la porción nunca se cargó (STOCK_INSUFICIENTE)", async () => {
    const A = mundoReal.A;
    const L = lineas(A);
    const res = await enviarCrudo(A, [L.combo(['Inca Kola', 'Papas'], 3)]);
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.faltantes).toEqual([
      {
        productoId: A.carta.hamburguesa,
        nombre: 'Hamburguesa clásica',
        disponible: 0,
        pedido: 3,
      },
    ]);
  });
});

describe('criterio 10 · sin el módulo INVENTARIO en el plan de la sucursal', () => {
  let ctx: AppInventario;
  let admin: Client;
  let m: Mundo;

  beforeAll(async () => {
    admin = await abrirCliente('admin');
    ctx = await arrancarInventario({ puerto: 'real' });
    m = await crearMundo(ctx);
    await stockInicial(m.A);
  });
  afterAll(async () => {
    await ctx?.cerrar();
    await admin?.end();
  });

  it('no descuenta, no bloquea, no agota ni muestra cantidades; el stock guardado no cambia; al volver rige desde la siguiente petición', async () => {
    const A = m.A;
    const c = A.carta;
    const L = lineas(A);
    const ids = [c.hamburguesa, c.cervezaPilsen, c.huevoFrito, c.gaseosa, c.incaKola500];

    // Con el módulo: la Hamburguesa tiene 10 y GET /salon/stock lo dice.
    expect(await disponibles(A, ids)).toEqual({
      [c.hamburguesa]: 10,
      [c.cervezaPilsen]: 24,
      [c.huevoFrito]: 30,
      [c.gaseosa]: 12,
      [c.incaKola500]: 24,
    });
    const numeroAntes = await ultimoNumero(admin, A.S1, c.hamburguesa);
    expect(numeroAntes).toBe(1);

    await cambiarPlan(
      m,
      'A',
      A.S1,
      TODOS_LOS_MODULOS.filter((x) => x !== 'INVENTARIO'),
    );
    const antes = await huella(admin, A.empresaId);

    // Rige desde la siguiente petición: lo que no se muestra ni se descuenta.
    const reglas = await llamar(ctx, A.t.mozo, { metodo: 'get', ruta: '/inventario/reglas' });
    exigirEstado(reglas, 200, 'GET /inventario/reglas sin el módulo (criterio 2)');
    expect(reglas.body).toEqual({
      sucursalId: A.S1,
      controlActivo: false,
      bloquearUnidadesSinStock: false,
    });
    const stock = await llamar(ctx, A.t.mozo, {
      metodo: 'get',
      ruta: `/salon/stock?productoIds=${ids.join(',')}`,
    });
    exigirEstado(stock, 200, 'GET /salon/stock sin el módulo (criterio 49)');
    expect(stock.body).toEqual({ productos: [] });

    // E1 sale (201) sin mover nada; once combos piden más Hamburguesa de la que había y también sale.
    const e1 = await enviarOk(A, lineasE1(A));
    await enviarOk(A, [L.combo(['Inca Kola', 'Papas'], 11)]);
    // Anular con "vuelve" y con "merma" tampoco toca nada.
    await anularItemOk(ctx, A.t.supervisor, e1.ordenId, e1.items[0]!.id, 1, 'VUELVE');
    await anularItemOk(ctx, A.t.supervisor, e1.ordenId, e1.items[0]!.id, 1, 'MERMA');

    expect(await huella(admin, A.empresaId)).toMatchObject({
      movimiento_kardex: antes.movimiento_kardex,
      operacion_stock: antes.operacion_stock,
      producto_agotado: antes.producto_agotado,
      stock: antes.stock,
    });
    expect(await saldoDe(admin, A.S1, c.hamburguesa)).toBe(10);
    expect((await filaDeStock(admin, A.S1, c.hamburguesa))?.ultimo_numero).toBe(1);

    // Vuelve el módulo: rige desde la siguiente petición con los saldos que había.
    await cambiarPlan(m, 'A', A.S1, TODOS_LOS_MODULOS);
    expect(await disponibles(A, ids)).toEqual({
      [c.hamburguesa]: 10,
      [c.cervezaPilsen]: 24,
      [c.huevoFrito]: 30,
      [c.gaseosa]: 12,
      [c.incaKola500]: 24,
    });
    const reglasDeNuevo = await llamar(ctx, A.t.mozo, {
      metodo: 'get',
      ruta: '/inventario/reglas',
    });
    expect(reglasDeNuevo.body).toEqual({
      sucursalId: A.S1,
      controlActivo: true,
      bloquearUnidadesSinStock: false,
    });
    await enviarOk(A, lineasE1(A));
    const kardex = await kardexDe(admin, A.S1, c.hamburguesa);
    expect(kardex.map((f) => [f.numero, f.tipo, f.cantidad, f.saldo])).toEqual([
      [1, 'CARGA', 10, 10],
      [2, 'VENTA', -3, 7],
    ]);
  });
});
