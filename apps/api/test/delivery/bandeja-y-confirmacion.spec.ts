// Historia 008, grupo C3 (T12 a T14) · pruebas del desarrollador (no protegidas) de lo que las protegidas de
// `delivery-critica/` no recorren a fondo:
// - criterio 62: mover, unir y la pre-cuenta de un pedido para llevar o delivery abierto responden 409 `ORDEN_SIN_MESA`;
// - criterio 33: la bandeja (sus tres listas, el `ETag` y que las consultas no dependan de cuántos pedidos haya);
// - criterio 63: reimprimir el ticket del pedido (y sus 409);
// - criterio 64: la comanda y el KDS de un pedido para llevar.
import { cocinaRespuestaSchema, bandejaRespuestaSchema } from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { contarConsultas } from '../pedidos/ayudas-pedidos';
import { abrirCliente } from '../utilidades';
import {
  MINUTO,
  arrancarDelivery,
  bandeja,
  comoCaja,
  conteoDeOrden,
  confirmar,
  confirmarOk,
  crearOk,
  cuerpoW1,
  cuerpoW2,
  esperarError,
  exigirEstado,
  filaOrden,
  huellaDePedidos,
  lineasTalCual,
  llamar,
  ponerImpresoraDeCaja,
  prepararMundo,
  rechazarOk,
  s1,
  trabajosDeTipo,
  ventanaNueva,
  type AppInventario,
  type Lugar,
  type MundoDelivery,
} from '../delivery-critica/fabrica-delivery';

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
  const w = await mundo();
  await ventanaNueva(w);
  await normalizar(w.A.base, admin);
});

const L = async (): Promise<Lugar> => s1((await mundo()).A);
const cajero = async (): Promise<string> => (await mundo()).A.base.t.cajero;

async function w1Confirmado() {
  const w = await mundo();
  const cuerpo = cuerpoW1(w.A);
  const p = await crearOk(ctx, await L(), cuerpo);
  await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
  return { w, cuerpo, p };
}

describe('criterio 62 · solo las mesas se mueven, se unen y tienen pre-cuenta', () => {
  it('un DELIVERY y un PARA_LLEVAR abiertos responden 409 ORDEN_SIN_MESA en mover, unir y pre-cuenta, sin cambiar nada', async () => {
    const w = await mundo();
    const delivery = (await w1Confirmado()).p;
    const cuerpo2 = cuerpoW2(w.A);
    const paraLlevar = await crearOk(ctx, await L(), cuerpo2);
    await confirmarOk(ctx, await cajero(), paraLlevar.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const mozo = w.A.base.t.mozo;
    for (const id of [delivery.id, paraLlevar.id]) {
      esperarError(
        await llamar(ctx, mozo, {
          metodo: 'post',
          ruta: `/ordenes/${id}/movimiento`,
          cuerpo: { mesaDestinoId: randomUUID() },
        }),
        409,
        'ORDEN_SIN_MESA',
      );
      esperarError(
        await llamar(ctx, mozo, {
          metodo: 'post',
          ruta: `/ordenes/${id}/union`,
          cuerpo: { mesaIds: [randomUUID()] },
        }),
        409,
        'ORDEN_SIN_MESA',
      );
      esperarError(
        await llamar(ctx, mozo, {
          metodo: 'post',
          ruta: `/ordenes/${id}/precuentas`,
          cuerpo: { id: randomUUID() },
          cabeceras: { 'Idempotency-Key': randomUUID() },
        }),
        409,
        'ORDEN_SIN_MESA',
      );
    }
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });
});

describe('criterio 33 · la bandeja', () => {
  it('arma las tres listas: por confirmar (del más antiguo al más nuevo), en curso (por número) y recientes (la más reciente primero)', async () => {
    const w = await mundo();
    const l = await L();
    const t = await cajero();
    const a = await crearOk(ctx, l, cuerpoW2(w.A));
    ctx.reloj.avanzar(MINUTO);
    const b = await crearOk(ctx, l, cuerpoW2(w.A));
    ctx.reloj.avanzar(MINUTO);
    const c = await crearOk(ctx, l, cuerpoW2(w.A));
    const d = await crearOk(ctx, l, cuerpoW2(w.A));
    await confirmarOk(ctx, t, c.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    await confirmarOk(ctx, t, d.id, { lineas: [{ posicion: 0, cantidad: 2 }] });
    ctx.reloj.avanzar(MINUTO);
    await rechazarOk(ctx, t, a.id, 'Se agotó');
    ctx.reloj.avanzar(MINUTO);
    await rechazarOk(ctx, t, b.id, 'Pedido falso');

    const res = await bandeja(ctx, t);
    exigirEstado(res, 200, 'GET /pedidos');
    const lista = bandejaRespuestaSchema.parse(res.body);
    expect(lista.ahora).toBe(ctx.reloj.ahora().toISOString());
    // La sucursal es la de todo el archivo: se miran solo los pedidos de esta prueba.
    const mios = new Set([a.id, b.id, c.id, d.id]);
    const solo = <T extends { ordenId: string }>(filas: T[]): T[] =>
      filas.filter((p) => mios.has(p.ordenId));
    expect(solo(lista.porConfirmar)).toEqual([]);
    expect(solo(lista.enCurso).map((p) => p.ordenId)).toEqual([c.id, d.id]);
    expect(solo(lista.enCurso)[0]).toMatchObject({
      numero: c.numero,
      tipo: 'PARA_LLEVAR',
      canal: 'WEB',
      estado: 'ABIERTA',
      cliente: { nombre: 'Juan Pérez' },
      distrito: null,
      total: '28.00',
      saldo: '28.00',
      venceEn: c.venceEn,
    });
    expect(solo(lista.enCurso)[0]!.confirmadoEn).not.toBeNull();
    expect(solo(lista.enCurso)[1]).toMatchObject({ total: '56.00', saldo: '56.00' });
    // Las recientes: la última en cambiar primero; el rechazado sin cuenta lleva lo que vio el cliente.
    expect(solo(lista.recientes).map((p) => p.ordenId)).toEqual([b.id, a.id]);
    expect(solo(lista.recientes)[0]).toMatchObject({
      estado: 'RECHAZADA',
      total: '28.00',
      saldo: null,
      confirmadoEn: null,
    });

    // Un pendiente nuevo sale en "por confirmar" con su vencimiento; más tarde sale vencido en "recientes" sin escribir.
    const e = await crearOk(ctx, l, cuerpoW1(w.A));
    const con = bandejaRespuestaSchema.parse((await bandeja(ctx, t)).body);
    expect(con.porConfirmar.map((p) => p.ordenId)).toEqual([e.id]);
    expect(con.porConfirmar[0]).toMatchObject({
      tipo: 'DELIVERY',
      distrito: 'Miraflores',
      total: '59.80',
      saldo: null,
      venceEn: e.venceEn,
      confirmadoEn: null,
    });
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, t);
    ctx.reloj.fijar(new Date(e.venceEn));
    const vencida = bandejaRespuestaSchema.parse((await bandeja(ctx, t)).body);
    expect(vencida.porConfirmar).toEqual([]);
    expect(vencida.recientes[0]).toMatchObject({ ordenId: e.id, estado: 'VENCIDA' });
    expect((await filaOrden(admin, e.id))!.estado).toBe('PENDIENTE');
  });

  it('lleva ETag: 304 con If-None-Match igual y otro ETag cuando algo cambia (no cuenta la hora)', async () => {
    const w = await mundo();
    const l = await L();
    const t = await cajero();
    const a = await crearOk(ctx, l, cuerpoW2(w.A));
    const primera = await bandeja(ctx, t);
    exigirEstado(primera, 200, 'GET /pedidos');
    const etag = primera.headers.etag as string;
    expect(etag).toBeTruthy();
    ctx.reloj.avanzar(MINUTO);
    const igual = await bandeja(ctx, t, { 'If-None-Match': etag });
    expect(igual.status, igual.text).toBe(304);
    await confirmarOk(ctx, t, a.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    const cambio = await bandeja(ctx, t, { 'If-None-Match': etag });
    expect(cambio.status, cambio.text).toBe(200);
    expect(cambio.headers.etag).not.toBe(etag);
  });

  it('hace las mismas consultas con pocos y con muchos pedidos, y con la bandeja vacía', async () => {
    const w = await mundo();
    const l = await L();
    const t = await cajero();
    const medir = async () =>
      (await contarConsultas(comoCaja(ctx) as never, () => bandeja(ctx, t))).consultas;
    const vacia = await medir();
    for (let i = 0; i < 3; i += 1) await crearOk(ctx, l, cuerpoW2(w.A));
    const confirmado = await crearOk(ctx, l, cuerpoW2(w.A));
    await confirmarOk(ctx, t, confirmado.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    const pocos = await medir();
    for (let i = 0; i < 12; i += 1) await crearOk(ctx, l, cuerpoW2(w.A));
    for (let i = 0; i < 3; i += 1) {
      const p = await crearOk(ctx, l, cuerpoW2(w.A));
      await confirmarOk(ctx, t, p.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    }
    const muchos = await medir();
    expect(pocos).toBe(vacia);
    expect(muchos).toBe(pocos);
  });
});

describe('criterio 63 · reimprimir el ticket del pedido', () => {
  it('sin impresora de caja es 409 SIN_IMPRESORA; con ella, 201 con un trabajo PEDIDO marcado REIMPRESIÓN y los montos de ahora; un pendiente es 409 PEDIDO_CERRADO', async () => {
    const w = await mundo();
    const t = await cajero();
    const { p, cuerpo } = await w1Confirmado();
    const ticket = (id: string) =>
      llamar(ctx, t, {
        metodo: 'post',
        ruta: `/pedidos/${id}/ticket`,
        cabeceras: { 'Idempotency-Key': randomUUID() },
      });

    // Sin impresora de caja: la confirmación se hizo igual y no hay trabajo.
    expect(await trabajosDeTipo(admin, s1(w.A).sucursalId, 'PEDIDO', p.id)).toHaveLength(0);
    esperarError(await ticket(p.id), 409, 'SIN_IMPRESORA');

    await ponerImpresoraDeCaja(w, w.A, s1(w.A));
    // Una adición cambia los montos: la reimpresión lleva los de ese momento.
    const adicion = await llamar(ctx, w.A.base.t.mozo, {
      metodo: 'post',
      ruta: `/ordenes/${p.id}/envios`,
      cuerpo: {
        id: randomUUID(),
        lineas: [
          {
            productoId: w.A.base.carta.gaseosa,
            modificadorIds: [],
            cantidad: 1,
            tiempo: 1,
            paraLlevar: true,
          },
        ],
      },
      cabeceras: { 'Idempotency-Key': randomUUID() },
    });
    exigirEstado(adicion, 201, 'adición al delivery');
    const res = await ticket(p.id);
    exigirEstado(res, 201, 'reimprimir el ticket');
    expect(res.body).toMatchObject({ impresion: 'EN_COLA' });
    const trabajos = await trabajosDeTipo(admin, s1(w.A).sucursalId, 'PEDIDO', p.id);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0]!.id).toBe(res.body.trabajoId);
    const texto = JSON.stringify(trabajos[0]!.documento);
    expect(texto).toContain('REIMPRESI');
    expect(texto).toContain(`DELIVERY ${p.numero}`);
    expect(texto).toContain('68.80'); // 59.80 + la Gaseosa agregada
    expect(texto).toContain('No es un comprobante');

    // Un pendiente (y uno rechazado o vencido) no tiene ticket.
    const pendiente = await crearOk(ctx, await L(), cuerpoW2(w.A));
    esperarError(await ticket(pendiente.id), 409, 'PEDIDO_CERRADO');
    await rechazarOk(ctx, t, pendiente.id, 'Pedido falso');
    const rechazado = await ticket(pendiente.id);
    esperarError(rechazado, 409, 'PEDIDO_CERRADO');
    expect(rechazado.body.estado).toBe('RECHAZADA');
    void cuerpo;
  });
});

describe('criterio 64 · la comanda de un pedido para llevar', () => {
  it('el KDS muestra "PARA_LLEVAR", el número del pedido y el cliente en lugar de la mesa y el mozo', async () => {
    const w = await mundo();
    const p = await crearOk(
      ctx,
      await L(),
      cuerpoW2(w.A, { cliente: { nombre: 'Juan Pérez', telefono: '912 345 678' } }),
    );
    await confirmarOk(ctx, await cajero(), p.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    const res = await llamar(ctx, w.A.base.t.cocina, { metodo: 'get', ruta: '/cocina/comandas' });
    exigirEstado(res, 200, 'GET /cocina/comandas');
    const kds = cocinaRespuestaSchema.parse(res.body);
    const deLaOrden = kds.pendientes.filter((c) => c.orden.id === p.id);
    expect(deLaOrden.length).toBeGreaterThanOrEqual(1);
    for (const c of deLaOrden) {
      expect(c.orden).toMatchObject({
        tipo: 'PARA_LLEVAR',
        numeroPedido: p.numero,
        cliente: 'Juan Pérez',
        mozo: null,
        mesas: [],
      });
    }
    expect(await conteoDeOrden(admin, p.id)).toMatchObject({ envios: 1, items: 1 });
    void confirmar;
  });
});
