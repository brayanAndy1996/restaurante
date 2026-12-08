// spec: 009-reportes (pruebas protegidas)
//
// P1c · Tope de tiempo por sentencia de la exportación a Excel (ruta crítica), 009 criterio 90 (entrega 9c) y, de 88, que el
// 503 suelta su lugar del cupo: `GET /reportes/comprobantes/exportacion` con `EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS=300`.
//
// - Con `comprobante` bloqueada 2 s, la exportación responde 503 `EXPORTACION_DEMORADA` antes de que se suelte el bloqueo, con
//   «La exportación tardó demasiado. Inténtalo en unos minutos o exporta por sucursal.», sin detalles de PostgreSQL, sin
//   archivo y sin fila de auditoría (la transacción se revierte).
// - Sin bloqueo, la misma exportación responde 200 y deja su fila.
// - Después de un 503, el cupo quedó libre: dos exportaciones a la vez responden 200.
// - El límite no sale de esa transacción: con el pool más chico con el que arranque la API (una conexión), después de una
//   exportación 200 y de una 503, `GET /reportes/ventas/resumen` con `comprobante` bloqueada 1 s responde 200 (espera y no se
//   corta, porque la conexión volvió al pool sin el tope).
//
// Lecturas de la especificación:
// - Esta prueba arranca su propia API con la variable fijada en `process.env` antes de crearla y la devuelve al terminar.
// - Un pool de una conexión hace que la petición siguiente use la misma conexión que la exportación que fijó el tope.
// - «Sin detalles de PostgreSQL»: el cuerpo es solo `{ codigo, mensaje }` y no menciona el código `57014`, la cancelación, el
//   `statement_timeout` ni tablas.
// - «Antes de que se suelte el bloqueo» se mide con el registro de cuándo respondió la petición (el bloqueo se suelta a los 2 s).
// Hoy falla porque no hay tope: la exportación espera el bloqueo y responde 200 al soltarlo.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  auditoriaDe,
  cerrarAdmin,
  descargar,
  filas,
  leerComprobantes,
  leerLibro,
  libro9b,
  Mundo,
  pedir,
  RUTA_EXPORTACION,
  RUTAS_9A,
  DIA,
  TIPO_XLSX,
  type Consulta,
} from './fabrica-reportes';
import {
  conComprobantesBloqueados,
  esperandoComprobante,
  esperar,
  esperarEsperas,
} from './9c-fabrica-bloqueo';

vi.setConfig({ testTimeout: 900_000, hookTimeout: 900_000 });

const ACCION = 'exportar_comprobantes';
const MES = '2026-12';
const MENSAJE_503 =
  'La exportación tardó demasiado. Inténtalo en unos minutos o exporta por sucursal.';
const VARIABLES = ['EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS', 'EXPORTACIONES_SIMULTANEAS'] as const;

let m: Mundo;
let adminA: string;
let supervisorA: string;
const entornoOriginal: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const v of VARIABLES) entornoOriginal[v] = process.env[v];
  process.env.EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS = '300';
  delete process.env.EXPORTACIONES_SIMULTANEAS;
  // El pool más chico con el que arranca la API: una conexión.
  m = await Mundo.crear({ poolMax: 1 });
  await libro9b(m);
  // Las sesiones se abren antes de bloquear nada y de contar: abrir una sesión también escribe auditoría.
  adminA = await m.tok('A', 'admin', 'S1');
  supervisorA = await m.tok('A', 'supervisor', 'S1');
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
  for (const v of VARIABLES) {
    if (entornoOriginal[v] === undefined) delete process.env[v];
    else process.env[v] = entornoOriginal[v];
  }
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

const exportaciones = () => auditoriaDe(m.A.id, [ACCION]);
const todasLasFilas = async (): Promise<number> =>
  Number(
    (await filas('SELECT count(*)::int AS n FROM auditoria WHERE empresa_id = $1', [m.A.id]))[0]!.n,
  );
const exportar = (consulta: Consulta = { mes: MES }) =>
  descargar(m.ctx, adminA, RUTA_EXPORTACION, consulta);

/** Exporta con el bloqueo tomado 2 s y devuelve el registro de la petición. */
function exportarConBloqueoDe2Segundos() {
  return conComprobantesBloqueados(m, async (_b, lanzar) => {
    const peticion = lanzar(adminA, { mes: MES });
    await esperar(2000);
    return peticion;
  });
}

// ------------------------------------------------------------------------------------------------
// Criterio 90 · el 503
// ------------------------------------------------------------------------------------------------

describe('criterio 90 · una sentencia que pasa el tope responde 503 EXPORTACION_DEMORADA', () => {
  it('con comprobante bloqueada 2 s, responde 503 antes de soltar el bloqueo, con el mensaje exacto, sin detalles de PostgreSQL, sin archivo y sin fila de auditoría', async () => {
    const antes = (await exportaciones()).length;
    const filasAntes = await todasLasFilas();
    const peticion = await exportarConBloqueoDe2Segundos();
    const d = peticion.descarga!;
    expect(d.status, d.texto.slice(0, 300)).toBe(503);
    expect(peticion.antesDeSoltar, 'respondió antes de que se soltara el bloqueo (a los 2 s)').toBe(
      true,
    );
    expect(peticion.tardo!).toBeLessThan(1900);
    expect(d.json).toMatchObject({ codigo: 'EXPORTACION_DEMORADA', mensaje: MENSAJE_503 });
    expect(Object.keys(d.json!).sort(), 'solo codigo y mensaje').toEqual(['codigo', 'mensaje']);
    expect(d.texto).not.toMatch(
      /57014|SQLSTATE|statement|timeout|cancel|canceling|relation|pg_|restaurante_|LOCK/i,
    );
    expect(String(d.headers['content-type'])).toContain('json');
    expect(String(d.headers['content-type'])).not.toContain(TIPO_XLSX);
    expect(d.headers['content-disposition'], 'sin archivo adjunto').toBeUndefined();
    expect(await exportaciones(), 'el 503 no deja fila exportar_comprobantes').toHaveLength(antes);
    expect(
      await todasLasFilas(),
      'ni ninguna otra fila de auditoría (la transacción se revierte)',
    ).toBe(filasAntes);
  });

  it('sin bloqueo, la misma exportación responde 200 con su archivo y su fila', async () => {
    const antes = (await exportaciones()).length;
    const d = await exportar();
    expect(d.status, d.texto.slice(0, 300)).toBe(200);
    expect(String(d.headers['content-type'])).toContain(TIPO_XLSX);
    expect(leerComprobantes(await leerLibro(d)).filas.length).toBeGreaterThan(10);
    expect(await exportaciones()).toHaveLength(antes + 1);
  });

  it('el 503 suelta su lugar del cupo: después de un 503, dos exportaciones a la vez responden 200', async () => {
    const peticion = await exportarConBloqueoDe2Segundos();
    expect(peticion.descarga!.status, peticion.descarga!.texto.slice(0, 200)).toBe(503);
    const antes = (await exportaciones()).length;
    const [x, y] = await Promise.all([exportar(), exportar({ mes: MES, sucursalId: m.A.S1 })]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(await exportaciones()).toHaveLength(antes + 2);
  });

  it('un 503 de B no deja filas en A ni en B, y el de A tampoco', async () => {
    const adminB = await m.tok('B', 'admin', 'S1');
    const antesA = await todasLasFilas();
    const antesB = Number(
      (await filas('SELECT count(*)::int AS n FROM auditoria WHERE empresa_id = $1', [m.B.id]))[0]!
        .n,
    );
    const peticion = await conComprobantesBloqueados(m, async (_b, lanzar) => {
      const p = lanzar(adminB, { mes: MES });
      await esperar(2000);
      return p;
    });
    expect(peticion.descarga!.status, peticion.descarga!.texto.slice(0, 200)).toBe(503);
    expect(await todasLasFilas()).toBe(antesA);
    expect(
      Number(
        (
          await filas('SELECT count(*)::int AS n FROM auditoria WHERE empresa_id = $1', [m.B.id])
        )[0]!.n,
      ),
    ).toBe(antesB);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 90 · el límite no sale de la transacción
// ------------------------------------------------------------------------------------------------

describe('criterio 90 · el límite no se queda en la conexión del pool (pool de una conexión)', () => {
  it('después de una exportación 200 y de una 503, GET /reportes/ventas/resumen con comprobante bloqueada 1 s responde 200 (espera y no se corta)', async () => {
    // Una exportación 200 y una 503 usan (y devuelven) la única conexión del pool.
    expect((await exportar()).status).toBe(200);
    const demorada = await exportarConBloqueoDe2Segundos();
    expect(demorada.descarga!.status).toBe(503);

    // Ahora otra ruta, con la tabla bloqueada 1 s: si la conexión conservara el tope de 300 ms, se cortaría.
    await conComprobantesBloqueados(m, async (b) => {
      const base = await esperandoComprobante();
      const inicio = Date.now();
      const resumen = pedir(m.ctx, supervisorA, RUTAS_9A.resumen, DIA);
      resumen.catch(() => undefined);
      await esperarEsperas(base, 1);
      await esperar(Math.max(0, 1000 - (Date.now() - inicio)));
      await b.soltar();
      const res = await resumen;
      expect(
        res.status,
        `el resumen debía esperar y responder 200: ${res.text.slice(0, 200)}`,
      ).toBe(200);
      expect(Date.now() - inicio, 'esperó el bloqueo (más que el tope)').toBeGreaterThanOrEqual(
        900,
      );
      expect(res.body).toHaveProperty('ventas');
    });
  });
});
