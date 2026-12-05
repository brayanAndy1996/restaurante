// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 8a, falla F6 (criterio 65): una confirmación en vuelo puede terminar `ABIERTA`
// después de que el cierre Z ya cerró el único turno de la sucursal.
// La carrera: un pedido web `PENDIENTE` está a punto de vencer; se confirma con el reloj justo antes del vencimiento y la
// confirmación queda esperando un candado (aquí, otra conexión retiene el producto de la línea). Mientras espera, el
// reloj pasa el vencimiento y se cierra el turno: la Z no cuenta el pedido (vencido para su lectura) y cierra. Al soltar el
// candado, la confirmación sigue y deja la orden `ABIERTA` en una sucursal sin ningún turno abierto, donde nadie puede
// cobrarla.
//
// Lo que se afirma (plan, "Decisiones tras la ronda 2"): confirmar y el cierre Z se serializan por el turno (una lo toma
// `FOR SHARE`, la otra `FOR UPDATE`), así que cualquiera sea el orden en que terminen, NUNCA queda una orden `ABIERTA` en
// una sucursal sin un turno `ABIERTO`, y ninguna de las dos responde 500.
// Hoy falla: la Z responde 200 y cierra el turno mientras la confirmación espera, y la confirmación termina con 200 y la
// orden `ABIERTA` sin turno abierto.
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cerrarTurnoCrudo, conteo } from '../caja-critica/fabrica-caja';
import { crearPersona } from '../carta-critica/fabrica-permisos-carta';
import { sesionContrasena } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  abrirCajaEn,
  arrancarDelivery,
  comoCaja,
  configDeEjemplo,
  configurarLugar,
  confirmar,
  crearOk,
  cuerpoW2,
  prepararMundo,
  ventanaNueva,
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

beforeEach(async () => {
  await ventanaNueva(await mundo());
});

// ------------------------------------------------------------------------------------------------
// Una sucursal con un único turno abierto (S3 de A, con su caja y su Cajero)
// ------------------------------------------------------------------------------------------------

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

const MOTIVOS = { EFECTIVO: 'x', TARJETA_CREDITO: 'x', TARJETA_DEBITO: 'x', YAPE: 'x', PLIN: 'x' };

/** Cierra el turno (la Z) con un conteo que no cuadra, con motivo en cada medio. */
const cerrarZ = async (d: DeS3, token: string) =>
  cerrarTurnoCrudo(comoCaja(ctx), token, d.turnoId, conteo({}, MOTIVOS));

/** Cuántos procesos de la base esperan hoy un candado de fila (la confirmación o la Z detenidas). */
async function esperandoCandado(): Promise<number> {
  const { rows } = await admin.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`,
  );
  return rows[0]!.n;
}

async function esperarHasta(condicion: () => Promise<boolean>, que: string): Promise<void> {
  const limite = Date.now() + 15_000;
  while (Date.now() < limite) {
    if (await condicion()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`No se logró a tiempo: ${que}`);
}

const pausa = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Órdenes `ABIERTA` o `EN_PRECUENTA` de la sucursal. */
async function ordenesAbiertas(sucursalId: string): Promise<{ id: string; estado: string }[]> {
  const { rows } = await admin.query<{ id: string; estado: string }>(
    `SELECT id, estado FROM orden WHERE sucursal_id = $1 AND estado IN ('ABIERTA', 'EN_PRECUENTA')`,
    [sucursalId],
  );
  return rows;
}

async function turnosAbiertos(sucursalId: string): Promise<number> {
  const { rows } = await admin.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM turno WHERE sucursal_id = $1 AND estado = 'ABIERTO'`,
    [sucursalId],
  );
  return rows[0]!.n;
}

describe('F6 · confirmar y cerrar el turno (Z) se serializan: nunca queda una orden ABIERTA sin turno abierto', () => {
  it('la confirmación espera un candado, el reloj pasa el vencimiento y la Z intenta cerrar: al soltar, el estado es consistente', async () => {
    const w = await mundo();
    const d = await s3();
    const sucursalId = d.lugar.sucursalId;
    const cuerpo = cuerpoW2(w.A);
    const p = await crearOk(ctx, d.lugar, cuerpo);
    const productoId = cuerpo.lineas[0]!.productoId;

    // Justo antes del vencimiento (1 ms): el pedido sigue vigente. La sesión se abre con ese reloj.
    ctx.reloj.fijar(new Date(p.venceEn).getTime() - 1);
    const tokenConfirma = await d.token();

    // Otra conexión retiene el producto de la línea: la confirmación empezará y quedará esperando ese candado.
    await retenedor.query('BEGIN');
    await retenedor.query(`SELECT id FROM producto WHERE id = $1 FOR UPDATE`, [productoId]);

    let confirmacion: ReturnType<typeof confirmar> | undefined;
    let cierre: ReturnType<typeof cerrarZ> | undefined;
    try {
      confirmacion = confirmar(ctx, tokenConfirma, p.id, {
        lineas: cuerpo.lineas.map((l, posicion) => ({ posicion, cantidad: l.cantidad })),
      });
      // Evita un rechazo sin manejar si falla antes de que la esperemos.
      confirmacion.then(
        () => undefined,
        () => undefined,
      );
      await esperarHasta(
        async () => (await esperandoCandado()) >= 1,
        'la confirmación debe quedar esperando el candado del producto de la línea',
      );

      // Mientras espera: el pedido vence y se cierra el turno. La Z se lanza ya, con la confirmación detenida.
      ctx.reloj.fijar(new Date(p.venceEn).getTime() + 1);
      const tokenZ = await d.token();
      cierre = cerrarZ(d, tokenZ);
      cierre.then(
        () => undefined,
        () => undefined,
      );
      // Con la corrección la Z espera a la confirmación (el turno); sin ella termina ya. Se le da un momento a ambas.
      await Promise.race([cierre, pausa(1_500)]);
    } finally {
      // Suelta el candado para que la confirmación (y la Z, si estaba esperándola) puedan seguir.
      await retenedor.query('ROLLBACK');
    }

    const resConfirmacion = await confirmacion!;
    const resCierre = await cierre!;

    // Ninguna de las dos revienta.
    expect(
      resConfirmacion.status,
      `confirmar: ${resConfirmacion.status} ${resConfirmacion.text}`,
    ).toBeLessThan(500);
    expect(resCierre.status, `Z: ${resCierre.status} ${resCierre.text}`).toBeLessThan(500);
    // Un cierre exitoso es 200; si la confirmación ganó el turno, la Z responde 409 CIERRE_BLOQUEADO (la orden quedó abierta).
    expect([200, 409], `Z: ${resCierre.status} ${resCierre.text}`).toContain(resCierre.status);
    if (resCierre.status === 409) expect(resCierre.body.codigo).toBe('CIERRE_BLOQUEADO');

    // La invariante: ninguna orden ABIERTA en una sucursal sin turno abierto.
    const abiertas = await ordenesAbiertas(sucursalId);
    const turnos = await turnosAbiertos(sucursalId);
    expect(
      abiertas.length === 0 || turnos > 0,
      `órdenes abiertas: ${JSON.stringify(abiertas)}; turnos abiertos: ${turnos}; confirmar ${resConfirmacion.status}; Z ${resCierre.status}`,
    ).toBe(true);

    // Y los dos resultados cuentan la misma historia.
    const { rows } = await admin.query<{ estado: string }>(
      `SELECT estado FROM orden WHERE id = $1`,
      [p.id],
    );
    const estadoFinal = rows[0]!.estado;
    if (resCierre.status === 200) {
      // El turno se cerró: la orden no puede estar abierta (o la confirmación falló limpiamente y no la dejó así).
      expect(estadoFinal, 'con el turno cerrado la orden no puede quedar ABIERTA').not.toBe(
        'ABIERTA',
      );
      expect(resConfirmacion.status, 'una confirmación sin turno no puede responder 200').not.toBe(
        200,
      );
    } else {
      // La confirmación ganó el turno: la orden quedó abierta y el turno sigue abierto.
      expect(resConfirmacion.status, `confirmar: ${resConfirmacion.text}`).toBe(200);
      expect(estadoFinal).toBe('ABIERTA');
      expect(turnos).toBe(1);
    }
  });
});
