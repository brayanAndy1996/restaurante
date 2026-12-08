// spec: 009-reportes (pruebas protegidas)
//
// P4b · Auditoría de la exportación a Excel (ruta crítica), 009 criterio 71 ("Cada exportación que responde 200 deja exactamente
// una fila `exportar_comprobantes` con `{ mes, sucursalIds, filas }`; los rechazos no dejan filas"), y 70 en lo que toca al
// tope de filas (422 `EXPORTACION_DEMASIADO_GRANDE`).
//
// - Una exportación con 200 (consolidada, de una sucursal, de un mes vacío, repetida, y varias a la vez) agrega una sola fila
//   a `auditoria` (y ninguna otra) con el actor, la empresa, el mes, las sucursales y la cantidad de filas del archivo.
// - Ningún rechazo (403, 401, 409, 400, 404 y el 422 del tope) deja una fila: la auditoría de A y la de B quedan como estaban.
// - La exportación de una empresa no deja filas en la otra.
// - El `detalle` no lleva datos personales de los clientes (solo `mes`, `sucursalIds` y `filas`).
//
// Lecturas de la especificación:
// - `sucursalIds` son las sucursales incluidas en el archivo: las pedidas o, sin `sucursalId`, todas las del alcance del
//   Administrador con el módulo REPORTES (S1, S2 y S3 en los datos de prueba); se compara como conjunto (el orden no se fija).
// - `filas` es un número: cuántas filas de comprobantes trae el hoja "Comprobantes" (sin el encabezado), igual a la cantidad
//   de comprobantes no simulados del mes en esas sucursales.
// - `ocurrido_en` es el instante del reloj de la API (como las demás filas de auditoría) y el actor es el Administrador que
//   exportó, con `origen = 'empresa'`.
// - Actualización (9c, T40, criterio 88): el caso «seis exportaciones a la vez» acepta 200 o 429 `EXPORTACION_OCUPADA` en la
//   ráfaga (el 429 no deja fila), repite cada 429 en serie hasta su 200 y exige igual exactamente seis filas nuevas, una por
//   archivo, con las filas de su archivo.
// - El tope de 50 000 filas no tiene un límite configurable que permita probarlo con pocos datos: se fabrican por SQL (con el
//   actor fijado y sin disparadores, como la medición de 9a) 50 001 comprobantes de junio de 2025 repartidos entre S1, S2 y S3
//   (16 667 por sucursal), y se borran al terminar. No se prueba el borde exacto de 50 000 filas (un archivo de ese tamaño tarda
//   demasiado para una prueba): sí que 50 001 responde 422 y que una sola sucursal de 16 667 filas responde 200.
// - Armado: S4 no tiene el módulo REPORTES (criterio 5: el consolidado incluye solo las sucursales con el módulo). La
//   fábrica crea S4 con el "Plan base", que trae todos los módulos, así que el `beforeAll` le cambia el plan a uno sin
//   REPORTES (`cambiarPlan`), como hacen `alcance-reportes` y `alcance-reportes-9b`. Corrección de armado (la prueba suponía
//   un estado que no creaba); no cambia ninguna aserción.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  auditoriaDe,
  cerrarAdmin,
  comprobantesGuardados,
  descargar,
  fabricarComprobantes,
  filas,
  leerComprobantes,
  leerLibro,
  libro9b,
  Mundo,
  quitarFabricados,
  RUTA_EXPORTACION,
  TIPO_XLSX,
  type Consulta,
  type Descarga,
  type Libro9b,
  type Sucursal,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 900_000, hookTimeout: 900_000 });

const ACCION = 'exportar_comprobantes';
const MES = '2026-12';
const SIN_REPORTES = ['SALON', 'COCINA', 'CAJA', 'FACTURACION', 'PEDIDOS_WEB', 'INVENTARIO'];

let m: Mundo;
let libro: Libro9b;

beforeAll(async () => {
  m = await Mundo.crear();
  libro = await libro9b(m);
  // S4 sin el módulo REPORTES en su plan (el "Plan base" de la fábrica los trae todos), como en alcance-reportes.
  await m.cambiarPlan('A', 'S4', SIN_REPORTES);
  // Una venta de B en el mes, para que su exportación no sea vacía.
  const mozo = await m.tok('B', 'mozo', 'S1');
  const cajero = await m.tok('B', 'cajero', 'S1');
  const turno = await m.abrirTurnoDe('B', 'cajero', 'S1', 'caja1');
  await m.cobrarParte(await m.cuentaC('B', 'S1', mozo), cajero, turno, { pagos: 'EFECTIVO' });
  // Las sesiones se abren antes de contar: abrir una sesión también escribe auditoría.
  for (const quien of ['admin', 'supervisor', 'cajero', 'mozo', 'cocina', 'supervisorS4']) {
    await m.tok('A', quien, quien === 'supervisorS4' ? 'S4' : 'S1');
  }
  await m.tok('A', 'admin', null);
  await m.tok('B', 'admin', 'S1');
  await m.tokPin('A', 'carlos', 'S1');
  await m.tokPin('A', 'cajero', 'S1');
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

const todasLasFilas = async (empresaId: string): Promise<number> =>
  Number(
    (await filas('SELECT count(*)::int AS n FROM auditoria WHERE empresa_id = $1', [empresaId]))[0]!
      .n,
  );
const exportaciones = (empresaId: string) => auditoriaDe(empresaId, [ACCION]);

const exportarA = async (consulta: Consulta) =>
  descargar(m.ctx, await m.tok('A', 'admin', 'S1'), RUTA_EXPORTACION, consulta);

/** Cuántas filas de comprobantes trae el archivo. */
async function filasDelArchivo(d: Descarga): Promise<number> {
  return leerComprobantes(await leerLibro(d)).filas.length;
}

const idsDeA = () => [m.A.S1, m.A.S2, m.A.S3];

type FilaAuditoria = Awaited<ReturnType<typeof exportaciones>>[number];

/** La única fila de auditoría que apareció entre dos lecturas (todas comparten el instante del reloj manual). */
function laNueva(antes: FilaAuditoria[], despues: FilaAuditoria[]): FilaAuditoria {
  const nuevas = despues.filter((f) => !antes.some((a) => a.id === f.id));
  expect(nuevas, 'una sola fila nueva').toHaveLength(1);
  return nuevas[0]!;
}

/** Comprueba la fila nueva de una exportación y la devuelve. */
function verificarFila(
  fila: FilaAuditoria,
  esperado: {
    empresaId: string;
    adminId: string;
    mes: string;
    sucursalIds: string[];
    filas: number;
  },
): void {
  expect(fila.accion).toBe(ACCION);
  expect(fila.origen).toBe('empresa');
  expect(fila.empresa_id).toBe(esperado.empresaId);
  expect(fila.actor_usuario_id, 'el actor es el Administrador que exportó').toBe(esperado.adminId);
  expect(fila.actor_superadministrador_id).toBeNull();
  expect(fila.actor_sistema).toBeNull();
  expect(fila.autorizado_por_id, 'no pide clave de supervisor').toBeNull();
  expect(
    new Date(fila.ocurrido_en as string).getTime(),
    'el instante es el del reloj de la API',
  ).toBe(m.ctx.reloj.ahora().getTime());
  const detalle = fila.detalle as { mes: string; sucursalIds: string[]; filas: number };
  expect(Object.keys(detalle).sort(), 'solo mes, sucursalIds y filas').toEqual([
    'filas',
    'mes',
    'sucursalIds',
  ]);
  expect(detalle.mes).toBe(esperado.mes);
  expect([...detalle.sucursalIds].sort()).toEqual([...esperado.sucursalIds].sort());
  expect(typeof detalle.filas).toBe('number');
  expect(detalle.filas).toBe(esperado.filas);
}

// ------------------------------------------------------------------------------------------------
// Criterio 71 · una fila por exportación con 200
// ------------------------------------------------------------------------------------------------

describe('criterio 71 · cada exportación con 200 deja exactamente una fila', () => {
  const adminId = () => m.A.base.admin.id;

  it('la exportación consolidada deja una fila (y ninguna otra de auditoría) con el mes, las tres sucursales y las filas del archivo', async () => {
    const antes = await exportaciones(m.A.id);
    const todasAntes = await todasLasFilas(m.A.id);
    const d = await exportarA({ mes: MES });
    const cantidad = await filasDelArchivo(d);
    const despues = await exportaciones(m.A.id);
    expect(despues).toHaveLength(antes.length + 1);
    expect(await todasLasFilas(m.A.id), 'ninguna otra fila de auditoría').toBe(todasAntes + 1);
    const guardados = await comprobantesGuardados(m.A.id, MES, idsDeA());
    expect(cantidad).toBe(guardados.length);
    expect(cantidad).toBeGreaterThan(10);
    const nueva = despues.find((f) => !antes.some((a) => a.id === f.id))!;
    verificarFila(nueva, {
      empresaId: m.A.id,
      adminId: adminId(),
      mes: MES,
      sucursalIds: idsDeA(),
      filas: cantidad,
    });
  });

  it('la exportación de una sola sucursal deja una fila con esa sucursal y sus filas', async () => {
    for (const sucursal of ['S1', 'S2', 'S3'] as const) {
      const id = m.A.sucursalId(sucursal as Sucursal);
      const antes = await exportaciones(m.A.id);
      const d = await exportarA({ mes: MES, sucursalId: id });
      const cantidad = await filasDelArchivo(d);
      const despues = await exportaciones(m.A.id);
      expect(despues, sucursal).toHaveLength(antes.length + 1);
      const guardados = await comprobantesGuardados(m.A.id, MES, [id]);
      expect(cantidad, sucursal).toBe(guardados.length);
      const nueva = laNueva(antes, despues);
      verificarFila(nueva, {
        empresaId: m.A.id,
        adminId: adminId(),
        mes: MES,
        sucursalIds: [id],
        filas: cantidad,
      });
    }
  });

  it('un mes sin comprobantes (archivo con solo los encabezados) también deja su fila, con filas = 0', async () => {
    const antes = await exportaciones(m.A.id);
    const d = await exportarA({ mes: '2026-11' });
    expect(await filasDelArchivo(d)).toBe(0);
    const despues = await exportaciones(m.A.id);
    expect(despues).toHaveLength(antes.length + 1);
    verificarFila(laNueva(antes, despues), {
      empresaId: m.A.id,
      adminId: adminId(),
      mes: '2026-11',
      sucursalIds: idsDeA(),
      filas: 0,
    });
  });

  it('exportar lo mismo tres veces deja tres filas (una por exportación, sin deduplicar)', async () => {
    const antes = (await exportaciones(m.A.id)).length;
    const todasAntes = await todasLasFilas(m.A.id);
    for (let i = 0; i < 3; i++) {
      const d = await exportarA({ mes: MES, sucursalId: m.A.S1 });
      expect(d.status).toBe(200);
    }
    expect(await exportaciones(m.A.id)).toHaveLength(antes + 3);
    expect(await todasLasFilas(m.A.id)).toBe(todasAntes + 3);
  });

  it('seis exportaciones a la vez dejan exactamente seis filas, cada una con las filas de su archivo', async () => {
    const antes = await exportaciones(m.A.id);
    const todasAntes = await todasLasFilas(m.A.id);
    const consultas: Consulta[] = [
      { mes: MES },
      { mes: MES, sucursalId: m.A.S1 },
      { mes: MES, sucursalId: m.A.S2 },
      { mes: MES, sucursalId: m.A.S3 },
      { mes: '2026-11' },
      { mes: MES },
    ];
    const rafaga = await Promise.all(consultas.map(async (c) => ({ c, d: await exportarA(c) })));
    // Actualización (9c, criterio 88): con el cupo, las que reciben 429 `EXPORTACION_OCUPADA` no dejan fila; se repiten (en
    // serie) hasta tener seis 200 y siguen siendo exactamente seis filas nuevas, una por archivo.
    for (const { c, d } of rafaga) {
      expect([200, 429], `${JSON.stringify(c)}: ${d.texto.slice(0, 200)}`).toContain(d.status);
      if (d.status === 429) expect(d.json).toMatchObject({ codigo: 'EXPORTACION_OCUPADA' });
    }
    const respuestas: Array<{ c: Consulta; filas: number }> = [];
    for (const { c, d: primera } of rafaga) {
      let d = primera;
      for (let intento = 0; d.status === 429 && intento < 10; intento++) {
        await new Promise((resolver) => setTimeout(resolver, 200));
        d = await exportarA(c);
      }
      respuestas.push({ c, filas: await filasDelArchivo(d) });
    }
    const despues = await exportaciones(m.A.id);
    expect(despues).toHaveLength(antes.length + 6);
    expect(await todasLasFilas(m.A.id)).toBe(todasAntes + 6);
    const nuevas = despues.filter((f) => !antes.some((a) => a.id === f.id));
    // Cada exportación tiene su fila: mismas combinaciones de mes y sucursal y de filas.
    const esperado = respuestas.map(
      (r) => `${r.c.mes}|${r.c.sucursalId ?? idsDeA().sort().join(',')}|${r.filas}`,
    );
    const registrado = nuevas.map((f) => {
      const detalle = f.detalle as { mes: string; sucursalIds: string[]; filas: number };
      return `${detalle.mes}|${[...detalle.sucursalIds].sort().join(',')}|${detalle.filas}`;
    });
    expect(registrado.sort()).toEqual(esperado.sort());
  });

  it('el detalle no lleva datos personales de los clientes ni números de comprobante', async () => {
    await filasDelArchivo(await exportarA({ mes: MES }));
    const filasDeExportacion = await exportaciones(m.A.id);
    expect(filasDeExportacion.length).toBeGreaterThan(0);
    for (const f of filasDeExportacion) {
      const texto = JSON.stringify(f);
      for (const dato of ['Cliente Alfa Uno', '40000001', 'Supermercados', '20100070970', '@']) {
        expect(texto.includes(dato), `la auditoría no debía llevar "${dato}"`).toBe(false);
      }
    }
  });

  it('la exportación de B deja su fila en B y ninguna en A', async () => {
    const antesA = await todasLasFilas(m.A.id);
    const antesB = await exportaciones(m.B.id);
    const todasB = await todasLasFilas(m.B.id);
    const d = await descargar(m.ctx, await m.tok('B', 'admin', 'S1'), RUTA_EXPORTACION, {
      mes: MES,
    });
    const cantidad = await filasDelArchivo(d);
    expect(cantidad).toBeGreaterThan(0);
    expect(await todasLasFilas(m.A.id), 'A no recibe nada').toBe(antesA);
    const deB = await exportaciones(m.B.id);
    expect(deB).toHaveLength(antesB.length + 1);
    expect(await todasLasFilas(m.B.id)).toBe(todasB + 1);
    verificarFila(laNueva(antesB, deB), {
      empresaId: m.B.id,
      adminId: m.B.base.admin.id,
      mes: MES,
      sucursalIds: m.B.base.sucursales.map((s) => s.id),
      filas: cantidad,
    });
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 71 · los rechazos no dejan filas
// ------------------------------------------------------------------------------------------------

describe('criterio 71 · los rechazos no dejan filas', () => {
  it('ni los 401, 403, 409, 400 ni 404: la auditoría de A y la de B quedan como estaban', async () => {
    const sesion = async (e: 'A' | 'B', quien: string, s: Sucursal | null, pin = false) =>
      pin ? m.tokPin(e, quien, s) : m.tok(e, quien, s);
    const rechazos: Array<[string, string | undefined, Consulta, number]> = [
      ['sin sesión', undefined, { mes: MES }, 401],
      ['mozo', await sesion('A', 'mozo', 'S1'), { mes: MES }, 403],
      ['cajero', await sesion('A', 'cajero', 'S1'), { mes: MES }, 403],
      ['cajero con PIN', await sesion('A', 'cajero', 'S1', true), { mes: MES }, 403],
      ['cocina', await sesion('A', 'cocina', 'S1'), { mes: MES }, 403],
      ['supervisor', await sesion('A', 'supervisor', 'S1'), { mes: MES }, 403],
      ['supervisor con PIN', await sesion('A', 'carlos', 'S1', true), { mes: MES }, 403],
      [
        'supervisor con sucursalId',
        await sesion('A', 'supervisor', 'S1'),
        { mes: MES, sucursalId: m.A.S1 },
        403,
      ],
      ['sin sucursal activa', await sesion('A', 'admin', null), { mes: MES }, 409],
      ['sin REPORTES (S4)', await sesion('A', 'supervisorS4', 'S4'), { mes: MES }, 403],
      ['mes ausente', await sesion('A', 'admin', 'S1'), {}, 400],
      ['mes inválido', await sesion('A', 'admin', 'S1'), { mes: '2026-13' }, 400],
      ['mes antes de 2000', await sesion('A', 'admin', 'S1'), { mes: '1999-12' }, 400],
      ['parámetro desconocido', await sesion('A', 'admin', 'S1'), { mes: MES, otro: '1' }, 400],
      ['empresaId', await sesion('A', 'admin', 'S1'), { mes: MES, empresaId: m.B.id }, 400],
      [
        'sucursalId que no es UUID',
        await sesion('A', 'admin', 'S1'),
        { mes: MES, sucursalId: 'S1' },
        400,
      ],
      ['sucursalId de B', await sesion('A', 'admin', 'S1'), { mes: MES, sucursalId: m.B.S1 }, 404],
      [
        'sucursalId inexistente',
        await sesion('A', 'admin', 'S1'),
        { mes: MES, sucursalId: randomUUID() },
        404,
      ],
      [
        'sucursalId de A sin REPORTES',
        await sesion('A', 'admin', 'S1'),
        { mes: MES, sucursalId: m.A.S4! },
        403,
      ],
      [
        'B con una sucursal de A',
        await sesion('B', 'admin', 'S1'),
        { mes: MES, sucursalId: m.A.S1 },
        404,
      ],
    ];
    const antesA = await todasLasFilas(m.A.id);
    const antesB = await todasLasFilas(m.B.id);
    const exportacionesA = (await exportaciones(m.A.id)).length;
    const exportacionesB = (await exportaciones(m.B.id)).length;
    for (const [nombre, tokenDe, consulta, estado] of rechazos) {
      const d = await descargar(m.ctx, tokenDe, RUTA_EXPORTACION, consulta);
      expect(d.status, `${nombre}: ${d.texto.slice(0, 200)}`).toBe(estado);
      expect(String(d.headers['content-type']), nombre).not.toContain(TIPO_XLSX);
    }
    expect(await todasLasFilas(m.A.id), 'auditoría de A').toBe(antesA);
    expect(await todasLasFilas(m.B.id), 'auditoría de B').toBe(antesB);
    expect((await exportaciones(m.A.id)).length).toBe(exportacionesA);
    expect((await exportaciones(m.B.id)).length).toBe(exportacionesB);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterios 70 y 71 · el tope de 50 000 filas
// ------------------------------------------------------------------------------------------------

describe('criterios 70 y 71 · más de 50 000 filas responde 422 sin generar nada ni auditar', () => {
  const FECHA = '2025-06-15';
  const MES_GRANDE = '2025-06';
  const POR_SUCURSAL = 16_667;
  let plantillas: string[] = [];

  beforeAll(async () => {
    // Una plantilla por sucursal: una boleta por enviar, no simulada, copiada 16 667 veces (50 001 en total).
    plantillas = [libro.ids.s1PorEnviar!, libro.ids.s2Uno!, libro.ids.s3PorEnviar!];
    let base = 1_000_000;
    for (const plantilla of plantillas) {
      await fabricarComprobantes(m.A.id, plantilla, POR_SUCURSAL, base, FECHA);
      base += 1_000_000;
    }
  });

  afterAll(async () => {
    await quitarFabricados(m.A.id, FECHA, plantillas);
  });

  it('el consolidado de 50 001 filas responde 422 EXPORTACION_DEMASIADO_GRANDE ("Exporta por sucursal") sin archivo y sin fila de auditoría', async () => {
    const total = Number(
      (
        await filas(
          `SELECT count(*)::int AS n FROM comprobante
            WHERE empresa_id = $1 AND to_char(fecha_emision, 'YYYY-MM') = $2 AND NOT simulado`,
          [m.A.id, MES_GRANDE],
        )
      )[0]!.n,
    );
    expect(total).toBe(3 * POR_SUCURSAL);
    expect(total).toBeGreaterThan(50_000);
    const antes = await todasLasFilas(m.A.id);
    const d = await exportarA({ mes: MES_GRANDE });
    expect(d.status, d.texto.slice(0, 300)).toBe(422);
    expect(d.json).toMatchObject({ codigo: 'EXPORTACION_DEMASIADO_GRANDE' });
    expect(String(d.json!.mensaje)).toMatch(/Exporta por sucursal/i);
    expect(String(d.headers['content-type'])).not.toContain(TIPO_XLSX);
    expect(d.headers['content-disposition'], 'sin archivo adjunto').toBeUndefined();
    expect(await todasLasFilas(m.A.id), 'el 422 no deja fila de auditoría').toBe(antes);
  });

  it('una sola sucursal de 16 667 filas responde 200 con todas sus filas y deja su fila de auditoría', async () => {
    const antes = await exportaciones(m.A.id);
    const d = await exportarA({ mes: MES_GRANDE, sucursalId: m.A.S3 });
    expect(d.status, d.texto.slice(0, 300)).toBe(200);
    const cantidad = await filasDelArchivo(d);
    expect(cantidad).toBe(POR_SUCURSAL);
    const despues = await exportaciones(m.A.id);
    expect(despues).toHaveLength(antes.length + 1);
    verificarFila(laNueva(antes, despues), {
      empresaId: m.A.id,
      adminId: m.A.base.admin.id,
      mes: MES_GRANDE,
      sucursalIds: [m.A.S3],
      filas: POR_SUCURSAL,
    });
  });
});
