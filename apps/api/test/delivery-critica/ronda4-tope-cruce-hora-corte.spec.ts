// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Ronda 4 de ataque adversarial contra 8a, falla F1 (criterio 28): el tope de 30 pedidos web `PENDIENTE` vigentes por
// sucursal se puede pasar en 1 justo en el cruce de la hora de corte del día operativo.
// La carrera: con 29 pendientes vigentes, dos creaciones llegan a los dos lados exactos de la hora de corte (una a
// las 14:59:59.900 y otra a las 15:00:00.100, con la hora de corte en 15:00). Cada una cuenta los pendientes vigentes
// antes de insertar; como ninguna ha confirmado todavía, ninguna ve a la otra: ven 29 las dos y las dos se aceptan, y la
// sucursal queda con 31 pendientes. Hoy el único candado que las turna es el contador del día operativo, que es de un
// solo día: las dos creaciones caen en días distintos, toman filas distintas y no se turnan.
//
// Lo que se afirma (plan, "Decisiones tras la ronda 4"): la sucursal NUNCA tiene más de 30 pendientes vigentes a la vez,
// sin importar si las creaciones caen en el mismo día operativo o cruzan la hora de corte: de las dos, una se acepta
// (201) y la otra responde 429 `DEMASIADOS_PEDIDOS`, sin guardar nada. El caso de control (las dos del mismo lado de la
// hora de corte) ya funcionaba y debe seguir funcionando.
// Hoy falla (el caso del cruce): las dos responden 201 y quedan 31 pendientes vigentes.
//
// Cómo se fuerza la carrera sin esperas ciegas: una conexión de administración retiene `LOCK TABLE pedido_web IN SHARE
// MODE`, que detiene cada creación justo en su `INSERT INTO pedido_web` (después de contar los pendientes). Se lanza la
// primera, se espera a que quede detenida, se mueve el reloj, se lanza la segunda, se espera a que quede detenida
// (en el insert o en el candado que la turna), y recién entonces se suelta el `LOCK`.
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  clienteNuevo,
  configDeEjemplo,
  configurarLugar,
  crearOk,
  cuerpoW2,
  diaNuevo,
  enviarPedido,
  esperarError,
  fechaDeLima,
  filaOrden,
  huellaDePedidos,
  llamar,
  exigirEstado,
  prepararMundo,
  type AppInventario,
  type Lugar,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let retenedor: Client;
let mundoPendiente: Promise<MundoDelivery> | undefined;
const mundo = (): Promise<MundoDelivery> => (mundoPendiente ??= prepararMundo(ctx));

beforeAll(async () => {
  ctx = await arrancarDelivery({ poolMax: 5 });
  admin = await abrirCliente('admin');
  retenedor = await abrirCliente('admin');
});

afterAll(async () => {
  await retenedor?.query('ROLLBACK').catch(() => undefined);
  await mundoPendiente?.then((w) => w.cierres.cerrarTodo()).catch(() => undefined);
  await ctx?.cerrar();
  await retenedor?.end();
  await admin?.end();
});

const TOPE = 30;
const HORA_DE_CORTE = '15:00';

/** Una sucursal propia (S3 de A) con la hora de corte a las 15:00; la configuración se hace una sola vez. */
let lugarPendiente: Promise<Lugar> | undefined;
function lugarDeCorte(): Promise<Lugar> {
  lugarPendiente ??= (async () => {
    const w = await mundo();
    return configurarLugar(ctx, w.A, 'S3', 'san-borja', configDeEjemplo(w.A.delivery));
  })();
  return lugarPendiente;
}

/** Procesos de la base que esperan hoy un candado (de fila, de transacción, de tabla o consultivo). */
async function esperandoCandado(): Promise<number> {
  const { rows } = await admin.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`,
  );
  return rows[0]!.n;
}

async function esperarHasta(condicion: () => Promise<boolean>, que: string): Promise<void> {
  const limite = Date.now() + 20_000;
  while (Date.now() < limite) {
    if (await condicion()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`No se logró a tiempo: ${que}`);
}

/** Fija el reloj de la API en una hora de Lima (con milisegundos) del día de Lima en que está. */
function fijarHora(hora: string): void {
  ctx.reloj.fijar(new Date(`${fechaDeLima(ctx.reloj.ahora())}T${hora}-05:00`));
}

/** Los pendientes vigentes de la sucursal a la hora del reloj de la API. */
async function pendientesVigentes(sucursalId: string): Promise<number> {
  const { rows } = await admin.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM orden
      WHERE sucursal_id = $1 AND estado = 'PENDIENTE' AND vence_en > $2`,
    [sucursalId, ctx.reloj.ahora()],
  );
  return rows[0]!.n;
}

type Respuesta = Awaited<ReturnType<typeof enviarPedido>>;

/**
 * Deja la sucursal con 29 pendientes vigentes a las 14:45, retiene los inserts de `pedido_web` y lanza dos creaciones
 * (la primera con el reloj en `horaA`, la segunda con el reloj en `horaB`), cada una esperando a que la anterior ya esté
 * detenida. Después suelta el candado y devuelve las dos respuestas con sus cuerpos.
 */
async function carrera(horaA: string, horaB: string) {
  const w = await mundo();
  const l = await lugarDeCorte();
  await diaNuevo(w);
  exigirEstado(
    await llamar(ctx, w.A.base.t.admin, {
      metodo: 'patch',
      ruta: `/sucursales/${l.sucursalId}`,
      cuerpo: { horaCorte: HORA_DE_CORTE },
    }),
    200,
    'poner la hora de corte de la sucursal (002)',
  );
  fijarHora('14:45:00.000');
  for (let i = 0; i < TOPE - 1; i += 1) {
    await crearOk(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx));
  }
  expect(await pendientesVigentes(l.sucursalId), 'punto de partida').toBe(TOPE - 1);

  const cuerpoA = cuerpoW2(w.A);
  const cuerpoB = cuerpoW2(w.A);
  let creacionA: Promise<Respuesta> | undefined;
  let creacionB: Promise<Respuesta> | undefined;
  await retenedor.query('BEGIN');
  try {
    // Cada creación se detendrá en su INSERT INTO pedido_web (después de contar los pendientes vigentes).
    await retenedor.query('LOCK TABLE pedido_web IN SHARE MODE');
    const base = await esperandoCandado();

    fijarHora(horaA);
    creacionA = enviarPedido(ctx, l, cuerpoA, clienteNuevo(ctx));
    creacionA.then(
      () => undefined,
      () => undefined,
    );
    await esperarHasta(
      async () => (await esperandoCandado()) >= base + 1,
      'la creación A debe quedar detenida en su insert',
    );

    fijarHora(horaB);
    creacionB = enviarPedido(ctx, l, cuerpoB, clienteNuevo(ctx));
    creacionB.then(
      () => undefined,
      () => undefined,
    );
    // B queda detenida en su insert (sin la corrección) o en el candado que la turna detrás de A (con ella).
    await esperarHasta(
      async () => (await esperandoCandado()) >= base + 2,
      'la creación B debe quedar detenida, en su insert o esperando a A',
    );
  } finally {
    await retenedor.query('COMMIT');
  }
  const [resA, resB] = [await creacionA!, await creacionB!];
  return { l, resA, resB, cuerpoA, cuerpoB };
}

describe('criterio 28 · el tope de 30 pendientes vigentes no se pasa ni en el cruce de la hora de corte', () => {
  beforeEach(async () => {
    await mundo();
  });

  it('control: dos creaciones del mismo lado de la hora de corte con 29 pendientes: una se acepta y la otra es 429', async () => {
    const { l, resA, resB, cuerpoA, cuerpoB } = await carrera('14:59:59.700', '14:59:59.900');
    const estados = [resA.status, resB.status].sort();
    expect(estados, `A: ${resA.status} ${resA.text}; B: ${resB.status} ${resB.text}`).toEqual([
      201, 429,
    ]);
    const rechazada = resA.status === 429 ? resA : resB;
    esperarError(rechazada, 429, 'DEMASIADOS_PEDIDOS');
    const sinGuardar = resA.status === 429 ? cuerpoA : cuerpoB;
    expect(await filaOrden(admin, sinGuardar.id)).toBeNull();
    expect(await pendientesVigentes(l.sucursalId)).toBe(TOPE);
  });

  it('con 29 pendientes, dos creaciones a los dos lados exactos de la hora de corte: una se acepta y la otra es 429, nunca 31', async () => {
    const w = await mundo();
    const { l, resA, resB, cuerpoA, cuerpoB } = await carrera('14:59:59.900', '15:00:00.100');
    const detalle = `A: ${resA.status} ${resA.text}; B: ${resB.status} ${resB.text}`;
    expect(resA.status, detalle).toBeLessThan(500);
    expect(resB.status, detalle).toBeLessThan(500);

    // Nunca más de 30 pendientes vigentes a la vez en la sucursal.
    expect(await pendientesVigentes(l.sucursalId), detalle).toBeLessThanOrEqual(TOPE);

    // Exactamente una se acepta y la otra se rechaza por el tope (según quién llegue primero al candado de la sucursal).
    expect([resA.status, resB.status].sort(), detalle).toEqual([201, 429]);
    const rechazada = resA.status === 429 ? resA : resB;
    esperarError(rechazada, 429, 'DEMASIADOS_PEDIDOS');
    expect(rechazada.headers['retry-after']).toBe('60');

    // La rechazada no guardó nada: ni orden ni pedido web.
    const sinGuardar = resA.status === 429 ? cuerpoA : cuerpoB;
    expect(await filaOrden(admin, sinGuardar.id)).toBeNull();
    const aceptada = resA.status === 429 ? cuerpoB : cuerpoA;
    expect(await filaOrden(admin, aceptada.id)).not.toBeNull();
    expect(await pendientesVigentes(l.sucursalId)).toBe(TOPE);

    // Nada raro en el resto de la empresa: la huella se puede leer (sin tablas a medias).
    expect(await huellaDePedidos(admin, w.A.empresaId)).toBeTruthy();
  });
});
