// spec: 007-inventario (pruebas protegidas)
//
// P4 · Permisos, auditoría y trazabilidad de la entrega 7a (ruta crítica), criterios 45, 48 y 54 a 57:
// - 54: toda ruta de `/inventario…` y `/sucursales/:sucursalId/inventario` registrada en Nest lleva exactamente la acción y el
//   módulo de la tabla de endpoints (las rutas se recorren en Nest, no desde una lista fija: falla si una no está
//   clasificada o tiene otra acción); ninguna ruta de inventario cuelga de `/ordenes`, `/salon`, `/cocina` ni `/carta`;
//   la matriz de `packages/dominio` no cambia;
// - 55: cada rol sin la acción, con sesión de contraseña y de PIN, recibe 403 `PROHIBIDO` sin cambios, sin auditoría y sin
//   eventos; los roles con la acción pasan; el rol es el de la sucursal activa; sin la sucursal activa, 409
//   `SUCURSAL_NO_ELEGIDA`; sin el módulo, 403 `MODULO_NO_INCLUIDO`; sin sesión, 401;
// - 45 y 56: cada ajuste deja exactamente una fila `ajustar_stock` y cada merma una `registrar_merma` (entidad
//   `operacion_stock`, la sucursal, el motivo y las líneas con sus saldos), también el ajuste en el que nada cambia; la
//   configuración deja `configurar_inventario_sucursal`; ninguna en réplicas, rechazos ni cambios nulos; la carga no
//   audita;
// - 57: las tablas nuevas son trazables (con la llave de equipo) y el autor de cada movimiento es quien hizo la operación
//   (con su equipo en una sesión de PIN), quien pidió la anulación aunque haya autorizado un supervisor, y el
//   superadministrador en una sesión de soporte;
// - 48: el kardex y las operaciones no se cambian: `UPDATE` y `DELETE` con el contexto de la empresa se rechazan por permisos.
// Hoy falla: las rutas de inventario no tienen `@Permiso` ni `@RequiereModulo`, responden 500 ("No implementado") y las
// tablas no existen.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { requisitoPermiso, type Accion, type Rol } from '@restaurante/dominio';
import { InventarioModule } from '../../src/modulos/inventario';
import { PERMISO, REQUIERE_MODULO } from '../../src/modulos/seguridad';
import { enTransaccion, errorDe } from '../aislamiento/fabrica';
import { partesDeToken, sesionDeSoporte } from '../acceso/fabrica-equipos';
import {
  crearPersona,
  equipoDe,
  sesionesDe,
  sesionPin,
  type Llamada,
} from '../carta-critica/fabrica-permisos-carta';
import { anularItem, pedirAutorizacion } from '../salon-critica/fabrica-p3';
import { abrirCliente, rutasDeNest } from '../utilidades';
import {
  agotadoDe,
  ajustarCrudo,
  ajustarOk,
  arrancarInventario,
  auditoriaDe,
  asentar,
  cambiarPlan,
  cargarOk,
  clave,
  conEventos,
  crearMundo,
  enviarOk,
  esperarError,
  exigirEstado,
  fijarSaldos,
  huella,
  kardexDe,
  lineas,
  llamar,
  mermarCrudo,
  mermarOk,
  sesionContrasena,
  stockInicial,
  TODOS_LOS_MODULOS,
  ultimoNumero,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 600_000 });

let ctx: AppInventario;
let admin: Client;
let apiCliente: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

interface Sesiones {
  contrasena: string;
  pin: string;
}
let porRol: Record<'MOZO' | 'CAJERO' | 'COCINA_BARRA' | 'SUPERVISOR', Sesiones>;
let tokenEquipoSupervisor: string;
/** Persona con rol Supervisor en S1 y Mozo en S2. */
let mixto: { s1: string; s2: string; sinSucursal: string };
/** Personas de S3 (el plan de S3 se cambia a uno sin INVENTARIO en las pruebas del módulo). */
let deS3: { supervisor: string; mozo: string; admin: string };

beforeAll(async () => {
  admin = await abrirCliente('admin');
  apiCliente = await abrirCliente('api');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
});

/** Arma la empresa, su carta, su stock y las sesiones; las pruebas que la necesitan la piden con `beforeAll(listo)`. */
async function preparar(): Promise<void> {
  mundo = await crearMundo(ctx);
  await stockInicial(A());
  const p = A().personas;
  const sesiones = async (persona: typeof p.mozo) => sesionesDe(ctx, persona, A().S1);
  porRol = {
    MOZO: await sesiones(p.mozo),
    CAJERO: await sesiones(p.cajero),
    COCINA_BARRA: await sesiones(p.cocina),
    SUPERVISOR: await sesiones(p.supervisor),
  };
  const adminToken = mundo.e.A.tokenAdmin;
  const persona = await crearPersona(ctx, adminToken, [
    { sucursalId: A().S1, rol: 'SUPERVISOR' },
    { sucursalId: A().S2, rol: 'MOZO' },
  ]);
  mixto = {
    s1: await sesionContrasena(ctx, persona, A().S1),
    s2: await sesionContrasena(ctx, persona, A().S2),
    sinSucursal: await sesionContrasena(ctx, persona, null),
  };
  const S3 = A().S3!;
  const supervisorS3 = await crearPersona(ctx, adminToken, [{ sucursalId: S3, rol: 'SUPERVISOR' }]);
  const mozoS3 = await crearPersona(ctx, adminToken, [{ sucursalId: S3, rol: 'MOZO' }]);
  deS3 = {
    supervisor: await sesionContrasena(ctx, supervisorS3, S3),
    mozo: await sesionContrasena(ctx, mozoS3, S3),
    admin: await sesionContrasena(ctx, mundo.e.A.base.admin, S3),
  };
  tokenEquipoSupervisor = await equipoDe(ctx, p.supervisor);
}
let preparado: Promise<void> | undefined;
const listo = () => (preparado ??= preparar());

afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
  await apiCliente?.end();
});

// ------------------------------------------------------------------------------------------------
// La tabla de endpoints de `spec.md` (7a)
// ------------------------------------------------------------------------------------------------

interface RutaInventario {
  clave: string;
  accion: Accion;
  modulo: 'INVENTARIO' | null;
  /** La ruta necesita una sucursal activa en la sesión (la de configuración lleva la sucursal en la ruta). */
  conSucursalActiva: boolean;
  /** Estado de una respuesta correcta. */
  exito: 200 | 201;
  construir(m: MundoEmpresa, sucursalId?: string): Llamada;
}

const ik = () => ({ 'Idempotency-Key': randomUUID() });

const RUTAS: RutaInventario[] = [
  {
    clave: 'GET /sucursales/:p/inventario',
    accion: 'ADMINISTRAR',
    modulo: null,
    conSucursalActiva: false,
    exito: 200,
    construir: (m, s = m.S1) => ({ metodo: 'get', ruta: `/sucursales/${s}/inventario` }),
  },
  {
    clave: 'PATCH /sucursales/:p/inventario',
    accion: 'ADMINISTRAR',
    modulo: null,
    conSucursalActiva: false,
    exito: 200,
    construir: (m, s = m.S1) => ({
      metodo: 'patch',
      ruta: `/sucursales/${s}/inventario`,
      cuerpo: { bloquearUnidadesSinStock: false },
    }),
  },
  {
    clave: 'GET /inventario/reglas',
    accion: 'ATENDER_MESA',
    modulo: null,
    conSucursalActiva: true,
    exito: 200,
    construir: () => ({ metodo: 'get', ruta: '/inventario/reglas' }),
  },
  {
    clave: 'GET /inventario/porciones',
    accion: 'GESTIONAR_DISPONIBILIDAD',
    modulo: 'INVENTARIO',
    conSucursalActiva: true,
    exito: 200,
    construir: () => ({ metodo: 'get', ruta: '/inventario/porciones' }),
  },
  {
    clave: 'POST /inventario/cargas',
    accion: 'GESTIONAR_DISPONIBILIDAD',
    modulo: 'INVENTARIO',
    conSucursalActiva: true,
    exito: 201,
    construir: (m) => ({
      metodo: 'post',
      ruta: '/inventario/cargas',
      cuerpo: { id: randomUUID(), lineas: [{ productoId: m.carta.hamburguesa, cantidad: 1 }] },
      cabeceras: ik(),
    }),
  },
  {
    clave: 'POST /inventario/ajustes',
    accion: 'AJUSTAR_STOCK',
    modulo: 'INVENTARIO',
    conSucursalActiva: true,
    exito: 201,
    construir: (m) => ({
      metodo: 'post',
      ruta: '/inventario/ajustes',
      cuerpo: {
        id: randomUUID(),
        motivo: 'Conteo',
        lineas: [{ productoId: m.carta.gaseosa, cantidadContada: 10 }],
      },
      cabeceras: ik(),
    }),
  },
  {
    clave: 'POST /inventario/mermas',
    accion: 'AJUSTAR_STOCK',
    modulo: 'INVENTARIO',
    conSucursalActiva: true,
    exito: 201,
    construir: (m) => ({
      metodo: 'post',
      ruta: '/inventario/mermas',
      cuerpo: {
        id: randomUUID(),
        motivo: 'Vencido',
        lineas: [{ productoId: m.carta.gaseosa, cantidad: 1 }],
      },
      cabeceras: ik(),
    }),
  },
  {
    clave: 'GET /inventario/stock',
    accion: 'AJUSTAR_STOCK',
    modulo: 'INVENTARIO',
    conSucursalActiva: true,
    exito: 200,
    construir: () => ({ metodo: 'get', ruta: '/inventario/stock' }),
  },
  {
    clave: 'GET /inventario/productos/:p/kardex',
    accion: 'AJUSTAR_STOCK',
    modulo: 'INVENTARIO',
    conSucursalActiva: true,
    exito: 200,
    construir: (m) => ({
      metodo: 'get',
      ruta: `/inventario/productos/${m.carta.hamburguesa}/kardex`,
    }),
  },
];

/** Rutas de la entrega 7b: si ya están registradas deben llevar lo de su tabla; en 7a no existen. */
const RUTAS_7B: Record<string, { accion: Accion; modulo: 'INVENTARIO' | null }> = {
  'GET /inventario/proveedores': { accion: 'REGISTRAR_INGRESO_MERCADERIA', modulo: 'INVENTARIO' },
  'POST /inventario/proveedores': { accion: 'REGISTRAR_INGRESO_MERCADERIA', modulo: 'INVENTARIO' },
  'PATCH /inventario/proveedores/:p': {
    accion: 'REGISTRAR_INGRESO_MERCADERIA',
    modulo: 'INVENTARIO',
  },
  'GET /inventario/ingresos': { accion: 'REGISTRAR_INGRESO_MERCADERIA', modulo: 'INVENTARIO' },
  'GET /inventario/ingresos/:p': { accion: 'REGISTRAR_INGRESO_MERCADERIA', modulo: 'INVENTARIO' },
  'POST /inventario/ingresos': { accion: 'REGISTRAR_INGRESO_MERCADERIA', modulo: 'INVENTARIO' },
  'POST /inventario/ingresos/:p/anulacion': { accion: 'AJUSTAR_STOCK', modulo: 'INVENTARIO' },
  'PUT /inventario/productos/:p/minimo': { accion: 'AJUSTAR_STOCK', modulo: 'INVENTARIO' },
  'GET /inventario/alertas': { accion: 'AJUSTAR_STOCK', modulo: 'INVENTARIO' },
};

const SIN_ACCESO: Record<string, Rol[]> = {
  ATENDER_MESA: ['COCINA_BARRA'],
  GESTIONAR_DISPONIBILIDAD: ['MOZO', 'CAJERO'],
  AJUSTAR_STOCK: ['MOZO', 'CAJERO', 'COCINA_BARRA'],
  ADMINISTRAR: ['MOZO', 'CAJERO', 'COCINA_BARRA', 'SUPERVISOR'],
};

const CON_ACCESO: Record<string, ('MOZO' | 'CAJERO' | 'COCINA_BARRA' | 'SUPERVISOR')[]> = {
  ATENDER_MESA: ['MOZO', 'CAJERO', 'SUPERVISOR'],
  GESTIONAR_DISPONIBILIDAD: ['COCINA_BARRA', 'SUPERVISOR'],
  AJUSTAR_STOCK: ['SUPERVISOR'],
  ADMINISTRAR: [],
};

/** `:id`, `:sucursalId`, `:productoId`… valen lo mismo para comparar con la tabla de endpoints. */
const normal = (ruta: string) => ruta.replace(/:[A-Za-z]+/g, ':p');

const esRutaDeInventario = (ruta: string): boolean =>
  ruta === '/inventario' ||
  ruta.startsWith('/inventario/') ||
  /^\/sucursales\/:[A-Za-z]+\/inventario(\/|$)/.test(ruta);

const esRutaAjena = (ruta: string): boolean =>
  ['/ordenes', '/salon', '/cocina', '/carta'].some((p) => ruta === p || ruta.startsWith(`${p}/`));

// ===================================================================================================
// 54 · La matriz y la clasificación de las rutas
// ===================================================================================================

describe('criterio 54 · la matriz de permisos no cambia', () => {
  const ROLES: Rol[] = ['MOZO', 'CAJERO', 'COCINA_BARRA', 'SUPERVISOR', 'ADMINISTRADOR'];
  const fila = (accion: Accion) => ROLES.map((rol) => requisitoPermiso(rol, accion));

  it('las cuatro acciones de inventario (y la de ingresos de 7b) tienen la fila de 002', () => {
    expect(fila('ATENDER_MESA')).toEqual([
      'permitido',
      'permitido',
      'prohibido',
      'permitido',
      'permitido',
    ]);
    expect(fila('GESTIONAR_DISPONIBILIDAD')).toEqual([
      'prohibido',
      'prohibido',
      'permitido',
      'permitido',
      'permitido',
    ]);
    expect(fila('AJUSTAR_STOCK')).toEqual([
      'prohibido',
      'prohibido',
      'prohibido',
      'permitido',
      'permitido',
    ]);
    expect(fila('ADMINISTRAR')).toEqual([
      'prohibido',
      'prohibido',
      'prohibido',
      'prohibido',
      'permitido',
    ]);
    expect(fila('REGISTRAR_INGRESO_MERCADERIA')).toEqual([
      'prohibido',
      'permitido',
      'prohibido',
      'permitido',
      'permitido',
    ]);
  });
});

describe('criterio 54 · toda ruta de inventario está clasificada', () => {
  it('las rutas de /inventario y /sucursales/:id/inventario registradas en Nest son las de la tabla de endpoints y cada una tiene su acción y su módulo', () => {
    const registradas = rutasDeNest(ctx.app).filter((r) => esRutaDeInventario(r.ruta));
    const esperadas = new Map(RUTAS.map((r) => [r.clave, r]));
    const problemas: string[] = [];
    const vistas = new Set<string>();
    for (const r of registradas) {
      const claveDeRuta = `${r.metodo} ${normal(r.ruta)}`;
      if (vistas.has(claveDeRuta)) problemas.push(`${claveDeRuta}: ruta registrada dos veces`);
      vistas.add(claveDeRuta);
      const manejador = r.controlador.prototype[r.manejador] as object;
      const leer = <T>(llave: string): T | undefined =>
        (Reflect.getMetadata(llave, manejador) as T | undefined) ??
        (Reflect.getMetadata(llave, r.controlador) as T | undefined);
      const accion = leer<string>(PERMISO) ?? 'NINGUNA';
      const modulo = leer<string>(REQUIERE_MODULO) ?? null;
      const esperada = esperadas.get(claveDeRuta) ?? RUTAS_7B[claveDeRuta];
      if (esperada === undefined) {
        problemas.push(`${claveDeRuta}: ruta sin clasificar (tiene ${accion})`);
        continue;
      }
      if (accion !== esperada.accion) {
        problemas.push(`${claveDeRuta}: debería ser ${esperada.accion} y es ${accion}`);
      }
      if (modulo !== esperada.modulo) {
        problemas.push(
          `${claveDeRuta}: debería llevar el módulo ${esperada.modulo} y lleva ${modulo}`,
        );
      }
    }
    for (const clave of esperadas.keys()) {
      if (!vistas.has(clave)) problemas.push(`${clave}: falta la ruta`);
    }
    expect(problemas, problemas.join('\n')).toEqual([]);
  });

  it('ninguna ruta de inventario cuelga de /ordenes, /salon, /cocina ni /carta', () => {
    const controladores: unknown[] =
      (Reflect.getMetadata('controllers', InventarioModule) as unknown[] | undefined) ?? [];
    expect(controladores.length).toBeGreaterThan(0);
    const del = new Set(controladores);
    const ajenas = rutasDeNest(ctx.app).filter(
      (r) => del.has(r.controlador) && !esRutaDeInventario(r.ruta),
    );
    expect(ajenas.map((r) => `${r.metodo} ${r.ruta}`)).toEqual([]);
    const colgadas = rutasDeNest(ctx.app).filter(
      (r) => esRutaAjena(r.ruta) && del.has(r.controlador),
    );
    expect(colgadas.map((r) => `${r.metodo} ${r.ruta}`)).toEqual([]);
  });
});

// ===================================================================================================
// 55 · Rechazos por rol, módulo y sucursal
// ===================================================================================================

const llamarRuta = (token: string | undefined, ruta: RutaInventario, m = A()) =>
  llamar(ctx, token, ruta.construir(m));

describe('criterio 55 · sin sesión, 401 en cada ruta', () => {
  beforeAll(listo);
  it.each(RUTAS)('$clave', async (ruta) => {
    const res = await llamar(ctx, undefined, ruta.construir(A()));
    expect(res.status, res.text).toBe(401);
  });
});

describe('criterio 55 · cada rol sin la acción recibe 403 PROHIBIDO, con contraseña y con PIN, sin cambios, sin auditoría y sin eventos', () => {
  beforeAll(listo);
  it.each(RUTAS)('$clave', async (ruta) => {
    const sinAcceso = SIN_ACCESO[ruta.accion] ?? [];
    expect(sinAcceso.length).toBeGreaterThan(0);
    const fallos: string[] = [];
    for (const rol of sinAcceso) {
      const sesiones = porRol[rol as keyof typeof porRol];
      for (const [tipo, token] of [
        ['contraseña', sesiones.contrasena],
        ['PIN', sesiones.pin],
      ] as const) {
        const antes = await huella(admin, A().empresaId);
        const { resultado: res, eventos } = await conEventos(ctx, () => llamarRuta(token, ruta));
        const despues = await huella(admin, A().empresaId);
        if (res.status !== 403 || res.body.codigo !== 'PROHIBIDO') {
          fallos.push(`${rol} (${tipo}): ${res.status} ${res.body?.codigo}`);
        }
        if (JSON.stringify(despues) !== JSON.stringify(antes))
          fallos.push(`${rol} (${tipo}): cambió filas`);
        if (eventos.length > 0)
          fallos.push(`${rol} (${tipo}): publicó ${eventos.length} evento(s)`);
      }
    }
    expect(fallos, fallos.join('\n')).toEqual([]);
  });
});

describe('criterio 55 · los roles con la acción pasan (con contraseña y con PIN)', () => {
  beforeAll(listo);
  it.each(RUTAS)('$clave', async (ruta) => {
    const fallos: string[] = [];
    for (const rol of CON_ACCESO[ruta.accion] ?? []) {
      const sesiones = porRol[rol];
      for (const [tipo, token] of [
        ['contraseña', sesiones.contrasena],
        ['PIN', sesiones.pin],
      ] as const) {
        const res = await llamarRuta(token, ruta);
        if (res.status !== ruta.exito) fallos.push(`${rol} (${tipo}): ${res.status} ${res.text}`);
      }
    }
    // El Administrador (con la sucursal activa o sin ella) siempre pasa.
    const res = await llamarRuta(A().t.adminS1, ruta);
    if (res.status !== ruta.exito) fallos.push(`ADMINISTRADOR: ${res.status} ${res.text}`);
    expect(fallos, fallos.join('\n')).toEqual([]);
  });
});

describe('criterio 55 · el rol es el de la sucursal activa', () => {
  beforeAll(listo);
  it('una persona Supervisor en S1 y Mozo en S2: con S1 activa ajusta; con S2 activa recibe 403 PROHIBIDO sin cambios', async () => {
    const ajustar = RUTAS.find((r) => r.clave === 'POST /inventario/ajustes')!;
    const ok = await llamar(ctx, mixto.s1, ajustar.construir(A()));
    exigirEstado(ok, 201, 'Supervisor en S1');
    const antes = await huella(admin, A().empresaId);
    const { resultado: res, eventos } = await conEventos(ctx, () =>
      llamar(ctx, mixto.s2, ajustar.construir(A())),
    );
    esperarError(res, 403, 'PROHIBIDO');
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect(eventos).toEqual([]);
    // Y la regla del comandero sí la ve como Mozo (ATENDER_MESA) en S2.
    const reglas = await llamar(ctx, mixto.s2, { metodo: 'get', ruta: '/inventario/reglas' });
    exigirEstado(reglas, 200, 'GET /inventario/reglas como Mozo de S2');
    expect(reglas.body.sucursalId).toBe(A().S2);
  });
});

describe('criterio 55 · sin sucursal activa, 409 SUCURSAL_NO_ELEGIDA (antes que la forma del cuerpo)', () => {
  beforeAll(listo);
  it.each(RUTAS.filter((r) => r.conSucursalActiva))('$clave', async (ruta) => {
    const antes = await huella(admin, A().empresaId);
    const res = await llamar(ctx, mixto.sinSucursal, ruta.construir(A()));
    esperarError(res, 409, 'SUCURSAL_NO_ELEGIDA');
    expect(await huella(admin, A().empresaId)).toEqual(antes);
  });

  it('con un cuerpo inválido y sin la clave de idempotencia, igual 409 antes que 400', async () => {
    const res = await llamar(ctx, mixto.sinSucursal, {
      metodo: 'post',
      ruta: '/inventario/ajustes',
      cuerpo: { nada: true },
    });
    esperarError(res, 409, 'SUCURSAL_NO_ELEGIDA');
  });
});

describe('criterio 55 · orden de los rechazos de una escritura', () => {
  beforeAll(listo);
  it('el 403 de rol va antes que el 400 de forma: un Mozo con cuerpo inválido y sin clave recibe 403', async () => {
    const res = await llamar(ctx, porRol.MOZO.contrasena, {
      metodo: 'post',
      ruta: '/inventario/ajustes',
      cuerpo: { nada: true },
    });
    esperarError(res, 403, 'PROHIBIDO');
  });

  it('con el rol correcto, la falta de Idempotency-Key y un cuerpo inválido son 400 DATOS_INVALIDOS', async () => {
    const sinClave = await llamar(ctx, porRol.SUPERVISOR.contrasena, {
      metodo: 'post',
      ruta: '/inventario/ajustes',
      cuerpo: {
        id: randomUUID(),
        motivo: 'Conteo',
        lineas: [{ productoId: c().gaseosa, cantidadContada: 10 }],
      },
    });
    esperarError(sinClave, 400, 'DATOS_INVALIDOS');
    const invalido = await llamar(ctx, porRol.SUPERVISOR.contrasena, {
      metodo: 'post',
      ruta: '/inventario/ajustes',
      cuerpo: { id: randomUUID(), motivo: 'Conteo', lineas: [] },
      cabeceras: clave(),
    });
    esperarError(invalido, 400, 'DATOS_INVALIDOS');
  });
});

describe('criterio 55 · sin el módulo INVENTARIO en el plan, 403 MODULO_NO_INCLUIDO (después del 403 de rol)', () => {
  beforeAll(listo);
  let cambiado = false;
  async function sinModulo(): Promise<void> {
    if (cambiado) return;
    await cambiarPlan(
      mundo,
      'A',
      A().S3!,
      TODOS_LOS_MODULOS.filter((x) => x !== 'INVENTARIO'),
    );
    cambiado = true;
  }

  it.each(RUTAS.filter((r) => r.modulo === 'INVENTARIO'))(
    '$clave con el Supervisor de S3',
    async (ruta) => {
      await sinModulo();
      const antes = await huella(admin, A().empresaId);
      const res = await llamar(ctx, deS3.supervisor, ruta.construir(A()));
      esperarError(res, 403, 'MODULO_NO_INCLUIDO');
      expect(await huella(admin, A().empresaId)).toEqual(antes);
    },
  );

  it('un Mozo de S3 sin el módulo recibe 403 PROHIBIDO (el rol antes que el módulo)', async () => {
    await sinModulo();
    const ajustar = RUTAS.find((r) => r.clave === 'POST /inventario/ajustes')!;
    esperarError(await llamar(ctx, deS3.mozo, ajustar.construir(A())), 403, 'PROHIBIDO');
  });

  it('GET /inventario/reglas y las reglas de la sucursal no piden el módulo: responden con control inactivo', async () => {
    await sinModulo();
    const reglas = await llamar(ctx, deS3.supervisor, {
      metodo: 'get',
      ruta: '/inventario/reglas',
    });
    exigirEstado(reglas, 200, 'GET /inventario/reglas sin el módulo');
    expect(reglas.body).toEqual({
      sucursalId: A().S3,
      controlActivo: false,
      bloquearUnidadesSinStock: false,
    });
    const config = await llamar(ctx, deS3.admin, {
      metodo: 'get',
      ruta: `/sucursales/${A().S3}/inventario`,
    });
    exigirEstado(config, 200, 'GET /sucursales/:id/inventario sin el módulo');
    expect(config.body).toEqual({ sucursalId: A().S3, bloquearUnidadesSinStock: false });
    const cambio = await llamar(ctx, deS3.admin, {
      metodo: 'patch',
      ruta: `/sucursales/${A().S3}/inventario`,
      cuerpo: { bloquearUnidadesSinStock: true },
    });
    exigirEstado(cambio, 200, 'PATCH /sucursales/:id/inventario sin el módulo');
  });
});

// ===================================================================================================
// 45 y 56 · Auditoría
// ===================================================================================================

/**
 * Las filas nuevas de una acción: las que no estaban entre las `antes`. Se reconocen por su id y no por su
 * posición: con el reloj congelado las filas empatan en `ocurrido_en` y su orden no es estable.
 */
async function nuevas(accion: string, antes: Set<string>): Promise<Libre[]> {
  return (await auditoriaDe(admin, A().empresaId, accion)).filter((f) => !antes.has(String(f.id)));
}
/** Los ids de las filas que ya hay de una acción. */
const yaHabia = async (accion: string) =>
  new Set((await auditoriaDe(admin, A().empresaId, accion)).map((f) => String(f.id)));

const ordenarPorProducto = (lineasAuditadas: Libre[]) =>
  [...lineasAuditadas].sort((a, b) => String(a.productoId).localeCompare(String(b.productoId)));

describe('criterios 45 y 56 · el ajuste por conteo deja exactamente una fila ajustar_stock', () => {
  beforeAll(listo);
  it('una fila con la entidad, la sucursal, el actor, el motivo, la hora del reloj y las líneas con sus saldos; ninguna en una réplica', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 10, [c().gaseosa]: 10, [c().incaKola500]: 24 });
    const id = randomUUID();
    const claveDelAjuste = randomUUID();
    const antes = await yaHabia('ajustar_stock');
    const respuesta = await ajustarOk(
      ctx,
      A().t.supervisor,
      [
        { productoId: c().hamburguesa, cantidadContada: 7 },
        { productoId: c().gaseosa, cantidadContada: 10 },
        { productoId: c().incaKola500, cantidadContada: 30 },
      ],
      'Conteo de la noche',
      { id, clave: claveDelAjuste },
    );
    expect(respuesta.tipo).toBe('AJUSTE');
    const filas = await nuevas('ajustar_stock', antes);
    expect(filas).toHaveLength(1);
    const fila = filas[0]!;
    expect(fila).toMatchObject({
      entidad: 'operacion_stock',
      entidad_id: id,
      sucursal_id: A().S1,
      actor_usuario_id: A().personas.supervisor.id,
      actor_superadministrador_id: null,
      origen: 'empresa',
    });
    expect(fila.sesion_id).toBeTruthy();
    expect(new Date(fila.ocurrido_en).toISOString()).toBe(ctx.reloj.ahora().toISOString());
    expect([fila.motivo, fila.detalle.motivo]).toContain('Conteo de la noche');
    expect(ordenarPorProducto(fila.detalle.lineas)).toEqual(
      ordenarPorProducto([
        {
          productoId: c().hamburguesa,
          nombre: 'Hamburguesa clásica',
          saldoAntes: 10,
          saldoDespues: 7,
          cantidad: -3,
        },
        {
          productoId: c().gaseosa,
          nombre: 'Gaseosa 1 L',
          saldoAntes: 10,
          saldoDespues: 10,
          cantidad: 0,
        },
        {
          productoId: c().incaKola500,
          nombre: 'Inca Kola 500 ml',
          saldoAntes: 24,
          saldoDespues: 30,
          cantidad: 6,
        },
      ]),
    );

    // Réplicas: la misma clave, el mismo id con otra clave, y nada nuevo.
    const mismaClave = await ajustarCrudo(
      ctx,
      A().t.supervisor,
      [
        { productoId: c().hamburguesa, cantidadContada: 7 },
        { productoId: c().gaseosa, cantidadContada: 10 },
        { productoId: c().incaKola500, cantidadContada: 30 },
      ],
      'Conteo de la noche',
      { id, clave: claveDelAjuste },
    );
    exigirEstado(mismaClave, 201, 'réplica con la misma clave');
    const otraClave = await ajustarCrudo(
      ctx,
      A().t.supervisor,
      [
        { productoId: c().hamburguesa, cantidadContada: 7 },
        { productoId: c().gaseosa, cantidadContada: 10 },
        { productoId: c().incaKola500, cantidadContada: 30 },
      ],
      'Conteo de la noche',
      { id },
    );
    exigirEstado(otraClave, 201, 'réplica con el mismo id');
    expect(await nuevas('ajustar_stock', antes)).toHaveLength(1);
  });

  it('un ajuste en el que ninguna línea cambia nada igual deja su fila (es un conteo hecho) y ningún movimiento', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 10 });
    const antes = await yaHabia('ajustar_stock');
    const numero = await ultimoNumero(admin, A().S1, c().gaseosa);
    const respuesta = await ajustarOk(ctx, A().t.supervisor, [
      { productoId: c().gaseosa, cantidadContada: 10 },
    ]);
    expect(respuesta.lineas).toEqual([
      expect.objectContaining({
        productoId: c().gaseosa,
        cantidad: 0,
        saldoAntes: 10,
        saldoDespues: 10,
      }),
    ]);
    const filas = await nuevas('ajustar_stock', antes);
    expect(filas).toHaveLength(1);
    expect(filas[0]!.detalle.lineas).toEqual([
      {
        productoId: c().gaseosa,
        nombre: 'Gaseosa 1 L',
        saldoAntes: 10,
        saldoDespues: 10,
        cantidad: 0,
      },
    ]);
    expect(await ultimoNumero(admin, A().S1, c().gaseosa)).toBe(numero);
  });

  it('ninguna fila en un rechazo: producto sin control, producto de otra empresa, cuerpo inválido', async () => {
    const antes = await yaHabia('ajustar_stock');
    const sinControl = await ajustarCrudo(ctx, A().t.supervisor, [
      { productoId: c().lomo, cantidadContada: 3 },
    ]);
    esperarError(sinControl, 422, 'REFERENCIA_INVALIDA');
    const inexistente = await ajustarCrudo(ctx, A().t.supervisor, [
      { productoId: randomUUID(), cantidadContada: 3 },
    ]);
    esperarError(inexistente, 422, 'REFERENCIA_INVALIDA');
    esperarError(
      await llamar(ctx, A().t.supervisor, {
        metodo: 'post',
        ruta: '/inventario/ajustes',
        cuerpo: { id: randomUUID(), motivo: '', lineas: [] },
        cabeceras: clave(),
      }),
      400,
      'DATOS_INVALIDOS',
    );
    expect(await nuevas('ajustar_stock', antes)).toEqual([]);
  });
});

describe('criterios 45 y 56 · la merma deja exactamente una fila registrar_merma', () => {
  beforeAll(listo);
  it('una fila con las líneas, el motivo y el actor; ninguna en una réplica ni en un rechazo por stock', async () => {
    await fijarSaldos(A(), { [c().cervezaPilsen]: 24, [c().chichaMorada]: 10 });
    const id = randomUUID();
    const claveDeLaMerma = randomUUID();
    const antes = await yaHabia('registrar_merma');
    await mermarOk(
      ctx,
      A().t.supervisor,
      [
        { productoId: c().cervezaPilsen, cantidad: 4 },
        { productoId: c().chichaMorada, cantidad: 2 },
      ],
      'Se cayó',
      { id, clave: claveDeLaMerma },
    );
    const filas = await nuevas('registrar_merma', antes);
    expect(filas).toHaveLength(1);
    const fila = filas[0]!;
    expect(fila).toMatchObject({
      entidad: 'operacion_stock',
      entidad_id: id,
      sucursal_id: A().S1,
      actor_usuario_id: A().personas.supervisor.id,
    });
    expect(new Date(fila.ocurrido_en).toISOString()).toBe(ctx.reloj.ahora().toISOString());
    expect([fila.motivo, fila.detalle.motivo]).toContain('Se cayó');
    const lineasAuditadas = ordenarPorProducto(fila.detalle.lineas).map((l) => ({
      ...l,
      cantidad: Math.abs(l.cantidad),
    }));
    expect(lineasAuditadas).toEqual(
      ordenarPorProducto([
        {
          productoId: c().cervezaPilsen,
          nombre: 'Cerveza Pilsen',
          saldoAntes: 24,
          saldoDespues: 20,
          cantidad: 4,
        },
        {
          productoId: c().chichaMorada,
          nombre: 'Chicha morada',
          saldoAntes: 10,
          saldoDespues: 8,
          cantidad: 2,
        },
      ]),
    );
    // Réplicas.
    exigirEstado(
      await mermarCrudo(
        ctx,
        A().t.supervisor,
        [
          { productoId: c().cervezaPilsen, cantidad: 4 },
          { productoId: c().chichaMorada, cantidad: 2 },
        ],
        'Se cayó',
        { id, clave: claveDeLaMerma },
      ),
      201,
      'réplica de la merma',
    );
    expect(await nuevas('registrar_merma', antes)).toHaveLength(1);
    // Un rechazo por stock (no puede dejar el saldo negativo) no audita.
    const rechazo = await mermarCrudo(ctx, A().t.supervisor, [
      { productoId: c().cervezaPilsen, cantidad: 9999 },
    ]);
    esperarError(rechazo, 422, 'STOCK_INSUFICIENTE');
    expect(await nuevas('registrar_merma', antes)).toHaveLength(1);
  });
});

describe('criterio 56 · la carga no audita; la configuración deja configurar_inventario_sucursal', () => {
  beforeAll(listo);
  it('una carga no deja fila de auditoría (queda en el kardex con su autor)', async () => {
    const antes = (
      await admin.query(`SELECT count(*)::int AS n FROM auditoria WHERE empresa_id = $1`, [
        A().empresaId,
      ])
    ).rows[0].n;
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().hamburguesa, cantidad: 1 }]);
    const despues = (
      await admin.query(`SELECT count(*)::int AS n FROM auditoria WHERE empresa_id = $1`, [
        A().empresaId,
      ])
    ).rows[0].n;
    expect(despues).toBe(antes);
  });

  it('cambiar la regla deja una fila con el antes y el después; repetirla sin cambios responde 200 sin fila', async () => {
    const antes = await yaHabia('configurar_inventario_sucursal');
    const cambiar = (valor: boolean, token = A().t.admin) =>
      llamar(ctx, token, {
        metodo: 'patch',
        ruta: `/sucursales/${A().S1}/inventario`,
        cuerpo: { bloquearUnidadesSinStock: valor },
      });
    const actual = await llamar(ctx, A().t.admin, {
      metodo: 'get',
      ruta: `/sucursales/${A().S1}/inventario`,
    });
    const valorActual = actual.body.bloquearUnidadesSinStock as boolean;
    const res = await cambiar(!valorActual);
    exigirEstado(res, 200, 'cambiar la regla');
    expect(res.body).toEqual({ sucursalId: A().S1, bloquearUnidadesSinStock: !valorActual });
    const filas = await nuevas('configurar_inventario_sucursal', antes);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      entidad: 'sucursal',
      entidad_id: A().S1,
      sucursal_id: A().S1,
      actor_usuario_id: mundo.e.A.base.admin.id,
    });
    expect(new Date(filas[0]!.ocurrido_en).toISOString()).toBe(ctx.reloj.ahora().toISOString());
    expect(filas[0]!.detalle.antes).toMatchObject({ bloquearUnidadesSinStock: valorActual });
    expect(filas[0]!.detalle.despues).toMatchObject({ bloquearUnidadesSinStock: !valorActual });
    // Repetirlo sin cambios: 200 y sin fila.
    exigirEstado(await cambiar(!valorActual), 200, 'repetir la regla');
    expect(await nuevas('configurar_inventario_sucursal', antes)).toHaveLength(1);
    // Volver al valor anterior deja la segunda fila.
    exigirEstado(await cambiar(valorActual), 200, 'volver a la regla');
    expect(await nuevas('configurar_inventario_sucursal', antes)).toHaveLength(2);
  });

  it('un cuerpo inválido o una sucursal de otra empresa no dejan fila', async () => {
    const antes = await yaHabia('configurar_inventario_sucursal');
    esperarError(
      await llamar(ctx, A().t.admin, {
        metodo: 'patch',
        ruta: `/sucursales/${A().S1}/inventario`,
        cuerpo: { bloquearUnidadesSinStock: 'sí' },
      }),
      400,
      'DATOS_INVALIDOS',
    );
    const inexistente = await llamar(ctx, A().t.admin, {
      metodo: 'patch',
      ruta: `/sucursales/${randomUUID()}/inventario`,
      cuerpo: { bloquearUnidadesSinStock: true },
    });
    expect(inexistente.status).toBe(404);
    expect(await nuevas('configurar_inventario_sucursal', antes)).toEqual([]);
  });
});

// ===================================================================================================
// 57 · Trazabilidad
// ===================================================================================================

describe('criterio 57 · las tablas nuevas son trazables con la llave de equipo', () => {
  beforeAll(listo);
  it.each(['inventario_sucursal', 'stock_sucursal', 'movimiento_kardex', 'operacion_stock'])(
    '%s tiene las columnas de autor, la llave foránea del equipo y el disparador de trazabilidad',
    async (tabla) => {
      const columnas = await admin.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [tabla],
      );
      const nombres = columnas.rows.map((r) => r.column_name);
      for (const columna of [
        'empresa_id',
        'creado_por_usuario_id',
        'creado_por_equipo_id',
        'creado_por_superadministrador_id',
        'creado_por_sistema',
        'actualizado_por_usuario_id',
        'actualizado_por_equipo_id',
        'actualizado_por_superadministrador_id',
        'actualizado_por_sistema',
      ]) {
        expect(nombres, `${tabla}.${columna}`).toContain(columna);
      }
      const llave = await admin.query<{ n: string }>(
        `SELECT count(*)::text AS n
           FROM pg_constraint k
           JOIN pg_class t ON t.oid = k.conrelid
           JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (k.conkey)
          WHERE k.contype = 'f' AND t.relname = $1 AND a.attname = 'creado_por_equipo_id'`,
        [tabla],
      );
      expect(
        Number(llave.rows[0]!.n),
        `${tabla}: llave foránea de creado_por_equipo_id`,
      ).toBeGreaterThan(0);
      const disparador = await admin.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM pg_trigger g JOIN pg_class t ON t.oid = g.tgrelid
          WHERE t.relname = $1 AND g.tgname = 'trazabilidad' AND NOT g.tgisinternal`,
        [tabla],
      );
      expect(Number(disparador.rows[0]!.n), `${tabla}: disparador trazabilidad`).toBe(1);
    },
  );
});

describe('criterio 57 · el autor de cada movimiento es quien hizo la operación', () => {
  beforeAll(listo);
  it('el Mozo que envía, el Supervisor que ajusta y mierma y Cocina que carga: cada movimiento y cada operación llevan a su autor', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 10, [c().gaseosa]: 12, [c().cervezaPilsen]: 24 });
    const e = await enviarOk(A(), [lineas(A()).combo(['Cerveza', 'Ensalada'], 1)]);
    const venta = (await kardexDe(admin, A().S1, c().hamburguesa)).find(
      (f) => f.origen_id === e.envioId,
    )!;
    expect(venta).toMatchObject({
      tipo: 'VENTA',
      creado_por_usuario_id: A().personas.mozo.id,
      creado_por_superadministrador_id: null,
      creado_por_sistema: null,
    });

    const idCarga = randomUUID();
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().hamburguesa, cantidad: 2 }], {
      id: idCarga,
    });
    const idAjuste = randomUUID();
    await ajustarOk(
      ctx,
      A().t.supervisor,
      [{ productoId: c().gaseosa, cantidadContada: 15 }],
      'Conteo',
      {
        id: idAjuste,
      },
    );
    const idMerma = randomUUID();
    await mermarOk(
      ctx,
      A().t.supervisor,
      [{ productoId: c().cervezaPilsen, cantidad: 1 }],
      'Vencido',
      {
        id: idMerma,
      },
    );
    const esperado: [string, string, string][] = [
      [idCarga, A().personas.cocina.id, c().hamburguesa],
      [idAjuste, A().personas.supervisor.id, c().gaseosa],
      [idMerma, A().personas.supervisor.id, c().cervezaPilsen],
    ];
    for (const [operacionId, usuarioId, productoId] of esperado) {
      const operacion = await admin.query(
        `SELECT creado_por_usuario_id FROM operacion_stock WHERE id = $1 AND empresa_id = $2`,
        [operacionId, A().empresaId],
      );
      expect(operacion.rows).toEqual([{ creado_por_usuario_id: usuarioId }]);
      const movimientos = (await kardexDe(admin, A().S1, productoId)).filter(
        (f) => f.origen_id === operacionId,
      );
      expect(movimientos).toHaveLength(1);
      expect(movimientos[0]).toMatchObject({
        creado_por_usuario_id: usuarioId,
        creado_por_sistema: null,
      });
    }
  });

  it('con una sesión de PIN, el movimiento guarda también el equipo; con contraseña no inventa uno', async () => {
    const sesion = await sesionPin(ctx, A().personas.supervisor, tokenEquipoSupervisor, A().S1);
    const equipoId = partesDeToken(tokenEquipoSupervisor).id;
    const idPin = randomUUID();
    await ajustarOk(ctx, sesion, [{ productoId: c().gaseosa, cantidadContada: 16 }], 'Conteo', {
      id: idPin,
    });
    const porPin = (await kardexDe(admin, A().S1, c().gaseosa)).find((f) => f.origen_id === idPin)!;
    expect(porPin).toMatchObject({
      creado_por_usuario_id: A().personas.supervisor.id,
      creado_por_equipo_id: equipoId,
    });
    const fila = (await auditoriaDe(admin, A().empresaId, 'ajustar_stock')).find(
      (f) => f.entidad_id === idPin,
    )!;
    expect(fila.equipo_id).toBe(equipoId);

    const idPass = randomUUID();
    await ajustarOk(
      ctx,
      A().t.supervisor,
      [{ productoId: c().gaseosa, cantidadContada: 17 }],
      'Conteo',
      {
        id: idPass,
      },
    );
    const porContrasena = (await kardexDe(admin, A().S1, c().gaseosa)).find(
      (f) => f.origen_id === idPass,
    )!;
    expect(porContrasena.creado_por_usuario_id).toBe(A().personas.supervisor.id);
    expect(porContrasena.creado_por_equipo_id).toBeNull();
  });

  it('con clave de supervisor, el autor del movimiento es quien pidió la anulación; el supervisor queda como autorizador en la auditoría', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 10, [c().cervezaPilsen]: 24 });
    const e = await enviarOk(A(), [lineas(A()).combo(['Cerveza', 'Ensalada'], 2)]);
    const mozo = A().t.mozo;
    const { autorizacionId } = await pedirAutorizacion(
      ctx,
      mozo,
      A().personas.supervisor.pin,
      'ANULAR_ITEM_ENVIADO',
    );
    const id = randomUUID();
    const res = await anularItem(
      ctx,
      mozo,
      e.ordenId,
      e.items[0]!.id,
      { id, cantidad: 1, motivo: 'El cliente no lo quiso', destinoStock: 'VUELVE' },
      { autorizacion: autorizacionId },
    );
    exigirEstado(res, 201, 'anulación con clave del supervisor');
    const devolucion = (await kardexDe(admin, A().S1, c().hamburguesa)).find(
      (f) => f.origen_id === id,
    )!;
    expect(devolucion).toMatchObject({
      tipo: 'DEVOLUCION',
      creado_por_usuario_id: A().personas.mozo.id,
    });
    const auditoria = (await auditoriaDe(admin, A().empresaId, 'anular_item')).find(
      (f) => f.entidad_id === e.items[0]!.id || JSON.stringify(f.detalle).includes(id),
    )!;
    expect(auditoria).toMatchObject({
      actor_usuario_id: A().personas.mozo.id,
      autorizado_por_id: A().personas.supervisor.id,
    });
  });

  it('una sesión de soporte queda trazada con el superadministrador, no con una persona de la empresa', async () => {
    const soporte = await sesionDeSoporte(ctx.app, mundo.e.sa.token, A().empresaId, A().S1);
    const idCarga = randomUUID();
    const idAjuste = randomUUID();
    await cargarOk(ctx, soporte, [{ productoId: c().hamburguesa, cantidad: 1 }], { id: idCarga });
    await ajustarOk(ctx, soporte, [{ productoId: c().gaseosa, cantidadContada: 18 }], 'Soporte', {
      id: idAjuste,
    });
    for (const [operacionId, productoId] of [
      [idCarga, c().hamburguesa],
      [idAjuste, c().gaseosa],
    ] as const) {
      const movimiento = (await kardexDe(admin, A().S1, productoId)).find(
        (f) => f.origen_id === operacionId,
      )!;
      expect(movimiento).toMatchObject({
        creado_por_usuario_id: null,
        creado_por_superadministrador_id: mundo.e.sa.id,
        creado_por_sistema: null,
      });
      const operacion = await admin.query(
        `SELECT creado_por_usuario_id, creado_por_superadministrador_id FROM operacion_stock WHERE id = $1`,
        [operacionId],
      );
      expect(operacion.rows).toEqual([
        { creado_por_usuario_id: null, creado_por_superadministrador_id: mundo.e.sa.id },
      ]);
    }
    const fila = (await auditoriaDe(admin, A().empresaId, 'ajustar_stock')).find(
      (f) => f.entidad_id === idAjuste,
    )!;
    expect(fila).toMatchObject({
      actor_usuario_id: null,
      actor_superadministrador_id: mundo.e.sa.id,
    });
  });

  it('el cierre y el barrido son del sistema (sistema:cierre-porciones), sin usuario', async () => {
    // Un producto con cierre pendiente: una carga a las 23:00 y una operación al día siguiente registran el cierre.
    ctx.reloj.fijar('2026-11-10T23:00:00-05:00');
    await A().refrescarSesiones();
    const nombre = `Postre ${randomUUID().slice(0, 8)}`;
    const producto = await llamar(ctx, A().t.admin, {
      metodo: 'post',
      ruta: '/carta/productos',
      cuerpo: {
        tipo: 'SIMPLE',
        nombre,
        familiaId: c().familiaId,
        precio: '6.00',
        estacionId: c().cocinaId,
        tipoControlStock: 'PORCIONES',
      },
    });
    exigirEstado(producto, 201, 'crear el producto por porciones');
    const productoId = producto.body.id as string;
    await cargarOk(ctx, A().t.cocina, [{ productoId, cantidad: 4 }]);
    ctx.reloj.fijar('2026-11-11T05:30:00-05:00');
    await A().refrescarSesiones();
    await cargarOk(ctx, A().t.cocina, [{ productoId, cantidad: 2 }]);
    const filas = await kardexDe(admin, A().S1, productoId);
    expect(filas.map((f) => [f.tipo, f.cantidad, f.origen])).toEqual([
      ['CARGA', 4, 'CARGA'],
      ['MERMA', -4, 'CIERRE_DIA'],
      ['CARGA', 2, 'CARGA'],
    ]);
    expect(filas[1]).toMatchObject({
      creado_por_usuario_id: null,
      creado_por_superadministrador_id: null,
      creado_por_sistema: 'sistema:cierre-porciones',
    });
    expect(filas[2]!.creado_por_usuario_id).toBe(A().personas.cocina.id);
    await asentar();
    expect(await agotadoDe(admin, A().S1, productoId)).toBeNull();
  });
});

// ===================================================================================================
// 48 · El kardex no se cambia
// ===================================================================================================

describe('criterio 48 · movimiento_kardex y operacion_stock no se actualizan ni se borran', () => {
  beforeAll(listo);
  const comoApi = <T>(empresaId: string, fn: () => Promise<T>) =>
    enTransaccion(apiCliente, empresaId, fn);

  async function exigirSinPermiso(promesa: Promise<unknown>): Promise<void> {
    const error = await errorDe(promesa);
    expect(error.code, error.message).toBe('42501');
    expect(error.message).toMatch(/permission denied/);
  }

  it.each(['movimiento_kardex', 'operacion_stock'])(
    '%s: UPDATE y DELETE con el contexto de la empresa se rechazan por falta de privilegio y no cambian nada',
    async (tabla) => {
      const foto = async () =>
        (
          await admin.query(
            `SELECT to_jsonb(t) AS fila FROM ${tabla} t WHERE empresa_id = $1 ORDER BY to_jsonb(t)::text`,
            [A().empresaId],
          )
        ).rows.map((f) => f.fila);
      const antes = await foto();
      expect(antes.length).toBeGreaterThan(0);
      await comoApi(A().empresaId, async () => {
        for (const sentencia of [
          `UPDATE ${tabla} SET motivo = 'corregido'`,
          `UPDATE ${tabla} SET empresa_id = empresa_id WHERE sucursal_id = '${A().S1}'`,
          `DELETE FROM ${tabla}`,
          `DELETE FROM ${tabla} WHERE sucursal_id = '${A().S1}'`,
        ]) {
          await apiCliente.query('SAVEPOINT intento');
          await exigirSinPermiso(apiCliente.query(sentencia));
          await apiCliente.query('ROLLBACK TO SAVEPOINT intento');
        }
      });
      expect(await foto()).toEqual(antes);
    },
  );

  it('un error se corrige con un movimiento nuevo (un ajuste), nunca editando uno: el kardex conserva el movimiento anterior', async () => {
    await fijarSaldos(A(), { [c().chichaMorada]: 10 });
    const antes = await kardexDe(admin, A().S1, c().chichaMorada);
    await ajustarOk(
      ctx,
      A().t.supervisor,
      [{ productoId: c().chichaMorada, cantidadContada: 6 }],
      'Error de carga',
    );
    const despues = await kardexDe(admin, A().S1, c().chichaMorada);
    expect(despues.slice(0, antes.length)).toEqual(antes);
    expect(despues.at(-1)).toMatchObject({
      numero: antes.length + 1,
      tipo: 'AJUSTE',
      cantidad: -4,
      saldo: 6,
      motivo: 'Error de carga',
    });
  });
});
