// spec: 009-reportes (pruebas protegidas)
//
// P2b · Alcance por rol de las rutas de 9b (ruta crítica), 009 criterios 63, 65 y 73, más los criterios 1 a 5 y 7 aplicados a
// las cinco rutas nuevas: `GET /reportes/inventario/{stock,kardex/:productoId,mermas}`, `GET /reportes/comprobantes` y
// `GET /reportes/comprobantes/exportacion`.
//
// - 63: el estado del mes de los comprobantes lo ve el Supervisor (su sucursal) y el Administrador (una o todas las de su
//   alcance); el Cajero recibe 403 (su panel de 006 no cambia); una sucursal de B o inexistente, 404 con el mismo cuerpo.
// - 65: la exportación es solo del Administrador: Supervisor, Cajero, Mozo y Cocina/Barra reciben 403 PROHIBIDO (también con
//   PIN); sin sesión 401, sin sucursal activa 409, sin el módulo REPORTES 403 MODULO_NO_INCLUIDO; encabezados del archivo
//   (`Content-Type`, `Content-Disposition`, `Cache-Control`).
// - 73: con sucursales suspendidas, la exportación y el estado del mes responden como antes.
// - 1 a 5 en 9b: las mismas reglas de rol, sesión, sucursal y módulo en las cinco rutas, y el módulo `INVENTARIO` por sucursal
//   en stock, kardex y mermas (criterios 54 y 55).
//
// Lecturas de la especificación:
// - "Todas las rutas de /reportes" (criterio 2) incluye las de 9b: el Mozo, Cocina/Barra y el Cajero reciben 403 `PROHIBIDO` en
//   las cinco, con contraseña y con PIN. El Supervisor y el Administrador reciben 200 en las cuatro de lectura; la
//   exportación es solo del Administrador (criterio 65).
// - Actualización (9c, T40, criterio 73): en el caso de suspensión, las tres exportaciones de antes y de después de suspender
//   se piden en serie (el cupo deja dos a la vez por instancia) y cada una sigue exigiendo 200 y el mismo contenido.
// - El orden de los rechazos de 9a (401, 409, 403 de rol, 403 de módulo, 400, 404) rige también en 9b: un Supervisor que pide
//   la exportación con un `mes` inválido recibe 403 (rol), no 400.
// - Un Supervisor con `sucursalId` recibe 400 `DATOS_INVALIDOS` con `campos.sucursalId` en las cuatro rutas de lectura (criterio 4);
//   en la exportación recibe 403, porque el rol se rechaza antes.
// - El `<sucursal>` del nombre del archivo no se fija en la especificación (nombre o código): se exige que el nombre sea
//   `comprobantes-<algo>-AAAA-MM.xlsx`, distinto al del consolidado y sin comillas, barras ni saltos de línea.
// - El estado del mes cuenta todos los comprobantes con `fecha_emision` en el mes, simulados incluidos (criterio 61), y lo
//   compara con lo guardado (lectura de solo lectura).
// - Una sucursal del alcance sin el módulo `INVENTARIO` sale en `sucursalesSinModulo` del stock y, si se pide por `sucursalId`,
//   responde 403 `MODULO_NO_INCLUIDO` en stock, kardex y mermas (criterio 55); sus comprobantes siguen disponibles (solo
//   piden `REPORTES`).
import { randomUUID } from 'node:crypto';
import {
  reporteComprobantesSchema,
  reporteMermasSchema,
  reporteStockSchema,
} from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  api,
  cerrarAdmin,
  descargar,
  DIA,
  exigirEstado,
  filas,
  leer,
  leerComprobantes,
  leerLibro,
  libro9b,
  MES_D,
  Mundo,
  pedir,
  RUTA_COMPROBANTES,
  RUTA_EXPORTACION,
  RUTAS_9B,
  TIPO_XLSX,
  type Consulta,
  type Descarga,
  type Libro9b,
  type Res,
  type Sucursal,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const SIN_REPORTES = ['SALON', 'COCINA', 'CAJA', 'FACTURACION', 'PEDIDOS_WEB', 'INVENTARIO'];
const SIN_INVENTARIO = ['SALON', 'COCINA', 'CAJA', 'FACTURACION', 'PEDIDOS_WEB', 'REPORTES'];
const ESTADOS = ['POR_ENVIAR', 'ENVIADO', 'ACEPTADO', 'RECHAZADO', 'ANULADO'] as const;

let m: Mundo;
let libro: Libro9b;

beforeAll(async () => {
  m = await Mundo.crear();
  libro = await libro9b(m);
  await m.cambiarPlan('A', 'S4', SIN_REPORTES);
  m.registrar('A', 'mozoS4', await m.personaNueva('A', [{ sucursal: 'S4', rol: 'MOZO' }]), 'S4');
  m.registrar(
    'A',
    'dual',
    await m.personaNueva('A', [
      { sucursal: 'S1', rol: 'CAJERO' },
      { sucursal: 'S2', rol: 'SUPERVISOR' },
    ]),
  );
  m.registrar(
    'A',
    'supervisorMulti',
    await m.personaNueva('A', [
      { sucursal: 'S1', rol: 'SUPERVISOR' },
      { sucursal: 'S2', rol: 'SUPERVISOR' },
    ]),
  );
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

type Credencial = 'contrasena' | 'pin';

const token = (quien: string, sucursal: Sucursal | null, como: Credencial = 'contrasena') =>
  como === 'pin' ? m.tokPin('A', quien, sucursal) : m.tok('A', quien, sucursal);

const MES = { mes: MES_D };

/** Las cinco rutas de 9b con la consulta mínima que las hace válidas. */
function rutas9b(): Array<{
  nombre: string;
  ruta: string;
  consulta: Consulta;
  exportacion: boolean;
}> {
  return [
    { nombre: 'stock', ruta: RUTAS_9B.stock, consulta: {}, exportacion: false },
    {
      nombre: 'kardex',
      ruta: `${RUTAS_9B.kardex}/${m.A.carta.gaseosa}`,
      consulta: {},
      exportacion: false,
    },
    { nombre: 'mermas', ruta: RUTAS_9B.mermas, consulta: DIA, exportacion: false },
    { nombre: 'comprobantes', ruta: RUTA_COMPROBANTES, consulta: MES, exportacion: false },
    { nombre: 'exportación', ruta: RUTA_EXPORTACION, consulta: MES, exportacion: true },
  ];
}

const pedirDe = async (
  ruta: string,
  quien: string,
  sucursal: Sucursal | null,
  consulta: Consulta,
  como: Credencial = 'contrasena',
): Promise<Descarga> => descargar(m.ctx, await token(quien, sucursal, como), ruta, consulta);

function esperarRechazo(d: Descarga, estado: number, codigo: string, contexto: string): void {
  expect(
    { estado: d.status, codigo: d.json?.codigo },
    `${contexto}: ${d.texto.slice(0, 200)}`,
  ).toEqual({
    estado,
    codigo,
  });
  expect(typeof d.json?.mensaje, contexto).toBe('string');
  expect(d.texto, contexto).not.toMatch(/SQLSTATE|violates|relation "|pg_catalog|at Object\./i);
  expect(
    d.headers['content-disposition'],
    `${contexto}: un rechazo no trae archivo`,
  ).toBeUndefined();
  expect(String(d.headers['content-type']), contexto).not.toContain(TIPO_XLSX);
}

const conSinInstante = (cuerpo: unknown): unknown => ({
  ...(cuerpo as Record<string, unknown>),
  generadoEn: '',
});

/** Cuántos comprobantes de la sucursal hay por estado en el mes (todos, simulados incluidos) y cuántos simulados. */
async function guardadoDelMes(sucursalId: string, mes = MES_D) {
  const r = await filas<{ estado: string; simulado: boolean; n: number }>(
    `SELECT estado, simulado, count(*)::int AS n FROM comprobante
      WHERE empresa_id = $1 AND sucursal_id = $2 AND to_char(fecha_emision, 'YYYY-MM') = $3
      GROUP BY estado, simulado`,
    [m.A.id, sucursalId, mes],
  );
  const porEstado = Object.fromEntries(ESTADOS.map((e) => [e, 0])) as Record<
    (typeof ESTADOS)[number],
    number
  >;
  let simulados = 0;
  for (const f of r) {
    porEstado[f.estado as (typeof ESTADOS)[number]] += f.n;
    if (f.simulado) simulados += f.n;
  }
  return { porEstado, simulados, cantidad: Object.values(porEstado).reduce((a, b) => a + b, 0) };
}

// ------------------------------------------------------------------------------------------------
// Criterios 1 a 5 en 9b · sesión, rol, sucursal y módulo en las cinco rutas
// ------------------------------------------------------------------------------------------------

describe('criterios 2 y 3 en 9b · sesión, sucursal, módulo y rol', () => {
  it('sin sesión, 401 NO_AUTENTICADO en las cinco rutas', async () => {
    for (const r of rutas9b()) {
      esperarRechazo(
        await descargar(m.ctx, undefined, r.ruta, r.consulta),
        401,
        'NO_AUTENTICADO',
        `sin sesión en ${r.nombre}`,
      );
    }
  });

  it('sin sucursal activa, 409 SUCURSAL_NO_ELEGIDA (Supervisor de dos sucursales y Administrador)', async () => {
    for (const r of rutas9b()) {
      for (const quien of ['supervisorMulti', 'admin']) {
        esperarRechazo(
          await pedirDe(r.ruta, quien, null, r.consulta),
          409,
          'SUCURSAL_NO_ELEGIDA',
          `${quien} sin sucursal en ${r.nombre}`,
        );
      }
    }
  });

  it('con la sucursal activa sin el módulo REPORTES, 403 MODULO_NO_INCLUIDO', async () => {
    for (const r of rutas9b()) {
      for (const quien of ['supervisorS4', 'admin']) {
        esperarRechazo(
          await pedirDe(r.ruta, quien, 'S4', r.consulta),
          403,
          'MODULO_NO_INCLUIDO',
          `${quien} con S4 activa en ${r.nombre}`,
        );
      }
    }
  });

  it.each(['mozo', 'cocina', 'cajero'])(
    'el %s recibe 403 PROHIBIDO en las cinco rutas, con contraseña y con PIN',
    async (quien) => {
      for (const como of ['contrasena', 'pin'] as const) {
        for (const r of rutas9b()) {
          esperarRechazo(
            await pedirDe(r.ruta, quien, 'S1', r.consulta, como),
            403,
            'PROHIBIDO',
            `${quien} (${como}) en ${r.nombre}`,
          );
        }
      }
    },
  );

  it('el rol que cuenta es el de la sucursal activa: Cajero en S1 recibe 403 y Supervisor en S2, 200 en las cuatro de lectura y 403 en la exportación', async () => {
    for (const r of rutas9b()) {
      esperarRechazo(
        await pedirDe(r.ruta, 'dual', 'S1', r.consulta),
        403,
        'PROHIBIDO',
        `Cajero de S1 en ${r.nombre}`,
      );
      const deS2 = await pedirDe(r.ruta, 'dual', 'S2', r.consulta);
      if (r.exportacion) esperarRechazo(deS2, 403, 'PROHIBIDO', `Supervisor de S2 en ${r.nombre}`);
      else expect(deS2.status, `Supervisor de S2 en ${r.nombre}: ${deS2.texto}`).toBe(200);
    }
  });

  it('el orden de los rechazos: rol antes que módulo, módulo antes que entrada y entrada antes que 404', async () => {
    for (const r of rutas9b()) {
      esperarRechazo(
        await pedirDe(r.ruta, 'mozoS4', 'S4', r.consulta),
        403,
        'PROHIBIDO',
        `rol antes que módulo en ${r.nombre}`,
      );
      esperarRechazo(
        await pedirDe(r.ruta, 'supervisorS4', 'S4', {
          ...r.consulta,
          mes: '2026-13',
          desde: 'nunca',
        }),
        403,
        'MODULO_NO_INCLUIDO',
        `módulo antes que entrada en ${r.nombre}`,
      );
      esperarRechazo(
        await pedirDe(r.ruta, 'mozo', 'S1', { ...r.consulta, mes: '2026-13' }),
        403,
        'PROHIBIDO',
        `rol antes que entrada en ${r.nombre}`,
      );
    }
    // El Supervisor pide la exportación con un mes inválido: 403 de rol, no 400.
    esperarRechazo(
      await pedirDe(RUTA_EXPORTACION, 'supervisor', 'S1', { mes: '2026-13' }),
      403,
      'PROHIBIDO',
      'Supervisor con mes inválido en la exportación',
    );
    // El Administrador con una entrada inválida y una sucursal que no existe: primero el 400.
    esperarRechazo(
      await pedirDe(RUTA_EXPORTACION, 'admin', 'S1', { mes: '2026-13', sucursalId: randomUUID() }),
      400,
      'DATOS_INVALIDOS',
      '400 antes que 404 en la exportación',
    );
  });
});

describe('criterio 4 en 9b · el Supervisor no elige sucursal', () => {
  it('con sucursalId (aunque sea la activa) responde 400 DATOS_INVALIDOS con campos.sucursalId en las cuatro rutas de lectura', async () => {
    for (const r of rutas9b().filter((x) => !x.exportacion)) {
      for (const sucursalId of [m.A.S1, m.A.S2, randomUUID()]) {
        const d = await pedirDe(r.ruta, 'supervisor', 'S1', { ...r.consulta, sucursalId });
        esperarRechazo(d, 400, 'DATOS_INVALIDOS', `sucursalId en ${r.nombre}`);
        const campos = (d.json?.campos ?? []) as Array<{ campo: string }>;
        expect(
          campos.some((c) => c.campo === 'sucursalId'),
          `campos de ${r.nombre}`,
        ).toBe(true);
      }
    }
  });

  it('el Supervisor y el Administrador reciben 200 en las cuatro rutas de lectura (el Supervisor también con PIN)', async () => {
    for (const r of rutas9b().filter((x) => !x.exportacion)) {
      for (const [quien, como] of [
        ['supervisor', 'contrasena'],
        ['carlos', 'pin'],
        ['admin', 'contrasena'],
      ] as const) {
        const d = await pedirDe(r.ruta, quien, 'S1', r.consulta, como);
        expect(d.status, `${quien} (${como}) en ${r.nombre}: ${d.texto.slice(0, 200)}`).toBe(200);
      }
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 63 · estado del mes de los comprobantes
// ------------------------------------------------------------------------------------------------

describe('criterio 63 · estado de los comprobantes del mes', () => {
  const estado = async (quien: string, sucursal: Sucursal | null, consulta: Consulta = {}) =>
    pedir(m.ctx, await token(quien, sucursal), RUTA_COMPROBANTES, consulta);

  it('el Supervisor ve solo su sucursal, con los conteos guardados de S1 en el mes (por defecto, el mes de Lima actual)', async () => {
    const r = leer(
      await estado('supervisor', 'S1'),
      reporteComprobantesSchema,
      'estado del Supervisor',
    );
    expect(r.mes).toBe(MES_D);
    expect(r.sucursales.map((s) => s.sucursal.id)).toEqual([m.A.S1]);
    const guardado = await guardadoDelMes(m.A.S1);
    expect(guardado.cantidad).toBeGreaterThan(10);
    expect(r.sucursales[0]!.porEstado).toEqual(guardado.porEstado);
    expect(r.sucursales[0]!.simulados).toBe(guardado.simulados);
    expect(guardado.simulados).toBeGreaterThan(0);
    expect(r.totales.porEstado).toEqual(guardado.porEstado);
    expect(r.totales.cantidad).toBe(guardado.cantidad);
    // Cada estado del libro de ejemplo tiene al menos uno.
    for (const e of ESTADOS) expect(r.sucursales[0]!.porEstado[e], e).toBeGreaterThan(0);
  });

  it('el Supervisor de otra sucursal (S2) ve la suya y no la de S1', async () => {
    const r = leer(await estado('supervisorS2', 'S2'), reporteComprobantesSchema, 'estado de S2');
    expect(r.sucursales.map((s) => s.sucursal.id)).toEqual([m.A.S2]);
    expect(r.sucursales[0]!.porEstado).toEqual((await guardadoDelMes(m.A.S2)).porEstado);
  });

  it('el Supervisor con sucursalId responde 400, y un mes inválido o un parámetro desconocido, 400 DATOS_INVALIDOS', async () => {
    for (const consulta of [
      { sucursalId: m.A.S1 },
      { mes: '2026-13' },
      { mes: '2026-1' },
      { mes: '26-12' },
      { mes: 'diciembre' },
      { mes: '2026-12-01' },
      { mes: '1999-12' },
      { mes: '' },
      { otro: '1' },
      { empresaId: m.A.id },
    ]) {
      const res = await estado('supervisor', 'S1', consulta);
      expect({ estado: res.status, codigo: res.body?.codigo }, JSON.stringify(consulta)).toEqual({
        estado: 400,
        codigo: 'DATOS_INVALIDOS',
      });
    }
  });

  it('el Administrador sin sucursalId ve S1, S2 y S3 (no S4, sin el módulo) y el total es la suma de las sucursales', async () => {
    const r = leer(
      await estado('admin', 'S1', MES),
      reporteComprobantesSchema,
      'estado consolidado',
    );
    expect(r.sucursales.map((s) => s.sucursal.id).sort()).toEqual([m.A.S1, m.A.S2, m.A.S3].sort());
    let total = 0;
    for (const s of r.sucursales) {
      const guardado = await guardadoDelMes(s.sucursal.id);
      expect(s.porEstado, s.sucursal.nombre).toEqual(guardado.porEstado);
      total += guardado.cantidad;
    }
    expect(r.totales.cantidad).toBe(total);
    for (const e of ESTADOS) {
      expect(r.totales.porEstado[e], e).toBe(r.sucursales.reduce((s, x) => s + x.porEstado[e], 0));
    }
  });

  it('el Administrador con sucursalId de una sucursal suya ve esa sola, sin cambiar la sucursal activa', async () => {
    const admin = await token('admin', 'S1');
    const antes = await api(m.ctx, admin, 'get', '/sesion');
    const r = leer(
      await pedir(m.ctx, admin, RUTA_COMPROBANTES, { ...MES, sucursalId: m.A.S2 }),
      reporteComprobantesSchema,
      'estado de S2',
    );
    expect(r.sucursales.map((s) => s.sucursal.id)).toEqual([m.A.S2]);
    expect(r.totales.cantidad).toBe((await guardadoDelMes(m.A.S2)).cantidad);
    const despues = await api(m.ctx, admin, 'get', '/sesion');
    expect(despues.body.sucursal.id).toBe(antes.body.sucursal.id);
  });

  it('el Cajero, el Mozo y Cocina/Barra reciben 403; el panel de comprobantes de 006 del Cajero no cambia', async () => {
    for (const quien of ['cajero', 'mozo', 'cocina']) {
      for (const como of ['contrasena', 'pin'] as const) {
        const res = await pedir(m.ctx, await token(quien, 'S1', como), RUTA_COMPROBANTES, MES);
        expect({ estado: res.status, codigo: res.body?.codigo }, `${quien} (${como})`).toEqual({
          estado: 403,
          codigo: 'PROHIBIDO',
        });
      }
    }
    const panel = await api(m.ctx, await token('cajero', 'S1'), 'get', '/facturacion/comprobantes');
    exigirEstado(panel, 200, 'Panel de comprobantes del Cajero (006)');
  });

  it('un sucursalId de B o inexistente responde 404 NO_ENCONTRADO con el mismo cuerpo; el de una sucursal suya sin REPORTES, 403 MODULO_NO_INCLUIDO', async () => {
    const deB = await estado('admin', 'S1', { ...MES, sucursalId: m.B.S1 });
    const nueva = await estado('admin', 'S1', { ...MES, sucursalId: randomUUID() });
    expect({ estado: deB.status, codigo: deB.body?.codigo }).toEqual({
      estado: 404,
      codigo: 'NO_ENCONTRADO',
    });
    expect({ estado: nueva.status, codigo: nueva.body?.codigo }).toEqual({
      estado: 404,
      codigo: 'NO_ENCONTRADO',
    });
    expect(deB.body).toEqual(nueva.body);
    expect(JSON.stringify(deB.body)).not.toContain(m.B.S1);
    const sinModulo = await estado('admin', 'S1', { ...MES, sucursalId: m.A.S4! });
    expect({ estado: sinModulo.status, codigo: sinModulo.body?.codigo }).toEqual({
      estado: 403,
      codigo: 'MODULO_NO_INCLUIDO',
    });
  });

  it('consultar el estado no escribe nada: la auditoría, la idempotencia y los turnos de A quedan como estaban', async () => {
    await token('supervisor', 'S1');
    await token('admin', 'S1');
    const contar = async () =>
      (
        await filas<{ t: string; n: number }>(
          `SELECT 'auditoria' AS t, count(*)::int AS n FROM auditoria WHERE empresa_id = $1
           UNION ALL SELECT 'idempotencia', count(*)::int FROM idempotencia WHERE empresa_id = $1
           UNION ALL SELECT 'turno', count(*)::int FROM turno WHERE empresa_id = $1`,
          [m.A.id],
        )
      ).map((f) => `${f.t}=${f.n}`);
    const antes = await contar();
    await estado('supervisor', 'S1');
    await estado('admin', 'S1', MES);
    await estado('admin', 'S1', { ...MES, sucursalId: m.A.S2 });
    expect(await contar()).toEqual(antes);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 65 · exportación: quién y cómo
// ------------------------------------------------------------------------------------------------

describe('criterio 65 · la exportación es solo del Administrador', () => {
  it('el Supervisor (con contraseña y con PIN), el Cajero, el Mozo y Cocina/Barra reciben 403 PROHIBIDO sin archivo', async () => {
    for (const [quien, como] of [
      ['supervisor', 'contrasena'],
      ['carlos', 'pin'],
      ['cajero', 'contrasena'],
      ['cajero', 'pin'],
      ['mozo', 'contrasena'],
      ['mozo', 'pin'],
      ['cocina', 'contrasena'],
      ['cocina', 'pin'],
    ] as const) {
      esperarRechazo(
        await pedirDe(RUTA_EXPORTACION, quien, 'S1', MES, como),
        403,
        'PROHIBIDO',
        `${quien} (${como}) exportando`,
      );
    }
  });

  it('con sucursalId el Supervisor tampoco exporta: 403, no 400 ni 200', async () => {
    esperarRechazo(
      await pedirDe(RUTA_EXPORTACION, 'supervisor', 'S1', { ...MES, sucursalId: m.A.S1 }),
      403,
      'PROHIBIDO',
      'Supervisor con sucursalId',
    );
  });

  it('el Administrador recibe 200 con el archivo .xlsx y sus encabezados', async () => {
    const d = await pedirDe(RUTA_EXPORTACION, 'admin', 'S1', MES);
    expect(d.status, d.texto.slice(0, 300)).toBe(200);
    expect(String(d.headers['content-type']).split(';')[0]).toBe(TIPO_XLSX);
    expect(d.headers['content-disposition']).toBe(
      'attachment; filename="comprobantes-2026-12.xlsx"',
    );
    const cache = String(d.headers['cache-control'] ?? '');
    expect(cache).toMatch(/private/);
    expect(cache).toMatch(/no-store/);
    // Es un .xlsx de verdad (un zip) con filas de A.
    expect(d.cuerpo.subarray(0, 2).toString()).toBe('PK');
    const { filas: delArchivo } = leerComprobantes(await leerLibro(d));
    expect(delArchivo.length).toBeGreaterThan(10);
  });

  it('con sucursalId el nombre del archivo lleva la sucursal y el mes', async () => {
    const consolidado = await pedirDe(RUTA_EXPORTACION, 'admin', 'S1', MES);
    for (const sucursalId of [m.A.S1, m.A.S2]) {
      const d = await pedirDe(RUTA_EXPORTACION, 'admin', 'S1', { ...MES, sucursalId });
      expect(d.status, d.texto.slice(0, 300)).toBe(200);
      const disposicion = String(d.headers['content-disposition']);
      expect(disposicion).toMatch(
        /^attachment; filename="comprobantes-[^"\\/\r\n]+-2026-12\.xlsx"/,
      );
      expect(disposicion).not.toBe(consolidado.headers['content-disposition']);
      expect(String(d.headers['content-type']).split(';')[0]).toBe(TIPO_XLSX);
      expect(String(d.headers['cache-control'])).toMatch(/no-store/);
    }
    const nombres = await Promise.all(
      [m.A.S1, m.A.S2].map(
        async (sucursalId) =>
          (await pedirDe(RUTA_EXPORTACION, 'admin', 'S1', { ...MES, sucursalId })).headers[
            'content-disposition'
          ],
      ),
    );
    expect(nombres[0]).not.toBe(nombres[1]);
  });

  it('el consolidado trae las sucursales de su alcance (S1, S2 y S3) y no la que no tiene el módulo REPORTES (S4)', async () => {
    const d = await pedirDe(RUTA_EXPORTACION, 'admin', 'S1', MES);
    const { filas: delArchivo } = leerComprobantes(await leerLibro(d));
    const nombres = new Set(delArchivo.map((f) => f.sucursal));
    const deLaEmpresa = (id: string) => m.A.base.sucursales.find((s) => s.id === id)!.nombre;
    expect(nombres).toEqual(new Set([m.A.S1, m.A.S2, m.A.S3].map(deLaEmpresa)));
    const s4 = await pedirDe(RUTA_EXPORTACION, 'admin', 'S1', { ...MES, sucursalId: m.A.S4! });
    esperarRechazo(s4, 403, 'MODULO_NO_INCLUIDO', 'S4 sin REPORTES');
  });

  it('un mes inválido, un mes ausente o un parámetro desconocido responden 400 DATOS_INVALIDOS sin archivo', async () => {
    for (const consulta of [
      {},
      { mes: '2026-13' },
      { mes: '2026-00' },
      { mes: '2026-1' },
      { mes: 'diciembre' },
      { mes: '2026-12-01' },
      { mes: '1999-12' },
      { ...MES, sucursalId: 'no-es-un-uuid' },
      { ...MES, otro: '1' },
      { ...MES, empresaId: m.A.id },
    ]) {
      const d = await pedirDe(RUTA_EXPORTACION, 'admin', 'S1', consulta as Consulta);
      esperarRechazo(d, 400, 'DATOS_INVALIDOS', JSON.stringify(consulta));
      expect(Array.isArray(d.json?.campos), JSON.stringify(consulta)).toBe(true);
    }
  });

  it('exportar no escribe nada salvo su auditoría: los turnos y la idempotencia de A no cambian y no se pide Idempotency-Key', async () => {
    await token('admin', 'S1');
    const contar = async () =>
      (
        await filas<{ t: string; n: number }>(
          `SELECT 'idempotencia' AS t, count(*)::int AS n FROM idempotencia WHERE empresa_id = $1
           UNION ALL SELECT 'turno', count(*)::int FROM turno WHERE empresa_id = $1
           UNION ALL SELECT 'comprobante', count(*)::int FROM comprobante WHERE empresa_id = $1`,
          [m.A.id],
        )
      ).map((f) => `${f.t}=${f.n}`);
    const antes = await contar();
    const d = await pedirDe(RUTA_EXPORTACION, 'admin', 'S1', MES);
    expect(d.status).toBe(200);
    expect(await contar()).toEqual(antes);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 73 · suspensión
// ------------------------------------------------------------------------------------------------

describe('criterio 73 · con sucursales suspendidas', () => {
  it('la exportación (consolidada y de una sucursal suspendida) y el estado del mes responden igual que antes de suspender', async () => {
    const admin = await token('admin', 'S1');
    const supervisorS2 = await token('supervisorS2', 'S2');
    const archivo = async (consulta: Consulta) => {
      const d = await descargar(m.ctx, admin, RUTA_EXPORTACION, consulta);
      expect(d.status, `${JSON.stringify(consulta)}: ${d.texto.slice(0, 200)}`).toBe(200);
      const { filas: f, encabezados } = leerComprobantes(await leerLibro(d));
      return {
        encabezados,
        filas: f.map((x) => x.celdas.map((c) => c.value)),
        disposicion: d.headers['content-disposition'],
      };
    };
    const estado = async (t: string, consulta: Consulta) => {
      const res: Res = await pedir(m.ctx, t, RUTA_COMPROBANTES, consulta);
      expect(res.status, JSON.stringify(consulta)).toBe(200);
      return conSinInstante(res.body);
    };
    const consultas: Consulta[] = [
      MES,
      { ...MES, sucursalId: m.A.S2 },
      { ...MES, sucursalId: m.A.S1 },
    ];
    // Actualización (9c, T40, criterio 73): con el cupo de exportaciones (2 a la vez por instancia), las tres exportaciones se
    // piden en serie y cada una exige 200.
    const antes: Array<Awaited<ReturnType<typeof archivo>>> = [];
    for (const consulta of consultas) antes.push(await archivo(consulta));
    const estadoAntes = [
      await estado(admin, MES),
      await estado(admin, { ...MES, sucursalId: m.A.S2 }),
      await estado(supervisorS2, {}),
    ];
    expect(antes[0]!.filas.length).toBeGreaterThan(10);

    await m.suspender('A', 'S2');
    await m.suspender('A', 'S1');

    const despues: Array<Awaited<ReturnType<typeof archivo>>> = [];
    for (const consulta of consultas) despues.push(await archivo(consulta));
    expect(despues).toEqual(antes);
    expect([
      await estado(admin, MES),
      await estado(admin, { ...MES, sucursalId: m.A.S2 }),
      await estado(supervisorS2, {}),
    ]).toEqual(estadoAntes);
    // Y la lectura de stock, kardex y mermas tampoco se bloquea.
    for (const r of rutas9b().filter((x) => !x.exportacion && x.nombre !== 'comprobantes')) {
      const d = await pedirDe(r.ruta, 'admin', 'S1', r.consulta);
      expect(d.status, `${r.nombre} suspendido: ${d.texto.slice(0, 200)}`).toBe(200);
    }
    expect(libro.ids.s1Aceptada).toBeDefined();
  });
});

// ------------------------------------------------------------------------------------------------
// Criterios 54 y 55 · el módulo INVENTARIO por sucursal (cambia el plan de S3: va al final)
// ------------------------------------------------------------------------------------------------

describe('criterios 54 y 55 · sucursales sin el módulo INVENTARIO', () => {
  it('stock, kardex y mermas piden INVENTARIO en cada sucursal: una sucursal pedida sin él responde 403 MODULO_NO_INCLUIDO y el consolidado la deja en sucursalesSinModulo', async () => {
    await m.cambiarPlan('A', 'S3', SIN_INVENTARIO);
    const admin = await token('admin', 'S1');
    for (const [ruta, consulta] of [
      [RUTAS_9B.stock, {}],
      [`${RUTAS_9B.kardex}/${m.A.carta.gaseosa}`, {}],
      [RUTAS_9B.mermas, DIA],
    ] as Array<[string, Consulta]>) {
      const d = await descargar(m.ctx, admin, ruta, { ...consulta, sucursalId: m.A.S3 });
      esperarRechazo(d, 403, 'MODULO_NO_INCLUIDO', `S3 sin INVENTARIO en ${ruta}`);
    }
    const stock = leer(
      await pedir(m.ctx, admin, RUTAS_9B.stock),
      reporteStockSchema,
      'stock consolidado',
    );
    const incluidas = stock.sucursales.map((s) => s.sucursalId);
    expect(incluidas).not.toContain(m.A.S3);
    expect(incluidas).toContain(m.A.S1);
    expect(stock.sucursalesSinModulo.map((s) => s.id)).toContain(m.A.S3);
    const mermas = leer(
      await pedir(m.ctx, admin, RUTAS_9B.mermas, DIA),
      reporteMermasSchema,
      'mermas consolidadas',
    );
    expect(mermas.sucursales.map((s) => s.id)).not.toContain(m.A.S3);
    expect(mermas.sucursalesSinModulo.map((s) => s.id)).toContain(m.A.S3);
    // Los comprobantes de S3 siguen disponibles: solo piden REPORTES.
    const comprobantes = leer(
      await pedir(m.ctx, admin, RUTA_COMPROBANTES, { ...MES, sucursalId: m.A.S3 }),
      reporteComprobantesSchema,
      'estado de S3',
    );
    expect(comprobantes.sucursales.map((s) => s.sucursal.id)).toEqual([m.A.S3]);
  });
});
