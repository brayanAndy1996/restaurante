// spec: 007-inventario (pruebas protegidas)
//
// P5 (parte 2) · Aislamiento entre empresas de la entrega 7b por HTTP (ruta crítica), criterio 98 (y 53 y 89 en lo que
// toca a otra empresa):
// - un id de B en la ruta responde 404, con el mismo cuerpo que un id inexistente y sin cambios en B (proveedor, ingreso,
//   anulación y mínimo);
// - un id de B en el cuerpo (proveedor, producto) responde 422 `REFERENCIA_INVALIDA` con el mismo cuerpo que uno
//   inexistente, y no se guarda nada ni de la línea válida (todo o nada);
// - el mismo nombre y el mismo RUC de proveedor, el mismo documento y el mismo id (y la misma `Idempotency-Key`) de
//   ingreso existen en A y en B sin conflicto, mientras que dentro de una misma empresa sí chocan (409);
// - las listas de A (proveedores, ingresos, stock, alertas) nunca traen datos de B;
// - el costo promedio de A nunca cambia por un ingreso, una anulación, una merma o un mínimo de B, ni al revés;
// - los eventos `inventario.stock` e `inventario.alerta` de una empresa solo salen en su empresa y en su sucursal.
// Hoy falla: las tablas no existen y las rutas de 7b responden 500 ("No implementado").
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  conEventos,
  crearMundo,
  esperarError,
  exigirEstado,
  mermarOk,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  alertasCrudo,
  anularIngresoCrudo,
  anularIngresoOk,
  cuerpoSinIds,
  fijarMinimoCrudo,
  fijarMinimoOk,
  filaDeStockHttp,
  huellaCompras,
  ingresarCrudo,
  ingresarOk,
  kardexConCostos,
  listarIngresosCrudo,
  listarProveedoresCrudo,
  modificarProveedorCrudo,
  nombreUnico,
  numeroUnico,
  obtenerIngresoCrudo,
  proveedorCrudo,
  proveedorOk,
  rucAleatorio,
  stockConCostos,
  stockDeSucursal,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 600_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const B = (): MundoEmpresa => mundo.B!;

const todosLosProductosDe = (m: MundoEmpresa): string[] => {
  const c = m.carta;
  return [
    c.lomo,
    c.combo,
    c.menu,
    c.gaseosa,
    c.hamburguesa,
    c.refresco,
    c.huevoFrito,
    c.platanoFrito,
    c.chichaMorada,
    c.incaKola500,
    c.cervezaPilsen,
    c.papasFritas,
    c.sopaDeCasa,
    c.ajiDeGallina,
  ];
};

/** Una línea de ingreso de Gaseosa 1 L. */
const gaseosa = (m: MundoEmpresa, cantidad: number, costoTotal: string) => ({
  productoId: m.carta.gaseosa,
  cantidad,
  costoTotal,
});

/** Un proveedor y un ingreso de cada empresa, para los ids de B en las rutas de A. */
let proveedorA: string;
let proveedorB: string;
let ingresoA: string;
let ingresoB: string;
/** El nombre y el RUC que A y B comparten. */
const NOMBRE_COMPARTIDO = nombreUnico('Compartido');
const RUC_COMPARTIDO = rucAleatorio();
/** El mismo documento en las dos empresas. */
const DOCUMENTO_COMPARTIDO = { tipo: 'FACTURA', numero: numeroUnico('F777') };

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 3 });
  mundo = await crearMundo(ctx, { conB: true });
});
/** Siembra una sola vez; si falla, cada prueba falla con la misma causa (no quedan "omitidas"). */
let sembrado: Promise<void> | undefined;
const listo = () =>
  (sembrado ??= (async () => {
    // Cada empresa tiene su proveedor con el MISMO nombre y el MISMO RUC y su ingreso con el MISMO documento (criterio 98).
    const pa = await proveedorOk(ctx, A().t.cajero, {
      nombre: NOMBRE_COMPARTIDO,
      ruc: RUC_COMPARTIDO,
    });
    const pb = await proveedorOk(ctx, B().t.cajero, {
      nombre: NOMBRE_COMPARTIDO,
      ruc: RUC_COMPARTIDO,
    });
    proveedorA = pa.id as string;
    proveedorB = pb.id as string;
    ingresoA = (
      await ingresarOk(ctx, A().t.cajero, proveedorA, [gaseosa(A(), 24, '60.00')], {
        documento: DOCUMENTO_COMPARTIDO,
      })
    ).id as string;
    ingresoB = (
      await ingresarOk(ctx, B().t.cajero, proveedorB, [gaseosa(B(), 12, '100.00')], {
        documento: DOCUMENTO_COMPARTIDO,
      })
    ).id as string;
  })());
beforeEach(listo);
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

// ===================================================================================================
// Criterio 98 · ids de B en la ruta: 404
// ===================================================================================================

describe('criterio 98 · ids de B en la ruta de 7b: 404, el mismo cuerpo que un id inexistente y sin cambios en B', () => {
  it('PATCH /inventario/proveedores/:id con un proveedor de B', async () => {
    const inexistente = randomUUID();
    const antesB = await huellaCompras(admin, B().empresaId);
    const antesA = await huellaCompras(admin, A().empresaId);
    const deB = await modificarProveedorCrudo(ctx, A().t.cajero, proveedorB, {
      nombre: 'Nombre robado',
      activo: false,
    });
    const nada = await modificarProveedorCrudo(ctx, A().t.cajero, inexistente, {
      nombre: 'Nombre robado',
      activo: false,
    });
    expect(deB.status, deB.text).toBe(404);
    expect(nada.status, nada.text).toBe(404);
    expect(cuerpoSinIds(deB, [proveedorB])).toBe(cuerpoSinIds(nada, [inexistente]));
    expect(await huellaCompras(admin, B().empresaId)).toEqual(antesB);
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antesA);
  });

  it('GET /inventario/ingresos/:id con un ingreso de B', async () => {
    const inexistente = randomUUID();
    const deB = await obtenerIngresoCrudo(ctx, A().t.cajero, ingresoB);
    const nada = await obtenerIngresoCrudo(ctx, A().t.cajero, inexistente);
    expect(deB.status, deB.text).toBe(404);
    expect(nada.status, nada.text).toBe(404);
    expect(cuerpoSinIds(deB, [ingresoB])).toBe(cuerpoSinIds(nada, [inexistente]));
    // Control: con el contexto de B el ingreso se ve.
    const propio = await obtenerIngresoCrudo(ctx, B().t.cajero, ingresoB);
    exigirEstado(propio, 200, 'GET /inventario/ingresos/:id de la propia empresa');
    expect(propio.body.id).toBe(ingresoB);
  });

  it('POST /inventario/ingresos/:id/anulacion con un ingreso de B no lo anula ni mueve el stock de B', async () => {
    const inexistente = randomUUID();
    const antesB = await huellaCompras(admin, B().empresaId);
    const antesA = await huellaCompras(admin, A().empresaId);
    const deB = await anularIngresoCrudo(ctx, A().t.supervisor, ingresoB, 'Intento desde A');
    const nada = await anularIngresoCrudo(ctx, A().t.supervisor, inexistente, 'Intento desde A');
    expect(deB.status, deB.text).toBe(404);
    expect(nada.status, nada.text).toBe(404);
    expect(cuerpoSinIds(deB, [ingresoB])).toBe(cuerpoSinIds(nada, [inexistente]));
    expect(await huellaCompras(admin, B().empresaId)).toEqual(antesB);
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antesA);
    // El ingreso de B sigue sin anular.
    const propio = await obtenerIngresoCrudo(ctx, B().t.cajero, ingresoB);
    exigirEstado(propio, 200, 'el ingreso de B después del intento');
    expect(propio.body.anulacion).toBeNull();
  });

  it('PUT /inventario/productos/:productoId/minimo con un producto de B no cambia su mínimo', async () => {
    const inexistente = randomUUID();
    const antesB = await huellaCompras(admin, B().empresaId);
    const antesA = await huellaCompras(admin, A().empresaId);
    const deB = await fijarMinimoCrudo(ctx, A().t.supervisor, B().carta.gaseosa, 30);
    const nada = await fijarMinimoCrudo(ctx, A().t.supervisor, inexistente, 30);
    expect(deB.status, deB.text).toBe(404);
    expect(nada.status, nada.text).toBe(404);
    expect(cuerpoSinIds(deB, [B().carta.gaseosa])).toBe(cuerpoSinIds(nada, [inexistente]));
    expect(await huellaCompras(admin, B().empresaId)).toEqual(antesB);
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antesA);
  });
});

// ===================================================================================================
// Criterio 98 · ids de B en el cuerpo: 422
// ===================================================================================================

describe('criterio 98 · ids de B en el cuerpo de un ingreso: 422 REFERENCIA_INVALIDA con el mismo cuerpo que uno inexistente', () => {
  it('un proveedor de B: 422 con campos.proveedorId, igual que un proveedor inexistente, sin cambios en A ni en B', async () => {
    const inexistente = randomUUID();
    const antesB = await huellaCompras(admin, B().empresaId);
    const antesA = await huellaCompras(admin, A().empresaId);
    const lineas = [gaseosa(A(), 2, '5.00')];
    const deB = await ingresarCrudo(ctx, A().t.cajero, proveedorB, lineas);
    const nada = await ingresarCrudo(ctx, A().t.cajero, inexistente, lineas);
    esperarError(deB, 422, 'REFERENCIA_INVALIDA');
    esperarError(nada, 422, 'REFERENCIA_INVALIDA');
    expect(deB.body.campos).toEqual([{ campo: 'proveedorId', mensaje: expect.any(String) }]);
    expect(cuerpoSinIds(deB, [proveedorB])).toBe(cuerpoSinIds(nada, [inexistente]));
    expect(await huellaCompras(admin, B().empresaId)).toEqual(antesB);
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antesA);
  });

  it('un producto de B en la línea: 422 con campos en lineas.0.productoId, igual que un producto inexistente', async () => {
    const inexistente = randomUUID();
    const antesB = await huellaCompras(admin, B().empresaId);
    const antesA = await huellaCompras(admin, A().empresaId);
    const deB = await ingresarCrudo(ctx, A().t.cajero, proveedorA, [
      { productoId: B().carta.gaseosa, cantidad: 2, costoTotal: '5.00' },
    ]);
    const nada = await ingresarCrudo(ctx, A().t.cajero, proveedorA, [
      { productoId: inexistente, cantidad: 2, costoTotal: '5.00' },
    ]);
    esperarError(deB, 422, 'REFERENCIA_INVALIDA');
    esperarError(nada, 422, 'REFERENCIA_INVALIDA');
    expect(deB.body.campos).toEqual([
      { campo: 'lineas.0.productoId', mensaje: expect.any(String) },
    ]);
    expect(cuerpoSinIds(deB, [B().carta.gaseosa])).toBe(cuerpoSinIds(nada, [inexistente]));
    expect(await huellaCompras(admin, B().empresaId)).toEqual(antesB);
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antesA);
  });

  it('una línea válida de A y otra de B: 422 en la línea de B y no se guarda ni la válida (todo o nada)', async () => {
    const antesB = await huellaCompras(admin, B().empresaId);
    const antesA = await huellaCompras(admin, A().empresaId);
    const res = await ingresarCrudo(ctx, A().t.cajero, proveedorA, [
      gaseosa(A(), 2, '5.00'),
      { productoId: B().carta.cervezaPilsen, cantidad: 3, costoTotal: '9.00' },
    ]);
    esperarError(res, 422, 'REFERENCIA_INVALIDA');
    expect(res.body.campos).toEqual([
      { campo: 'lineas.1.productoId', mensaje: expect.any(String) },
    ]);
    expect(await huellaCompras(admin, B().empresaId)).toEqual(antesB);
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antesA);
  });
});

// ===================================================================================================
// Criterio 98 · lo repetido entre empresas no choca
// ===================================================================================================

describe('criterio 98 · el mismo nombre, RUC, documento e id existen en A y en B sin conflicto', () => {
  it('el proveedor de A y el de B tienen el mismo nombre y el mismo RUC y cada empresa ve solo el suyo', async () => {
    expect(proveedorA).not.toBe(proveedorB);
    for (const [m, esperado, ajeno] of [
      [A(), proveedorA, proveedorB],
      [B(), proveedorB, proveedorA],
    ] as const) {
      const lista = await listarProveedoresCrudo(
        ctx,
        m.t.cajero,
        `?buscar=${encodeURIComponent(NOMBRE_COMPARTIDO)}`,
      );
      exigirEstado(lista, 200, 'GET /inventario/proveedores');
      const ids = (lista.body as { id: string; ruc: string | null; nombre: string }[]).map(
        (p) => p.id,
      );
      expect(ids).toEqual([esperado]);
      expect(ids).not.toContain(ajeno);
      expect(lista.body[0]).toMatchObject({ nombre: NOMBRE_COMPARTIDO, ruc: RUC_COMPARTIDO });
    }
  });

  it('control: dentro de una misma empresa el mismo nombre o el mismo RUC sí es un 409 CONFLICTO con su campo', async () => {
    const mismoNombre = await proveedorCrudo(ctx, A().t.cajero, {
      nombre: NOMBRE_COMPARTIDO.toUpperCase(),
    });
    esperarError(mismoNombre, 409, 'CONFLICTO');
    expect(mismoNombre.body.campos).toEqual([{ campo: 'nombre', mensaje: expect.any(String) }]);
    const mismoRuc = await proveedorCrudo(ctx, B().t.cajero, {
      nombre: nombreUnico(),
      ruc: RUC_COMPARTIDO,
    });
    esperarError(mismoRuc, 409, 'CONFLICTO');
    expect(mismoRuc.body.campos).toEqual([{ campo: 'ruc', mensaje: expect.any(String) }]);
  });

  it('el mismo documento (tipo y número) está registrado en A y en B; repetirlo en la misma empresa y proveedor es un 409 en documento.numero', async () => {
    const enA = await obtenerIngresoCrudo(ctx, A().t.cajero, ingresoA);
    const enB = await obtenerIngresoCrudo(ctx, B().t.cajero, ingresoB);
    exigirEstado(enA, 200, 'el ingreso de A');
    exigirEstado(enB, 200, 'el ingreso de B');
    expect(enA.body.documento).toEqual(DOCUMENTO_COMPARTIDO);
    expect(enB.body.documento).toEqual(DOCUMENTO_COMPARTIDO);
    for (const [m, proveedorId] of [
      [A(), proveedorA],
      [B(), proveedorB],
    ] as const) {
      const repetido = await ingresarCrudo(ctx, m.t.cajero, proveedorId, [gaseosa(m, 1, '2.00')], {
        documento: DOCUMENTO_COMPARTIDO,
      });
      esperarError(repetido, 409, 'CONFLICTO');
      expect(repetido.body.campos).toEqual([
        { campo: 'documento.numero', mensaje: expect.any(String) },
      ]);
    }
  });

  it('el mismo id (y la misma Idempotency-Key) de ingreso usado en A y en B crea su propio ingreso en cada una', async () => {
    const id = randomUUID();
    const claveCompartida = randomUUID();
    const enA = await ingresarCrudo(ctx, A().t.cajero, proveedorA, [gaseosa(A(), 6, '15.00')], {
      id,
      clave: claveCompartida,
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    exigirEstado(enA, 201, 'ingreso con un id en A');
    // En B, el mismo id con OTRO contenido: no es una réplica ni un `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
    const enB = await ingresarCrudo(ctx, B().t.cajero, proveedorB, [gaseosa(B(), 9, '27.00')], {
      id,
      clave: claveCompartida,
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    exigirEstado(enB, 201, 'ingreso con el mismo id en B');
    expect(enA.body.id).toBe(id);
    expect(enB.body.id).toBe(id);
    expect(enA.body.sucursalId).toBe(A().S1);
    expect(enB.body.sucursalId).toBe(B().S1);
    expect(enA.body.proveedor.id).toBe(proveedorA);
    expect(enB.body.proveedor.id).toBe(proveedorB);
    expect(enA.body.lineas).toEqual([
      expect.objectContaining({ productoId: A().carta.gaseosa, cantidad: 6 }),
    ]);
    expect(enB.body.lineas).toEqual([
      expect.objectContaining({ productoId: B().carta.gaseosa, cantidad: 9 }),
    ]);
    const filas = await admin.query<{ n: string }>(
      `SELECT count(DISTINCT empresa_id)::text AS n FROM ingreso_mercaderia WHERE id = $1`,
      [id],
    );
    expect(filas.rows[0]!.n).toBe('2');
    // La anulación de la de A no toca la de B.
    await anularIngresoOk(ctx, A().t.supervisor, id, 'Se registró dos veces');
    const sigueEnB = await obtenerIngresoCrudo(ctx, B().t.cajero, id);
    exigirEstado(sigueEnB, 200, 'el ingreso de B con el mismo id');
    expect(sigueEnB.body.anulacion).toBeNull();
  });
});

// ===================================================================================================
// Criterio 98 · las listas de A nunca traen datos de B
// ===================================================================================================

describe('criterio 98 · las listas de A (proveedores, ingresos, stock y alertas) solo traen datos de A', () => {
  it('GET /inventario/proveedores y GET /inventario/ingresos de cada empresa no incluyen nada de la otra', async () => {
    // Un proveedor y un ingreso solo de B, con datos reconocibles.
    const soloB = await proveedorOk(ctx, B().t.cajero, { nombre: nombreUnico('SoloB') });
    const ingresoSoloB = await ingresarOk(
      ctx,
      B().t.cajero,
      soloB.id as string,
      [{ productoId: B().carta.huevoFrito, cantidad: 5, costoTotal: '10.00' }],
      { documento: { tipo: 'SIN_DOCUMENTO' } },
    );
    const proveedoresA = await listarProveedoresCrudo(ctx, A().t.cajero, '?incluirInactivos=true');
    exigirEstado(proveedoresA, 200, 'proveedores de A');
    const idsProveedoresA = (proveedoresA.body as { id: string }[]).map((p) => p.id);
    expect(idsProveedoresA).toContain(proveedorA);
    expect(idsProveedoresA).not.toContain(proveedorB);
    expect(idsProveedoresA).not.toContain(soloB.id);

    const ingresosA = await listarIngresosCrudo(ctx, A().t.cajero);
    exigirEstado(ingresosA, 200, 'ingresos de A');
    expect(ingresosA.body.sucursalId).toBe(A().S1);
    const idsIngresosA = (ingresosA.body.ingresos as { id: string }[]).map((i) => i.id);
    expect(idsIngresosA).toContain(ingresoA);
    expect(idsIngresosA).not.toContain(ingresoB);
    expect(idsIngresosA).not.toContain(ingresoSoloB.id);
    for (const ingreso of ingresosA.body.ingresos as {
      proveedor: { id: string };
      lineas: { productoId: string }[];
    }[]) {
      expect(ingreso.proveedor.id).not.toBe(proveedorB);
      for (const linea of ingreso.lineas) {
        expect(todosLosProductosDe(A())).toContain(linea.productoId);
      }
    }

    const ingresosB = await listarIngresosCrudo(ctx, B().t.cajero);
    exigirEstado(ingresosB, 200, 'ingresos de B');
    const idsIngresosB = (ingresosB.body.ingresos as { id: string }[]).map((i) => i.id);
    expect(idsIngresosB).toContain(ingresoB);
    expect(idsIngresosB).toContain(ingresoSoloB.id);
    expect(idsIngresosB).not.toContain(ingresoA);
  });

  it('GET /inventario/stock y GET /inventario/alertas de A solo hablan de productos de A, aunque B tenga los mismos nombres', async () => {
    await fijarMinimoOk(ctx, A().t.supervisor, A().carta.gaseosa, 60);
    await fijarMinimoOk(ctx, B().t.supervisor, B().carta.gaseosa, 60);
    const stockA = await stockDeSucursal(ctx, A().t.supervisor);
    for (const p of stockA.productos as { productoId: string }[]) {
      expect(todosLosProductosDe(A()), p.productoId).toContain(p.productoId);
    }
    for (const [m, otra] of [
      [A(), B()],
      [B(), A()],
    ] as const) {
      const alertas = await alertasCrudo(ctx, m.t.supervisor);
      exigirEstado(alertas, 200, 'GET /inventario/alertas');
      expect(alertas.body.sucursalId).toBe(m.S1);
      const ids = (alertas.body.alertas as { productoId: string }[]).map((a) => a.productoId);
      expect(ids).toContain(m.carta.gaseosa);
      for (const id of ids) {
        expect(todosLosProductosDe(m), id).toContain(id);
        expect(todosLosProductosDe(otra), id).not.toContain(id);
      }
    }
    // El mínimo de A no cambió el de B, y al revés (cada fila de stock tiene el suyo).
    for (const m of [A(), B()]) {
      expect((await stockConCostos(admin, m.S1, m.carta.gaseosa))?.stock_minimo).toBe(60);
    }
    await fijarMinimoOk(ctx, B().t.supervisor, B().carta.gaseosa, null);
    expect((await stockConCostos(admin, A().S1, A().carta.gaseosa))?.stock_minimo).toBe(60);
    expect((await stockConCostos(admin, B().S1, B().carta.gaseosa))?.stock_minimo).toBeNull();
    await fijarMinimoOk(ctx, A().t.supervisor, A().carta.gaseosa, null);
  });
});

// ===================================================================================================
// Criterio 98 · el costo promedio de A nunca cambia por B
// ===================================================================================================

describe('criterio 98 · el costo promedio de A nunca cambia por un ingreso de B (ni al revés)', () => {
  /** Lo que muestran el stock valorizado, la fila de stock y el kardex de una empresa para su Cerveza Pilsen. */
  async function fotoDeCerveza(m: MundoEmpresa) {
    const stock = await stockDeSucursal(ctx, m.t.supervisor);
    return {
      fila: await filaDeStockHttp(ctx, m.t.supervisor, m.carta.cervezaPilsen),
      totalValorizado: stock.totalValorizado,
      baseDeDatos: await stockConCostos(admin, m.S1, m.carta.cervezaPilsen),
      kardex: await kardexConCostos(admin, m.S1, m.carta.cervezaPilsen),
    };
  }
  const cerveza = (m: MundoEmpresa, cantidad: number, costoTotal: string) => ({
    productoId: m.carta.cervezaPilsen,
    cantidad,
    costoTotal,
  });

  it('los ingresos, la anulación, la merma y el mínimo de B dejan intacto el promedio, el valorizado y el kardex de A, y los de A los de B', async () => {
    // Las dos empresas compran su Cerveza Pilsen (sin saldo previo: el promedio es el costo unitario, criterio 67).
    await ingresarOk(ctx, A().t.cajero, proveedorA, [cerveza(A(), 24, '60.00')], {
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    await ingresarOk(ctx, B().t.cajero, proveedorB, [cerveza(B(), 12, '100.00')], {
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    const antesA = await fotoDeCerveza(A());
    expect(antesA.fila).toMatchObject({
      saldo: 24,
      costoPromedio: '2.500000',
      valorizado: '60.00',
    });
    const primeraFotoDeB = await fotoDeCerveza(B());
    expect(primeraFotoDeB.fila).toMatchObject({
      saldo: 12,
      costoPromedio: '8.333333',
      valorizado: '100.00',
    });

    // B opera con la misma Cerveza Pilsen a costos muy distintos.
    await ingresarOk(ctx, B().t.cajero, proveedorB, [cerveza(B(), 48, '480.00')], {
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    const otroDeB = await ingresarOk(ctx, B().t.cajero, proveedorB, [cerveza(B(), 10, '5.00')], {
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    await anularIngresoOk(ctx, B().t.supervisor, otroDeB.id as string, 'Error de costo');
    await mermarOk(
      ctx,
      B().t.supervisor,
      [{ productoId: B().carta.cervezaPilsen, cantidad: 3 }],
      'Vencido',
    );
    await fijarMinimoOk(ctx, B().t.supervisor, B().carta.cervezaPilsen, 100);

    const antesB = await fotoDeCerveza(B());
    expect(antesB.fila.costoPromedio, 'B sí cambió el suyo').not.toBe(
      primeraFotoDeB.fila.costoPromedio,
    );
    expect(await fotoDeCerveza(A())).toEqual(antesA);

    // Y al revés: otro ingreso de A a otro costo no cambia el promedio ni el saldo de B.
    await ingresarOk(ctx, A().t.cajero, proveedorA, [cerveza(A(), 12, '36.00')], {
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    expect((await fotoDeCerveza(A())).fila.costoPromedio, 'A sí cambió el suyo').not.toBe(
      antesA.fila.costoPromedio,
    );
    expect(await fotoDeCerveza(B())).toEqual(antesB);

    // Cada kardex solo tiene sus propios movimientos (ingresos, la anulación y la merma de su empresa).
    const tiposA = (await kardexConCostos(admin, A().S1, A().carta.cervezaPilsen)).map(
      (f) => f.tipo,
    );
    const tiposB = (await kardexConCostos(admin, B().S1, B().carta.cervezaPilsen)).map(
      (f) => f.tipo,
    );
    expect(tiposA).toEqual(['INGRESO', 'INGRESO']);
    expect(tiposB).toEqual(['INGRESO', 'INGRESO', 'INGRESO', 'ANULACION_INGRESO', 'MERMA']);
  });
});

// ===================================================================================================
// Criterios 53 y 89 en lo que toca a otra empresa: los eventos de 7b
// ===================================================================================================

describe('criterios 53 y 89 · los eventos de un ingreso, una anulación y un mínimo de B nunca salen en A', () => {
  it('inventario.stock e inventario.alerta llevan la empresa y la sala de la sucursal de B y solo ids de B', async () => {
    const { eventos } = await conEventos(ctx, async () => {
      await ingresarOk(ctx, B().t.cajero, proveedorB, [gaseosa(B(), 4, '8.00')], {
        documento: { tipo: 'SIN_DOCUMENTO' },
      });
      // Con un mínimo por encima del saldo, el producto pasa a estar bajo mínimo y avisa (criterio 89).
      await fijarMinimoOk(ctx, B().t.supervisor, B().carta.incaKola500, 500);
    });
    expect(eventos.length).toBeGreaterThan(0);
    for (const ev of eventos) expect(ev.empresaId, ev.nombre).toBe(B().empresaId);
    for (const ev of eventos.filter((e) => e.nombre.startsWith('inventario.'))) {
      expect(ev.sala, ev.nombre).toEqual({ tipo: 'sucursal', sucursalId: B().S1 });
    }
    const stock = eventos.filter((ev) => ev.nombre === 'inventario.stock');
    expect(stock.length).toBeGreaterThan(0);
    for (const ev of stock) {
      expect(ev.datos.sucursalId).toBe(B().S1);
      for (const id of (ev.datos.productoIds as string[] | null) ?? []) {
        expect(todosLosProductosDe(B()), id).toContain(id);
        expect(todosLosProductosDe(A()), id).not.toContain(id);
      }
    }
    const alertas = eventos.filter((ev) => ev.nombre === 'inventario.alerta');
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.datos).toEqual({
      sucursalId: B().S1,
      productoId: B().carta.incaKola500,
      bajoMinimo: true,
    });
    await fijarMinimoOk(ctx, B().t.supervisor, B().carta.incaKola500, null);
  });
});
