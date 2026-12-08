// spec: 009-reportes (pruebas protegidas)
//
// P1c · Cupo de exportaciones por instancia (ruta crítica), 009 criterios 86 a 88 y 73 (actualizado en 9c):
// `GET /reportes/comprobantes/exportacion`.
//
// - 86: a lo más `EXPORTACIONES_SIMULTANEAS` (2 por defecto) exportaciones en curso a la vez, sumando todas las empresas; la
//   tercera responde al instante 429 `EXPORTACION_OCUPADA` con `{ codigo, mensaje, reintentarEnSegundos: 5 }` y `Retry-After: 5`,
//   sin archivo, sin datos de ninguna empresa y sin fila de auditoría. Con `comprobante` bloqueada y dos exportaciones de A
//   detenidas, una tercera de A y una de B responden 429 en menos de 1 s; al soltar, las dos primeras responden 200 y hay
//   exactamente dos filas `exportar_comprobantes` nuevas.
// - 87: orden de los rechazos: 401, 409, 403 de rol, 403 de módulo, 405 (`HEAD`), 400, 404 (y 403 `MODULO_NO_INCLUIDO` de la
//   sucursal pedida), 429. Con el cupo lleno, un rechazo anterior sigue siendo su rechazo, no un 429, y no ocupa lugar; un 429
//   tampoco: 50 rechazados seguidos no impiden la siguiente exportación.
// - 88: el lugar se suelta siempre: diez exportaciones en serie responden 200; después de un 422, dos a la vez responden 200;
//   con una exportación detenida cuyo cliente corta la conexión, a lo más 5 s después de soltar el bloqueo, dos a la vez
//   responden 200 (y la fila de auditoría de la cortada queda). El 503 va en `9c-exportacion-tiempo.spec.ts`.
// - 73 (actualizado): con sucursales suspendidas, más de dos exportaciones a la vez responden 429 también.
//
// Lecturas de la especificación:
// - Una exportación está «en curso» desde que pasó las guardas, el alcance y la validación hasta que el servicio termina; con
//   `comprobante` bloqueada se detiene al contar las filas. Las dos retenidas se lanzan antes y se espera a que lleguen a esperar
//   el bloqueo (`pg_stat_activity`).
// - «Sin datos de ninguna empresa» se comprueba con los ids y los nombres propios de A y de B en el cuerpo del 429.
// - El bloqueo es de la tabla entera: cada caso lo suelta en un `finally` y espera a que terminen las exportaciones que quedaron
//   detenidas antes de seguir.
// Hoy falla porque no hay cupo: la tercera exportación (y la de B) esperan el bloqueo y responden 200 al soltarlo.
import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  auditoriaDe,
  cerrarAdmin,
  descargar,
  fabricarComprobantes,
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
} from './fabrica-reportes';
import {
  conComprobantesBloqueados,
  esperandoComprobante,
  esperar,
  esperarEsperas,
  pedirConHead,
  respondioEn,
  type Registro,
} from './9c-fabrica-bloqueo';

vi.setConfig({ testTimeout: 900_000, hookTimeout: 900_000 });

const ACCION = 'exportar_comprobantes';
const MES = '2026-12';
const SIN_REPORTES = ['SALON', 'COCINA', 'CAJA', 'FACTURACION', 'PEDIDOS_WEB', 'INVENTARIO'];
const MENSAJE_429 = 'Hay otra exportación en curso; inténtalo en unos segundos.';

let m: Mundo;
let libro: Libro9b;
let adminA: string;
let adminB: string;

beforeAll(async () => {
  // El valor por defecto del cupo (2) es el que se prueba: si el entorno trae otro, no vale.
  delete process.env.EXPORTACIONES_SIMULTANEAS;
  m = await Mundo.crear();
  libro = await libro9b(m);
  // S4 sin el módulo REPORTES en su plan (el "Plan base" de la fábrica los trae todos), como en alcance-reportes-9b.
  await m.cambiarPlan('A', 'S4', SIN_REPORTES);
  // Las sesiones se abren antes de bloquear nada y de contar: abrir una sesión también escribe auditoría.
  adminA = await m.tok('A', 'admin', 'S1');
  adminB = await m.tok('B', 'admin', 'S1');
  for (const quien of ['supervisor', 'cajero', 'supervisorS4'] as const) {
    await m.tok('A', quien, quien === 'supervisorS4' ? 'S4' : 'S1');
  }
  await m.tok('A', 'admin', null);
  // B necesita al menos un comprobante para que su archivo no sea vacío.
  const mozo = await m.tok('B', 'mozo', 'S1');
  const cajero = await m.tok('B', 'cajero', 'S1');
  const turno = await m.abrirTurnoDe('B', 'cajero', 'S1', 'caja1');
  await m.cobrarParte(await m.cuentaC('B', 'S1', mozo), cajero, turno, { pagos: 'EFECTIVO' });
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

const exportacionesDe = async (e: 'A' | 'B') => auditoriaDe(m.empresa(e).id, [ACCION]);
const cuantasExportaciones = async (e: 'A' | 'B') => (await exportacionesDe(e)).length;

const exportar = (token: string, consulta: Consulta = { mes: MES }) =>
  descargar(m.ctx, token, RUTA_EXPORTACION, consulta);

/** Lo propio de A y de B que un 429 no debe traer (ids y nombres de empresas y sucursales). */
function marcasDeLasEmpresas(): string[] {
  return (['A', 'B'] as const).flatMap((e) => {
    const base = m.empresa(e).base;
    return [m.empresa(e).id, base.nombre, ...base.sucursales.flatMap((s) => [s.id, s.nombre])];
  });
}

/** Un 429 de cupo: estado, cuerpo exacto, cabecera y nada de archivo ni de datos de nadie. */
function exigir429(d: Descarga | undefined, contexto: string): void {
  expect(d, `${contexto}: sin respuesta`).toBeDefined();
  expect(d!.status, `${contexto}: ${d!.texto.slice(0, 200)}`).toBe(429);
  expect(Object.keys(d!.json ?? {}).sort(), contexto).toEqual([
    'codigo',
    'mensaje',
    'reintentarEnSegundos',
  ]);
  expect(d!.json, contexto).toEqual({
    codigo: 'EXPORTACION_OCUPADA',
    mensaje: MENSAJE_429,
    reintentarEnSegundos: 5,
  });
  expect(String(d!.headers['retry-after']), `${contexto}: Retry-After`).toBe('5');
  expect(String(d!.headers['content-type']), contexto).toContain('json');
  expect(String(d!.headers['content-type']), contexto).not.toContain(TIPO_XLSX);
  expect(d!.headers['content-disposition'], `${contexto}: sin archivo adjunto`).toBeUndefined();
  for (const marca of marcasDeLasEmpresas()) {
    expect(d!.texto.includes(marca), `${contexto}: no debía aparecer "${marca}"`).toBe(false);
  }
}

/** Un 200 con un archivo `.xlsx` de verdad. */
async function exigir200(d: Descarga | undefined, contexto: string): Promise<number> {
  expect(d, `${contexto}: sin respuesta`).toBeDefined();
  expect(d!.status, `${contexto}: ${d!.texto.slice(0, 200)}`).toBe(200);
  return leerComprobantes(await leerLibro(d!, contexto)).filas.length;
}

/** Llena el cupo: dos exportaciones de A detenidas por el bloqueo (espera a que lleguen a esperar la tabla). */
async function llenarElCupo(
  lanzar: (token: string | undefined, consulta: Consulta) => Registro,
): Promise<Registro[]> {
  const base = await esperandoComprobante();
  const retenidas = [
    lanzar(adminA, { mes: MES }),
    lanzar(adminA, { mes: MES, sucursalId: m.A.S1 }),
  ];
  await esperarEsperas(base, 2);
  for (const r of retenidas)
    expect(r.terminada, 'una retenida no debía responder con la tabla bloqueada').toBe(false);
  return retenidas;
}

// ------------------------------------------------------------------------------------------------
// Criterio 86 · el cupo
// ------------------------------------------------------------------------------------------------

describe('criterio 86 · con dos exportaciones en curso, la tercera responde 429 al instante', () => {
  it('una tercera de A y una de B responden 429 en menos de 1 s, sin archivo, sin datos y sin fila; al soltar, las dos primeras dan 200 con exactamente dos filas nuevas', async () => {
    const antesA = await cuantasExportaciones('A');
    const antesB = await cuantasExportaciones('B');
    const { retenidas, tercera, deB } = await conComprobantesBloqueados(m, async (b, lanzar) => {
      const retenidas = await llenarElCupo(lanzar);
      const tercera = lanzar(adminA, { mes: MES });
      const deB = lanzar(adminB, { mes: MES });
      // Se les da un margen de 1,5 s para responder con la tabla todavía bloqueada.
      await Promise.all([respondioEn(tercera, 1500), respondioEn(deB, 1500)]);
      expect(b.suelto).toBe(false);
      return { retenidas, tercera, deB };
    });
    // Ya soltado el bloqueo y terminadas todas, se miran las respuestas.
    exigir429(tercera.descarga, 'tercera exportación de A');
    exigir429(deB.descarga, 'exportación de B con el cupo lleno');
    expect(tercera.antesDeSoltar, 'la tercera respondió con el bloqueo tomado').toBe(true);
    expect(deB.antesDeSoltar, 'la de B respondió con el bloqueo tomado').toBe(true);
    expect(tercera.tardo!, 'la tercera responde al instante').toBeLessThan(1000);
    expect(deB.tardo!, 'la de B responde al instante').toBeLessThan(1000);

    for (const [i, r] of retenidas.entries()) {
      expect(
        await exigir200(r.descarga, `retenida ${i + 1}`),
        `filas de la retenida ${i + 1}`,
      ).toBeGreaterThan(0);
    }
    expect(
      await cuantasExportaciones('A'),
      'exactamente dos filas exportar_comprobantes nuevas en A',
    ).toBe(antesA + 2);
    expect(await cuantasExportaciones('B'), 'ninguna fila en B').toBe(antesB);
  });

  it('con el cupo lleno de A, una exportación de B también recibe 429, y vale igual con una sucursal pedida', async () => {
    const { deB, deAConSucursal } = await conComprobantesBloqueados(m, async (_b, lanzar) => {
      await llenarElCupo(lanzar);
      const deB = lanzar(adminB, { mes: MES, sucursalId: m.B.S1 });
      const deAConSucursal = lanzar(adminA, { mes: MES, sucursalId: m.A.S2 });
      await Promise.all([respondioEn(deB, 1500), respondioEn(deAConSucursal, 1500)]);
      return { deB, deAConSucursal };
    });
    exigir429(deB.descarga, 'B con sucursalId');
    exigir429(deAConSucursal.descarga, 'A con sucursalId');
    expect(deB.antesDeSoltar && deAConSucursal.antesDeSoltar).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 87 · el orden de los rechazos
// ------------------------------------------------------------------------------------------------

describe('criterio 87 · el orden de los rechazos con el cupo lleno', () => {
  it('sin sesión 401, sin sucursal activa 409, Supervisor 403, Cajero 403, sin REPORTES 403 MODULO_NO_INCLUIDO, mes inválido 400, sucursalId de B 404, HEAD 405: ninguno es 429 ni ocupa lugar', async () => {
    const supervisor = await m.tok('A', 'supervisor', 'S1');
    const cajero = await m.tok('A', 'cajero', 'S1');
    const sinSucursal = await m.tok('A', 'admin', null);
    const supervisorS4 = await m.tok('A', 'supervisorS4', 'S4');
    const rechazos: Array<[string, string | undefined, Consulta, number, string | undefined]> = [
      ['sin sesión', undefined, { mes: MES }, 401, undefined],
      ['sin sucursal activa', sinSucursal, { mes: MES }, 409, undefined],
      ['Supervisor', supervisor, { mes: MES }, 403, 'PROHIBIDO'],
      [
        'Supervisor con un mes inválido (el rol va antes)',
        supervisor,
        { mes: '2026-13' },
        403,
        'PROHIBIDO',
      ],
      ['Cajero', cajero, { mes: MES }, 403, 'PROHIBIDO'],
      ['sucursal sin el módulo REPORTES', supervisorS4, { mes: MES }, 403, 'MODULO_NO_INCLUIDO'],
      ['mes=2026-13', adminA, { mes: '2026-13' }, 400, 'DATOS_INVALIDOS'],
      ['mes ausente', adminA, {}, 400, 'DATOS_INVALIDOS'],
      ['sucursalId de B', adminA, { mes: MES, sucursalId: m.B.S1 }, 404, 'NO_ENCONTRADO'],
      [
        'sucursalId de A sin REPORTES',
        adminA,
        { mes: MES, sucursalId: m.A.S4! },
        403,
        'MODULO_NO_INCLUIDO',
      ],
    ];
    const antesA = await cuantasExportaciones('A');
    const antesB = await cuantasExportaciones('B');
    const obtenidos = await conComprobantesBloqueados(m, async (_b, lanzar) => {
      await llenarElCupo(lanzar);
      const respuestas: Array<{ nombre: string; d: Descarga }> = [];
      for (const [nombre, token, consulta] of rechazos) {
        const peticion = lanzar(token, consulta);
        expect(
          await respondioEn(peticion, 3000),
          `${nombre}: debía responder sin esperar el bloqueo`,
        ).toBe(true);
        respuestas.push({ nombre, d: peticion.descarga! });
      }
      const head = await pedirConHead(m, adminA, { mes: MES });
      const valida = lanzar(adminA, { mes: MES });
      await respondioEn(valida, 1500);
      return { respuestas, head, valida };
    });
    for (const [i, [nombre, , , estado, codigo]] of rechazos.entries()) {
      const d = obtenidos.respuestas[i]!.d;
      expect(d.status, `${nombre}: ${d.texto.slice(0, 200)}`).toBe(estado);
      if (codigo) expect(d.json, nombre).toMatchObject({ codigo });
      expect(d.status, `${nombre} no es 429`).not.toBe(429);
    }
    expect(obtenidos.head.status, 'HEAD es 405, no 429').toBe(405);
    // La exportación válida, en cambio, sí es un 429 (el cupo seguía lleno: ningún rechazo soltó ni ocupó un lugar).
    exigir429(obtenidos.valida.descarga, 'exportación válida con el cupo lleno');
    // Solo las dos retenidas dejaron fila.
    expect(await cuantasExportaciones('A')).toBe(antesA + 2);
    expect(await cuantasExportaciones('B')).toBe(antesB);
    // Y al terminar, el cupo quedó libre: dos exportaciones a la vez responden 200.
    const [x, y] = await Promise.all([
      exportar(adminA),
      exportar(adminA, { mes: MES, sucursalId: m.A.S1 }),
    ]);
    await exigir200(x, 'primera tras los rechazos');
    await exigir200(y, 'segunda tras los rechazos');
  });

  it('50 rechazos 429 seguidos no impiden la siguiente exportación cuando se libera el cupo', async () => {
    const antesA = await cuantasExportaciones('A');
    const antesB = await cuantasExportaciones('B');
    const { rechazadas, retenidas } = await conComprobantesBloqueados(m, async (_b, lanzar) => {
      const retenidas = await llenarElCupo(lanzar);
      const rechazadas: Registro[] = [];
      for (let lote = 0; lote < 5; lote++) {
        const pedidas = Array.from({ length: 10 }, (_, i) =>
          lanzar(i % 2 === 0 ? adminA : adminB, { mes: MES }),
        );
        await Promise.all(pedidas.map((p) => respondioEn(p, 4000)));
        rechazadas.push(...pedidas);
      }
      return { rechazadas, retenidas };
    });
    expect(rechazadas).toHaveLength(50);
    for (const [i, r] of rechazadas.entries()) {
      exigir429(r.descarga, `rechazo ${i + 1}`);
      expect(r.antesDeSoltar, `rechazo ${i + 1} respondió con el bloqueo tomado`).toBe(true);
    }
    for (const [i, r] of retenidas.entries()) await exigir200(r.descarga, `retenida ${i + 1}`);
    // Con el cupo libre, la siguiente exportación (y otra a la vez) responden 200 y dejan su fila.
    const [x, y] = await Promise.all([exportar(adminA), exportar(adminB)]);
    await exigir200(x, 'exportación de A tras los 50 rechazos');
    await exigir200(y, 'exportación de B tras los 50 rechazos');
    expect(await cuantasExportaciones('A')).toBe(antesA + 3);
    expect(await cuantasExportaciones('B')).toBe(antesB + 1);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 88 · el cupo siempre se libera
// ------------------------------------------------------------------------------------------------

describe('criterio 88 · el lugar se suelta siempre', () => {
  it('diez exportaciones en serie responden 200, cada una con su fila de auditoría', async () => {
    const antes = await cuantasExportaciones('A');
    for (let i = 0; i < 10; i++) {
      const d = await exportar(
        adminA,
        i % 2 === 0 ? { mes: MES } : { mes: MES, sucursalId: m.A.S1 },
      );
      expect(d.status, `exportación ${i + 1}: ${d.texto.slice(0, 200)}`).toBe(200);
    }
    expect(await cuantasExportaciones('A')).toBe(antes + 10);
  });

  it('después de un 422 (más de 50 000 filas), dos exportaciones a la vez responden 200', async () => {
    const FECHA = '2025-06-15';
    const MES_GRANDE = '2025-06';
    const plantillas = [libro.ids.s1PorEnviar!, libro.ids.s2Uno!, libro.ids.s3PorEnviar!];
    let base = 1_000_000;
    try {
      for (const plantilla of plantillas) {
        await fabricarComprobantes(m.A.id, plantilla, 16_667, base, FECHA);
        base += 1_000_000;
      }
      const antes = await cuantasExportaciones('A');
      const grande = await exportar(adminA, { mes: MES_GRANDE });
      expect(grande.status, grande.texto.slice(0, 300)).toBe(422);
      expect(grande.json).toMatchObject({ codigo: 'EXPORTACION_DEMASIADO_GRANDE' });
      expect(await cuantasExportaciones('A'), 'el 422 no deja fila').toBe(antes);
      // El 422 soltó su lugar: dos a la vez (de la misma empresa) responden 200.
      const [x, y] = await Promise.all([
        exportar(adminA),
        exportar(adminA, { mes: MES, sucursalId: m.A.S1 }),
      ]);
      await exigir200(x, 'primera tras el 422');
      await exigir200(y, 'segunda tras el 422');
      expect(await cuantasExportaciones('A')).toBe(antes + 2);
    } finally {
      await quitarFabricados(m.A.id, FECHA, plantillas);
    }
  });

  it('con una exportación detenida cuyo cliente corta la conexión, a lo más 5 s después de soltar el bloqueo dos a la vez responden 200', async () => {
    const antes = await cuantasExportaciones('A');
    await conComprobantesBloqueados(m, async (b) => {
      const base = await esperandoComprobante();
      // Un cliente de verdad: abre la conexión, queda esperando el archivo y la corta.
      const peticion = httpRequest(
        `${m.ctx.url}${RUTA_EXPORTACION}?mes=${MES}`,
        { method: 'GET', headers: { Authorization: `Bearer ${adminA}` }, agent: false },
        () => undefined,
      );
      peticion.on('error', () => undefined);
      peticion.end();
      await esperarEsperas(base, 1);
      peticion.destroy();
      await esperar(300);
      await b.soltar();
    });
    // La API termina de atender la petición cortada: su fila de auditoría queda y el lugar se suelta.
    const limite = Date.now() + 5000;
    let dosALaVez: Descarga[] = [];
    let fila = false;
    while (Date.now() < limite) {
      fila = (await cuantasExportaciones('A')) >= antes + 1;
      dosALaVez = await Promise.all([
        exportar(adminA),
        exportar(adminA, { mes: MES, sucursalId: m.A.S1 }),
      ]);
      if (dosALaVez.every((d) => d.status === 200)) break;
      await esperar(250);
    }
    expect(
      dosALaVez.map((d) => d.status),
      'a lo más 5 s después de soltar el bloqueo, dos exportaciones a la vez responden 200',
    ).toEqual([200, 200]);
    expect(
      fila || (await cuantasExportaciones('A')) >= antes + 1,
      'la fila de la exportación cortada queda',
    ).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 73 (actualizado) · con sucursales suspendidas (cambia el estado de A: va al final)
// ------------------------------------------------------------------------------------------------

describe('criterio 73 · con sucursales suspendidas el cupo funciona igual', () => {
  it('con S1 y S2 suspendidas, la tercera exportación responde 429 y las dos primeras 200', async () => {
    await m.suspender('A', 'S2');
    await m.suspender('A', 'S1');
    const antes = await cuantasExportaciones('A');
    const { retenidas, tercera, deB } = await conComprobantesBloqueados(m, async (_b, lanzar) => {
      const retenidas = await llenarElCupo(lanzar);
      const tercera = lanzar(adminA, { mes: MES, sucursalId: m.A.S2 });
      const deB = lanzar(adminB, { mes: MES });
      await Promise.all([respondioEn(tercera, 1500), respondioEn(deB, 1500)]);
      return { retenidas, tercera, deB };
    });
    exigir429(tercera.descarga, 'tercera con sucursales suspendidas');
    exigir429(deB.descarga, 'exportación de B con el cupo de A lleno');
    for (const [i, r] of retenidas.entries())
      await exigir200(r.descarga, `retenida ${i + 1} suspendida`);
    expect(await cuantasExportaciones('A')).toBe(antes + 2);
    // Y con el cupo libre, exportar una sucursal suspendida sigue siendo 200.
    const suelta = await exportar(adminA, { mes: MES, sucursalId: m.A.S2 });
    await exigir200(suelta, 'sucursal suspendida con el cupo libre');
  });
});
