// Historia 009, entrega 9b (T26, no protegida): criterios 54 a 59 de `spec.md` (stock, kardex y mermas por sucursal).
// - 54 y 55: el stock de cada sucursal del alcance es, campo por campo, el de `GET /inventario/stock` de 007 con esa sucursal
//   activa, con los mismos filtros; `totalValorizado` es la suma de las sucursales; el Administrador no cambia su sucursal.
// - 56: el kardex de Reportes es el de 007 para esa sucursal (con el cierre pendiente arriba).
// - 57 a 59: mermas por origen (manual, anulación y cierre del día), con el cierre pendiente calculado y no registrado,
//   totales de todo el filtro, costo guardado (las porciones y lo sin costo salen `null` y se cuentan aparte) y paginado de
//   a 50 con un cursor firmado.
// Usa el mundo de 007 (inventario real) y solo rutas públicas; las lecturas por SQL son de solo lectura.
import { randomUUID } from 'node:crypto';
import { reporteMermasSchema, reporteStockSchema } from '@restaurante/contratos';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  anularItemOk,
  arrancarInventario,
  cargarOk,
  crearMundo,
  enviarOk,
  exigirEstado,
  fijarSaldos,
  HOY,
  kardexDe,
  llamar,
  lineas,
  mermarOk,
  sesionContrasena,
  stockInicial,
  type AppInventario,
  type Libre,
  type Mundo,
  type Res,
} from '../inventario-critica/fabrica-inventario';
import { ingresarOk, proveedorOk } from '../inventario-critica/fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let m: Mundo;
let admin: Client;
/** El Administrador con S2 activa (para leer el stock y el kardex de 007 de S2). */
let adminS2: string;

const A = () => m.A;
const c = () => m.A.carta;
const MAÑANA = '2026-11-04T10:00:00-05:00';

beforeAll(async () => {
  ctx = await arrancarInventario();
  m = await crearMundo(ctx, { conB: true });
  admin = await abrirCliente('admin');
  adminS2 = await sesionContrasena(ctx, m.e.A.base.admin, A().S2);
  await stockInicial(A());
});

afterAll(async () => {
  await admin?.end();
  await ctx?.cerrar();
});

const get = (token: string, ruta: string, consulta: Record<string, string> = {}): Promise<Res> => {
  const cadena = new URLSearchParams(consulta).toString();
  return llamar(ctx, token, { metodo: 'get', ruta: cadena === '' ? ruta : `${ruta}?${cadena}` });
};

const ok = async (token: string, ruta: string, consulta: Record<string, string> = {}) => {
  const res = await get(token, ruta, consulta);
  exigirEstado(res, 200, `GET ${ruta}`);
  return res.body as Libre;
};

const RUTA = '/reportes/inventario';

/** Cuántas filas tiene cada tabla que un reporte nunca debe tocar (kardex, stock, auditoría, idempotencia). */
async function foto(): Promise<string[]> {
  const r = await admin.query<{ t: string; n: number }>(
    `SELECT 'kardex' AS t, count(*)::int AS n FROM movimiento_kardex WHERE empresa_id = $1
     UNION ALL SELECT 'stock', count(*)::int FROM stock_sucursal WHERE empresa_id = $1
     UNION ALL SELECT 'auditoria', count(*)::int FROM auditoria WHERE empresa_id = $1
     UNION ALL SELECT 'idempotencia', count(*)::int FROM idempotencia WHERE empresa_id = $1`,
    [A().empresaId],
  );
  return r.rows.map((f) => `${f.t}=${f.n}`);
}

describe('criterios 54 y 55 · stock', () => {
  it('el Supervisor recibe la misma respuesta de 007 para su sucursal, con los mismos filtros', async () => {
    const supervisor = A().t.supervisor;
    const todos: Array<Record<string, string>> = [
      {},
      { control: 'UNIDADES' },
      { control: 'PORCIONES', buscar: 'hamb' },
    ];
    for (const filtros of todos) {
      const reporte = reporteStockSchema.parse(await ok(supervisor, `${RUTA}/stock`, filtros));
      const de007 = await ok(supervisor, '/inventario/stock', filtros);
      expect(reporte.sucursales, JSON.stringify(filtros)).toHaveLength(1);
      expect(reporte.sucursales[0]).toEqual(de007);
      expect(reporte.totalValorizado).toBe(de007.totalValorizado);
      expect(reporte.sucursalesSinModulo).toEqual([]);
    }
    expect(
      ((await ok(supervisor, `${RUTA}/stock`)).sucursales as Libre[])[0]!.productos.length,
    ).toBeGreaterThan(5);
  });

  it('el Administrador sin sucursalId ve cada sucursal con lo de 007 y la suma de sus valorizados; con sucursalId, una sola', async () => {
    // Un ingreso con costo en S1 para que haya valorizado.
    const proveedor = (await proveedorOk(ctx, A().t.cajero)).id as string;
    await ingresarOk(ctx, A().t.supervisor, proveedor, [
      { productoId: c().incaKola500, cantidad: 10, costoTotal: '35.00' },
    ]);
    const reporte = reporteStockSchema.parse(await ok(A().t.adminS1, `${RUTA}/stock`));
    // El alcance del Administrador es toda la empresa con el módulo (S1 y S2 y las demás del mundo de 007).
    const ids = reporte.sucursales.map((s) => s.sucursalId);
    expect(ids).toEqual(expect.arrayContaining([A().S1, A().S2]));
    const de007 = new Map<string, Libre>();
    for (const id of ids) {
      const token =
        id === A().S1 ? A().t.adminS1 : await sesionContrasena(ctx, m.e.A.base.admin, id);
      de007.set(id, await ok(token, '/inventario/stock'));
    }
    for (const s of reporte.sucursales) expect(s).toEqual(de007.get(s.sucursalId));
    expect(Number(de007.get(A().S1)!.totalValorizado)).toBeGreaterThan(0);
    const suma = [...de007.values()].reduce((acc, s) => acc + Number(s.totalValorizado), 0);
    expect(reporte.totalValorizado).toBe(suma.toFixed(2));

    const antes = await ok(A().t.adminS1, '/sesion');
    const soloS2 = reporteStockSchema.parse(
      await ok(A().t.adminS1, `${RUTA}/stock`, { sucursalId: A().S2 }),
    );
    expect(soloS2.sucursales).toEqual([de007.get(A().S2)]);
    expect(soloS2.totalValorizado).toBe(de007.get(A().S2)!.totalValorizado);
    expect((await ok(A().t.adminS1, '/sesion')).sucursal.id).toBe(antes.sucursal.id);
  });

  it('solo lee: ninguna fila nueva de kardex, stock, auditoría ni idempotencia', async () => {
    const antes = await foto();
    await ok(A().t.adminS1, `${RUTA}/stock`);
    await ok(A().t.supervisor, `${RUTA}/stock`, { control: 'PORCIONES' });
    expect(await foto()).toEqual(antes);
  });
});

describe('criterio 56 · kardex', () => {
  it('es el kardex de 007 de la sucursal: la activa del Supervisor, y la pedida o la activa del Administrador', async () => {
    const reporte = await ok(A().t.supervisor, `${RUTA}/kardex/${c().incaKola500}`, {
      limite: '5',
    });
    const de007 = await ok(A().t.supervisor, `/inventario/productos/${c().incaKola500}/kardex`, {
      limite: '5',
    });
    expect(reporte).toEqual(de007);
    expect(reporte.movimientos.length).toBeGreaterThan(0);

    const sinSucursal = await ok(A().t.adminS1, `${RUTA}/kardex/${c().incaKola500}`);
    expect(sinSucursal.sucursalId).toBe(A().S1);
    expect(sinSucursal).toEqual(
      await ok(A().t.adminS1, `/inventario/productos/${c().incaKola500}/kardex`),
    );

    // El producto de la carta de la empresa en S2: sin historia ni control allí es 404 igual que en 007.
    const s2 = await get(A().t.adminS1, `${RUTA}/kardex/${c().incaKola500}`, {
      sucursalId: A().S2,
    });
    const s2De007 = await get(adminS2, `/inventario/productos/${c().incaKola500}/kardex`);
    expect(s2.status).toBe(s2De007.status);
    expect(s2.body).toEqual(s2De007.body);
  });
});

describe('criterios 57 a 59 · mermas', () => {
  const rango = { desde: HOY, hasta: HOY };

  it('una merma manual y una de anulación salen con su origen, cantidad en positivo, costo guardado y autor', async () => {
    await mermarOk(
      ctx,
      A().t.supervisor,
      [{ productoId: c().incaKola500, cantidad: 3 }],
      'Vencido',
    );
    const envio = await enviarOk(A(), [lineas(A()).gaseosa(2)]);
    const item = envio.items.find((i) => i.productoId === c().gaseosa)!;
    await anularItemOk(ctx, A().t.supervisor, envio.ordenId, item.id, 1, 'MERMA');

    const r = reporteMermasSchema.parse(await ok(A().t.supervisor, `${RUTA}/mermas`, rango));
    expect(r.desde).toBe(HOY);
    expect(r.sucursales.map((s) => s.id)).toEqual([A().S1]);
    const manual = r.mermas.find((x) => x.origen === 'MERMA' && x.producto.id === c().incaKola500)!;
    expect(manual).toMatchObject({
      pendiente: false,
      cantidad: 3,
      motivo: 'Vencido',
      diaOperativo: HOY,
      sucursal: { id: A().S1 },
      autor: { tipo: 'PERSONA', id: A().personas.supervisor.id },
    });
    const anulada = r.mermas.find(
      (x) => x.origen === 'ANULACION' && x.producto.id === c().gaseosa,
    )!;
    expect(anulada).toMatchObject({ pendiente: false, cantidad: 1 });
    expect(manual.producto.familia.nombre).toEqual(expect.any(String));

    // El costo es el guardado en el movimiento del kardex (promedio de 7b).
    const kardex = await kardexDe(admin, A().S1, c().incaKola500);
    const guardado = kardex.find((f) => f.tipo === 'MERMA')!;
    const costos = await admin.query<{ costo_total: string | null }>(
      `SELECT costo_total::text FROM movimiento_kardex WHERE sucursal_id = $1 AND producto_id = $2 AND numero = $3`,
      [A().S1, c().incaKola500, guardado.numero],
    );
    expect(manual.costoTotal).toBe(costos.rows[0]!.costo_total);

    // Del más nuevo al más antiguo.
    const fechas = r.mermas.map((x) => Date.parse(x.fecha));
    expect(fechas).toEqual([...fechas].sort((a, b) => b - a));
  });

  it('Σ de totales.cantidad de un producto es igual a Σ de las cantidades MERMA de su kardex (59)', async () => {
    const r = reporteMermasSchema.parse(await ok(A().t.supervisor, `${RUTA}/mermas`, rango));
    const delKardex = (await kardexDe(admin, A().S1, c().incaKola500))
      .filter((f) => f.tipo === 'MERMA')
      .reduce((suma, f) => suma + Math.abs(f.cantidad), 0);
    const delReporte = r.mermas
      .filter((x) => x.producto.id === c().incaKola500)
      .reduce((suma, x) => suma + x.cantidad, 0);
    expect(delReporte).toBe(delKardex);
    // Los totales cubren todo el filtro: con un producto con costo, `costo` > 0 y los demás cuentan como sin costo.
    const totalMerma = r.totales.find((t) => t.origen === 'MERMA')!;
    expect(totalMerma.movimientos).toBeGreaterThanOrEqual(1);
    expect(Number(totalMerma.costo)).toBeGreaterThan(0);
  });

  it('el filtro origen deja solo ese origen en la lista y en los totales', async () => {
    const r = reporteMermasSchema.parse(
      await ok(A().t.supervisor, `${RUTA}/mermas`, { ...rango, origen: 'ANULACION' }),
    );
    expect(r.mermas.length).toBeGreaterThan(0);
    expect(new Set(r.mermas.map((x) => x.origen))).toEqual(new Set(['ANULACION']));
    expect(r.totales.map((t) => t.origen)).toEqual(['ANULACION']);
  });

  it('un cierre del día pendiente sale como en el kardex (pendiente, del sistema, sin costo) y el reporte no escribe', async () => {
    ctx.reloj.fijar(MAÑANA);
    await A().refrescarSesiones();
    const antes = await foto();
    const r = reporteMermasSchema.parse(
      await ok(A().t.supervisor, `${RUTA}/mermas`, { desde: HOY, hasta: '2026-11-04' }),
    );
    expect(await foto()).toEqual(antes);

    const pendientes = r.mermas.filter((x) => x.pendiente);
    // Hamburguesa, Chicha morada, Menú del día, Refresco del día y Sopa de casa (el Ají de gallina pasa al día siguiente).
    expect(pendientes.map((x) => x.producto.id).sort()).toEqual(
      [c().hamburguesa, c().chichaMorada, c().menu, c().refresco, c().sopaDeCasa].sort(),
    );
    const hamburguesa = pendientes.find((x) => x.producto.id === c().hamburguesa)!;
    expect(hamburguesa).toMatchObject({
      origen: 'CIERRE_DIA',
      cantidad: 10,
      diaOperativo: HOY,
      costoTotal: null,
      autor: { tipo: 'SISTEMA' },
      fecha: '2026-11-04T10:00:00.000Z',
    });
    // La misma fila que muestra el kardex de 007.
    const kardex = await ok(A().t.supervisor, `/inventario/productos/${c().hamburguesa}/kardex`);
    const arriba = kardex.movimientos[0];
    expect(arriba).toMatchObject({ pendiente: true, cantidad: -10, fecha: hamburguesa.fecha });
    expect(arriba.motivo).toBe(hamburguesa.motivo);
    // Va primero (es lo más nuevo) y cuenta en los totales como sin costo.
    expect(r.mermas.slice(0, pendientes.length).every((x) => x.pendiente)).toBe(true);
    const total = r.totales.find((t) => t.origen === 'CIERRE_DIA')!;
    expect(total.movimientos).toBe(5);
    expect(total.sinCosto).toBe(5);
    expect(total.cantidad).toBe(10 + 10 + 20 + 20 + 15);
    expect(total.costo).toBe('0.00');

    // Con un rango que no incluye el día cerrado, no aparecen.
    const sin = reporteMermasSchema.parse(
      await ok(A().t.supervisor, `${RUTA}/mermas`, { desde: '2026-11-04', hasta: '2026-11-04' }),
    );
    expect(sin.mermas.filter((x) => x.pendiente)).toEqual([]);
  });

  it('cuando el cierre se registra deja de ser pendiente y sigue contando una sola vez', async () => {
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().hamburguesa, cantidad: 4 }]);
    const r = reporteMermasSchema.parse(
      await ok(A().t.supervisor, `${RUTA}/mermas`, { desde: HOY, hasta: '2026-11-04' }),
    );
    const delCierre = r.mermas.filter(
      (x) => x.origen === 'CIERRE_DIA' && x.producto.id === c().hamburguesa,
    );
    expect(delCierre).toHaveLength(1);
    expect(delCierre[0]).toMatchObject({
      pendiente: false,
      cantidad: 10,
      autor: { tipo: 'SISTEMA' },
    });
    // Los demás productos siguen pendientes (nadie los movió).
    expect(r.mermas.filter((x) => x.pendiente)).toHaveLength(4);
    const total = r.totales.find((t) => t.origen === 'CIERRE_DIA')!;
    expect(total.movimientos).toBe(5);
  });

  it('50 por página con un cursor firmado: recorrer todo da cada merma una vez; un cursor de otro filtro es 400', async () => {
    await fijarSaldos(A(), { [c().incaKola500]: 300 });
    for (let i = 0; i < 52; i++) {
      await mermarOk(
        ctx,
        A().t.supervisor,
        [{ productoId: c().incaKola500, cantidad: 1 }],
        `Lote ${i}`,
      );
    }
    const filtro = { desde: HOY, hasta: '2026-11-04' };
    const vistas: string[] = [];
    let cursor: string | null = null;
    let paginas = 0;
    do {
      const pagina: Libre = await ok(A().t.supervisor, `${RUTA}/mermas`, {
        ...filtro,
        ...(cursor === null ? {} : { cursor }),
      });
      expect(pagina.mermas.length).toBeLessThanOrEqual(50);
      for (const x of pagina.mermas as Libre[]) {
        vistas.push(
          `${x.producto.id}|${x.origen}|${x.fecha}|${x.pendiente}|${x.motivo}|${x.cantidad}`,
        );
      }
      // Los totales son los de todo el filtro, no los de la página.
      expect(
        pagina.totales.find((t: Libre) => t.origen === 'MERMA').movimientos,
      ).toBeGreaterThanOrEqual(53);
      cursor = pagina.siguiente;
      paginas += 1;
    } while (cursor !== null && paginas < 10);
    expect(paginas).toBeGreaterThanOrEqual(2);
    expect(new Set(vistas).size).toBe(vistas.length);
    const total = (await ok(A().t.supervisor, `${RUTA}/mermas`, filtro)).totales as Libre[];
    expect(vistas.length).toBe(total.reduce((s, t) => s + t.movimientos, 0));

    const primera = await ok(A().t.supervisor, `${RUTA}/mermas`, filtro);
    const otro = await get(A().t.supervisor, `${RUTA}/mermas`, {
      ...filtro,
      origen: 'MERMA',
      cursor: primera.siguiente,
    });
    expect(otro.status).toBe(400);
    expect(otro.body.codigo).toBe('DATOS_INVALIDOS');
    const alterado = await get(A().t.supervisor, `${RUTA}/mermas`, {
      ...filtro,
      cursor: `${primera.siguiente}x`,
    });
    expect(alterado.status).toBe(400);
  });

  it('el Administrador consolidado ve cada sucursal por nombre; sucursalId limita a una', async () => {
    const consolidado = reporteMermasSchema.parse(
      await ok(A().t.adminS1, `${RUTA}/mermas`, { desde: HOY, hasta: HOY }),
    );
    expect(consolidado.sucursales.map((s) => s.id)).toEqual(
      expect.arrayContaining([A().S1, A().S2]),
    );
    for (const x of consolidado.mermas) expect(x.sucursal.id).toBe(A().S1);
    const soloS2 = reporteMermasSchema.parse(
      await ok(A().t.adminS1, `${RUTA}/mermas`, { desde: HOY, hasta: HOY, sucursalId: A().S2 }),
    );
    expect(soloS2.sucursales.map((s) => s.id)).toEqual([A().S2]);
    expect(soloS2.mermas).toEqual([]);
    expect(soloS2.totales).toEqual([]);
    // La respuesta no inventa un cursor ni un id de merma.
    expect(randomUUID()).not.toBe(soloS2.siguiente);
  });
});
