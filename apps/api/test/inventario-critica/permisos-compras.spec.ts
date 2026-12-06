// spec: 007-inventario (pruebas protegidas)
//
// P6 · Permisos, auditoría y trazabilidad de la entrega 7b (ruta crítica), criterios 93 a 95 (y 56, 57, 65, 77, 82 y 86
// en lo que las ancla):
// - 93: las nueve rutas de 7b están registradas y llevan exactamente la acción y el módulo de la tabla de endpoints;
//   cada rol sin la acción (Mozo y Cocina/Barra en `REGISTRAR_INGRESO_MERCADERIA`; Mozo, Cajero y Cocina/Barra en
//   `AJUSTAR_STOCK`), con sesión de contraseña y de PIN, recibe 403 `PROHIBIDO` sin cambios, sin auditoría y sin eventos;
//   los roles con la acción pasan; el rol es el de la sucursal activa; sin sucursal activa, 409 `SUCURSAL_NO_ELEGIDA`;
//   sin el módulo, 403 `MODULO_NO_INCLUIDO` (después del 403 de rol); el 403 de rol va antes que el 400 de forma;
// - 94: `crear_proveedor`, `modificar_proveedor`, `anular_ingreso` y `configurar_stock_minimo` dejan exactamente una fila
//   (con el actor, la sucursal, el equipo, la sesión, la hora del reloj y el antes y el después), ninguna en las réplicas,
//   en los rechazos ni en lo que no cambia nada; registrar un ingreso no deja fila (criterio 77);
// - 95: las tablas nuevas son trazables (con la llave de equipo); cada ingreso, su anulación y sus líneas quedan con
//   quién y desde qué equipo; los movimientos de un ingreso, con quien lo registró; los de su anulación, con quien la
//   hizo; una sesión de soporte queda trazada con el superadministrador.
// La clasificación de las rutas de 7b que ya estén registradas también la recorre `permisos-inventario.spec.ts` (P4);
// aquí además se exige que estén todas.
// Hoy falla: las rutas de 7b no tienen `@Permiso` ni `@RequiereModulo`, responden 500 ("No implementado") y las tablas no
// existen.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Accion } from '@restaurante/dominio';
import { PERMISO, REQUIERE_MODULO } from '../../src/modulos/seguridad';
import { partesDeToken, sesionDeSoporte } from '../acceso/fabrica-equipos';
import {
  crearPersona,
  equipoDe,
  sesionPin,
  sesionesDe,
  type Llamada,
  type RolCarta,
} from '../carta-critica/fabrica-permisos-carta';
import { abrirCliente, rutasDeNest } from '../utilidades';
import {
  arrancarInventario,
  auditoriaDe,
  cambiarPlan,
  conEventos,
  crearMundo,
  esperarError,
  exigirEstado,
  kardexDe,
  llamar,
  sesionContrasena,
  TODOS_LOS_MODULOS,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  anularIngresoCrudo,
  anularIngresoOk,
  cuerpoDeIngreso,
  existeTabla,
  fijarMinimoCrudo,
  huellaCompras,
  ingresarCrudo,
  ingresarOk,
  modificarProveedorCrudo,
  modificarProveedorOk,
  nombreUnico,
  numeroUnico,
  proveedorCrudo,
  proveedorOk,
  rucAleatorio,
  TABLAS_COMPRAS,
  totalAuditoria,
  type LineaDeIngreso,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 600_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

interface Sesiones {
  contrasena: string;
  pin: string;
}
let porRol: Record<RolCarta, Sesiones>;
/** Persona con rol Supervisor en S1 y Mozo en S2, sin sucursal activa. */
let sinSucursal: string;
/** Personas de S3 (el plan de S3 se cambia a uno sin INVENTARIO en las pruebas del módulo). */
let deS3: { supervisor: string; mozo: string };
/** Un proveedor y un ingreso de A, para las rutas con id. */
let proveedorFijo: string;
let ingresoFijo: string;

const gaseosa = (cantidad: number, costoTotal: string): LineaDeIngreso => ({
  productoId: c().gaseosa,
  cantidad,
  costoTotal,
});
const inca = (cantidad: number, costoTotal: string): LineaDeIngreso => ({
  productoId: c().incaKola500,
  cantidad,
  costoTotal,
});

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
});

/** Arma la empresa y las sesiones; las pruebas que la necesitan la piden con `beforeAll(listo)`. */
async function preparar(): Promise<void> {
  mundo = await crearMundo(ctx);
  const p = A().personas;
  const sesiones = async (persona: typeof p.mozo) => sesionesDe(ctx, persona, A().S1);
  porRol = {
    MOZO: await sesiones(p.mozo),
    CAJERO: await sesiones(p.cajero),
    COCINA_BARRA: await sesiones(p.cocina),
    SUPERVISOR: await sesiones(p.supervisor),
  };
  const adminToken = mundo.e.A.tokenAdmin;
  const mixto = await crearPersona(ctx, adminToken, [
    { sucursalId: A().S1, rol: 'SUPERVISOR' },
    { sucursalId: A().S2, rol: 'MOZO' },
  ]);
  sinSucursal = await sesionContrasena(ctx, mixto, null);
  const S3 = A().S3!;
  const supervisorS3 = await crearPersona(ctx, adminToken, [{ sucursalId: S3, rol: 'SUPERVISOR' }]);
  const mozoS3 = await crearPersona(ctx, adminToken, [{ sucursalId: S3, rol: 'MOZO' }]);
  deS3 = {
    supervisor: await sesionContrasena(ctx, supervisorS3, S3),
    mozo: await sesionContrasena(ctx, mozoS3, S3),
  };
  const proveedor = await proveedorOk(ctx, A().t.cajero);
  proveedorFijo = proveedor.id as string;
  ingresoFijo = (await ingresarOk(ctx, A().t.cajero, proveedorFijo, [gaseosa(24, '60.00')]))
    .id as string;
}
let preparado: Promise<void> | undefined;
const listo = () => (preparado ??= preparar());

afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

// ------------------------------------------------------------------------------------------------
// La tabla de endpoints de `spec.md` (7b)
// ------------------------------------------------------------------------------------------------

const ik = () => ({ 'Idempotency-Key': randomUUID() });

interface RutaCompras {
  clave: string;
  accion: Accion;
  modulo: 'INVENTARIO';
  /** Estado de una respuesta correcta. */
  exito: 200 | 201;
  /** Arma la llamada (si la ruta gasta un recurso, como la anulación, antes registra uno nuevo con el Cajero). */
  construir(): Promise<Llamada>;
}

const RUTAS: RutaCompras[] = [
  {
    clave: 'GET /inventario/proveedores',
    accion: 'REGISTRAR_INGRESO_MERCADERIA',
    modulo: 'INVENTARIO',
    exito: 200,
    construir: async () => ({ metodo: 'get', ruta: '/inventario/proveedores' }),
  },
  {
    clave: 'POST /inventario/proveedores',
    accion: 'REGISTRAR_INGRESO_MERCADERIA',
    modulo: 'INVENTARIO',
    exito: 201,
    construir: async () => ({
      metodo: 'post',
      ruta: '/inventario/proveedores',
      cuerpo: { nombre: nombreUnico() },
      cabeceras: ik(),
    }),
  },
  {
    clave: 'PATCH /inventario/proveedores/:p',
    accion: 'REGISTRAR_INGRESO_MERCADERIA',
    modulo: 'INVENTARIO',
    exito: 200,
    construir: async () => ({
      metodo: 'patch',
      ruta: `/inventario/proveedores/${proveedorFijo}`,
      cuerpo: { telefono: '987654321' },
    }),
  },
  {
    clave: 'GET /inventario/ingresos',
    accion: 'REGISTRAR_INGRESO_MERCADERIA',
    modulo: 'INVENTARIO',
    exito: 200,
    construir: async () => ({ metodo: 'get', ruta: '/inventario/ingresos' }),
  },
  {
    clave: 'GET /inventario/ingresos/:p',
    accion: 'REGISTRAR_INGRESO_MERCADERIA',
    modulo: 'INVENTARIO',
    exito: 200,
    construir: async () => ({ metodo: 'get', ruta: `/inventario/ingresos/${ingresoFijo}` }),
  },
  {
    clave: 'POST /inventario/ingresos',
    accion: 'REGISTRAR_INGRESO_MERCADERIA',
    modulo: 'INVENTARIO',
    exito: 201,
    construir: async () => ({
      metodo: 'post',
      ruta: '/inventario/ingresos',
      cuerpo: cuerpoDeIngreso(proveedorFijo, [gaseosa(1, '2.50')], {
        documento: { tipo: 'SIN_DOCUMENTO' },
      }),
      cabeceras: ik(),
    }),
  },
  {
    clave: 'POST /inventario/ingresos/:p/anulacion',
    accion: 'AJUSTAR_STOCK',
    modulo: 'INVENTARIO',
    exito: 200,
    construir: async () => {
      const nuevo = await ingresarOk(ctx, A().t.cajero, proveedorFijo, [gaseosa(1, '2.50')], {
        documento: { tipo: 'SIN_DOCUMENTO' },
      });
      return {
        metodo: 'post',
        ruta: `/inventario/ingresos/${nuevo.id as string}/anulacion`,
        cuerpo: { motivo: 'Prueba de permisos' },
        cabeceras: ik(),
      };
    },
  },
  {
    clave: 'PUT /inventario/productos/:p/minimo',
    accion: 'AJUSTAR_STOCK',
    modulo: 'INVENTARIO',
    exito: 200,
    construir: async () => ({
      metodo: 'put',
      ruta: `/inventario/productos/${c().gaseosa}/minimo`,
      cuerpo: { stockMinimo: 5 },
    }),
  },
  {
    clave: 'GET /inventario/alertas',
    accion: 'AJUSTAR_STOCK',
    modulo: 'INVENTARIO',
    exito: 200,
    construir: async () => ({ metodo: 'get', ruta: '/inventario/alertas' }),
  },
];

const SIN_ACCESO: Record<string, RolCarta[]> = {
  REGISTRAR_INGRESO_MERCADERIA: ['MOZO', 'COCINA_BARRA'],
  AJUSTAR_STOCK: ['MOZO', 'CAJERO', 'COCINA_BARRA'],
};

const CON_ACCESO: Record<string, RolCarta[]> = {
  REGISTRAR_INGRESO_MERCADERIA: ['CAJERO', 'SUPERVISOR'],
  AJUSTAR_STOCK: ['SUPERVISOR'],
};

/** `:id`, `:sucursalId`, `:productoId`… valen lo mismo para comparar con la tabla de endpoints. */
const normal = (ruta: string) => ruta.replace(/:[A-Za-z]+/g, ':p');

const esRutaDeInventario = (ruta: string): boolean =>
  ruta === '/inventario' || ruta.startsWith('/inventario/');

// ===================================================================================================
// 93 · Clasificación
// ===================================================================================================

describe('criterio 93 · las nueve rutas de 7b están registradas y llevan su acción y su módulo', () => {
  it('cada ruta de la tabla de endpoints de 7b existe una sola vez, con exactamente su acción y el módulo INVENTARIO', () => {
    const registradas = rutasDeNest(ctx.app).filter((r) => esRutaDeInventario(r.ruta));
    const problemas: string[] = [];
    const vistas = new Map<string, number>();
    for (const r of registradas) {
      const claveDeRuta = `${r.metodo} ${normal(r.ruta)}`;
      const esperada = RUTAS.find((x) => x.clave === claveDeRuta);
      if (esperada === undefined) continue; // las de 7a las recorre P4
      vistas.set(claveDeRuta, (vistas.get(claveDeRuta) ?? 0) + 1);
      const manejador = r.controlador.prototype[r.manejador] as object;
      const leer = <T>(llave: string): T | undefined =>
        (Reflect.getMetadata(llave, manejador) as T | undefined) ??
        (Reflect.getMetadata(llave, r.controlador) as T | undefined);
      const accion = leer<string>(PERMISO) ?? 'NINGUNA';
      const modulo = leer<string>(REQUIERE_MODULO) ?? null;
      if (accion !== esperada.accion) {
        problemas.push(`${claveDeRuta}: debería ser ${esperada.accion} y es ${accion}`);
      }
      if (modulo !== esperada.modulo) {
        problemas.push(
          `${claveDeRuta}: debería llevar el módulo ${esperada.modulo} y lleva ${modulo}`,
        );
      }
    }
    for (const ruta of RUTAS) {
      const veces = vistas.get(ruta.clave) ?? 0;
      if (veces !== 1) problemas.push(`${ruta.clave}: registrada ${veces} veces`);
    }
    expect(problemas, problemas.join('\n')).toEqual([]);
  });
});

// ===================================================================================================
// 93 · Rechazos por rol, módulo y sucursal
// ===================================================================================================

describe('criterio 93 · cada rol sin la acción recibe 403 PROHIBIDO, con contraseña y con PIN, sin cambios, sin auditoría y sin eventos', () => {
  beforeEach(listo);
  it.each(RUTAS)('$clave', async (ruta) => {
    const sinAcceso = SIN_ACCESO[ruta.accion] ?? [];
    expect(sinAcceso.length).toBeGreaterThan(0);
    const fallos: string[] = [];
    for (const rol of sinAcceso) {
      const sesiones = porRol[rol];
      for (const [tipo, token] of [
        ['contraseña', sesiones.contrasena],
        ['PIN', sesiones.pin],
      ] as const) {
        const llamada = await ruta.construir();
        const antes = await huellaCompras(admin, A().empresaId);
        const { resultado: res, eventos } = await conEventos(ctx, () =>
          llamar(ctx, token, llamada),
        );
        const despues = await huellaCompras(admin, A().empresaId);
        if (res.status !== 403 || res.body.codigo !== 'PROHIBIDO') {
          fallos.push(`${rol} (${tipo}): ${res.status} ${res.body?.codigo}`);
        }
        if (JSON.stringify(despues) !== JSON.stringify(antes)) {
          fallos.push(`${rol} (${tipo}): cambió filas (o dejó auditoría)`);
        }
        if (eventos.length > 0)
          fallos.push(`${rol} (${tipo}): publicó ${eventos.length} evento(s)`);
      }
    }
    expect(fallos, fallos.join('\n')).toEqual([]);
  });
});

describe('criterio 93 · los roles con la acción pasan (con contraseña y con PIN), y el Administrador siempre', () => {
  beforeEach(listo);
  it.each(RUTAS)('$clave', async (ruta) => {
    const fallos: string[] = [];
    for (const rol of CON_ACCESO[ruta.accion] ?? []) {
      const sesiones = porRol[rol];
      for (const [tipo, token] of [
        ['contraseña', sesiones.contrasena],
        ['PIN', sesiones.pin],
      ] as const) {
        const res = await llamar(ctx, token, await ruta.construir());
        if (res.status !== ruta.exito) fallos.push(`${rol} (${tipo}): ${res.status} ${res.text}`);
      }
    }
    const res = await llamar(ctx, A().t.adminS1, await ruta.construir());
    if (res.status !== ruta.exito) fallos.push(`ADMINISTRADOR: ${res.status} ${res.text}`);
    expect(fallos, fallos.join('\n')).toEqual([]);
  });
});

describe('criterio 93 · el rol es el de la sucursal activa', () => {
  beforeEach(listo);
  it('la persona Cajero en S1 y Mozo en S2: con S1 activa registra un ingreso; con S2 activa recibe 403 PROHIBIDO sin cambios', async () => {
    const persona = A().personas.cajero;
    const enS1 = await sesionContrasena(ctx, persona, A().S1);
    const enS2 = await sesionContrasena(ctx, persona, A().S2);
    const ok = await ingresarCrudo(ctx, enS1, proveedorFijo, [gaseosa(1, '2.50')], {
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    exigirEstado(ok, 201, 'Cajero en S1 registra un ingreso');
    const antes = await huellaCompras(admin, A().empresaId);
    const { resultado: res, eventos } = await conEventos(ctx, () =>
      ingresarCrudo(ctx, enS2, proveedorFijo, [gaseosa(1, '2.50')], {
        documento: { tipo: 'SIN_DOCUMENTO' },
      }),
    );
    esperarError(res, 403, 'PROHIBIDO');
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antes);
    expect(eventos).toEqual([]);
  });
});

describe('criterio 93 · sin sucursal activa, 409 SUCURSAL_NO_ELEGIDA en cada ruta de 7b (antes que la forma del cuerpo)', () => {
  beforeEach(listo);
  it.each(RUTAS)('$clave', async (ruta) => {
    const llamada = await ruta.construir();
    const antes = await huellaCompras(admin, A().empresaId);
    const res = await llamar(ctx, sinSucursal, llamada);
    esperarError(res, 409, 'SUCURSAL_NO_ELEGIDA');
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antes);
  });

  it('con un cuerpo inválido y sin la clave de idempotencia, igual 409 antes que 400', async () => {
    const res = await llamar(ctx, sinSucursal, {
      metodo: 'post',
      ruta: '/inventario/ingresos',
      cuerpo: { nada: true },
    });
    esperarError(res, 409, 'SUCURSAL_NO_ELEGIDA');
  });
});

describe('criterio 93 · orden de los rechazos de una escritura de 7b', () => {
  beforeEach(listo);
  it('el 403 de rol va antes que el 400 de forma: un Mozo con cuerpo inválido y sin clave, y un Cajero que anula, reciben 403', async () => {
    const mozo = await llamar(ctx, porRol.MOZO.contrasena, {
      metodo: 'post',
      ruta: '/inventario/ingresos',
      cuerpo: { nada: true },
    });
    esperarError(mozo, 403, 'PROHIBIDO');
    const cajero = await llamar(ctx, porRol.CAJERO.contrasena, {
      metodo: 'post',
      ruta: `/inventario/ingresos/${ingresoFijo}/anulacion`,
      cuerpo: { nada: true },
    });
    esperarError(cajero, 403, 'PROHIBIDO');
  });

  it('con el rol correcto, la falta de Idempotency-Key y un cuerpo inválido son 400 DATOS_INVALIDOS', async () => {
    const sinClave = await llamar(ctx, porRol.CAJERO.contrasena, {
      metodo: 'post',
      ruta: '/inventario/ingresos',
      cuerpo: cuerpoDeIngreso(proveedorFijo, [gaseosa(1, '2.50')], {
        documento: { tipo: 'SIN_DOCUMENTO' },
      }),
    });
    esperarError(sinClave, 400, 'DATOS_INVALIDOS');
    const invalido = await llamar(ctx, porRol.CAJERO.contrasena, {
      metodo: 'post',
      ruta: '/inventario/ingresos',
      cuerpo: { ...cuerpoDeIngreso(proveedorFijo, [gaseosa(1, '2.50')]), lineas: [] },
      cabeceras: ik(),
    });
    esperarError(invalido, 400, 'DATOS_INVALIDOS');
    const sinMotivo = await llamar(ctx, porRol.SUPERVISOR.contrasena, {
      metodo: 'post',
      ruta: `/inventario/ingresos/${ingresoFijo}/anulacion`,
      cuerpo: {},
      cabeceras: ik(),
    });
    esperarError(sinMotivo, 400, 'DATOS_INVALIDOS');
  });
});

describe('criterio 93 · sin el módulo INVENTARIO en el plan, 403 MODULO_NO_INCLUIDO (después del 403 de rol)', () => {
  beforeEach(listo);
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

  it.each(RUTAS)('$clave con el Supervisor de S3', async (ruta) => {
    await sinModulo();
    const llamada = await ruta.construir();
    const antes = await huellaCompras(admin, A().empresaId);
    const res = await llamar(ctx, deS3.supervisor, llamada);
    esperarError(res, 403, 'MODULO_NO_INCLUIDO');
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antes);
  });

  it('un Mozo de S3 sin el módulo recibe 403 PROHIBIDO en las nueve rutas (el rol antes que el módulo)', async () => {
    await sinModulo();
    const fallos: string[] = [];
    for (const ruta of RUTAS) {
      const res = await llamar(ctx, deS3.mozo, await ruta.construir());
      if (res.status !== 403 || res.body.codigo !== 'PROHIBIDO') {
        fallos.push(`${ruta.clave}: ${res.status} ${res.body?.codigo}`);
      }
    }
    expect(fallos, fallos.join('\n')).toEqual([]);
  });
});

// ===================================================================================================
// 94 · Auditoría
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

/** El lado (`antes` o `despues`) del detalle de una fila. */
const lado = (fila: Libre, nombre: 'antes' | 'despues'): Libre | null =>
  ((fila.detalle as Libre | null)?.[nombre] as Libre | null | undefined) ?? null;

/** El valor del mínimo en un lado del detalle: `{ stockMinimo }` o el número directo (la especificación dice "antes y después"). */
const minimoDe = (valor: unknown): number | null => {
  if (typeof valor === 'object' && valor !== null) {
    return ((valor as Libre).stockMinimo as number | null | undefined) ?? null;
  }
  return (valor as number | null | undefined) ?? null;
};

const porProducto = (lineas: Libre[]) =>
  [...lineas].sort((a, b) => String(a.productoId).localeCompare(String(b.productoId)));

/** ¿Alguno de los valores de la línea (menos la cantidad) es ese costo? ("líneas con cantidad y costo", criterio 82). */
const tieneCosto = (linea: Libre, costo: string): boolean =>
  Object.entries(linea).some(([clave, valor]) => clave !== 'cantidad' && String(valor) === costo);

describe('criterios 94 y 65 · crear y modificar un proveedor dejan exactamente una fila', () => {
  beforeEach(listo);

  it('crear_proveedor: una fila con la entidad, el actor, la sesión, la hora del reloj y los datos del proveedor; ninguna en una réplica ni en un rechazo', async () => {
    const antes = await yaHabia('crear_proveedor');
    const claveDelAlta = randomUUID();
    const cuerpo = {
      nombre: nombreUnico('Alta'),
      ruc: rucAleatorio(),
      telefono: '+51 987 654 321',
    };
    const res = await proveedorCrudo(ctx, A().t.cajero, cuerpo, { clave: claveDelAlta });
    exigirEstado(res, 201, 'crear un proveedor');
    const proveedorId = res.body.id as string;
    const filas = await nuevas('crear_proveedor', antes);
    expect(filas).toHaveLength(1);
    const fila = filas[0]!;
    expect(fila).toMatchObject({
      entidad: 'proveedor',
      entidad_id: proveedorId,
      actor_usuario_id: A().personas.cajero.id,
      actor_superadministrador_id: null,
      origen: 'empresa',
    });
    expect(fila.sesion_id).toBeTruthy();
    expect(new Date(fila.ocurrido_en).toISOString()).toBe(ctx.reloj.ahora().toISOString());
    expect(lado(fila, 'despues')).toMatchObject({ ...cuerpo, activo: true });

    // Réplica con la misma Idempotency-Key: misma respuesta y ninguna fila nueva.
    const replica = await proveedorCrudo(ctx, A().t.cajero, cuerpo, { clave: claveDelAlta });
    exigirEstado(replica, 201, 'réplica del alta');
    expect(replica.body.id).toBe(proveedorId);
    expect(await nuevas('crear_proveedor', antes)).toHaveLength(1);

    // Rechazos: nombre repetido (409), RUC con dígito verificador inválido (400) y un rol sin la acción (403).
    const repetido = await proveedorCrudo(ctx, A().t.cajero, {
      nombre: cuerpo.nombre.toUpperCase(),
    });
    esperarError(repetido, 409, 'CONFLICTO');
    esperarError(
      await proveedorCrudo(ctx, A().t.cajero, { nombre: nombreUnico(), ruc: '20123456780' }),
      400,
      'DATOS_INVALIDOS',
    );
    esperarError(
      await proveedorCrudo(ctx, A().t.mozo, { nombre: nombreUnico() }),
      403,
      'PROHIBIDO',
    );
    expect(await nuevas('crear_proveedor', antes)).toHaveLength(1);
  });

  it('modificar_proveedor: una fila con el antes y el después y el equipo de la sesión de PIN; repetir el cambio, un 404 o un 409 no dejan fila', async () => {
    const proveedor = await proveedorOk(ctx, A().t.cajero, { telefono: '555 0100' });
    const id = proveedor.id as string;
    const tokenEquipo = await equipoDe(ctx, A().personas.supervisor);
    const equipoId = partesDeToken(tokenEquipo).id;
    const porPin = await sesionPin(ctx, A().personas.supervisor, tokenEquipo, A().S1);
    const antes = await yaHabia('modificar_proveedor');
    const nombreNuevo = nombreUnico('Renombrado');

    const cambio = await modificarProveedorOk(ctx, porPin, id, {
      nombre: nombreNuevo,
      telefono: '999 888 777',
    });
    expect(cambio).toMatchObject({
      id,
      nombre: nombreNuevo,
      telefono: '999 888 777',
      activo: true,
    });
    const filas = await nuevas('modificar_proveedor', antes);
    expect(filas).toHaveLength(1);
    const fila = filas[0]!;
    expect(fila).toMatchObject({
      entidad: 'proveedor',
      entidad_id: id,
      actor_usuario_id: A().personas.supervisor.id,
      actor_superadministrador_id: null,
      origen: 'empresa',
      equipo_id: equipoId,
    });
    expect(fila.sesion_id).toBeTruthy();
    expect(new Date(fila.ocurrido_en).toISOString()).toBe(ctx.reloj.ahora().toISOString());
    expect(lado(fila, 'antes')).toMatchObject({ nombre: proveedor.nombre, telefono: '555 0100' });
    expect(lado(fila, 'despues')).toMatchObject({ nombre: nombreNuevo, telefono: '999 888 777' });

    // Repetir el mismo cambio: 200 y sin fila nueva.
    exigirEstado(
      await modificarProveedorCrudo(ctx, A().t.supervisor, id, {
        nombre: nombreNuevo,
        telefono: '999 888 777',
      }),
      200,
      'repetir el cambio',
    );
    expect(await nuevas('modificar_proveedor', antes)).toHaveLength(1);

    // Desactivar deja otra fila con el antes y el después; desactivarlo otra vez no.
    await modificarProveedorOk(ctx, A().t.supervisor, id, { activo: false });
    const conBaja = await nuevas('modificar_proveedor', antes);
    expect(conBaja).toHaveLength(2);
    const baja = conBaja.find((f) => lado(f, 'despues')?.activo === false)!;
    expect(baja).toBeDefined();
    expect(lado(baja, 'antes')).toMatchObject({ activo: true });
    exigirEstado(
      await modificarProveedorCrudo(ctx, A().t.supervisor, id, { activo: false }),
      200,
      'desactivar un proveedor ya inactivo',
    );
    expect(await nuevas('modificar_proveedor', antes)).toHaveLength(2);

    // Rechazos: inexistente (404), nombre de otro proveedor (409), sin campos (400) y rol sin la acción (403).
    const otro = await proveedorOk(ctx, A().t.cajero);
    expect(
      (await modificarProveedorCrudo(ctx, A().t.supervisor, randomUUID(), { activo: true })).status,
    ).toBe(404);
    esperarError(
      await modificarProveedorCrudo(ctx, A().t.supervisor, id, { nombre: otro.nombre }),
      409,
      'CONFLICTO',
    );
    esperarError(
      await modificarProveedorCrudo(ctx, A().t.supervisor, id, {}),
      400,
      'DATOS_INVALIDOS',
    );
    esperarError(
      await modificarProveedorCrudo(ctx, A().t.mozo, id, { activo: true }),
      403,
      'PROHIBIDO',
    );
    expect(await nuevas('modificar_proveedor', antes)).toHaveLength(2);
  });
});

describe('criterios 94 y 82 · anular un ingreso deja exactamente una fila anular_ingreso', () => {
  beforeEach(listo);
  it('una fila con la entidad, la sucursal, el actor, el equipo, el motivo y las líneas con cantidad y costo; ninguna en una réplica ni en un rechazo', async () => {
    const proveedor = await proveedorOk(ctx, A().t.cajero);
    const ingreso = await ingresarOk(
      ctx,
      A().t.cajero,
      proveedor.id as string,
      [gaseosa(24, '60.00'), inca(12, '30.00')],
      { documento: { tipo: 'FACTURA', numero: numeroUnico() } },
    );
    const ingresoId = ingreso.id as string;
    const tokenEquipo = await equipoDe(ctx, A().personas.supervisor);
    const equipoId = partesDeToken(tokenEquipo).id;
    const porPin = await sesionPin(ctx, A().personas.supervisor, tokenEquipo, A().S1);
    const antes = await yaHabia('anular_ingreso');
    const claveDeLaAnulacion = randomUUID();

    const res = await anularIngresoCrudo(ctx, porPin, ingresoId, 'Factura mal digitada', {
      clave: claveDeLaAnulacion,
    });
    exigirEstado(res, 200, 'anular el ingreso');
    expect(res.body.anulacion).toMatchObject({
      motivo: 'Factura mal digitada',
      anuladoPor: { id: A().personas.supervisor.id },
    });
    const filas = await nuevas('anular_ingreso', antes);
    expect(filas).toHaveLength(1);
    const fila = filas[0]!;
    expect(fila).toMatchObject({
      entidad: 'ingreso_mercaderia',
      entidad_id: ingresoId,
      sucursal_id: A().S1,
      actor_usuario_id: A().personas.supervisor.id,
      actor_superadministrador_id: null,
      origen: 'empresa',
      equipo_id: equipoId,
    });
    expect(fila.sesion_id).toBeTruthy();
    expect(new Date(fila.ocurrido_en).toISOString()).toBe(ctx.reloj.ahora().toISOString());
    expect([fila.motivo, fila.detalle.motivo]).toContain('Factura mal digitada');
    const lineasAuditadas = porProducto(fila.detalle.lineas as Libre[]);
    expect(lineasAuditadas).toHaveLength(2);
    const esperadas = porProducto([
      { productoId: c().gaseosa, cantidad: 24, costo: '60.00' },
      { productoId: c().incaKola500, cantidad: 12, costo: '30.00' },
    ]);
    lineasAuditadas.forEach((linea, i) => {
      expect(linea.productoId).toBe(esperadas[i]!.productoId);
      expect(Math.abs(linea.cantidad as number)).toBe(esperadas[i]!.cantidad);
      expect(tieneCosto(linea, esperadas[i]!.costo as string), JSON.stringify(linea)).toBe(true);
    });

    // Réplica con la misma Idempotency-Key: 200, el mismo cuerpo y ninguna fila nueva.
    const replica = await anularIngresoCrudo(ctx, porPin, ingresoId, 'Factura mal digitada', {
      clave: claveDeLaAnulacion,
    });
    exigirEstado(replica, 200, 'réplica de la anulación');
    expect(replica.body).toEqual(res.body);
    expect(await nuevas('anular_ingreso', antes)).toHaveLength(1);

    // Un ingreso ya anulado (otra clave): 409 sin fila; inexistente: 404; sin motivo: 400; un Cajero: 403.
    esperarError(
      await anularIngresoCrudo(ctx, A().t.supervisor, ingresoId, 'Otra vez'),
      409,
      'CONFLICTO',
    );
    expect((await anularIngresoCrudo(ctx, A().t.supervisor, randomUUID())).status).toBe(404);
    esperarError(
      await llamar(ctx, A().t.supervisor, {
        metodo: 'post',
        ruta: `/inventario/ingresos/${ingresoFijo}/anulacion`,
        cuerpo: { motivo: '' },
        cabeceras: ik(),
      }),
      400,
      'DATOS_INVALIDOS',
    );
    esperarError(await anularIngresoCrudo(ctx, A().t.cajero, ingresoFijo), 403, 'PROHIBIDO');
    expect(await nuevas('anular_ingreso', antes)).toHaveLength(1);
  });
});

describe('criterios 94 y 86 · fijar el stock mínimo deja exactamente una fila configurar_stock_minimo', () => {
  beforeEach(listo);
  it('una fila con la sucursal, el actor y el antes y el después; repetir el mismo valor, un 404, un 422 o un 403 no dejan fila', async () => {
    const antes = await yaHabia('configurar_stock_minimo');
    const fijar = (valor: number | null, token = A().t.supervisor) =>
      fijarMinimoCrudo(ctx, token, c().cervezaPilsen, valor);

    const primero = await fijar(30);
    exigirEstado(primero, 200, 'fijar el mínimo');
    expect(primero.body).toMatchObject({ productoId: c().cervezaPilsen, stockMinimo: 30 });
    const filas = await nuevas('configurar_stock_minimo', antes);
    expect(filas).toHaveLength(1);
    const fila = filas[0]!;
    expect(fila).toMatchObject({
      entidad: 'producto',
      entidad_id: c().cervezaPilsen,
      sucursal_id: A().S1,
      actor_usuario_id: A().personas.supervisor.id,
      actor_superadministrador_id: null,
      origen: 'empresa',
    });
    expect(fila.sesion_id).toBeTruthy();
    expect(new Date(fila.ocurrido_en).toISOString()).toBe(ctx.reloj.ahora().toISOString());
    expect(minimoDe(lado(fila, 'antes'))).toBeNull();
    expect(minimoDe(lado(fila, 'despues'))).toBe(30);

    // Sin cambios: 200 y sin fila.
    exigirEstado(await fijar(30), 200, 'repetir el mismo mínimo');
    expect(await nuevas('configurar_stock_minimo', antes)).toHaveLength(1);

    // Cambiarlo y quitarlo dejan una fila cada uno, con su antes y su después.
    exigirEstado(await fijar(45), 200, 'cambiar el mínimo');
    exigirEstado(await fijar(null), 200, 'quitar el mínimo');
    const todas = await nuevas('configurar_stock_minimo', antes);
    expect(todas).toHaveLength(3);
    const pares = todas
      .map((f) => [minimoDe(lado(f, 'antes')), minimoDe(lado(f, 'despues'))] as const)
      .sort((x, y) => (x[1] ?? 0) - (y[1] ?? 0));
    expect(pares).toEqual([
      [45, null],
      [null, 30],
      [30, 45],
    ]);
    // Quitar un mínimo que ya no hay: 200 y sin fila.
    exigirEstado(await fijar(null), 200, 'quitar un mínimo ausente');
    expect(await nuevas('configurar_stock_minimo', antes)).toHaveLength(3);

    // Rechazos: producto sin control (422), inexistente (404), valor fuera de rango (400) y roles sin la acción (403).
    esperarError(
      await fijarMinimoCrudo(ctx, A().t.supervisor, c().lomo, 5),
      422,
      'REFERENCIA_INVALIDA',
    );
    expect((await fijarMinimoCrudo(ctx, A().t.supervisor, randomUUID(), 5)).status).toBe(404);
    esperarError(await fijar(0), 400, 'DATOS_INVALIDOS');
    esperarError(await fijar(30, A().t.cajero), 403, 'PROHIBIDO');
    esperarError(await fijar(30, A().t.mozo), 403, 'PROHIBIDO');
    expect(await nuevas('configurar_stock_minimo', antes)).toHaveLength(3);
    expect(
      (
        await admin.query(
          `SELECT stock_minimo FROM stock_sucursal WHERE sucursal_id = $1 AND producto_id = $2`,
          [A().S1, c().cervezaPilsen],
        )
      ).rows,
    ).toEqual([{ stock_minimo: null }]);
  });
});

describe('criterio 77 · registrar un ingreso no deja fila de auditoría', () => {
  beforeEach(listo);
  it('ni el registro, ni su réplica, ni un documento repetido, ni un rechazo dejan filas; solo queda en el kardex y en la trazabilidad', async () => {
    const proveedor = await proveedorOk(ctx, A().t.cajero);
    const proveedorId = proveedor.id as string;
    const antes = await totalAuditoria(admin, A().empresaId);
    const huellaAntes = await huellaCompras(admin, A().empresaId);
    const id = randomUUID();
    const claveDelIngreso = randomUUID();
    const documento = { tipo: 'FACTURA', numero: numeroUnico() };
    const opciones = { id, clave: claveDelIngreso, documento };

    const primero = await ingresarCrudo(
      ctx,
      A().t.cajero,
      proveedorId,
      [gaseosa(10, '25.00')],
      opciones,
    );
    exigirEstado(primero, 201, 'registrar el ingreso');
    expect(await totalAuditoria(admin, A().empresaId)).toBe(antes);
    expect(await huellaCompras(admin, A().empresaId)).not.toEqual(huellaAntes);

    // Réplicas: la misma clave y el mismo id con otra clave.
    exigirEstado(
      await ingresarCrudo(ctx, A().t.cajero, proveedorId, [gaseosa(10, '25.00')], opciones),
      201,
      'réplica con la misma clave',
    );
    exigirEstado(
      await ingresarCrudo(ctx, A().t.cajero, proveedorId, [gaseosa(10, '25.00')], {
        id,
        documento,
      }),
      201,
      'réplica con el mismo id',
    );
    // Documento repetido (409), producto por porciones (422) y cuerpo inválido (400).
    esperarError(
      await ingresarCrudo(ctx, A().t.cajero, proveedorId, [gaseosa(1, '2.00')], { documento }),
      409,
      'CONFLICTO',
    );
    esperarError(
      await ingresarCrudo(ctx, A().t.cajero, proveedorId, [
        { productoId: c().hamburguesa, cantidad: 1, costoTotal: '2.00' },
      ]),
      422,
      'REFERENCIA_INVALIDA',
    );
    esperarError(await ingresarCrudo(ctx, A().t.cajero, proveedorId, []), 400, 'DATOS_INVALIDOS');
    expect(await totalAuditoria(admin, A().empresaId)).toBe(antes);
    // Las réplicas y los rechazos no registraron nada más: un solo ingreso con ese id y una sola línea de kardex.
    const guardados = await admin.query(
      `SELECT count(*)::int AS n FROM ingreso_mercaderia WHERE empresa_id = $1 AND id = $2`,
      [A().empresaId, id],
    );
    expect(guardados.rows[0].n).toBe(1);
    const movimientos = (await kardexDe(admin, A().S1, c().gaseosa)).filter(
      (f) => f.origen_id === id,
    );
    expect(movimientos.map((f) => [f.tipo, f.origen, f.cantidad])).toEqual([
      ['INGRESO', 'INGRESO', 10],
    ]);
  });
});

// ===================================================================================================
// 95 · Trazabilidad
// ===================================================================================================

describe('criterio 95 · las tablas nuevas son trazables con la llave de equipo', () => {
  it.each(TABLAS_COMPRAS)(
    '%s tiene las columnas de autor, la llave foránea del equipo y el disparador de trazabilidad',
    async (tabla) => {
      expect(await existeTabla(admin, tabla), `falta la tabla ${tabla}`).toBe(true);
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

describe('criterio 95 · cada ingreso y su anulación quedan con quién y desde qué equipo', () => {
  beforeEach(listo);

  const FILA_INGRESO = `SELECT creado_por_usuario_id, creado_por_equipo_id, creado_por_superadministrador_id,
                               creado_por_sistema, actualizado_por_usuario_id, actualizado_por_equipo_id,
                               anulado_por_usuario_id, anulado_en
                          FROM ingreso_mercaderia WHERE empresa_id = $1 AND id = $2`;
  const LINEAS_DEL_INGRESO = `SELECT creado_por_usuario_id, creado_por_equipo_id, creado_por_superadministrador_id,
                                     creado_por_sistema
                                FROM ingreso_mercaderia_linea WHERE empresa_id = $1 AND ingreso_id = $2`;

  it.each(['contraseña', 'PIN'] as const)(
    'con sesión de %s: el ingreso, sus líneas y sus movimientos son de quien lo registró; la anulación y sus movimientos, de quien la hizo',
    async (modo) => {
      const cajero = A().personas.cajero;
      const supervisor = A().personas.supervisor;
      let tokenCajero = A().t.cajero;
      let tokenSupervisor = A().t.supervisor;
      let equipoCajero: string | null = null;
      let equipoSupervisor: string | null = null;
      if (modo === 'PIN') {
        const eqCajero = await equipoDe(ctx, cajero);
        const eqSupervisor = await equipoDe(ctx, supervisor);
        equipoCajero = partesDeToken(eqCajero).id;
        equipoSupervisor = partesDeToken(eqSupervisor).id;
        tokenCajero = await sesionPin(ctx, cajero, eqCajero, A().S1);
        tokenSupervisor = await sesionPin(ctx, supervisor, eqSupervisor, A().S1);
      }
      const proveedor = await proveedorOk(ctx, tokenCajero);
      const ingreso = await ingresarOk(
        ctx,
        tokenCajero,
        proveedor.id as string,
        [gaseosa(24, '60.00'), inca(12, '30.00')],
        { documento: { tipo: 'FACTURA', numero: numeroUnico() } },
      );
      const ingresoId = ingreso.id as string;
      expect(ingreso.registradoPor).toMatchObject({ id: cajero.id });

      // Registrado: el ingreso, sus dos líneas y sus dos movimientos son del Cajero (y de su equipo, con PIN).
      const registrado = await admin.query(FILA_INGRESO, [A().empresaId, ingresoId]);
      expect(registrado.rows).toEqual([
        {
          creado_por_usuario_id: cajero.id,
          creado_por_equipo_id: equipoCajero,
          creado_por_superadministrador_id: null,
          creado_por_sistema: null,
          actualizado_por_usuario_id: cajero.id,
          actualizado_por_equipo_id: equipoCajero,
          anulado_por_usuario_id: null,
          anulado_en: null,
        },
      ]);
      const lineas = await admin.query(LINEAS_DEL_INGRESO, [A().empresaId, ingresoId]);
      expect(lineas.rows).toEqual([
        {
          creado_por_usuario_id: cajero.id,
          creado_por_equipo_id: equipoCajero,
          creado_por_superadministrador_id: null,
          creado_por_sistema: null,
        },
        {
          creado_por_usuario_id: cajero.id,
          creado_por_equipo_id: equipoCajero,
          creado_por_superadministrador_id: null,
          creado_por_sistema: null,
        },
      ]);
      for (const productoId of [c().gaseosa, c().incaKola500]) {
        const movimientos = (await kardexDe(admin, A().S1, productoId)).filter(
          (f) => f.origen_id === ingresoId,
        );
        expect(movimientos.map((f) => [f.tipo, f.origen])).toEqual([['INGRESO', 'INGRESO']]);
        expect(movimientos[0]).toMatchObject({
          creado_por_usuario_id: cajero.id,
          creado_por_equipo_id: equipoCajero,
          creado_por_superadministrador_id: null,
          creado_por_sistema: null,
        });
      }

      // Anulado por el Supervisor: el ingreso queda con su anulación, y sus movimientos de anulación con él.
      const anulado = await anularIngresoOk(
        ctx,
        tokenSupervisor,
        ingresoId,
        'Se registró por error',
      );
      expect(anulado.registradoPor).toMatchObject({ id: cajero.id });
      expect(anulado.anulacion).toMatchObject({ anuladoPor: { id: supervisor.id } });
      const despues = await admin.query(FILA_INGRESO, [A().empresaId, ingresoId]);
      expect(despues.rows).toHaveLength(1);
      expect(despues.rows[0]).toMatchObject({
        creado_por_usuario_id: cajero.id,
        creado_por_equipo_id: equipoCajero,
        actualizado_por_usuario_id: supervisor.id,
        actualizado_por_equipo_id: equipoSupervisor,
        anulado_por_usuario_id: supervisor.id,
      });
      expect(despues.rows[0].anulado_en).not.toBeNull();
      for (const productoId of [c().gaseosa, c().incaKola500]) {
        const movimientos = (await kardexDe(admin, A().S1, productoId)).filter(
          (f) => f.origen_id === ingresoId,
        );
        expect(movimientos.map((f) => [f.tipo, f.origen])).toEqual([
          ['INGRESO', 'INGRESO'],
          ['ANULACION_INGRESO', 'ANULACION_INGRESO'],
        ]);
        expect(movimientos[0]).toMatchObject({
          creado_por_usuario_id: cajero.id,
          creado_por_equipo_id: equipoCajero,
        });
        expect(movimientos[1]).toMatchObject({
          creado_por_usuario_id: supervisor.id,
          creado_por_equipo_id: equipoSupervisor,
          creado_por_superadministrador_id: null,
          creado_por_sistema: null,
        });
      }

      // El kardex por HTTP muestra el mismo autor en cada movimiento (criterio 47).
      const kardex = await llamar(ctx, A().t.supervisor, {
        metodo: 'get',
        ruta: `/inventario/productos/${c().gaseosa}/kardex`,
      });
      exigirEstado(kardex, 200, 'el kardex de la Gaseosa 1 L');
      const delIngreso = (kardex.body.movimientos as Libre[]).filter(
        (m) => m.origen.id === ingresoId,
      );
      expect(delIngreso.map((m) => [m.tipo, m.autor.tipo, m.autor.id])).toEqual([
        ['ANULACION_INGRESO', 'PERSONA', supervisor.id],
        ['INGRESO', 'PERSONA', cajero.id],
      ]);
    },
  );

  it('el proveedor queda con quien lo creó y con quien lo modificó por última vez', async () => {
    const cajero = A().personas.cajero;
    const supervisor = A().personas.supervisor;
    const proveedor = await proveedorOk(ctx, A().t.cajero);
    await modificarProveedorOk(ctx, A().t.supervisor, proveedor.id as string, { activo: false });
    const fila = await admin.query(
      `SELECT creado_por_usuario_id, creado_por_equipo_id, actualizado_por_usuario_id, actualizado_por_equipo_id
         FROM proveedor WHERE empresa_id = $1 AND id = $2`,
      [A().empresaId, proveedor.id],
    );
    expect(fila.rows).toEqual([
      {
        creado_por_usuario_id: cajero.id,
        creado_por_equipo_id: null,
        actualizado_por_usuario_id: supervisor.id,
        actualizado_por_equipo_id: null,
      },
    ]);
  });

  it('una sesión de soporte queda trazada con el superadministrador, no con una persona de la empresa', async () => {
    const soporte = await sesionDeSoporte(ctx.app, mundo.e.sa.token, A().empresaId, A().S1);
    const sa = mundo.e.sa.id;
    const proveedor = await proveedorOk(ctx, soporte);
    const ingreso = await ingresarOk(ctx, soporte, proveedor.id as string, [gaseosa(5, '12.50')], {
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    const ingresoId = ingreso.id as string;
    await anularIngresoOk(ctx, soporte, ingresoId, 'Soporte corrige un ingreso');

    const delProveedor = await admin.query(
      `SELECT creado_por_usuario_id, creado_por_superadministrador_id FROM proveedor WHERE empresa_id = $1 AND id = $2`,
      [A().empresaId, proveedor.id],
    );
    expect(delProveedor.rows).toEqual([
      { creado_por_usuario_id: null, creado_por_superadministrador_id: sa },
    ]);
    const delIngreso = await admin.query(
      `SELECT creado_por_usuario_id, creado_por_superadministrador_id, actualizado_por_superadministrador_id
         FROM ingreso_mercaderia WHERE empresa_id = $1 AND id = $2`,
      [A().empresaId, ingresoId],
    );
    expect(delIngreso.rows).toEqual([
      {
        creado_por_usuario_id: null,
        creado_por_superadministrador_id: sa,
        actualizado_por_superadministrador_id: sa,
      },
    ]);
    const lineas = await admin.query(
      `SELECT creado_por_usuario_id, creado_por_superadministrador_id FROM ingreso_mercaderia_linea
        WHERE empresa_id = $1 AND ingreso_id = $2`,
      [A().empresaId, ingresoId],
    );
    expect(lineas.rows).toEqual([
      { creado_por_usuario_id: null, creado_por_superadministrador_id: sa },
    ]);
    const movimientos = (await kardexDe(admin, A().S1, c().gaseosa)).filter(
      (f) => f.origen_id === ingresoId,
    );
    expect(movimientos.map((f) => f.tipo)).toEqual(['INGRESO', 'ANULACION_INGRESO']);
    for (const movimiento of movimientos) {
      expect(movimiento).toMatchObject({
        creado_por_usuario_id: null,
        creado_por_superadministrador_id: sa,
        creado_por_sistema: null,
      });
    }
    // La auditoría también lleva al superadministrador.
    const filaProveedor = (await auditoriaDe(admin, A().empresaId, 'crear_proveedor')).find(
      (f) => f.entidad_id === proveedor.id,
    )!;
    expect(filaProveedor).toMatchObject({
      actor_usuario_id: null,
      actor_superadministrador_id: sa,
    });
    const filaAnulacion = (await auditoriaDe(admin, A().empresaId, 'anular_ingreso')).find(
      (f) => f.entidad_id === ingresoId,
    )!;
    expect(filaAnulacion).toMatchObject({
      actor_usuario_id: null,
      actor_superadministrador_id: sa,
    });
  });
});
