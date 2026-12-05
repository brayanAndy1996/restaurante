// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P6 · Permisos, trazabilidad y auditoría (ruta crítica), criterios 76 a 80:
// - 76: toda ruta registrada en Nest de `/pedidos…`, `/clientes`, `/delivery/…`, `/sucursales/:sucursalId/delivery` y de
//   las tres rutas públicas del pedido web está clasificada con su acción y su módulo (`GESTIONAR_PEDIDOS_WEB` +
//   `PEDIDOS_WEB` con sucursal activa; `ADMINISTRAR` sin módulo ni sucursal activa; `@Publica()`), y ninguna ruta nueva
//   cuelga de `/ordenes`, `/cuentas`, `/turnos`, `/cajas`, `/ventas-mostrador`, `/comprobantes`, `/salon`, `/cocina`,
//   `/carta`, `/llamados` ni `/inventario`. La matriz de permisos no cambia;
// - 77: el Mozo y Cocina/Barra reciben 403 `PROHIBIDO` en los pedidos; todos salvo el Administrador, en la configuración
//   y al olvidar un cliente; con contraseña y con PIN; sin cambiar filas, sin auditoría y sin eventos; el rol es el de la
//   sucursal activa; sin sucursal activa 409 `SUCURSAL_NO_ELEGIDA`; sin `PEDIDOS_WEB` en el plan 403 `MODULO_NO_INCLUIDO`;
// - 78: quién confirmó o rechazó (usuario, equipo y sesión), la creación con el actor `carta-web`, el pedido por teléfono
//   con la persona y la sesión de soporte con el superadministrador;
// - 79: filas de auditoría `configurar_delivery_sucursal`, `configurar_mensajes_delivery` y `olvidar_cliente` exactas y
//   ninguna en réplicas, rechazos, ni al crear, confirmar, rechazar, vencer o registrar por teléfono;
// - 80: ninguna ruta pide clave de supervisor.
// Hoy las rutas existen sin `@Permiso`, `@RequiereModulo` ni `@Publica` y lanzan "No implementado": las pruebas fallan
// por la clasificación y con 500 `ERROR_INTERNO` en lugar de 403, 409 o 2xx.
import { ACCIONES, requisitoPermiso, type Rol } from '@restaurante/dominio';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  PERMISO,
  PUBLICA,
  REQUIERE_MODULO,
  REQUIERE_SUCURSAL,
  SOLO_ADMINISTRADOR,
} from '../../src/modulos/seguridad';
import { bearer } from '../acceso/fabrica-plataforma';
import {
  equipoDe,
  sesionContrasena,
  sesionPin,
  type PersonaCarta,
} from '../carta-critica/fabrica-permisos-carta';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { abrirCliente, rutasDeNest } from '../utilidades';
import {
  MINUTO,
  TODOS_LOS_MODULOS,
  arrancarDelivery,
  auditoriaDe,
  bandeja,
  buscarCliente,
  cambiarPlan,
  celularNuevo,
  conEventos,
  configDeEjemplo,
  confirmar,
  confirmarOk,
  crearOk,
  cuerpoT1,
  cuerpoW2,
  detalleOk,
  esperarError,
  exigirEstado,
  filaOrden,
  filaPedidoWeb,
  guardarDelivery,
  huellaDePedidos,
  llamar,
  prepararMundo,
  registrarPorTelefono,
  rechazar,
  renovarSuperadmin,
  s1,
  ventanaNueva,
  type AppInventario,
  type Lugar,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundoPendiente: Promise<MundoDelivery> | undefined;
const mundo = (): Promise<MundoDelivery> => (mundoPendiente ??= prepararMundo(ctx));

beforeAll(async () => {
  ctx = await arrancarDelivery({ poolMax: 5 });
  admin = await abrirCliente('admin');
});

afterAll(async () => {
  await mundoPendiente?.then((w) => w.cierres.cerrarTodo()).catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
});

const L = async (): Promise<Lugar> => s1((await mundo()).A);

// ------------------------------------------------------------------------------------------------
// Las rutas de la sección y su clasificación (tabla de endpoints de `spec.md`)
// ------------------------------------------------------------------------------------------------
type Acceso = 'PEDIDOS' | 'ADMIN' | 'PUBLICA';

interface IdsDeRuta {
  sucursalId: string;
  /** Un pedido web pendiente real de A. */
  pedidoId: string;
  /** Una ficha de cliente real de A. */
  clienteId: string;
  w: MundoDelivery;
}

interface Ruta008 {
  /** `MÉTODO /ruta` con todos los parámetros escritos `:p` (así se comparan con las que registra Nest). */
  clave: string;
  acceso: Acceso;
  construir: (ids: IdsDeRuta) => Parameters<typeof llamar>[2];
}

const conClave = (): Record<string, string> => ({ 'Idempotency-Key': randomUUID() });
const normal = (ruta: string) => ruta.replace(/:[A-Za-z]+/g, ':p');

const RUTAS: Ruta008[] = [
  // Pedidos: GESTIONAR_PEDIDOS_WEB y PEDIDOS_WEB.
  {
    clave: 'GET /pedidos',
    acceso: 'PEDIDOS',
    construir: () => ({ metodo: 'get', ruta: '/pedidos' }),
  },
  {
    clave: 'GET /pedidos/:p',
    acceso: 'PEDIDOS',
    construir: (ids) => ({ metodo: 'get', ruta: `/pedidos/${ids.pedidoId}` }),
  },
  {
    clave: 'POST /pedidos',
    acceso: 'PEDIDOS',
    construir: (ids) => ({
      metodo: 'post',
      ruta: '/pedidos',
      cuerpo: cuerpoT1(ids.w.A),
      cabeceras: conClave(),
    }),
  },
  {
    clave: 'POST /pedidos/:p/confirmacion',
    acceso: 'PEDIDOS',
    construir: (ids) => ({
      metodo: 'post',
      ruta: `/pedidos/${ids.pedidoId}/confirmacion`,
      cuerpo: { lineas: [{ posicion: 0, cantidad: 1 }] },
      cabeceras: conClave(),
    }),
  },
  {
    clave: 'POST /pedidos/:p/rechazo',
    acceso: 'PEDIDOS',
    construir: (ids) => ({
      metodo: 'post',
      ruta: `/pedidos/${ids.pedidoId}/rechazo`,
      cuerpo: { motivo: 'Pedido falso' },
      cabeceras: conClave(),
    }),
  },
  {
    clave: 'POST /pedidos/:p/costo-envio',
    acceso: 'PEDIDOS',
    construir: (ids) => ({
      metodo: 'post',
      ruta: `/pedidos/${ids.pedidoId}/costo-envio`,
      cuerpo: { costoEnvio: '4.00' },
      cabeceras: conClave(),
    }),
  },
  {
    clave: 'POST /pedidos/:p/ticket',
    acceso: 'PEDIDOS',
    construir: (ids) => ({
      metodo: 'post',
      ruta: `/pedidos/${ids.pedidoId}/ticket`,
      cabeceras: conClave(),
    }),
  },
  {
    clave: 'GET /pedidos/:p/mensajes',
    acceso: 'PEDIDOS',
    construir: (ids) => ({ metodo: 'get', ruta: `/pedidos/${ids.pedidoId}/mensajes` }),
  },
  {
    clave: 'GET /clientes',
    acceso: 'PEDIDOS',
    construir: () => ({
      metodo: 'get',
      ruta: `/clientes?telefono=${encodeURIComponent('987 654 321')}`,
    }),
  },
  {
    clave: 'GET /delivery/condiciones',
    acceso: 'PEDIDOS',
    construir: () => ({ metodo: 'get', ruta: '/delivery/condiciones' }),
  },
  // Administrador: ADMINISTRAR, sin módulo ni sucursal activa.
  {
    clave: 'GET /sucursales/:p/delivery',
    acceso: 'ADMIN',
    construir: (ids) => ({ metodo: 'get', ruta: `/sucursales/${ids.sucursalId}/delivery` }),
  },
  {
    clave: 'PUT /sucursales/:p/delivery',
    acceso: 'ADMIN',
    construir: (ids) => ({
      metodo: 'put',
      ruta: `/sucursales/${ids.sucursalId}/delivery`,
      cuerpo: configDeEjemplo(ids.w.A.delivery, { pedidoMinimo: '99.00' }),
    }),
  },
  {
    clave: 'GET /delivery/mensajes',
    acceso: 'ADMIN',
    construir: () => ({ metodo: 'get', ruta: '/delivery/mensajes' }),
  },
  {
    clave: 'PUT /delivery/mensajes',
    acceso: 'ADMIN',
    construir: () => ({
      metodo: 'put',
      ruta: '/delivery/mensajes',
      cuerpo: { plantillas: [{ tipo: 'EN_CAMINO', texto: 'Hola {nombre}, ya vamos.' }] },
    }),
  },
  {
    clave: 'DELETE /clientes/:p',
    acceso: 'ADMIN',
    construir: (ids) => ({ metodo: 'delete', ruta: `/clientes/${ids.clienteId}` }),
  },
  // Públicas.
  {
    clave: 'GET /publico/cartas/:p/:p/condiciones-pedido',
    acceso: 'PUBLICA',
    construir: () => ({ metodo: 'get', ruta: '/x' }),
  },
  {
    clave: 'POST /publico/cartas/:p/:p/pedidos',
    acceso: 'PUBLICA',
    construir: () => ({ metodo: 'post', ruta: '/x' }),
  },
  {
    clave: 'GET /publico/cartas/:p/:p/pedidos/:p',
    acceso: 'PUBLICA',
    construir: () => ({ metodo: 'get', ruta: '/x' }),
  },
];

const PREFIJOS_DE_OTRAS_SECCIONES = [
  '/ordenes',
  '/cuentas',
  '/turnos',
  '/cajas',
  '/ventas-mostrador',
  '/comprobantes',
  '/salon',
  '/cocina',
  '/carta',
  '/llamados',
  '/inventario',
];
/** Los tramos que solo pueden ser de 008: ninguna ruta de otra sección los lleva. */
const TRAMOS_DE_008 = [
  'pedidos',
  'delivery',
  'costo-envio',
  'confirmacion',
  'rechazo',
  'clientes',
  'entrega',
];

const esRutaDe008 = (ruta: string): boolean =>
  ruta === '/pedidos' ||
  ruta.startsWith('/pedidos/') ||
  ruta === '/clientes' ||
  ruta.startsWith('/clientes/') ||
  ruta.startsWith('/delivery/') ||
  /^\/sucursales\/:[A-Za-z]+\/delivery$/.test(ruta) ||
  /^\/publico\/cartas\/:[A-Za-z]+\/:[A-Za-z]+\/(condiciones-pedido|pedidos|pedidos\/:[A-Za-z]+)$/.test(
    ruta,
  );

// ------------------------------------------------------------------------------------------------
// 76 · La matriz y la clasificación de las rutas
// ------------------------------------------------------------------------------------------------
describe('criterio 76 · la matriz de permisos no cambia', () => {
  const ROLES: Rol[] = ['MOZO', 'CAJERO', 'COCINA_BARRA', 'SUPERVISOR', 'ADMINISTRADOR'];
  const fila = (accion: Parameters<typeof requisitoPermiso>[1]) =>
    ROLES.map((rol) => requisitoPermiso(rol, accion));

  it('GESTIONAR_PEDIDOS_WEB: Cajero, Supervisor y Administrador; ADMINISTRAR: solo el Administrador; sin acciones nuevas', () => {
    expect(fila('GESTIONAR_PEDIDOS_WEB')).toEqual([
      'prohibido',
      'permitido',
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
    const nuevas = (ACCIONES as readonly string[]).filter(
      (a) => /DELIVERY|CLIENTE|ENTREGA|PEDIDO/.test(a) && a !== 'GESTIONAR_PEDIDOS_WEB',
    );
    expect(nuevas, 'la matriz no gana acciones en 008').toEqual([]);
  });
});

describe('criterio 76 · toda ruta de pedidos, clientes, delivery y las públicas del pedido web está clasificada', () => {
  it('las rutas registradas en Nest son exactamente las de la tabla de endpoints y cada una tiene su acción y su módulo', async () => {
    await mundo().catch(() => undefined);
    const registradas = rutasDeNest(ctx.app).filter((r) => esRutaDe008(r.ruta));
    const esperadas = new Map<string, Ruta008>(RUTAS.map((r) => [r.clave, r]));
    const problemas: string[] = [];
    const vistas = new Set<string>();
    for (const r of registradas) {
      const clave = `${r.metodo} ${normal(r.ruta)}`;
      if (vistas.has(clave)) problemas.push(`${clave}: ruta registrada dos veces`);
      vistas.add(clave);
      const manejador = r.controlador.prototype[r.manejador] as object;
      const leer = <T>(llave: string): T | undefined =>
        (Reflect.getMetadata(llave, manejador) as T | undefined) ??
        (Reflect.getMetadata(llave, r.controlador) as T | undefined);
      const permiso = leer<string>(PERMISO) ?? 'NINGUNA';
      const modulo = leer<string>(REQUIERE_MODULO) ?? null;
      const esPublica = leer<boolean>(PUBLICA) === true;
      const esperada = esperadas.get(clave);
      if (esperada === undefined) {
        problemas.push(`${clave}: ruta sin clasificar (tiene ${permiso})`);
        continue;
      }
      if (leer<boolean>(SOLO_ADMINISTRADOR) === true) {
        problemas.push(`${clave}: debe usar @Permiso, no @SoloAdministrador`);
      }
      const exigeSucursal = leer<boolean>(REQUIERE_SUCURSAL) ?? false;
      if (esperada.acceso === 'PUBLICA') {
        if (!esPublica) problemas.push(`${clave}: debe ser @Publica()`);
        if (permiso !== 'NINGUNA')
          problemas.push(`${clave}: una ruta pública no lleva @Permiso (${permiso})`);
        if (modulo !== null)
          problemas.push(`${clave}: una ruta pública no exige módulo (${modulo})`);
        continue;
      }
      if (esPublica) problemas.push(`${clave}: no puede ser pública`);
      const accion = esperada.acceso === 'PEDIDOS' ? 'GESTIONAR_PEDIDOS_WEB' : 'ADMINISTRAR';
      const modulos = esperada.acceso === 'PEDIDOS' ? 'PEDIDOS_WEB' : null;
      if (permiso !== accion) problemas.push(`${clave}: debería ser ${accion} y es ${permiso}`);
      if (modulo !== modulos) {
        problemas.push(`${clave}: debería exigir el módulo ${modulos} y exige ${modulo}`);
      }
      if (modulos !== null && !exigeSucursal) {
        problemas.push(`${clave}: falta la sucursal activa (lo implica @RequiereModulo)`);
      }
      if (modulos === null && exigeSucursal) {
        problemas.push(`${clave}: la configuración no exige sucursal activa`);
      }
    }
    for (const clave of esperadas.keys()) {
      if (!vistas.has(clave)) problemas.push(`${clave}: falta la ruta`);
    }
    expect(registradas.length).toBeGreaterThan(0);
    expect(problemas, problemas.join('\n')).toEqual([]);
  });

  it('ninguna ruta nueva cuelga de los prefijos de otras secciones (/ordenes, /cuentas, /turnos, /cajas, /ventas-mostrador, /comprobantes, /salon, /cocina, /carta, /llamados, /inventario)', () => {
    const intrusas = rutasDeNest(ctx.app)
      .filter((r) =>
        PREFIJOS_DE_OTRAS_SECCIONES.some((p) => r.ruta === p || r.ruta.startsWith(`${p}/`)),
      )
      .filter((r) => r.ruta.split('/').some((tramo) => TRAMOS_DE_008.includes(tramo)))
      .map((r) => `${r.metodo} ${r.ruta}`);
    expect(intrusas).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------
// El mundo de la prueba: personas con contraseña y con PIN, un pedido pendiente y una ficha de cliente reales
// ------------------------------------------------------------------------------------------------
type RolDePrueba = 'MOZO' | 'COCINA_BARRA' | 'CAJERO' | 'SUPERVISOR' | 'ADMINISTRADOR';
type Clase = 'contrasena' | 'pin';

interface Sesiones {
  contrasena: string;
  pin: string;
}

let preparadoPendiente:
  Promise<{ ids: IdsDeRuta; sesiones: Record<RolDePrueba, Sesiones> }> | undefined;
function preparado() {
  preparadoPendiente ??= (async () => {
    const w = await mundo();
    const l = s1(w.A);
    const personas = {
      MOZO: w.A.base.personas.mozo,
      COCINA_BARRA: w.A.base.personas.cocina,
      CAJERO: w.A.base.personas.cajero,
      SUPERVISOR: w.A.base.personas.supervisor,
      ADMINISTRADOR: w.m.e.A.base.admin as unknown as PersonaCarta,
    } satisfies Record<RolDePrueba, PersonaCarta>;
    const sesiones = {} as Record<RolDePrueba, Sesiones>;
    for (const [rol, persona] of Object.entries(personas) as [RolDePrueba, PersonaCarta][]) {
      const equipo = await equipoDe(ctx, persona);
      sesiones[rol] = {
        contrasena: await sesionContrasena(ctx, persona, l.sucursalId),
        pin: await sesionPin(ctx, persona, equipo, l.sucursalId),
      };
    }
    // Un pedido pendiente real y una ficha de cliente real (por un registro telefónico con consentimiento).
    const pendiente = await crearOk(ctx, l, cuerpoW2(w.A));
    const telefono = celularNuevo();
    const t1 = cuerpoT1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono } });
    exigirEstado(
      await registrarPorTelefono(ctx, sesiones.CAJERO.contrasena, t1),
      201,
      'registrar T1',
    );
    const ficha = await buscarCliente(ctx, sesiones.CAJERO.contrasena, telefono);
    exigirEstado(ficha, 200, 'la ficha de la clienta');
    return {
      ids: {
        sucursalId: l.sucursalId,
        pedidoId: pendiente.id,
        clienteId: ficha.body.id as string,
        w,
      },
      sesiones,
    };
  })();
  return preparadoPendiente;
}

const claseDe = (s: Sesiones, clase: Clase): string => s[clase];

// ------------------------------------------------------------------------------------------------
// 77 · Rechazos por rol
// ------------------------------------------------------------------------------------------------
describe('criterio 77 · rechazos por rol, sin cambiar nada', () => {
  const SIN_PEDIDOS: RolDePrueba[] = ['MOZO', 'COCINA_BARRA'];
  const SIN_CONFIGURAR: RolDePrueba[] = ['MOZO', 'COCINA_BARRA', 'CAJERO', 'SUPERVISOR'];

  async function exigirProhibidas(
    roles: RolDePrueba[],
    acceso: Acceso,
    descripcion: string,
  ): Promise<void> {
    const { ids, sesiones } = await preparado();
    const w = ids.w;
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const cliente = JSON.stringify(
      (
        await admin.query(
          `SELECT to_jsonb(c) AS f FROM cliente c WHERE empresa_id = $1 ORDER BY id`,
          [w.A.empresaId],
        )
      ).rows,
    );
    const problemas: string[] = [];
    const { eventos } = await conEventos(ctx, async () => {
      for (const ruta of RUTAS.filter((r) => r.acceso === acceso)) {
        for (const rol of roles) {
          for (const clase of ['contrasena', 'pin'] as const) {
            const res = await llamar(ctx, claseDe(sesiones[rol], clase), ruta.construir(ids));
            if (res.status !== 403 || res.body?.codigo !== 'PROHIBIDO') {
              problemas.push(`${ruta.clave} · ${rol} · ${clase}: ${res.status} ${res.text}`);
            }
          }
        }
      }
    });
    expect(problemas, `${descripcion}\n${problemas.join('\n')}`).toEqual([]);
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect(
      JSON.stringify(
        (
          await admin.query(
            `SELECT to_jsonb(c) AS f FROM cliente c WHERE empresa_id = $1 ORDER BY id`,
            [w.A.empresaId],
          )
        ).rows,
      ),
    ).toBe(cliente);
    expect(eventos).toEqual([]);
  }

  it('el Mozo y Cocina/Barra reciben 403 PROHIBIDO en /pedidos…, GET /clientes y GET /delivery/condiciones (contraseña y PIN)', async () => {
    await exigirProhibidas(SIN_PEDIDOS, 'PEDIDOS', 'rutas de pedidos');
  });

  it('todos salvo el Administrador reciben 403 PROHIBIDO en la configuración de delivery, los mensajes y al olvidar un cliente (contraseña y PIN)', async () => {
    await exigirProhibidas(SIN_CONFIGURAR, 'ADMIN', 'rutas de configuración');
    const { ids } = await preparado();
    expect((await filaOrden(admin, ids.pedidoId))!.estado).toBe('PENDIENTE');
    const cliente = await admin.query(`SELECT 1 FROM cliente WHERE id = $1`, [ids.clienteId]);
    expect(cliente.rows).toHaveLength(1);
  });

  it('el Cajero y el Supervisor sí leen la bandeja y las condiciones, con contraseña y con PIN', async () => {
    const { sesiones } = await preparado();
    for (const rol of ['CAJERO', 'SUPERVISOR', 'ADMINISTRADOR'] as const) {
      for (const clase of ['contrasena', 'pin'] as const) {
        const token = claseDe(sesiones[rol], clase);
        exigirEstado(await bandeja(ctx, token), 200, `GET /pedidos · ${rol} · ${clase}`);
        exigirEstado(
          await llamar(ctx, token, { metodo: 'get', ruta: '/delivery/condiciones' }),
          200,
          `GET /delivery/condiciones · ${rol} · ${clase}`,
        );
      }
    }
  });

  it('solo el Administrador lee y guarda la configuración de delivery y los mensajes', async () => {
    const { ids, sesiones } = await preparado();
    for (const clase of ['contrasena', 'pin'] as const) {
      const token = claseDe(sesiones.ADMINISTRADOR, clase);
      exigirEstado(
        await llamar(ctx, token, { metodo: 'get', ruta: `/sucursales/${ids.sucursalId}/delivery` }),
        200,
        `GET delivery · ${clase}`,
      );
      exigirEstado(
        await llamar(ctx, token, { metodo: 'get', ruta: '/delivery/mensajes' }),
        200,
        `GET mensajes · ${clase}`,
      );
    }
  });

  it('el rol es el de la sucursal activa: el Cajero de S1 que es Mozo en S2 recibe 403 con S2 activa', async () => {
    const { ids } = await preparado();
    const w = ids.w;
    const enS2 = await sesionContrasena(ctx, w.A.base.personas.cajero, w.A.base.S2);
    for (const ruta of RUTAS.filter((r) => r.acceso === 'PEDIDOS')) {
      const res = await llamar(ctx, enS2, ruta.construir(ids));
      esperarError(res, 403, 'PROHIBIDO');
    }
  });

  it('sin sucursal activa: 409 SUCURSAL_NO_ELEGIDA en las rutas de pedidos; la configuración no la exige', async () => {
    const { ids } = await preparado();
    const w = ids.w;
    const sin = w.A.base.t.admin; // el Administrador entra sin sucursal activa
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    for (const ruta of RUTAS.filter((r) => r.acceso === 'PEDIDOS')) {
      const res = await llamar(ctx, sin, ruta.construir(ids));
      esperarError(res, 409, 'SUCURSAL_NO_ELEGIDA');
    }
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    exigirEstado(
      await llamar(ctx, sin, { metodo: 'get', ruta: `/sucursales/${ids.sucursalId}/delivery` }),
      200,
      'la configuración sin sucursal activa',
    );
  });

  it('sin PEDIDOS_WEB en el plan: 403 MODULO_NO_INCLUIDO en las rutas de pedidos; la configuración sigue disponible y lo anota en faltantes', async () => {
    const { ids, sesiones } = await preparado();
    const w = ids.w;
    await cambiarPlan(
      w,
      'A',
      ids.sucursalId,
      TODOS_LOS_MODULOS.filter((m) => m !== 'PEDIDOS_WEB'),
    );
    try {
      const antes = await huellaDePedidos(admin, w.A.empresaId);
      for (const ruta of RUTAS.filter((r) => r.acceso === 'PEDIDOS')) {
        for (const clase of ['contrasena', 'pin'] as const) {
          const res = await llamar(ctx, claseDe(sesiones.CAJERO, clase), ruta.construir(ids));
          esperarError(res, 403, 'MODULO_NO_INCLUIDO');
        }
      }
      expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
      const config = await llamar(ctx, sesiones.ADMINISTRADOR.contrasena, {
        metodo: 'get',
        ruta: `/sucursales/${ids.sucursalId}/delivery`,
      });
      exigirEstado(config, 200, 'la configuración sin el módulo');
      expect(config.body.faltantes).toContain('MODULO_NO_INCLUIDO');
    } finally {
      await cambiarPlan(w, 'A', ids.sucursalId, TODOS_LOS_MODULOS);
    }
  });
});

// ------------------------------------------------------------------------------------------------
// 78 · Trazabilidad
// ------------------------------------------------------------------------------------------------
describe('criterio 78 · quién confirmó o rechazó y quién creó', () => {
  async function nuevoPendiente(): Promise<string> {
    const w = await mundo();
    return (await crearOk(ctx, await L(), cuerpoW2(w.A))).id;
  }

  it('la creación web queda trazada con el actor carta-web: la orden, el pedido y la entrega, sin usuario ni equipo', async () => {
    const id = await nuevoPendiente();
    for (const tabla of ['orden', 'pedido_web', 'entrega']) {
      const columna = tabla === 'orden' ? 'id' : 'orden_id';
      const { rows } = await admin.query(
        `SELECT creado_por_sistema, creado_por_usuario_id, creado_por_equipo_id, creado_por_superadministrador_id
           FROM ${tabla} WHERE ${columna} = $1`,
        [id],
      );
      expect(rows[0], tabla).toEqual({
        creado_por_sistema: 'carta-web',
        creado_por_usuario_id: null,
        creado_por_equipo_id: null,
        creado_por_superadministrador_id: null,
      });
    }
  });

  it('confirmar con contraseña guarda el usuario y la sesión; con PIN, además el equipo; pedidoDetalle muestra a la persona', async () => {
    const { sesiones, ids } = await preparado();
    const w = ids.w;
    const porContrasena = await nuevoPendiente();
    await confirmarOk(ctx, sesiones.CAJERO.contrasena, porContrasena, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    const a = (await filaPedidoWeb(admin, porContrasena))!;
    expect(a.confirmado_por_usuario_id).toBe(w.A.base.personas.cajero.id);
    expect(a.confirmado_por_sesion_id).not.toBeNull();
    expect(a.confirmado_por_equipo_id).toBeNull();
    expect(new Date(a.confirmado_en as string).getTime()).toBe(ctx.reloj.ahora().getTime());

    const porPin = await nuevoPendiente();
    await confirmarOk(ctx, sesiones.SUPERVISOR.pin, porPin, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    const b = (await filaPedidoWeb(admin, porPin))!;
    expect(b.confirmado_por_usuario_id).toBe(w.A.base.personas.supervisor.id);
    expect(b.confirmado_por_equipo_id).not.toBeNull();
    const sesion = (
      await admin.query<{ equipo_id: string }>(`SELECT equipo_id FROM sesion WHERE id = $1`, [
        b.confirmado_por_sesion_id,
      ])
    ).rows[0]!;
    expect(sesion.equipo_id).toBe(b.confirmado_por_equipo_id);

    const detalle = await detalleOk(ctx, sesiones.CAJERO.contrasena, porPin);
    expect(detalle.confirmado?.por).toEqual({
      id: w.A.base.personas.supervisor.id,
      nombre: w.A.base.personas.supervisor.respuesta.nombre,
    });
  });

  it('rechazar guarda el usuario, el equipo (con PIN) y la sesión; el detalle muestra a la persona y el motivo', async () => {
    const { sesiones, ids } = await preparado();
    const w = ids.w;
    const id = await nuevoPendiente();
    exigirEstado(
      await rechazar(ctx, sesiones.CAJERO.pin, id, { motivo: 'Se agotó' }),
      200,
      'rechazar con PIN',
    );
    const p = (await filaPedidoWeb(admin, id))!;
    expect(p.rechazado_por_usuario_id).toBe(w.A.base.personas.cajero.id);
    expect(p.rechazado_por_equipo_id).not.toBeNull();
    expect(p.rechazado_por_sesion_id).not.toBeNull();
    expect(p.confirmado_por_usuario_id).toBeNull();
    const detalle = await detalleOk(ctx, sesiones.SUPERVISOR.contrasena, id);
    expect(detalle.rechazado).toMatchObject({
      por: { id: w.A.base.personas.cajero.id },
      motivo: 'Se agotó',
    });
    expect(detalle.confirmado).toBeNull();
  });

  it('el pedido por teléfono queda trazado con la persona (y su equipo con PIN)', async () => {
    const { sesiones, ids } = await preparado();
    const w = ids.w;
    const porContrasena = cuerpoT1(w.A);
    exigirEstado(
      await registrarPorTelefono(ctx, sesiones.CAJERO.contrasena, porContrasena),
      201,
      'registrar',
    );
    const a = (await filaOrden(admin, porContrasena.id))!;
    expect(a).toMatchObject({
      creado_por_usuario_id: w.A.base.personas.cajero.id,
      creado_por_sistema: null,
      creado_por_equipo_id: null,
    });
    const porPin = cuerpoT1(w.A);
    exigirEstado(
      await registrarPorTelefono(ctx, sesiones.SUPERVISOR.pin, porPin),
      201,
      'registrar con PIN',
    );
    const b = (await filaOrden(admin, porPin.id))!;
    expect(b.creado_por_usuario_id).toBe(w.A.base.personas.supervisor.id);
    expect(b.creado_por_equipo_id).not.toBeNull();
    const detalle = await detalleOk(ctx, sesiones.CAJERO.contrasena, porPin.id);
    expect(detalle.creadoPor).toMatchObject({ id: w.A.base.personas.supervisor.id });
  });

  it('una sesión de soporte deja las columnas de persona nulas y al superadministrador en la fila', async () => {
    const { ids } = await preparado();
    const w = ids.w;
    await renovarSuperadmin(w);
    const abrir = await w.ctx
      .http()
      .post(`/plataforma/empresas/${w.A.empresaId}/soporte`)
      .set(bearer(w.m.e.sa.token))
      .send({
        motivo: `Soporte de delivery ${randomUUID().slice(0, 6)}`,
        sucursalId: ids.sucursalId,
      });
    exigirEstado(abrir, 201, 'abrir soporte');
    const soporte = abrir.body.token as string;
    const id = await nuevoPendiente();
    exigirEstado(
      await confirmar(ctx, soporte, id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
      200,
      'confirmar como soporte',
    );
    const p = (await filaPedidoWeb(admin, id))!;
    expect(p).toMatchObject({
      confirmado_por_usuario_id: null,
      confirmado_por_equipo_id: null,
      actualizado_por_superadministrador_id: w.m.e.sa.id,
    });
    expect(p.confirmado_por_sesion_id).not.toBeNull();
    const telefonico = cuerpoT1(w.A);
    exigirEstado(
      await registrarPorTelefono(ctx, soporte, telefonico),
      201,
      'registrar como soporte',
    );
    expect(await filaOrden(admin, telefonico.id)).toMatchObject({
      creado_por_usuario_id: null,
      creado_por_superadministrador_id: w.m.e.sa.id,
    });
    const otro = await nuevoPendiente();
    exigirEstado(
      await rechazar(ctx, soporte, otro, { motivo: 'Soporte' }),
      200,
      'rechazar como soporte',
    );
    expect((await filaPedidoWeb(admin, otro))!).toMatchObject({
      rechazado_por_usuario_id: null,
      actualizado_por_superadministrador_id: w.m.e.sa.id,
    });
  });
});

// ------------------------------------------------------------------------------------------------
// 79 · Auditoría
// ------------------------------------------------------------------------------------------------
describe('criterio 79 · auditoría exacta', () => {
  const acciones = async (empresaId: string): Promise<Record<string, number>> => {
    const { rows } = await admin.query<{ accion: string; n: number }>(
      `SELECT accion, count(*)::int AS n FROM auditoria WHERE empresa_id = $1 GROUP BY accion ORDER BY accion`,
      [empresaId],
    );
    return Object.fromEntries(rows.map((r) => [r.accion, r.n]));
  };

  it('configurar_delivery_sucursal deja exactamente una fila con el antes y el después; un PUT sin cambios no deja otra', async () => {
    const { ids, sesiones } = await preparado();
    const w = ids.w;
    const token = sesiones.ADMINISTRADOR.contrasena;
    const antes = (await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).length;
    const cuerpo = configDeEjemplo(w.A.delivery, { pedidoMinimo: '45.00' });
    exigirEstado(
      await llamar(ctx, token, {
        metodo: 'put',
        ruta: `/sucursales/${ids.sucursalId}/delivery`,
        cuerpo,
      }),
      200,
      'cambiar el mínimo',
    );
    const filas = await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal');
    expect(filas).toHaveLength(antes + 1);
    // Se ubica por contenido: con el reloj manual dos filas pueden compartir la misma marca de tiempo.
    const fila = filas.find((f) => JSON.stringify(f.detalle).includes('45.00'))!;
    expect(fila).toBeDefined();
    expect(fila).toMatchObject({
      actor_usuario_id: w.m.e.A.base.admin.id,
      entidad: 'delivery_sucursal',
    });
    expect(fila.sesion_id).not.toBeNull();
    const detalle = JSON.stringify(fila.detalle);
    expect(detalle).toContain('30.00');
    expect(detalle).toContain('45.00');
    // Un PUT sin cambios: 200 y ninguna fila nueva.
    exigirEstado(
      await llamar(ctx, token, {
        metodo: 'put',
        ruta: `/sucursales/${ids.sucursalId}/delivery`,
        cuerpo,
      }),
      200,
      'repetir el mismo guardado',
    );
    expect(await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).toHaveLength(
      antes + 1,
    );
    // Un guardado inválido tampoco deja nada.
    const malo = await llamar(ctx, token, {
      metodo: 'put',
      ruta: `/sucursales/${ids.sucursalId}/delivery`,
      cuerpo: { ...cuerpo, tiempoEstimadoMinutos: 3 },
    });
    expect(malo.status, malo.text).toBe(400);
    expect(await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).toHaveLength(
      antes + 1,
    );
    await guardarDelivery(ctx, token, ids.sucursalId, configDeEjemplo(w.A.delivery));
  });

  it('configurar_mensajes_delivery deja exactamente una fila por cambio; repetir el mismo texto no deja otra', async () => {
    const { ids, sesiones } = await preparado();
    const w = ids.w;
    const token = sesiones.ADMINISTRADOR.contrasena;
    const antes = (await auditoriaDe(admin, w.A.empresaId, 'configurar_mensajes_delivery')).length;
    const cuerpo = {
      plantillas: [{ tipo: 'EN_CAMINO', texto: 'Hola {nombre}, tu pedido {numero} ya va.' }],
    };
    exigirEstado(
      await llamar(ctx, token, { metodo: 'put', ruta: '/delivery/mensajes', cuerpo }),
      200,
      'cambiar',
    );
    const filas = await auditoriaDe(admin, w.A.empresaId, 'configurar_mensajes_delivery');
    expect(filas).toHaveLength(antes + 1);
    // Se ubica por contenido: con el reloj manual dos filas pueden compartir la misma marca de tiempo.
    const fila = filas.find((f) => JSON.stringify(f.detalle).includes('ya va'))!;
    expect(fila).toBeDefined();
    expect(fila).toMatchObject({
      actor_usuario_id: w.m.e.A.base.admin.id,
      entidad: 'plantilla_mensaje',
    });
    exigirEstado(
      await llamar(ctx, token, { metodo: 'put', ruta: '/delivery/mensajes', cuerpo }),
      200,
      'repetir',
    );
    expect(await auditoriaDe(admin, w.A.empresaId, 'configurar_mensajes_delivery')).toHaveLength(
      antes + 1,
    );
    // Volver al texto original también cambia algo: otra fila.
    exigirEstado(
      await llamar(ctx, token, {
        metodo: 'put',
        ruta: '/delivery/mensajes',
        cuerpo: { plantillas: [{ tipo: 'EN_CAMINO', texto: null }] },
      }),
      200,
      'volver al original',
    );
    expect(await auditoriaDe(admin, w.A.empresaId, 'configurar_mensajes_delivery')).toHaveLength(
      antes + 2,
    );
    // Un marcador desconocido es 400 y no deja fila.
    const malo = await llamar(ctx, token, {
      metodo: 'put',
      ruta: '/delivery/mensajes',
      cuerpo: { plantillas: [{ tipo: 'EN_CAMINO', texto: 'Hola {inventado}' }] },
    });
    expect(malo.status, malo.text).toBe(400);
    expect(await auditoriaDe(admin, w.A.empresaId, 'configurar_mensajes_delivery')).toHaveLength(
      antes + 2,
    );
  });

  it('olvidar_cliente deja exactamente una fila con { clienteId, entregas } sin nombre, teléfono ni direcciones; repetir es 404 y no deja otra', async () => {
    const { ids, sesiones } = await preparado();
    const w = ids.w;
    const token = sesiones.ADMINISTRADOR.contrasena;
    const telefono = celularNuevo();
    const t1 = cuerpoT1(w.A, { cliente: { nombre: 'Nombre Secreto Quispe', telefono } });
    exigirEstado(
      await registrarPorTelefono(ctx, sesiones.CAJERO.contrasena, t1),
      201,
      'registrar T1',
    );
    const ficha = await buscarCliente(ctx, sesiones.CAJERO.contrasena, telefono);
    exigirEstado(ficha, 200, 'la ficha');
    const clienteId = ficha.body.id as string;
    const antes = (await auditoriaDe(admin, w.A.empresaId, 'olvidar_cliente')).length;
    const res = await llamar(ctx, token, { metodo: 'delete', ruta: `/clientes/${clienteId}` });
    expect(res.status, res.text).toBe(204);
    const filas = await auditoriaDe(admin, w.A.empresaId, 'olvidar_cliente');
    expect(filas).toHaveLength(antes + 1);
    const fila = filas.at(-1)!;
    expect(fila).toMatchObject({ entidad: 'cliente', actor_usuario_id: w.m.e.A.base.admin.id });
    expect(fila.detalle).toEqual({ clienteId, entregas: 1 });
    const texto = JSON.stringify(fila);
    for (const secreto of [
      'Nombre Secreto',
      telefono.replace(/ /g, ''),
      'Av. Larco',
      'Frente al parque',
    ]) {
      expect(texto).not.toContain(secreto);
    }
    expect((await admin.query(`SELECT 1 FROM cliente WHERE id = $1`, [clienteId])).rows).toEqual(
      [],
    );
    expect(
      (await admin.query(`SELECT cliente_id FROM entrega WHERE orden_id = $1`, [t1.id])).rows[0]
        .cliente_id,
    ).toBeNull();
    const otra = await llamar(ctx, token, { metodo: 'delete', ruta: `/clientes/${clienteId}` });
    esperarError(otra, 404, 'NO_ENCONTRADO');
    expect(await auditoriaDe(admin, w.A.empresaId, 'olvidar_cliente')).toHaveLength(antes + 1);
  });

  it('crear, confirmar, rechazar, vencer, registrar por teléfono, agregar el costo de envío y reimprimir no dejan filas de auditoría', async () => {
    const { ids } = await preparado();
    const w = ids.w;
    await ventanaNueva(w);
    await normalizar(w.A.base, admin);
    const cajero = w.A.base.t.cajero;
    const l = await L();
    const antes = await acciones(w.A.empresaId);
    const aConfirmar = await crearOk(ctx, l, cuerpoW2(w.A));
    const aRechazar = await crearOk(ctx, l, cuerpoW2(w.A));
    const aVencer = await crearOk(ctx, l, cuerpoW2(w.A));
    exigirEstado(
      await confirmar(ctx, cajero, aConfirmar.id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
      200,
      'confirmar',
    );
    exigirEstado(
      await rechazar(ctx, cajero, aRechazar.id, { motivo: 'Pedido falso' }),
      200,
      'rechazar',
    );
    exigirEstado(await registrarPorTelefono(ctx, cajero, cuerpoT1(w.A)), 201, 'registrar');
    await llamar(ctx, cajero, {
      metodo: 'post',
      ruta: `/pedidos/${aConfirmar.id}/ticket`,
      cabeceras: conClave(),
    });
    // Réplicas y rechazos tampoco dejan filas.
    await confirmar(ctx, cajero, aConfirmar.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    await rechazar(ctx, cajero, aRechazar.id, { motivo: 'Otra cosa' });
    // Vencer: pasan 30 minutos y alguien lo toca (con una sesión que sigue viva).
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, cajero);
    ctx.reloj.avanzar(16 * MINUTO);
    esperarError(
      await confirmar(ctx, cajero, aVencer.id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
      409,
      'PEDIDO_VENCIDO',
    );
    expect(await acciones(w.A.empresaId)).toEqual(antes);
  });
});

// ------------------------------------------------------------------------------------------------
// 80 · Sin clave de supervisor
// ------------------------------------------------------------------------------------------------
describe('criterio 80 · ninguna ruta de esta sección pide clave de supervisor', () => {
  it('el Cajero confirma, rechaza, registra por teléfono, agrega el costo de envío y reimprime sin clave ni autorización', async () => {
    const { ids } = await preparado();
    const w = ids.w;
    await ventanaNueva(w);
    await normalizar(w.A.base, admin);
    const cajero = w.A.base.t.cajero;
    const l = await L();
    const a = await crearOk(ctx, l, cuerpoW2(w.A));
    const b = await crearOk(ctx, l, cuerpoW2(w.A));
    const respuestas = [
      await confirmar(ctx, cajero, a.id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
      await rechazar(ctx, cajero, b.id, { motivo: 'Pedido falso' }),
      await registrarPorTelefono(ctx, cajero, cuerpoT1(w.A)),
      await llamar(ctx, cajero, { metodo: 'get', ruta: '/pedidos' }),
      await llamar(ctx, cajero, { metodo: 'get', ruta: `/pedidos/${a.id}` }),
      await llamar(ctx, cajero, { metodo: 'get', ruta: `/pedidos/${a.id}/mensajes` }),
      await llamar(ctx, cajero, {
        metodo: 'post',
        ruta: `/pedidos/${a.id}/ticket`,
        cabeceras: conClave(),
      }),
    ];
    for (const res of respuestas) {
      expect(
        ['CLAVE_REQUERIDA', 'AUTORIZACION_INVALIDA'],
        `${res.status} ${res.text}`,
      ).not.toContain(res.body?.codigo);
    }
    for (const res of respuestas.slice(0, 4)) expect(res.status, res.text).toBeLessThan(300);
  });

  it('el Administrador configura sin clave', async () => {
    const { ids } = await preparado();
    const w = ids.w;
    // Una sesión nueva: las anteriores caducaron al mover el reloj.
    const token = await sesionContrasena(
      ctx,
      w.m.e.A.base.admin as unknown as PersonaCarta,
      ids.sucursalId,
    );
    const res = await llamar(ctx, token, {
      metodo: 'put',
      ruta: `/sucursales/${ids.sucursalId}/delivery`,
      cuerpo: configDeEjemplo(w.A.delivery),
    });
    exigirEstado(res, 200, 'configurar sin clave');
  });
});
