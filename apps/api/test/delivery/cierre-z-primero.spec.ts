// Pruebas del desarrollador (no protegidas) · Historia 008, ronda 2 de ataque adversarial, falla F6 (criterio 65), el orden
// inverso al de la prueba protegida `delivery-critica/ronda2-confirmar-y-cierre-z.spec.ts`: el cierre Z tiene el turno
// (`FOR UPDATE`) cuando llega la confirmación o el pedido por teléfono. La operación espera el turno y, al reanudar, lo ve
// cerrado: 409 `TURNO_CERRADO`, sin dejar una orden `ABIERTA` en una sucursal sin turno abierto (el pedido sigue `PENDIENTE`
// y el pedido por teléfono no crea nada).
//
// El Z se simula con una conexión de administración que toma el turno y lo cierra en su transacción (lo mismo que hace
// `TurnosService.cerrar`, que toma todos los turnos abiertos de la sucursal con `FOR UPDATE`).
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearPersona } from '../carta-critica/fabrica-permisos-carta';
import { sesionContrasena } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  abrirCajaEn,
  arrancarDelivery,
  configDeEjemplo,
  configurarLugar,
  confirmar,
  crearOk,
  cuerpoT1,
  cuerpoW2,
  prepararMundo,
  registrarPorTelefono,
  ventanaNueva,
  type AppInventario,
  type Lugar,
  type MundoDelivery,
} from '../delivery-critica/fabrica-delivery';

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

beforeEach(async () => {
  await ventanaNueva(await mundo());
});

interface DeS3 {
  lugar: Lugar;
  turnoId: string;
  /** Una sesión nueva del Cajero de S3 (con el reloj de ese momento). */
  token: () => Promise<string>;
}
let s3Pendiente: Promise<DeS3> | undefined;
function s3(): Promise<DeS3> {
  s3Pendiente ??= (async () => {
    const w = await mundo();
    const lugar = await configurarLugar(ctx, w.A, 'S3', 'san-borja', configDeEjemplo(w.A.delivery));
    const persona = await crearPersona(w.A.base.ctx, w.A.base.t.admin, [
      { sucursalId: lugar.sucursalId, rol: 'CAJERO' },
    ]);
    const token = () => sesionContrasena(ctx, persona, lugar.sucursalId);
    const abierta = await abrirCajaEn(w, w.A, lugar, await token());
    return { lugar, turnoId: abierta.turnoId, token };
  })();
  return s3Pendiente;
}

async function esperarHasta(condicion: () => Promise<boolean>, que: string): Promise<void> {
  const limite = Date.now() + 15_000;
  while (Date.now() < limite) {
    if (await condicion()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`No se logró a tiempo: ${que}`);
}

/**
 * Cuántos procesos esperan un candado que tiene la conexión `retenedor` (la del Z de esta prueba), y solo esos: filtrar
 * por el proceso que bloquea (y no por cualquier espera de la base) evita contar las esperas de otros archivos que
 * corren en paralelo.
 */
async function esperandoCandado(): Promise<number> {
  const { rows: pid } = await retenedor.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
  const { rows } = await admin.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock' AND $1::int = ANY (pg_blocking_pids(pid))`,
    [pid[0]!.pid],
  );
  return rows[0]!.n;
}

/** El Z con el turno tomado: lo cierra en su transacción y no confirma hasta que se lo digan. */
async function zTomaElTurno(turnoId: string): Promise<void> {
  await retenedor.query('ROLLBACK');
  await retenedor.query('BEGIN');
  // Sin los triggers de trazabilidad (piden el actor de una petición): aquí solo importa el candado y el estado.
  await retenedor.query(`SET LOCAL session_replication_role = replica`);
  await retenedor.query(`SELECT id FROM turno WHERE id = $1 FOR UPDATE`, [turnoId]);
  await retenedor.query(
    `UPDATE turno SET estado = 'CERRADO', cerrado_en = now(), cerrado_por_id = responsable_id WHERE id = $1`,
    [turnoId],
  );
}

/** Reabre el turno para las pruebas que siguen (el Z de esta prueba no es el de verdad). */
async function reabrir(turnoId: string): Promise<void> {
  await admin.query('BEGIN');
  try {
    await admin.query(`SET LOCAL session_replication_role = replica`);
    await admin.query(
      `UPDATE turno SET estado = 'ABIERTO', cerrado_en = NULL, cerrado_por_id = NULL WHERE id = $1`,
      [turnoId],
    );
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}

describe('F6 · el cierre Z gana el turno primero', () => {
  it('confirmar un pedido web espera al Z y, con el turno ya cerrado, responde 409 TURNO_CERRADO sin abrir la orden', async () => {
    const w = await mundo();
    const d = await s3();
    const cuerpo = cuerpoW2(w.A);
    const p = await crearOk(ctx, d.lugar, cuerpo);

    const token = await d.token();
    await zTomaElTurno(d.turnoId);
    let confirmacion: ReturnType<typeof confirmar> | undefined;
    try {
      confirmacion = confirmar(ctx, token, p.id, {
        lineas: cuerpo.lineas.map((l, posicion) => ({ posicion, cantidad: l.cantidad })),
      });
      confirmacion.then(
        () => undefined,
        () => undefined,
      );
      await esperarHasta(
        async () => (await esperandoCandado()) >= 1,
        'la confirmación debe esperar el turno que tiene el cierre',
      );
    } finally {
      await retenedor.query('COMMIT');
    }
    const res = await confirmacion!;
    try {
      expect(res.status, `${res.status} ${res.text}`).toBe(409);
      expect(res.body.codigo).toBe('TURNO_CERRADO');
      const { rows } = await admin.query<{ estado: string }>(
        `SELECT estado FROM orden WHERE id = $1`,
        [p.id],
      );
      expect(rows[0]!.estado).toBe('PENDIENTE');
    } finally {
      await reabrir(d.turnoId);
    }
  });

  it('registrar un pedido por teléfono espera al Z y, con el turno ya cerrado, responde 409 TURNO_CERRADO sin crear nada', async () => {
    const w = await mundo();
    const d = await s3();
    const cuerpo = cuerpoT1(w.A);

    const token = await d.token();
    await zTomaElTurno(d.turnoId);
    let registro: ReturnType<typeof registrarPorTelefono> | undefined;
    try {
      registro = registrarPorTelefono(ctx, token, cuerpo);
      registro.then(
        () => undefined,
        () => undefined,
      );
      await esperarHasta(
        async () => (await esperandoCandado()) >= 1,
        'el registro debe esperar el turno que tiene el cierre',
      );
    } finally {
      await retenedor.query('COMMIT');
    }
    const res = await registro!;
    try {
      expect(res.status, `${res.status} ${res.text}`).toBe(409);
      expect(res.body.codigo).toBe('TURNO_CERRADO');
      const { rows } = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM orden WHERE id = $1`,
        [cuerpo.id],
      );
      expect(rows[0]!.n).toBe(0);
    } finally {
      await reabrir(d.turnoId);
    }
  });
});
