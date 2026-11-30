// Historia 007, grupo C3 (criterios 30, 46 y 47): pruebas del desarrollador (no protegidas) de las lecturas: las porciones
// del día (forma, cargadas y vendidas netas de devoluciones, agotado de cualquier origen, número fijo de consultas), el
// stock de la sucursal (filtros, búsqueda sin tildes, productos inactivos con saldo) y el kardex de un producto
// (orden, paginación, filtros por día, autor, producto de otra empresa o sin control).
import { randomUUID } from 'node:crypto';
import type { Sequelize } from 'sequelize';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONEXION_API } from '../../src/nucleo/base-de-datos';
import { agotar, crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  ajustarOk,
  anularItemOk,
  arrancarInventario,
  cargarOk,
  crearMundo,
  enviarOk,
  esperarError,
  exigirEstado,
  kardexDe,
  lineas,
  lineasE1,
  llamar,
  mermarOk,
  stockInicial,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from '../inventario-critica/fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

const obtener = (token: string, ruta: string) => llamar(ctx, token, { metodo: 'get', ruta });

/** Cuántas consultas hace la aplicación mientras corre `fn`. */
async function contarConsultas<T>(
  fn: () => Promise<T>,
): Promise<{ consultas: number; resultado: T }> {
  const conexion = ctx.app.get<Sequelize>(CONEXION_API);
  const original = conexion.query.bind(conexion);
  let consultas = 0;
  conexion.query = ((...argumentos: Parameters<Sequelize['query']>) => {
    consultas++;
    return original(...argumentos);
  }) as Sequelize['query'];
  try {
    return { consultas, resultado: await fn() };
  } finally {
    conexion.query = original;
  }
}

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({
    puerto: 'real',
    poolMax: 6,
    inicio: '2026-06-10T10:00:00-05:00',
  });
  mundo = await crearMundo(ctx, { conB: true });
  await stockInicial(A());
  await stockInicial(mundo.B!);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

describe('porciones del día (criterio 30)', () => {
  it('lista los productos por porciones con su saldo, lo cargado y lo vendido del día neto de devoluciones y el agotado', async () => {
    const e1 = await enviarOk(A(), lineasE1(A()));
    const combo = e1.items.find((i) => i.productoId === c().combo)!;
    await anularItemOk(ctx, A().t.supervisor, e1.ordenId, combo.id, 1, 'VUELVE');
    await agotar(ctx, A().t.cocina, c().chichaMorada);
    const res = await obtener(A().t.cocina, '/inventario/porciones');
    exigirEstado(res, 200, 'GET /inventario/porciones');
    expect(res.body.sucursalId).toBe(A().S1);
    expect(res.body.diaOperativo).toBe('2026-06-10');
    const productos = res.body.productos as Libre[];
    expect(productos.map((p) => p.nombre).sort()).toEqual(
      [
        'Ají de gallina',
        'Chicha morada',
        'Hamburguesa clásica',
        'Menú del día',
        'Refresco del día',
        'Sopa de casa',
      ].sort(),
    );
    const por = (id: string): Libre => productos.find((p) => p.productoId === id)!;
    // Hamburguesa: 10 cargadas; el combo × 3 la bajó a 7 y la anulación de 1 con "vuelve" la subió a 8 (vendidas netas 2).
    expect(por(c().hamburguesa)).toEqual({
      productoId: c().hamburguesa,
      nombre: 'Hamburguesa clásica',
      familia: { id: c().familiaId, nombre: expect.any(String) },
      disponible: 8,
      cargadasHoy: 10,
      vendidasHoy: 2,
      destinoSobrantes: 'MERMA',
      agotado: false,
    });
    expect(por(c().ajiDeGallina)).toMatchObject({
      destinoSobrantes: 'DIA_SIGUIENTE',
      cargadasHoy: 8,
      vendidasHoy: 0,
    });
    // Un agotado manual también se ve.
    expect(por(c().chichaMorada)).toMatchObject({ disponible: 10, agotado: true });
  });

  it('el número de consultas no depende de cuántos productos haya', async () => {
    const pocos = await contarConsultas(() => obtener(A().t.cocina, '/inventario/porciones'));
    for (let i = 0; i < 8; i++) {
      await crearEnCarta(
        ctx,
        A().t.admin,
        '/carta/productos',
        simpleNuevo(c(), {
          nombre: `Postre ${i} ${randomUUID().slice(0, 6)}`,
          tipoControlStock: 'PORCIONES',
        }),
      );
    }
    const muchos = await contarConsultas(() => obtener(A().t.cocina, '/inventario/porciones'));
    expect((muchos.resultado.body.productos as unknown[]).length).toBe(
      (pocos.resultado.body.productos as unknown[]).length + 8,
    );
    expect(muchos.consultas).toBe(pocos.consultas);
  });
});

describe('stock de la sucursal (criterio 46)', () => {
  it('lista los productos con control por nombre, filtra por tipo y busca sin distinguir mayúsculas ni tildes', async () => {
    const todo = await obtener(A().t.supervisor, '/inventario/stock');
    exigirEstado(todo, 200, 'GET /inventario/stock');
    expect(todo.body.diaOperativo).toBe('2026-06-10');
    const productos = todo.body.productos as Libre[];
    const nombres = productos.map((p) => p.nombre as string);
    expect(nombres).toEqual(expect.arrayContaining(['Gaseosa 1 L', 'Sopa de casa', 'Huevo frito']));
    expect(nombres).not.toContain('Lomo saltado');
    const gaseosa = productos.find((p) => p.productoId === c().gaseosa)!;
    expect(gaseosa).toEqual({
      productoId: c().gaseosa,
      nombre: 'Gaseosa 1 L',
      familia: { id: c().familiaId, nombre: expect.any(String) },
      tipoControlStock: 'UNIDADES',
      activo: true,
      saldo: 10,
      costoPromedio: null,
      valorizado: null,
      stockMinimo: null,
      bajoMinimo: false,
      ultimoMovimientoEn: expect.any(String),
    });
    const unidades = await obtener(A().t.supervisor, '/inventario/stock?control=UNIDADES');
    expect(
      (unidades.body.productos as Libre[]).every((p) => p.tipoControlStock === 'UNIDADES'),
    ).toBe(true);
    const porciones = await obtener(A().t.supervisor, '/inventario/stock?control=PORCIONES');
    expect(
      (porciones.body.productos as Libre[]).every((p) => p.tipoControlStock === 'PORCIONES'),
    ).toBe(true);
    const buscar = await obtener(
      A().t.supervisor,
      `/inventario/stock?buscar=${encodeURIComponent('AJI')}`,
    );
    expect((buscar.body.productos as Libre[]).map((p) => p.nombre)).toEqual(['Ají de gallina']);
    exigirEstado(
      await obtener(A().t.supervisor, '/inventario/stock?control=OTRO'),
      400,
      'control inválido',
    );
  });

  it('un producto inactivo con saldo distinto de 0 sigue en la lista; sin saldo, no', async () => {
    const huevo = await llamar(ctx, A().t.admin, {
      metodo: 'patch',
      ruta: `/carta/productos/${c().huevoFrito}`,
      cuerpo: { activo: false },
    });
    exigirEstado(huevo, 200, 'desactivar el huevo frito');
    const con = (await obtener(A().t.supervisor, '/inventario/stock')).body.productos as Libre[];
    expect(con.find((p) => p.productoId === c().huevoFrito)).toMatchObject({
      activo: false,
      saldo: 29,
    });
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().huevoFrito, cantidadContada: 0 }]);
    const sin = (await obtener(A().t.supervisor, '/inventario/stock')).body.productos as Libre[];
    expect(sin.find((p) => p.productoId === c().huevoFrito)).toBeUndefined();
    await llamar(ctx, A().t.admin, {
      metodo: 'patch',
      ruta: `/carta/productos/${c().huevoFrito}`,
      cuerpo: { activo: true },
    });
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().huevoFrito, cantidadContada: 29 }]);
  });

  it('el número de consultas no depende de cuántos productos haya', async () => {
    const pocos = await contarConsultas(() => obtener(A().t.supervisor, '/inventario/stock'));
    for (let i = 0; i < 6; i++) {
      await crearEnCarta(
        ctx,
        A().t.admin,
        '/carta/productos',
        simpleNuevo(c(), {
          nombre: `Bebida ${i} ${randomUUID().slice(0, 6)}`,
          tipoControlStock: 'UNIDADES',
        }),
      );
    }
    const muchos = await contarConsultas(() => obtener(A().t.supervisor, '/inventario/stock'));
    expect(muchos.consultas).toBe(pocos.consultas);
  });
});

describe('kardex de un producto (criterio 47)', () => {
  it('del más nuevo al más viejo, con el autor, la pagina por `antesDe` y filtra por día operativo', async () => {
    const id = c().gaseosa;
    // Movimientos de esta prueba: ajuste, merma y dos ventas, a nombre de personas distintas.
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: id, cantidadContada: 20 }]);
    await mermarOk(ctx, A().t.adminS1, [{ productoId: id, cantidad: 2 }]);
    await enviarOk(A(), [lineas(A()).gaseosa(1)]);
    const filas = await kardexDe(admin, A().S1, id);
    const ultimo = filas.at(-1)!.numero;

    const completo = await obtener(A().t.supervisor, `/inventario/productos/${id}/kardex`);
    exigirEstado(completo, 200, 'kardex');
    expect(completo.body).toMatchObject({
      producto: { id, nombre: 'Gaseosa 1 L', tipoControlStock: 'UNIDADES' },
      sucursalId: A().S1,
      saldo: 17,
      costoPromedio: null,
      valorizado: null,
      siguiente: null,
    });
    const movimientos = completo.body.movimientos as Libre[];
    expect(movimientos.map((m) => m.numero)).toEqual(
      [...filas.map((f) => f.numero)].sort((a, b) => b - a),
    );
    expect(movimientos[0]).toMatchObject({
      numero: ultimo,
      pendiente: false,
      tipo: 'VENTA',
      cantidad: -1,
      saldo: 17,
      origen: { tipo: 'ENVIO', id: expect.any(String) },
      motivo: null,
      autor: { tipo: 'PERSONA', id: A().personas.mozo.id, nombre: expect.any(String) },
    });
    expect(movimientos[1]).toMatchObject({
      tipo: 'MERMA',
      cantidad: -2,
      autor: { tipo: 'PERSONA', id: mundo.e.A.base.admin.id },
    });

    // Paginación: de dos en dos, sin repetir ni saltar.
    const vistos: number[] = [];
    let antesDe: number | null = null;
    for (let vuelta = 0; vuelta < 50; vuelta++) {
      const pagina: Libre = (
        await obtener(
          A().t.supervisor,
          `/inventario/productos/${id}/kardex?limite=2${antesDe === null ? '' : `&antesDe=${antesDe}`}`,
        )
      ).body;
      expect(pagina.movimientos.length).toBeLessThanOrEqual(2);
      vistos.push(...(pagina.movimientos as Libre[]).map((m) => m.numero as number));
      antesDe = pagina.siguiente as number | null;
      if (antesDe === null) break;
    }
    expect(vistos).toEqual(movimientos.map((m) => m.numero));

    // Filtros por día operativo (inclusive).
    const hoy = await obtener(
      A().t.supervisor,
      `/inventario/productos/${id}/kardex?desde=2026-06-10&hasta=2026-06-10`,
    );
    expect((hoy.body.movimientos as unknown[]).length).toBe(movimientos.length);
    const otroDia = await obtener(
      A().t.supervisor,
      `/inventario/productos/${id}/kardex?desde=2026-06-11`,
    );
    expect(otroDia.body.movimientos).toEqual([]);
    exigirEstado(
      await obtener(A().t.supervisor, `/inventario/productos/${id}/kardex?limite=500`),
      400,
      'límite fuera de rango',
    );
  });

  it('un producto sin movimientos responde la lista vacía con saldo 0; uno de otra empresa, inexistente o sin control, 404 con el mismo cuerpo', async () => {
    const nuevo = await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(c(), {
        nombre: `Sin historia ${randomUUID().slice(0, 6)}`,
        tipoControlStock: 'UNIDADES',
      }),
    );
    const vacio = await obtener(A().t.supervisor, `/inventario/productos/${nuevo.id}/kardex`);
    exigirEstado(vacio, 200, 'kardex vacío');
    expect(vacio.body).toMatchObject({ saldo: 0, movimientos: [], siguiente: null });

    const deB = await obtener(
      A().t.supervisor,
      `/inventario/productos/${mundo.B!.carta.gaseosa}/kardex`,
    );
    const inexistente = await obtener(
      A().t.supervisor,
      `/inventario/productos/${randomUUID()}/kardex`,
    );
    const sinControl = await obtener(A().t.supervisor, `/inventario/productos/${c().lomo}/kardex`);
    esperarError(deB, 404, 'NO_ENCONTRADO');
    esperarError(inexistente, 404, 'NO_ENCONTRADO');
    esperarError(sinControl, 404, 'NO_ENCONTRADO');
    expect(deB.body).toEqual(inexistente.body);
  });

  it('un movimiento hecho por una carga lleva a Cocina como autor y el cierre registrado, al sistema', async () => {
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().menu, cantidad: 1 }]);
    ctx.reloj.fijar('2026-06-11T05:10:00-05:00');
    await A().refrescarSesiones();
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().menu, cantidad: 1 }]);
    const res = await obtener(
      A().t.supervisor,
      `/inventario/productos/${c().menu}/kardex?limite=3`,
    );
    const [carga, cierre, anterior] = res.body.movimientos as Libre[];
    expect(carga).toMatchObject({
      tipo: 'CARGA',
      autor: { tipo: 'PERSONA', id: A().personas.cocina.id },
    });
    expect(cierre).toMatchObject({
      tipo: 'MERMA',
      origen: { tipo: 'CIERRE_DIA', id: null },
      pendiente: false,
      autor: { tipo: 'SISTEMA' },
    });
    expect(anterior).toMatchObject({ tipo: 'CARGA' });
  });
});
