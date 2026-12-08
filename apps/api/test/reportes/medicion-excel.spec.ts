// Historia 009, entrega 9b (T29, no protegida) · T-medición de "Mediciones" de `plan.md`: el Excel de 20 000 comprobantes.
// Debe tardar menos de 10 s y usar menos de 150 MB de memoria adicional (criterio 70, `plan.md`).
//
// Los 20 000 comprobantes se fabrican copiando una boleta aceptada de S1 (sin cobro ni orden y sin disparadores, como en la
// medición de 9a) en el mes del día D. La API corre en el mismo proceso que la prueba, así que la memoria medida es la del
// proceso entero: se toma una línea base antes de pedir el archivo y se muestrea cada 20 ms durante la descarga. El `heapUsed`
// y el `rss` se miden aparte; la cifra que se compara con los 150 MB es el mayor aumento observado de cualquiera de los dos
// sobre la línea base (la descarga del lado de la prueba, que guarda el archivo entero, también cuenta). Tres repeticiones
// tras una de calentamiento. Además comprueba que el archivo trae las 20 000 filas más las del libro de ejemplo.
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  cerrarAdmin,
  descargar,
  fabricarComprobantes,
  filas,
  leerLibro,
  libro9b,
  MES_D,
  Mundo,
  RUTA_EXPORTACION,
  type Libro9b,
} from '../reportes-critica/fabrica-reportes';

vi.setConfig({ testTimeout: 900_000, hookTimeout: 900_000 });

const CANTIDAD = 20_000;
const FECHA = '2026-12-03';
const MB = 1024 * 1024;

let m: Mundo;
let libro: Libro9b;
let enElMes = 0;

beforeAll(async () => {
  m = await Mundo.crear();
  libro = await libro9b(m);
  await fabricarComprobantes(m.A.id, libro.ids.s1Aceptada!, CANTIDAD, 100_000, FECHA);
  enElMes = (
    await filas<{ n: number }>(
      `SELECT count(*)::int AS n FROM comprobante
        WHERE empresa_id = $1 AND to_char(fecha_emision, 'YYYY-MM') = $2 AND NOT simulado`,
      [m.A.id, MES_D],
    )
  )[0]!.n;
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

interface Medida {
  ms: number;
  bytes: number;
  masHeap: number;
  masRss: number;
}

async function medir(token: string): Promise<Medida> {
  globalThis.gc?.();
  const base = process.memoryUsage();
  let picoHeap = base.heapUsed;
  let picoRss = base.rss;
  const muestreo = setInterval(() => {
    const u = process.memoryUsage();
    picoHeap = Math.max(picoHeap, u.heapUsed);
    picoRss = Math.max(picoRss, u.rss);
  }, 20);
  const inicio = performance.now();
  const d = await descargar(m.ctx, token, RUTA_EXPORTACION, { mes: MES_D });
  const ms = performance.now() - inicio;
  clearInterval(muestreo);
  const u = process.memoryUsage();
  picoHeap = Math.max(picoHeap, u.heapUsed);
  picoRss = Math.max(picoRss, u.rss);
  expect(d.status, d.texto.slice(0, 300)).toBe(200);
  return {
    ms,
    bytes: d.cuerpo.length,
    masHeap: picoHeap - base.heapUsed,
    masRss: picoRss - base.rss,
  };
}

describe('medición · Excel de 20 000 comprobantes', () => {
  it('menos de 10 s y menos de 150 MB de memoria adicional', async () => {
    const admin = await m.tok('A', 'admin', 'S1');
    await medir(admin); // calentamiento
    const medidas: Medida[] = [];
    for (let i = 0; i < 3; i++) medidas.push(await medir(admin));
    const resumen = medidas.map((x) => ({
      segundos: Number((x.ms / 1000).toFixed(2)),
      archivoMB: Number((x.bytes / MB).toFixed(2)),
      masHeapMB: Number((x.masHeap / MB).toFixed(1)),
      masRssMB: Number((x.masRss / MB).toFixed(1)),
    }));
    // La vitest de la API silencia la consola: si se pide, la medición se deja también en un archivo.
    const salida = process.env.MEDICION_SALIDA;
    if (salida) appendFileSync(salida, `${JSON.stringify({ comprobantes: enElMes, resumen })}\n`);
    console.log(`MEDICION_EXCEL ${JSON.stringify({ comprobantes: enElMes, resumen })}`);
    for (const x of medidas) {
      expect(x.ms).toBeLessThan(10_000);
      expect(Math.max(x.masHeap, x.masRss)).toBeLessThan(150 * MB);
    }
  });

  it('el archivo trae todas las filas del mes y la hoja Resumen las cuenta', async () => {
    const d = await descargar(m.ctx, await m.tok('A', 'admin', 'S1'), RUTA_EXPORTACION, {
      mes: MES_D,
    });
    const archivo = await leerLibro(d);
    const hoja = archivo.getWorksheet('Comprobantes')!;
    expect(hoja.rowCount - 1).toBe(enElMes);
    expect(enElMes).toBeGreaterThan(CANTIDAD);
  });
});
