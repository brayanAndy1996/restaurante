// spec: 009-reportes (pruebas protegidas)
//
// P2a · Alcance por rol (ruta crítica), 009 criterios 1 a 8, sobre las cinco rutas de la entrega 9a (y, en el criterio 1, las de 9b):
// `GET /reportes/ventas/{resumen,turnos,productos,mozos}` y `GET /reportes/control`.
//
// - 1: rutas (todas GET bajo `/reportes`, con la guarda de módulo y alcance, ninguna pública, el módulo sin rutas fuera).
// - 2: Mozo, Cocina/Barra y Cajero reciben 403 `PROHIBIDO` con contraseña y con PIN; el X del Cajero no cambia; el rol que
//   cuenta es el de la sucursal activa.
// - 3: 401, 409 `SUCURSAL_NO_ELEGIDA`, 403 `MODULO_NO_INCLUIDO` y el orden de los rechazos; ningún rechazo escribe.
// - 4: el Supervisor ve solo la sucursal activa y `sucursalId` es 400.
// - 5: el Administrador, consolidado o por sucursal, `sucursalesSinModulo`, 404 con el mismo cuerpo y 403 de módulo.
// - 6: rango por defecto, inválido, invertido, de más de 93 días y en el futuro.
// - 7: con sucursales suspendidas, los reportes responden igual.
// - 8: solo lectura: sin escrituras, `Cache-Control: private, no-store`, un cobro simultáneo no espera.
//
// Ajuste (9b, fase B): el test del criterio 1 "las rutas de 9a y 9b existen…" ahora exige las diez rutas del módulo (las cinco
// de 9a y las cinco de 9b de `RUTAS_NEST_9B`: stock, kardex, mermas, comprobantes y exportación). Las nueve de lectura tienen
// alcance `SUCURSAL`; la exportación a Excel (`/reportes/comprobantes/exportacion`) tiene alcance `EMPRESA` (solo el
// Administrador, criterio 65). La segunda prueba pide al menos diez rutas en el módulo. Ningún otro criterio de 9a cambia.
//
// Lecturas de la especificación:
// - "Todas las rutas de 9a" son las cinco de arriba. Las guardas se leen de los metadatos de Nest de cada ruta
//   (`REQUIERE_MODULO` = `REPORTES`, `REQUIERE_SUCURSAL`, `ALCANCE_DE_REPORTES` = `SUCURSAL`), puestos en el método o en la
//   clase, y `PUBLICA` ausente.
// - Rango de 93 días: inclusive (2026-09-02 a 2026-12-03 son 93 días y 2026-09-01 a 2026-12-03, 94).
// - "Una sucursal en la que no es Administrador" no se prueba: el Administrador de las empresas de prueba lo es en todas.
// - El cuerpo de un 404 es el mismo (`codigo` y `mensaje`) para una sucursal de B y para una que no existe.
// - Corrección (9a, C1): "sin sucursal activa" exige una persona con más de una sucursal elegible, porque con una sola el
//   ingreso la elige sola (`elegibles.length === 1`) y el 409 sería inalcanzable. Por eso el criterio 3 usa
//   `supervisorMulti` (Supervisor de S1 y S2) y `mozoMulti` (Mozo de S1 y S2) en lugar de `supervisor` y `mozo`, que solo
//   tienen S1. La intención no cambia: 409 para todo rol con alcance y antes del 403 de rol.
// - Corrección (9a, revisión de defectos de prueba): en el criterio 4, la lista de turnos del Supervisor ya no se compara
//   con `[ej.t1]`. La prueba del X del Cajero (criterio 2) abre antes otro turno en S1 el mismo día D (`cajero2`, `caja2`)
//   y, según el criterio 21, la lista trae todos los turnos de S1 abiertos en el rango; la aserción dependía del orden de
//   las pruebas. Ahora exige que T1 esté, que T2 (S2) no esté y que todo turno listado sea de S1, que es lo que verifica
//   el criterio 4.
import { randomUUID } from 'node:crypto';
import { ModulesContainer } from '@nestjs/core';
import { reporteVentasSchema } from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ALCANCE_DE_REPORTES,
  PUBLICA,
  REQUIERE_MODULO,
  REQUIERE_SUCURSAL,
} from '../../src/modulos/seguridad';
import { rutasDeNest } from '../utilidades';
import {
  aleatorio,
  api,
  cerrarAdmin,
  DIA,
  DIA_D,
  ejemplo,
  exigirEstado,
  huella,
  leer,
  Mundo,
  pedir,
  RUTA_EXPORTACION,
  RUTAS_9A,
  RUTAS_NEST_9B,
  TODAS_LAS_RUTAS_9A,
  type Consulta,
  type Ejemplo,
  type Res,
  type Sucursal,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

const SIN_REPORTES = ['SALON', 'COCINA', 'CAJA', 'FACTURACION', 'PEDIDOS_WEB', 'INVENTARIO'];

let m: Mundo;
let ej: Ejemplo;

beforeAll(async () => {
  m = await Mundo.crear();
  ej = await ejemplo(m);
  // S4 sin el módulo REPORTES en su plan; un Mozo de S4; y una persona Cajero en S1 y Supervisor en S2.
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
  // Personas con más de una sucursal elegible: el ingreso no elige la activa y la sesión queda sin sucursal (criterio 3).
  m.registrar(
    'A',
    'supervisorMulti',
    await m.personaNueva('A', [
      { sucursal: 'S1', rol: 'SUPERVISOR' },
      { sucursal: 'S2', rol: 'SUPERVISOR' },
    ]),
  );
  m.registrar(
    'A',
    'mozoMulti',
    await m.personaNueva('A', [
      { sucursal: 'S1', rol: 'MOZO' },
      { sucursal: 'S2', rol: 'MOZO' },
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

async function token(
  quien: string,
  sucursal: Sucursal | null,
  como: Credencial = 'contrasena',
): Promise<string> {
  return como === 'pin' ? m.tokPin('A', quien, sucursal) : m.tok('A', quien, sucursal);
}

const pedirDe = async (
  ruta: string,
  quien: string,
  sucursal: Sucursal | null,
  consulta: Consulta = DIA,
  como: Credencial = 'contrasena',
): Promise<Res> => pedir(m.ctx, await token(quien, sucursal, como), ruta, consulta);

/** Una respuesta de error `{ codigo, mensaje }` con ese estado y ese código y sin detalles de PostgreSQL. */
function esperarRechazo(res: Res, estado: number, codigo: string, contexto: string): void {
  expect({ estado: res.status, codigo: res.body?.codigo }, contexto).toEqual({ estado, codigo });
  expect(typeof res.body.mensaje).toBe('string');
  expect(res.text).not.toMatch(/SQLSTATE|violates|relation "|pg_catalog|at Object\./i);
}

const nombreDe = (ruta: string) => ruta.replace('/reportes/', '');

const sinInstante = (cuerpo: unknown): unknown => ({
  ...(cuerpo as Record<string, unknown>),
  generadoEn: '',
});

// ------------------------------------------------------------------------------------------------
// Criterio 1 · rutas
// ------------------------------------------------------------------------------------------------

describe('criterio 1 · rutas', () => {
  type Ruta = ReturnType<typeof rutasDeNest>[number];
  /** El metadato de la guarda: en el método o, si no está, en la clase (como lo lee el interceptor). */
  const metadato = (clave: string, r: Ruta): unknown => {
    const alMetodo = Reflect.getMetadata(
      clave,
      (r.controlador.prototype as Record<string, object>)[r.manejador]!,
    ) as unknown;
    return alMetodo ?? (Reflect.getMetadata(clave, r.controlador) as unknown);
  };

  it('las diez rutas de 9a y 9b existen, son GET bajo /reportes y llevan la guarda de módulo, de sucursal y de alcance, y ninguna es pública', () => {
    const rutas = rutasDeNest(m.ctx.app).filter((r) => r.ruta.startsWith('/reportes'));
    for (const esperada of [...TODAS_LAS_RUTAS_9A, ...RUTAS_NEST_9B]) {
      expect(
        rutas.some((r) => r.ruta === esperada && r.metodo === 'GET'),
        `GET ${esperada} está registrada`,
      ).toBe(true);
    }
    expect(rutas.length).toBeGreaterThanOrEqual(10);
    for (const r of rutas) {
      const nombre = `${r.metodo} ${r.ruta}`;
      expect(r.metodo, nombre).toBe('GET');
      expect(metadato(REQUIERE_MODULO, r), `${nombre} requiere el módulo`).toBe('REPORTES');
      expect(metadato(REQUIERE_SUCURSAL, r), `${nombre} requiere sucursal activa`).toBe(true);
      expect(metadato(ALCANCE_DE_REPORTES, r), `${nombre} tiene alcance de reportes`).toBeDefined();
      expect(metadato(PUBLICA, r), `${nombre} no es pública`).toBeFalsy();
    }
    // Las de lectura (9a y las cuatro de lectura de 9b) son de alcance SUCURSAL (Supervisor o Administrador); la exportación a
    // Excel es de alcance EMPRESA (solo el Administrador).
    for (const esperada of [...TODAS_LAS_RUTAS_9A, ...RUTAS_NEST_9B]) {
      const r = rutas.find((x) => x.ruta === esperada)!;
      expect(metadato(ALCANCE_DE_REPORTES, r), esperada).toBe(
        esperada === RUTA_EXPORTACION ? 'EMPRESA' : 'SUCURSAL',
      );
    }
  });

  it('el módulo de reportes no tiene rutas fuera de /reportes ni métodos distintos de GET', () => {
    const modulos = m.ctx.app.get(ModulesContainer);
    const modulo = [...modulos.values()].find((x) => x.metatype?.name === 'ReportesModule');
    expect(modulo, 'existe ReportesModule').toBeDefined();
    const controladores = new Set(
      [...modulo!.controllers.values()].map((c) => c.metatype as unknown),
    );
    expect(controladores.size).toBeGreaterThan(0);
    const delModulo = rutasDeNest(m.ctx.app).filter((r) => controladores.has(r.controlador));
    expect(delModulo.length).toBeGreaterThanOrEqual(10);
    for (const r of delModulo) {
      expect(r.ruta.startsWith('/reportes'), `${r.metodo} ${r.ruta}`).toBe(true);
      expect(r.metodo).toBe('GET');
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 2 · rechazos por rol
// ------------------------------------------------------------------------------------------------

describe('criterio 2 · rechazos por rol', () => {
  it.each(['mozo', 'cocina', 'cajero'])(
    'el %s recibe 403 PROHIBIDO en las cinco rutas, con contraseña y con PIN',
    async (quien) => {
      for (const como of ['contrasena', 'pin'] as const) {
        for (const ruta of TODAS_LAS_RUTAS_9A) {
          const res = await pedirDe(ruta, quien, 'S1', DIA, como);
          esperarRechazo(res, 403, 'PROHIBIDO', `${quien} (${como}) en ${nombreDe(ruta)}`);
        }
      }
    },
  );

  it('el Supervisor y el Administrador reciben 200 en las cinco rutas (el Supervisor también con PIN)', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      for (const [quien, como] of [
        ['supervisor', 'contrasena'],
        ['carlos', 'pin'],
        ['admin', 'contrasena'],
      ] as const) {
        const res = await pedirDe(ruta, quien, 'S1', DIA, como);
        exigirEstado(res, 200, `${quien} (${como}) en ${nombreDe(ruta)}`);
      }
    }
  });

  it('el X del Cajero no cambia: su turno responde 200 y el de otro cajero, 403', async () => {
    const cajero = await token('cajero', 'S1');
    const propio = await api(m.ctx, cajero, 'get', `/turnos/${ej.t1}/reporte`);
    exigirEstado(propio, 200, 'X del propio turno (006, criterio 29)');
    const otro = await m.abrirTurnoDe('A', 'cajero2', 'S1', 'caja2');
    const ajeno = await api(m.ctx, cajero, 'get', `/turnos/${otro}/reporte`);
    esperarRechazo(ajeno, 403, 'PROHIBIDO', 'X del turno de otro cajero (006, criterio 100)');
  });

  it('el rol que cuenta es el de la sucursal activa: Cajero en S1 recibe 403 y Supervisor en S2, 200', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      esperarRechazo(
        await pedirDe(ruta, 'dual', 'S1'),
        403,
        'PROHIBIDO',
        `Cajero de S1 en ${nombreDe(ruta)}`,
      );
      exigirEstado(await pedirDe(ruta, 'dual', 'S2'), 200, `Supervisor de S2 en ${nombreDe(ruta)}`);
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 3 · sesión, sucursal y módulo
// ------------------------------------------------------------------------------------------------

describe('criterio 3 · sesión, sucursal y módulo', () => {
  it('sin sesión, 401 NO_AUTENTICADO en las cinco rutas', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      esperarRechazo(
        await pedir(m.ctx, undefined, ruta, DIA),
        401,
        'NO_AUTENTICADO',
        `sin sesión en ${nombreDe(ruta)}`,
      );
    }
  });

  it('sin sucursal activa, 409 SUCURSAL_NO_ELEGIDA (también para el Administrador)', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      for (const quien of ['supervisorMulti', 'admin']) {
        esperarRechazo(
          await pedirDe(ruta, quien, null),
          409,
          'SUCURSAL_NO_ELEGIDA',
          `${quien} sin sucursal en ${nombreDe(ruta)}`,
        );
      }
    }
  });

  it('con la sucursal activa sin el módulo REPORTES en su plan, 403 MODULO_NO_INCLUIDO (el Supervisor y el Administrador)', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      for (const quien of ['supervisorS4', 'admin']) {
        esperarRechazo(
          await pedirDe(ruta, quien, 'S4'),
          403,
          'MODULO_NO_INCLUIDO',
          `${quien} con S4 activa en ${nombreDe(ruta)}`,
        );
      }
    }
  });

  it('orden de los rechazos: el de rol va antes que el de módulo, el de módulo antes que el 400 y el 400 antes que el 404', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      // Mozo de S4 (sin REPORTES): primero el rol.
      esperarRechazo(
        await pedirDe(ruta, 'mozoS4', 'S4'),
        403,
        'PROHIBIDO',
        `rol antes que módulo en ${nombreDe(ruta)}`,
      );
      // Supervisor de S4 con un rango inválido: primero el módulo.
      esperarRechazo(
        await pedirDe(ruta, 'supervisorS4', 'S4', { desde: '2026-12-05', hasta: '2026-12-01' }),
        403,
        'MODULO_NO_INCLUIDO',
        `módulo antes que 400 en ${nombreDe(ruta)}`,
      );
      // Administrador de S4 con una sucursal que no existe: primero el módulo.
      esperarRechazo(
        await pedirDe(ruta, 'admin', 'S4', { ...DIA, sucursalId: randomUUID() }),
        403,
        'MODULO_NO_INCLUIDO',
        `módulo antes que 404 en ${nombreDe(ruta)}`,
      );
      // Administrador con una entrada inválida y una sucursal que no existe: primero el 400.
      esperarRechazo(
        await pedirDe(ruta, 'admin', 'S1', {
          desde: '2026-12-05',
          hasta: '2026-12-01',
          sucursalId: randomUUID(),
        }),
        400,
        'DATOS_INVALIDOS',
        `400 antes que 404 en ${nombreDe(ruta)}`,
      );
      // Un Mozo con dos sucursales y sin sucursal activa: primero el 409.
      esperarRechazo(
        await pedirDe(ruta, 'mozoMulti', null),
        409,
        'SUCURSAL_NO_ELEGIDA',
        `409 antes que rol en ${nombreDe(ruta)}`,
      );
    }
  });

  it('ningún rechazo escribe nada: la auditoría, la idempotencia y los turnos quedan como estaban', async () => {
    // Abrir una sesión sí escribe (auditoría de ingresos): se abren antes de contar.
    await token('mozo', 'S1');
    await token('cajero', 'S1', 'pin');
    await token('admin', null);
    await token('admin', 'S1');
    await token('supervisor', 'S1');
    await token('supervisorS4', 'S4');
    const antes = await huella(m.A.id);
    const antesB = await huella(m.B.id);
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      await pedir(m.ctx, undefined, ruta, DIA);
      await pedirDe(ruta, 'mozo', 'S1');
      await pedirDe(ruta, 'cajero', 'S1', DIA, 'pin');
      await pedirDe(ruta, 'admin', null);
      await pedirDe(ruta, 'supervisorS4', 'S4');
      await pedirDe(ruta, 'supervisor', 'S1', { ...DIA, sucursalId: m.A.S2 });
      await pedirDe(ruta, 'admin', 'S1', { ...DIA, sucursalId: randomUUID() });
      await pedirDe(ruta, 'admin', 'S1', { desde: 'nunca' });
    }
    expect(await huella(m.A.id)).toEqual(antes);
    expect(await huella(m.B.id)).toEqual(antesB);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 4 · alcance del Supervisor
// ------------------------------------------------------------------------------------------------

describe('criterio 4 · alcance del Supervisor', () => {
  it('con sucursalId (aunque sea la activa) responde 400 DATOS_INVALIDOS con campos.sucursalId', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      for (const sucursalId of [m.A.S1, m.A.S2, randomUUID()]) {
        const res = await pedirDe(ruta, 'supervisor', 'S1', { ...DIA, sucursalId });
        esperarRechazo(res, 400, 'DATOS_INVALIDOS', `sucursalId en ${nombreDe(ruta)}`);
        const campos = (res.body.campos ?? []) as Array<{ campo: string }>;
        expect(
          campos.some((c) => c.campo === 'sucursalId'),
          `campos de ${nombreDe(ruta)}`,
        ).toBe(true);
      }
    }
  });

  it('con S1 activa ve solo S1: nada de S2 en el resumen, en los turnos ni en el control', async () => {
    const resumen = leer(
      await pedirDe(RUTAS_9A.resumen, 'supervisor', 'S1'),
      reporteVentasSchema,
      'resumen de S1',
    );
    expect(resumen.sucursales.map((s) => s.id)).toEqual([m.A.S1]);
    expect(resumen.sucursalesSinModulo).toEqual([]);
    expect(resumen.ventas.total).toBe('310.14');
    expect(resumen.porSucursal.map((s) => s.sucursalId)).toEqual([m.A.S1]);
    const turnos = await pedirDe(RUTAS_9A.turnos, 'supervisor', 'S1');
    exigirEstado(turnos, 200, 'turnos de S1');
    // La lista trae todos los turnos de S1 abiertos el día D (el de otras pruebas del archivo también, criterio 21): no se
    // exige que sea solo T1, sino que T1 esté, que todos sean de S1 y que ninguno sea de S2 (T2 incluido).
    const deTurnos = turnos.body.turnos as Array<{ id: string; sucursal: { id: string } }>;
    expect(deTurnos.map((t) => t.id)).toContain(ej.t1);
    expect(deTurnos.map((t) => t.id)).not.toContain(ej.t2);
    expect(deTurnos.every((t) => t.sucursal.id === m.A.S1)).toBe(true);
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      const res = await pedirDe(ruta, 'supervisor', 'S1');
      exigirEstado(res, 200, `S1 en ${nombreDe(ruta)}`);
      expect((res.body.sucursales as Array<{ id: string }>).map((s) => s.id)).toEqual([m.A.S1]);
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 5 · alcance del Administrador
// ------------------------------------------------------------------------------------------------

describe('criterio 5 · alcance del Administrador', () => {
  it('sin sucursalId es el consolidado: las sucursales con REPORTES en sucursales y S4 en sucursalesSinModulo, en las cinco rutas', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      const res = await pedirDe(ruta, 'admin', 'S1');
      exigirEstado(res, 200, `consolidado en ${nombreDe(ruta)}`);
      const incluidas = (res.body.sucursales as Array<{ id: string }>).map((s) => s.id).sort();
      expect(incluidas, nombreDe(ruta)).toEqual([m.A.S1, m.A.S2, m.A.S3].sort());
      expect(
        (res.body.sucursalesSinModulo as Array<{ id: string }>).map((s) => s.id),
        nombreDe(ruta),
      ).toEqual([m.A.S4]);
    }
    const resumen = leer(
      await pedirDe(RUTAS_9A.resumen, 'admin', 'S1'),
      reporteVentasSchema,
      'consolidado',
    );
    expect(resumen.ventas.total).toBe('379.34');
  });

  it('con sucursalId de una sucursal suya, el reporte de esa sola, sin cambiar la sucursal activa', async () => {
    const admin = await token('admin', 'S1');
    const antes = await api(m.ctx, admin, 'get', '/sesion');
    exigirEstado(antes, 200, 'GET /sesion');
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      const res = await pedir(m.ctx, admin, ruta, { ...DIA, sucursalId: m.A.S2 });
      exigirEstado(res, 200, `S2 en ${nombreDe(ruta)}`);
      expect((res.body.sucursales as Array<{ id: string }>).map((s) => s.id)).toEqual([m.A.S2]);
      expect(res.body.sucursalesSinModulo ?? []).toEqual([]);
    }
    const resumen = leer(
      await pedir(m.ctx, admin, RUTAS_9A.resumen, { ...DIA, sucursalId: m.A.S2 }),
      reporteVentasSchema,
      'resumen de S2',
    );
    expect(resumen.ventas.total).toBe('69.20');
    const despues = await api(m.ctx, admin, 'get', '/sesion');
    expect(despues.body.sucursal.id).toBe(antes.body.sucursal.id);
    expect(despues.body.sucursal.id).toBe(m.A.S1);
  });

  it('un sucursalId de B o inexistente responde 404 NO_ENCONTRADO con el mismo cuerpo', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      const deB = await pedirDe(ruta, 'admin', 'S1', { ...DIA, sucursalId: m.B.S1 });
      const nueva = await pedirDe(ruta, 'admin', 'S1', { ...DIA, sucursalId: randomUUID() });
      esperarRechazo(deB, 404, 'NO_ENCONTRADO', `sucursal de B en ${nombreDe(ruta)}`);
      esperarRechazo(nueva, 404, 'NO_ENCONTRADO', `sucursal inexistente en ${nombreDe(ruta)}`);
      expect(deB.body, nombreDe(ruta)).toEqual(nueva.body);
      expect(JSON.stringify(deB.body)).not.toContain(m.B.S1);
    }
  });

  it('una sucursal suya sin el módulo REPORTES responde 403 MODULO_NO_INCLUIDO', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      esperarRechazo(
        await pedirDe(ruta, 'admin', 'S1', { ...DIA, sucursalId: m.A.S4! }),
        403,
        'MODULO_NO_INCLUIDO',
        `S4 en ${nombreDe(ruta)}`,
      );
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 6 · rango
// ------------------------------------------------------------------------------------------------

describe('criterio 6 · rango', () => {
  it('sin desde ni hasta, el día operativo actual de la sucursal activa', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      const res = await pedirDe(ruta, 'supervisor', 'S1', {});
      exigirEstado(res, 200, `rango por defecto en ${nombreDe(ruta)}`);
      expect({ desde: res.body.desde, hasta: res.body.hasta }, nombreDe(ruta)).toEqual({
        desde: DIA_D,
        hasta: DIA_D,
      });
    }
  });

  it('una fecha inválida, un rango invertido o de más de 93 días responden 400 DATOS_INVALIDOS con campos', async () => {
    const malos: Consulta[] = [
      { desde: '2026-13-45', hasta: '2026-12-03' },
      { desde: '2026-12-03', hasta: 'ayer' },
      { desde: '03/12/2026', hasta: '04/12/2026' },
      { desde: '2026-12-04', hasta: '2026-12-03' },
      { desde: '2026-09-01', hasta: '2026-12-03' },
      { desde: '2026-02-30', hasta: '2026-03-01' },
    ];
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      for (const consulta of malos) {
        const res = await pedirDe(ruta, 'supervisor', 'S1', consulta);
        esperarRechazo(
          res,
          400,
          'DATOS_INVALIDOS',
          `${JSON.stringify(consulta)} en ${nombreDe(ruta)}`,
        );
        expect(Array.isArray(res.body.campos)).toBe(true);
        expect((res.body.campos as unknown[]).length).toBeGreaterThan(0);
      }
    }
  });

  it('93 días son válidos (inclusive) y devuelven un día por cada uno en el resumen', async () => {
    const res = await pedirDe(RUTAS_9A.resumen, 'supervisor', 'S1', {
      desde: '2026-09-02',
      hasta: '2026-12-03',
    });
    const r = leer(res, reporteVentasSchema, 'rango de 93 días');
    expect(r.porDia).toHaveLength(93);
    expect(r.ventas.total).toBe('310.14');
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      exigirEstado(
        await pedirDe(ruta, 'supervisor', 'S1', { desde: '2026-09-02', hasta: '2026-12-03' }),
        200,
        `93 días en ${nombreDe(ruta)}`,
      );
    }
  });

  it('un rango en el futuro responde 200 con todo en cero', async () => {
    const futuro = { desde: '2027-02-01', hasta: '2027-02-03' };
    const r = leer(
      await pedirDe(RUTAS_9A.resumen, 'supervisor', 'S1', futuro),
      reporteVentasSchema,
      'rango en el futuro',
    );
    expect(r.ventas.total).toBe('0.00');
    expect(r.ventas.cantidad).toBe(0);
    expect(r.porDia.map((d) => d.dia)).toEqual(['2027-02-01', '2027-02-02', '2027-02-03']);
    for (const ruta of TODAS_LAS_RUTAS_9A.filter((x) => x !== RUTAS_9A.resumen)) {
      const res = await pedirDe(ruta, 'supervisor', 'S1', futuro);
      exigirEstado(res, 200, `futuro en ${nombreDe(ruta)}`);
    }
    const turnos = await pedirDe(RUTAS_9A.turnos, 'supervisor', 'S1', futuro);
    expect(turnos.body.turnos).toEqual([]);
    const control = await pedirDe(RUTAS_9A.control, 'supervisor', 'S1', futuro);
    expect(control.body.eventos).toEqual([]);
    expect(control.body.siguiente).toBeNull();
    const productos = await pedirDe(RUTAS_9A.productos, 'supervisor', 'S1', futuro);
    expect(productos.body.filas).toEqual([]);
    expect(productos.body.total).toBe('0.00');
    const mozos = await pedirDe(RUTAS_9A.mozos, 'supervisor', 'S1', futuro);
    expect(mozos.body.filas).toEqual([]);
    expect(mozos.body.total).toBe('0.00');
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 8 · solo lectura
// ------------------------------------------------------------------------------------------------

describe('criterio 8 · solo lectura', () => {
  it('pedir las cinco rutas como Supervisor y como Administrador no escribe auditoría, idempotencia ni turnos', async () => {
    await token('supervisor', 'S1');
    await token('admin', 'S1');
    const antes = await huella(m.A.id);
    const antesB = await huella(m.B.id);
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      for (const quien of ['supervisor', 'admin']) {
        exigirEstado(await pedirDe(ruta, quien, 'S1'), 200, `${quien} en ${nombreDe(ruta)}`);
      }
      exigirEstado(
        await pedirDe(ruta, 'admin', 'S1', { ...DIA, sucursalId: m.A.S2 }),
        200,
        `S2 en ${nombreDe(ruta)}`,
      );
    }
    expect(await huella(m.A.id)).toEqual(antes);
    expect(await huella(m.B.id)).toEqual(antesB);
  });

  it('las respuestas llevan Cache-Control: private, no-store, y no piden Idempotency-Key ni clave de supervisor', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      const res = await pedirDe(ruta, 'supervisor', 'S1');
      exigirEstado(res, 200, `${nombreDe(ruta)} sin Idempotency-Key`);
      const cache = String(res.headers['cache-control'] ?? '');
      expect(cache, nombreDe(ruta)).toMatch(/private/);
      expect(cache, nombreDe(ruta)).toMatch(/no-store/);
    }
  });

  it('un cobro simultáneo a los reportes no espera por ellos: todos los cobros terminan y los reportes responden', async () => {
    const rng = aleatorio(9008);
    const turno = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
    const cuentas = [];
    for (let i = 0; i < 4; i++) {
      cuentas.push(
        await m.cuenta('A', 'S3', await m.tok('A', 'supervisorS3', 'S3'), [['lomo', 1]]),
      );
    }
    const inicio = Date.now();
    const cajero = await m.tok('A', 'cajeroS3', 'S3');
    const lecturas = Array.from({ length: 12 }, (_, i) =>
      pedirDe(TODAS_LAS_RUTAS_9A[i % 5]!, 'admin', 'S1'),
    );
    const cobros = cuentas.map(async (cuenta) => {
      const t0 = Date.now();
      const r = await m.cobrarParte(cuenta, cajero, turno, { pagos: 'EFECTIVO', rng });
      return { r, ms: Date.now() - t0 };
    });
    const [vistas, hechos] = await Promise.all([Promise.all(lecturas), Promise.all(cobros)]);
    for (const v of vistas) expect(v.status).toBe(200);
    for (const h of hechos) expect(h.ms).toBeLessThan(15_000);
    expect(Date.now() - inicio).toBeLessThan(60_000);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 6 · el día operativo por defecto mueve con la hora de corte (mueve el reloj: va al final)
// ------------------------------------------------------------------------------------------------

describe('criterio 6 · día operativo por defecto con la hora de corte', () => {
  it('a las 03:00 del 4 de diciembre (corte 05:00) el rango por defecto es el 3; a las 05:00, el 4', async () => {
    await m.en('2026-12-04T03:00:00-05:00');
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      const res = await pedirDe(ruta, 'supervisor', 'S1', {});
      exigirEstado(res, 200, `03:00 en ${nombreDe(ruta)}`);
      expect({ desde: res.body.desde, hasta: res.body.hasta }, nombreDe(ruta)).toEqual({
        desde: DIA_D,
        hasta: DIA_D,
      });
    }
    await m.en('2026-12-04T05:00:00-05:00');
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      const res = await pedirDe(ruta, 'supervisor', 'S1', {});
      exigirEstado(res, 200, `05:00 en ${nombreDe(ruta)}`);
      expect({ desde: res.body.desde, hasta: res.body.hasta }, nombreDe(ruta)).toEqual({
        desde: '2026-12-04',
        hasta: '2026-12-04',
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 7 · suspensión
// ------------------------------------------------------------------------------------------------

describe('criterio 7 · suspensión', () => {
  it('con una sucursal del alcance suspendida (S2) y con la activa suspendida (S1), todas las rutas responden como antes', async () => {
    const consultas: Array<[string, string, Sucursal, Consulta]> = [];
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      consultas.push([ruta, 'supervisor', 'S1', DIA]);
      consultas.push([ruta, 'admin', 'S1', DIA]);
      consultas.push([ruta, 'admin', 'S1', { ...DIA, sucursalId: m.A.S2 }]);
      consultas.push([ruta, 'supervisorS2', 'S2', DIA]);
    }
    // Las sesiones se abren antes de suspender (la suspensión no las cierra, pero así no se depende de eso).
    for (const [, quien, sucursal] of consultas) await token(quien, sucursal);
    const antes = await Promise.all(
      consultas.map(async ([ruta, quien, sucursal, consulta]) => {
        const res = await pedirDe(ruta, quien, sucursal, consulta);
        exigirEstado(res, 200, `antes de suspender ${nombreDe(ruta)}`);
        return sinInstante(res.body);
      }),
    );
    await m.suspender('A', 'S2');
    await m.suspender('A', 'S1');
    const despues = await Promise.all(
      consultas.map(async ([ruta, quien, sucursal, consulta]) => {
        const res = await pedirDe(ruta, quien, sucursal, consulta);
        exigirEstado(res, 200, `con la sucursal suspendida ${nombreDe(ruta)} (${quien})`);
        return sinInstante(res.body);
      }),
    );
    expect(despues).toEqual(antes);
  });
});
