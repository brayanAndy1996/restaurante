// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P5 · Cierre de caja con pedidos pendientes (ruta crítica), criterios 65 y 66 (RF-55, pregunta 7):
// - 65: el último turno abierto de la sucursal con un pedido web pendiente vigente responde 409 `CIERRE_BLOQUEADO` con
//   `ordenes` contándolo y nada cambia; con el pedido vencido (con `RelojManual`, guardado o sin guardar), rechazado, o
//   confirmado y cobrado, el cierre procede; el borde de los 30 minutos;
// - 66: un `PARA_LLEVAR` o `DELIVERY` `ABIERTA` ya bloquea la Z como en 006 y `ordenes` los cuenta.
// Hoy `hayOrdenesAbiertas` no cuenta los pendientes y las rutas nuevas lanzan "No implementado": las pruebas fallan por
// eso.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cerrarTurnoCrudo, cobrar, conteo, abrirTurno, caja } from '../caja-critica/fabrica-caja';
import { crearPersona } from '../carta-critica/fabrica-permisos-carta';
import { sesionContrasena } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  MINUTO,
  abrirCajaEn,
  arrancarDelivery,
  bandeja,
  celularNuevo,
  comoCaja,
  configDeEjemplo,
  configurarLugar,
  confirmar,
  crearOk,
  cuerpoT1,
  cuerpoW2,
  efectivo,
  esperarError,
  exigirEstado,
  filaOrden,
  llamar,
  prepararMundo,
  rechazar,
  registrarPorTelefono,
  ventanaNueva,
  type AppInventario,
  type Lugar,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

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

beforeEach(async () => {
  await ventanaNueva(await mundo());
});

// ------------------------------------------------------------------------------------------------
// S3 de A con su caja, su turno y su Cajero (los demás lugares quedan fuera de la prueba)
// ------------------------------------------------------------------------------------------------

interface DeS3 {
  lugar: Lugar;
  /** Una sesión nueva del Cajero de S3. */
  token: () => Promise<string>;
  /** Abre un turno nuevo en la caja de S3 y devuelve su id. */
  abrirTurno: () => Promise<string>;
}
let s3Pendiente: Promise<DeS3> | undefined;
async function s3(): Promise<DeS3> {
  s3Pendiente ??= (async () => {
    const w = await mundo();
    const lugar = await configurarLugar(ctx, w.A, 'S3', 'san-borja', configDeEjemplo(w.A.delivery));
    const persona = await crearPersona(w.A.base.ctx, w.A.base.t.admin, [
      { sucursalId: lugar.sucursalId, rol: 'CAJERO' },
    ]);
    const token = () => sesionContrasena(ctx, persona, lugar.sucursalId);
    const primero = await abrirCajaEn(w, w.A, lugar, await token());
    let primera = true;
    return {
      lugar,
      token,
      abrirTurno: async () => {
        if (primera) {
          primera = false;
          return primero.turnoId;
        }
        return abrirTurno(comoCaja(ctx), await token(), primero.cajaId, '100.00');
      },
    };
  })();
  return s3Pendiente;
}

const MOTIVOS = { EFECTIVO: 'x', TARJETA_CREDITO: 'x', TARJETA_DEBITO: 'x', YAPE: 'x', PLIN: 'x' };

/** Cierra el turno con un conteo que no cuadra (con motivo en cada medio). */
const cerrar = async (d: DeS3, turnoId: string) =>
  cerrarTurnoCrudo(comoCaja(ctx), await d.token(), turnoId, conteo({}, MOTIVOS));

const estadoDelTurno = async (turnoId: string): Promise<string> =>
  (await admin.query<{ estado: string }>(`SELECT estado FROM turno WHERE id = $1`, [turnoId]))
    .rows[0]!.estado;

/** Lo que la sucursal tiene abierto o pendiente vigente en `orden` ahora (para no depender de pruebas anteriores). */
const bloqueantes = async (sucursalId: string): Promise<number> =>
  (
    await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM orden
        WHERE sucursal_id = $1
          AND (estado IN ('ABIERTA', 'EN_PRECUENTA') OR (estado = 'PENDIENTE' AND vence_en > $2))`,
      [sucursalId, ctx.reloj.ahora()],
    )
  ).rows[0]!.n;

const lineasLomo = (w: MundoDelivery, cantidad = 2) => [
  { productoId: w.A.base.carta.lomo, modificadorIds: [w.A.base.carta.mod['3/4']], cantidad },
];

/** Deja la sucursal sin pedidos pendientes ni abiertos: rechaza los pendientes y anula los abiertos. */
async function limpiar(d: DeS3): Promise<void> {
  const w = await mundo();
  const token = await d.token();
  const lista = await bandeja(ctx, token);
  exigirEstado(lista, 200, 'GET /pedidos');
  for (const p of lista.body.porConfirmar as { ordenId: string }[]) {
    exigirEstado(
      await rechazar(ctx, token, p.ordenId, { motivo: 'Limpieza de la prueba' }),
      200,
      'rechazar',
    );
  }
  const admin3 = await sesionContrasena(ctx, w.m.e.A.base.admin, d.lugar.sucursalId);
  for (const p of lista.body.enCurso as { ordenId: string }[]) {
    exigirEstado(
      await llamar(ctx, admin3, {
        metodo: 'post',
        ruta: `/ordenes/${p.ordenId}/anulacion`,
        cuerpo: { motivo: 'Limpieza de la prueba', destinoStock: 'VUELVE' },
        cabeceras: { 'Idempotency-Key': randomUUID() },
      }),
      200,
      'anular',
    );
  }
}

// ===================================================================================================
// Criterio 65 · los pendientes vigentes bloquean la Z
// ===================================================================================================

describe('criterio 65 · los pedidos web pendientes vigentes bloquean el cierre', () => {
  it('el único turno abierto con un pedido pendiente vigente responde 409 CIERRE_BLOQUEADO con ordenes que lo cuenta y nada cambia', async () => {
    const w = await mundo();
    const d = await s3();
    await limpiar(d);
    const turnoId = await d.abrirTurno();
    const p = await crearOk(ctx, d.lugar, cuerpoW2(w.A));
    expect(await bloqueantes(d.lugar.sucursalId)).toBe(1);
    const res = await cerrar(d, turnoId);
    esperarError(res, 409, 'CIERRE_BLOQUEADO');
    expect(res.body.ordenes).toBe(1);
    expect(await estadoDelTurno(turnoId)).toBe('ABIERTO');
    expect(
      (await admin.query(`SELECT 1 FROM turno_conteo WHERE turno_id = $1`, [turnoId])).rows,
    ).toEqual([]);
    expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
    // Con el pedido rechazado el cierre procede.
    await limpiar(d);
    exigirEstado(await cerrar(d, turnoId), 200, 'cerrar sin pendientes');
    expect(await estadoDelTurno(turnoId)).toBe('CERRADO');
  });

  it('dos pendientes vigentes se cuentan: ordenes es 2', async () => {
    const w = await mundo();
    const d = await s3();
    await limpiar(d);
    const turnoId = await d.abrirTurno();
    await crearOk(ctx, d.lugar, cuerpoW2(w.A));
    await crearOk(ctx, d.lugar, cuerpoW2(w.A));
    const res = await cerrar(d, turnoId);
    esperarError(res, 409, 'CIERRE_BLOQUEADO');
    expect(res.body.ordenes).toBe(2);
    await limpiar(d);
    exigirEstado(await cerrar(d, turnoId), 200, 'cerrar sin pendientes');
  });

  it('un pedido vencido sin guardar (la base lo tiene PENDIENTE) no bloquea: a los 30:00.000 el cierre procede', async () => {
    const w = await mundo();
    const d = await s3();
    await limpiar(d);
    const turnoId = await d.abrirTurno();
    const p = await crearOk(ctx, d.lugar, cuerpoW2(w.A));
    // A los 29:59.999 sigue vigente y bloquea.
    ctx.reloj.fijar(new Date(p.venceEn).getTime() - 1);
    const antes = await cerrar(d, turnoId);
    esperarError(antes, 409, 'CIERRE_BLOQUEADO');
    expect(antes.body.ordenes).toBe(1);
    // A los 30:00.000 ya venció, sin que nadie lo haya tocado: el cierre procede.
    ctx.reloj.fijar(new Date(p.venceEn));
    expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
    exigirEstado(await cerrar(d, turnoId), 200, 'cerrar con el pendiente vencido');
    expect(await estadoDelTurno(turnoId)).toBe('CERRADO');
  });

  it('un pedido vencido ya guardado como VENCIDA no bloquea', async () => {
    const w = await mundo();
    const d = await s3();
    await limpiar(d);
    const turnoId = await d.abrirTurno();
    const p = await crearOk(ctx, d.lugar, cuerpoW2(w.A));
    ctx.reloj.fijar(new Date(p.venceEn).getTime() - 5 * MINUTO);
    const t = await d.token();
    await bandeja(ctx, t);
    ctx.reloj.fijar(new Date(p.venceEn));
    esperarError(
      await confirmar(ctx, await d.token(), p.id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
      409,
      'PEDIDO_VENCIDO',
    );
    expect((await filaOrden(admin, p.id))!.estado).toBe('VENCIDA');
    exigirEstado(await cerrar(d, turnoId), 200, 'cerrar con el pendiente ya guardado como vencido');
  });

  it('un pedido rechazado no bloquea', async () => {
    const w = await mundo();
    const d = await s3();
    await limpiar(d);
    const turnoId = await d.abrirTurno();
    const p = await crearOk(ctx, d.lugar, cuerpoW2(w.A));
    esperarError(await cerrar(d, turnoId), 409, 'CIERRE_BLOQUEADO');
    exigirEstado(
      await rechazar(ctx, await d.token(), p.id, { motivo: 'Pedido falso' }),
      200,
      'rechazar',
    );
    exigirEstado(await cerrar(d, turnoId), 200, 'cerrar con el pedido rechazado');
  });

  it('un pedido confirmado y cobrado no bloquea; confirmado sin cobrar sí (criterio 66)', async () => {
    const w = await mundo();
    const d = await s3();
    await limpiar(d);
    const turnoId = await d.abrirTurno();
    const p = await crearOk(ctx, d.lugar, cuerpoW2(w.A));
    const token = await d.token();
    exigirEstado(
      await confirmar(ctx, token, p.id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
      200,
      'confirmar',
    );
    // ABIERTA: bloquea como una mesa abierta (criterio 66).
    const abierta = await cerrar(d, turnoId);
    esperarError(abierta, 409, 'CIERRE_BLOQUEADO');
    expect(abierta.body.ordenes).toBe(1);
    await cobrar(
      comoCaja(ctx),
      token,
      { ordenId: p.id },
      { turnoId, total: '28.00', pagos: [efectivo('28.00')] },
    );
    expect((await filaOrden(admin, p.id))!.estado).toBe('CERRADA');
    exigirEstado(await cerrar(d, turnoId), 200, 'cerrar con el pedido cobrado');
  });
});

// ===================================================================================================
// Criterio 66 · los confirmados bloquean como siempre
// ===================================================================================================

describe('criterio 66 · un PARA_LLEVAR o DELIVERY abierto bloquea la Z como en 006', () => {
  it('un DELIVERY registrado por teléfono (ABIERTA) bloquea y ordenes lo cuenta; con un pendiente y el abierto, ordenes es 2', async () => {
    const w = await mundo();
    const d = await s3();
    await limpiar(d);
    const turnoId = await d.abrirTurno();
    const token = await d.token();
    const t1 = cuerpoT1(w.A, { lineas: lineasLomo(w, 2), pago: { forma: 'EFECTIVO' } });
    exigirEstado(await registrarPorTelefono(ctx, token, t1), 201, 'registrar T1');
    const solo = await cerrar(d, turnoId);
    esperarError(solo, 409, 'CIERRE_BLOQUEADO');
    expect(solo.body.ordenes).toBe(1);
    await crearOk(ctx, d.lugar, cuerpoW2(w.A));
    const dos = await cerrar(d, turnoId);
    esperarError(dos, 409, 'CIERRE_BLOQUEADO');
    expect(dos.body.ordenes).toBe(2);
    expect(await estadoDelTurno(turnoId)).toBe('ABIERTO');
    await limpiar(d);
    exigirEstado(await cerrar(d, turnoId), 200, 'cerrar tras limpiar');
  });

  it('un PARA_LLEVAR registrado por teléfono (ABIERTA) bloquea', async () => {
    const w = await mundo();
    const d = await s3();
    await limpiar(d);
    const turnoId = await d.abrirTurno();
    const cuerpo = cuerpoW2(w.A, {
      consentimiento: false,
      cliente: { nombre: 'Ana', telefono: celularNuevo() },
    });
    exigirEstado(await registrarPorTelefono(ctx, await d.token(), cuerpo), 201, 'registrar recojo');
    const res = await cerrar(d, turnoId);
    esperarError(res, 409, 'CIERRE_BLOQUEADO');
    expect(res.body.ordenes).toBe(1);
    await limpiar(d);
    exigirEstado(await cerrar(d, turnoId), 200, 'cerrar tras limpiar');
  });

  it('con otro turno abierto en la sucursal, el cierre procede aunque haya un pendiente vigente (solo el último se bloquea)', async () => {
    const w = await mundo();
    const d = await s3();
    await limpiar(d);
    const primero = await d.abrirTurno();
    const token = await d.token();
    const caja2 = await caja(
      comoCaja(ctx),
      w.A.base.t.admin,
      d.lugar.sucursalId,
      `Caja ${randomUUID().slice(0, 4)}`,
      {
        boleta: `B${Math.floor(100 + Math.random() * 800)}`,
      },
    );
    const supervisor = await crearPersona(w.A.base.ctx, w.A.base.t.admin, [
      { sucursalId: d.lugar.sucursalId, rol: 'SUPERVISOR' },
    ]);
    const tokenSup = await sesionContrasena(ctx, supervisor, d.lugar.sucursalId);
    const segundo = await abrirTurno(comoCaja(ctx), tokenSup, caja2, '50.00');
    const p = await crearOk(ctx, d.lugar, cuerpoW2(w.A));
    exigirEstado(await cerrar(d, primero), 200, 'cerrar el primero (hay otro abierto)');
    // El segundo es ahora el último: bloqueado mientras el pendiente siga vigente.
    const res = await cerrarTurnoCrudo(comoCaja(ctx), tokenSup, segundo, conteo({}, MOTIVOS));
    esperarError(res, 409, 'CIERRE_BLOQUEADO');
    expect(res.body.ordenes).toBe(1);
    exigirEstado(await rechazar(ctx, token, p.id, { motivo: 'Pedido falso' }), 200, 'rechazar');
    exigirEstado(
      await cerrarTurnoCrudo(comoCaja(ctx), tokenSup, segundo, conteo({}, MOTIVOS)),
      200,
      'cerrar el último',
    );
  });
});
