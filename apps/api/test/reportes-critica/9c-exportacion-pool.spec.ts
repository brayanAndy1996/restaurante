// spec: 009-reportes (pruebas protegidas)
//
// P1c · Aislamiento de recursos entre empresas con la exportación (ruta crítica), 009 criterio 89 (entrega 9c): con
// `DB_POOL_MAX=3` y dos exportaciones de A detenidas (tabla `comprobante` bloqueada por la prueba), `GET /reportes/control` de B
// (y de A) responde 200 en menos de 2 s sin esperar a que terminen, y las exportaciones extra de A y de B reciben 429 sin
// retener conexiones. Una empresa puede ocupar los dos lugares del cupo: la exportación de otra recibe 429 y reintenta, y sus
// demás reportes no se afectan.
//
// Lecturas de la especificación:
// - Con el pool de 3, las dos exportaciones retenidas usan dos conexiones; si las exportaciones extra esperaran turno (o
//   retuvieran su conexión), `GET /reportes/control` se quedaría sin conexión.
// - «Los demás reportes» de B que no leen `comprobante` (control y stock) siguen respondiendo mientras la tabla está bloqueada.
// - B reintenta después de soltar el bloqueo y obtiene su archivo.
// Hoy falla porque no hay cupo: las exportaciones extra esperan el bloqueo, retienen las conexiones del pool y el reporte de
// control espera turno.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  auditoriaDe,
  cerrarAdmin,
  descargar,
  leerComprobantes,
  leerLibro,
  Mundo,
  pedir,
  RUTA_EXPORTACION,
  RUTAS_9A,
  RUTAS_9B,
  DIA,
  type Res,
} from './fabrica-reportes';
import {
  conComprobantesBloqueados,
  esperandoComprobante,
  esperarEsperas,
  respondioEn,
} from './9c-fabrica-bloqueo';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const MES = '2026-12';
const ACCION = 'exportar_comprobantes';

let m: Mundo;
let adminA: string;
let adminB: string;
const entornoOriginal: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const v of ['EXPORTACIONES_SIMULTANEAS', 'EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS']) {
    entornoOriginal[v] = process.env[v];
    delete process.env[v];
  }
  m = await Mundo.crear({ poolMax: 3 });
  adminA = await m.tok('A', 'admin', 'S1');
  adminB = await m.tok('B', 'admin', 'S1');
  // Una venta en cada empresa para que los archivos tengan filas.
  for (const e of ['A', 'B'] as const) {
    const mozo = await m.tok(e, 'mozo', 'S1');
    const cajero = await m.tok(e, 'cajero', 'S1');
    const turno = await m.abrirTurnoDe(e, 'cajero', 'S1', 'caja1');
    await m.cobrarParte(await m.cuentaC(e, 'S1', mozo), cajero, turno, { pagos: 'EFECTIVO' });
  }
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
  for (const [v, valor] of Object.entries(entornoOriginal)) {
    if (valor === undefined) delete process.env[v];
    else process.env[v] = valor;
  }
});

/** Una petición normal con la hora a la que respondió y si el bloqueo seguía tomado. */
function medir(p: Promise<Res>, suelto: () => boolean) {
  const inicio = Date.now();
  const r: { res?: Res; tardo?: number; antesDeSoltar?: boolean; promesa: Promise<Res> } = {
    promesa: p.then((res) => {
      r.res = res;
      r.tardo = Date.now() - inicio;
      r.antesDeSoltar = !suelto();
      return res;
    }),
  };
  r.promesa.catch(() => undefined);
  return r;
}

describe('criterio 89 · con DB_POOL_MAX=3 y dos exportaciones de A detenidas', () => {
  it('GET /reportes/control de B y de A responden 200 en menos de 2 s sin esperar, y las exportaciones extra de A y de B reciben 429', async () => {
    const lecturas = await conComprobantesBloqueados(m, async (b, lanzar) => {
      const base = await esperandoComprobante();
      const retenidas = [
        lanzar(adminA, { mes: MES }),
        lanzar(adminA, { mes: MES, sucursalId: m.A.S1 }),
      ];
      await esperarEsperas(base, 2);
      expect(retenidas.every((r) => !r.terminada)).toBe(true);

      const extraA = lanzar(adminA, { mes: MES });
      const extraB = lanzar(adminB, { mes: MES });
      await Promise.all([respondioEn(extraA, 1500), respondioEn(extraB, 1500)]);

      const controlB = medir(pedir(m.ctx, adminB, RUTAS_9A.control, DIA), () => b.suelto);
      await respondioEn(controlB, 2500);
      const controlA = medir(pedir(m.ctx, adminA, RUTAS_9A.control, DIA), () => b.suelto);
      await respondioEn(controlA, 2500);
      // Los demás reportes de B que no leen `comprobante` tampoco se afectan.
      const stockB = medir(pedir(m.ctx, adminB, RUTAS_9B.stock), () => b.suelto);
      await respondioEn(stockB, 2500);
      return { retenidas, extraA, extraB, controlB, controlA, stockB };
    });

    for (const [nombre, r] of [
      ['la extra de A', lecturas.extraA],
      ['la de B', lecturas.extraB],
    ] as const) {
      expect(r.descarga!.status, `${nombre}: ${r.descarga!.texto.slice(0, 200)}`).toBe(429);
      expect(r.descarga!.json).toMatchObject({ codigo: 'EXPORTACION_OCUPADA' });
      expect(r.antesDeSoltar, `${nombre} respondió con el bloqueo tomado`).toBe(true);
    }
    for (const [nombre, r] of [
      ['control de B', lecturas.controlB],
      ['control de A', lecturas.controlA],
      ['stock de B', lecturas.stockB],
    ] as const) {
      expect(r.res?.status, `${nombre}: ${r.res?.text.slice(0, 200)}`).toBe(200);
      expect(r.tardo!, `${nombre} tardó`).toBeLessThan(2000);
      expect(
        r.antesDeSoltar,
        `${nombre} respondió sin esperar a que terminaran las exportaciones`,
      ).toBe(true);
    }
    for (const [i, r] of lecturas.retenidas.entries()) {
      expect(r.descarga!.status, `retenida ${i + 1}`).toBe(200);
    }
  });

  it('B reintenta cuando A suelta sus lugares y obtiene su archivo, con su fila; A no recibe nada de B', async () => {
    const antesB = (await auditoriaDe(m.B.id, [ACCION])).length;
    const antesA = (await auditoriaDe(m.A.id, [ACCION])).length;
    const rechazada = await conComprobantesBloqueados(m, async (_b, lanzar) => {
      const base = await esperandoComprobante();
      lanzar(adminA, { mes: MES });
      lanzar(adminA, { mes: MES, sucursalId: m.A.S1 });
      await esperarEsperas(base, 2);
      const deB = lanzar(adminB, { mes: MES });
      await respondioEn(deB, 1500);
      return deB;
    });
    expect(rechazada.descarga!.status, rechazada.descarga!.texto.slice(0, 200)).toBe(429);
    // Soltado el bloqueo y terminadas las dos de A, B reintenta.
    const d = await descargar(m.ctx, adminB, RUTA_EXPORTACION, { mes: MES });
    expect(d.status, d.texto.slice(0, 200)).toBe(200);
    expect(leerComprobantes(await leerLibro(d)).filas.length).toBeGreaterThan(0);
    expect((await auditoriaDe(m.B.id, [ACCION])).length).toBe(antesB + 1);
    expect((await auditoriaDe(m.A.id, [ACCION])).length).toBe(antesA + 2);
  });
});
