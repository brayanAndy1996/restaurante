// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P2 (parte 4) · Rechazar, anular y vencer un pedido web (ruta crítica), criterios 47 a 51:
// - 47: rechazar con su motivo obligatorio, quién lo rechazó, cuándo y el mensaje de WhatsApp; la réplica de la misma
//   persona con el mismo motivo; el rechazo de uno confirmado, ya rechazado o vencido;
// - 48: rechazar no toca nada más (ni envío, ni stock, ni ficha del cliente, ni devuelve el número) y publica
//   `pedido.cambio` con `RECHAZADA`;
// - 49: anular un `DELIVERY` confirmado con la ruta de 004: queda `ANULADA`, el stock vuelve o se pierde y el estado
//   público dice `ANULADO`;
// - 50 y 51: vencer a los 30 minutos al leer, guardar `VENCIDA` con `descartada_en` = `venceEn` sin importar quién la
//   guarde, sin evento y sin revivirla;
// - el trigger de la base rechaza volver a `PENDIENTE` y salir de `RECHAZADA` o `VENCIDA` por SQL directo.
// Hoy las rutas lanzan "No implementado" o responden 401, y la base no tiene los estados nuevos: las pruebas fallan por
// eso.
import { estadoPedidoPublicoSchema, rechazoRespuestaSchema } from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { enTransaccion, errorDe } from '../aislamiento/fabrica';
import { anularOrdenOk } from '../salon-critica/fabrica-p2';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { abrirCliente } from '../utilidades';
import {
  MINUTO,
  arrancarDelivery,
  bandeja,
  buscarCliente,
  celularNuevo,
  conEventos,
  conteoDeOrden,
  detalleOk,
  diaNuevo,
  confirmar,
  confirmarOk,
  crearOk,
  cuerpoW1,
  cuerpoW2,
  enviarPedido,
  esperarError,
  exigirEstado,
  filaEntrega,
  filaOrden,
  filaPedidoWeb,
  huellaDePedidos,
  lineasTalCual,
  llamar,
  personaConRol,
  prepararMundo,
  rechazar,
  rechazarOk,
  s1,
  saldoDe,
  ventanaNueva,
  verEstado,
  type AppInventario,
  type Lugar,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let apiCliente: Client;
let mundoPendiente: Promise<MundoDelivery> | undefined;
const mundo = (): Promise<MundoDelivery> => (mundoPendiente ??= prepararMundo(ctx));

beforeAll(async () => {
  ctx = await arrancarDelivery({ poolMax: 5 });
  admin = await abrirCliente('admin');
  apiCliente = await abrirCliente('api');
});

afterAll(async () => {
  await mundoPendiente?.then((w) => w.cierres.cerrarTodo()).catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await apiCliente?.end();
});

beforeEach(async () => {
  const w = await mundo();
  await ventanaNueva(w);
  await normalizar(w.A.base, admin);
});

const L = async (): Promise<Lugar> => s1((await mundo()).A);
const cajero = async (): Promise<string> => (await mundo()).A.base.t.cajero;

async function pendienteW2(cambios: Record<string, unknown> = {}) {
  const w = await mundo();
  const cuerpo = cuerpoW2(w.A, cambios);
  const p = await crearOk(ctx, await L(), cuerpo);
  return { w, cuerpo, p };
}

async function pendienteW1(cambios: Record<string, unknown> = {}) {
  const w = await mundo();
  const cuerpo = cuerpoW1(w.A, cambios);
  const p = await crearOk(ctx, await L(), cuerpo);
  return { w, cuerpo, p };
}

// ===================================================================================================
// Criterio 47 · rechazar
// ===================================================================================================

describe('criterio 47 · rechazar un pedido web', () => {
  it('responde 200 con el pedido RECHAZADA, quién lo rechazó, cuándo y el motivo, y el mensaje RECHAZADO con el enlace de WhatsApp', async () => {
    const { w, p } = await pendienteW1({
      cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' },
    });
    const res = await rechazar(ctx, await cajero(), p.id, { motivo: 'No llegamos a esa zona' });
    exigirEstado(res, 200, 'rechazar');
    const r = rechazoRespuestaSchema.parse(res.body);
    expect(r.pedido).toMatchObject({ ordenId: p.id, numero: p.numero, estado: 'RECHAZADA' });
    expect(r.pedido.rechazado).toEqual({
      por: { id: w.A.base.personas.cajero.id, nombre: w.A.base.personas.cajero.respuesta.nombre },
      en: ctx.reloj.ahora().toISOString(),
      motivo: 'No llegamos a esa zona',
    });
    expect(r.pedido.confirmado).toBeNull();
    const texto = `Hola Rosa Quispe, lo sentimos: no podemos atender tu pedido ${p.numero} de ${w.A.nombreCarta}. Motivo: No llegamos a esa zona.`;
    expect(r.mensaje).toEqual({
      tipo: 'RECHAZADO',
      texto,
      url: `https://wa.me/51987111222?text=${encodeURIComponent(texto)}`,
    });
  });

  it('guarda la orden RECHAZADA con descartada_en = ahora y el pedido con quién (usuario, sesión), cuándo y el motivo', async () => {
    const { w, p } = await pendienteW2();
    await rechazarOk(ctx, await cajero(), p.id, 'Pedido falso');
    const orden = (await filaOrden(admin, p.id))!;
    expect(orden.estado).toBe('RECHAZADA');
    expect(new Date(orden.descartada_en as string).getTime()).toBe(ctx.reloj.ahora().getTime());
    expect(orden.abierta_en).toBeNull();
    const pedido = (await filaPedidoWeb(admin, p.id))!;
    expect(pedido).toMatchObject({
      rechazado_por_usuario_id: w.A.base.personas.cajero.id,
      motivo_rechazo: 'Pedido falso',
      confirmado_por_usuario_id: null,
      confirmado_en: null,
    });
    expect(pedido.rechazado_por_sesion_id).not.toBeNull();
    expect(new Date(pedido.rechazado_en as string).getTime()).toBe(ctx.reloj.ahora().getTime());
  });

  it('el motivo es obligatorio (de 1 a 140): sin motivo, vacío, de 141 caracteres o con campos de más es 400 y no cambia nada', async () => {
    const { w, p } = await pendienteW2();
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    for (const cuerpo of [
      {},
      { motivo: '' },
      { motivo: '   ' },
      { motivo: 'x'.repeat(141) },
      { motivo: 'Pedido falso', empresaId: w.A.empresaId },
      { motivo: 'Pedido falso', extra: 1 },
    ]) {
      esperarError(await rechazar(ctx, await cajero(), p.id, cuerpo), 400, 'DATOS_INVALIDOS');
    }
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
    // El motivo de 140 caracteres sí vale.
    exigirEstado(
      await rechazar(ctx, await cajero(), p.id, { motivo: 'x'.repeat(140) }),
      200,
      'rechazar con 140',
    );
  });

  it('exige Idempotency-Key: sin ella es 400', async () => {
    const { p } = await pendienteW2();
    const res = await llamar(ctx, await cajero(), {
      metodo: 'post',
      ruta: `/pedidos/${p.id}/rechazo`,
      cuerpo: { motivo: 'Pedido falso' },
    });
    expect(res.status, res.text).toBe(400);
    expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
  });

  it('la réplica de la misma persona con el mismo motivo responde 200 con la respuesta original (también con otra Idempotency-Key), sin cambios ni eventos', async () => {
    const { w, p } = await pendienteW2();
    const t = await cajero();
    const primera = await rechazar(ctx, t, p.id, { motivo: 'Se agotó' });
    exigirEstado(primera, 200, 'rechazar');
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const { resultado, eventos } = await conEventos(ctx, async () => [
      await rechazar(ctx, t, p.id, { motivo: 'Se agotó' }),
      await rechazar(ctx, t, p.id, { motivo: 'Se agotó' }, randomUUID()),
    ]);
    for (const r of resultado) {
      exigirEstado(r, 200, 'réplica del rechazo');
      expect(r.body).toEqual(primera.body);
    }
    expect(eventos).toEqual([]);
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('otra persona, otro motivo o un pedido ya confirmado: 409 PEDIDO_CERRADO sin cambiar nada', async () => {
    const { w, p } = await pendienteW2();
    await rechazarOk(ctx, await cajero(), p.id, 'Se agotó');
    esperarError(
      await rechazar(ctx, w.A.base.t.supervisor, p.id, { motivo: 'Se agotó' }),
      409,
      'PEDIDO_CERRADO',
    );
    esperarError(
      await rechazar(ctx, await cajero(), p.id, { motivo: 'Pedido falso' }),
      409,
      'PEDIDO_CERRADO',
    );
    const confirmado = await pendienteW2();
    await confirmarOk(ctx, await cajero(), confirmado.p.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    const res = await rechazar(ctx, await cajero(), confirmado.p.id, { motivo: 'Se agotó' });
    esperarError(res, 409, 'PEDIDO_CERRADO');
    expect(res.body.estado).toBe('ABIERTA');
    expect((await filaOrden(admin, confirmado.p.id))!.estado).toBe('ABIERTA');
  });

  it('un pedido vencido es 409 PEDIDO_VENCIDO y queda guardado como VENCIDA', async () => {
    const { p } = await pendienteW2();
    const t = await cajero();
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, t);
    ctx.reloj.fijar(new Date(p.venceEn));
    const res = await rechazar(ctx, t, p.id, { motivo: 'Pedido falso' });
    esperarError(res, 409, 'PEDIDO_VENCIDO');
    const orden = (await filaOrden(admin, p.id))!;
    expect(orden.estado).toBe('VENCIDA');
    expect(new Date(orden.descartada_en as string).getTime()).toBe(new Date(p.venceEn).getTime());
    expect((await filaPedidoWeb(admin, p.id))!.rechazado_por_usuario_id).toBeNull();
  });

  it('un pedido de otra empresa, de otra sucursal o inexistente es 404', async () => {
    const w = await mundo();
    const deB = await crearOk(ctx, s1(w.B), cuerpoW2(w.B));
    const otra = await personaConRol(w, w.A, 'CAJERO', { sucursalId: w.A.base.S2 });
    const { p } = await pendienteW2();
    for (const [token, id] of [
      [await cajero(), deB.id],
      [await cajero(), randomUUID()],
      [otra.token, p.id],
    ] as const) {
      esperarError(
        await rechazar(ctx, token, id, { motivo: 'Pedido falso' }),
        404,
        'NO_ENCONTRADO',
      );
    }
    expect((await filaOrden(admin, deB.id))!.estado).toBe('PENDIENTE');
  });
});

// ===================================================================================================
// Criterio 48 · rechazar no toca nada más
// ===================================================================================================

describe('criterio 48 · rechazar no toca nada más', () => {
  it('no crea envío, ítems, comandas, trabajos ni movimientos de stock, no escribe la ficha del cliente y no devuelve el número', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    const { p } = await pendienteW1({ cliente: { nombre: 'Rosa Quispe', telefono } });
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    await rechazarOk(ctx, await cajero(), p.id, 'No llegamos a esa zona');
    const despues = await huellaDePedidos(admin, w.A.empresaId);
    for (const tabla of [
      'orden',
      'envio',
      'item',
      'comanda',
      'comanda_linea',
      'trabajo_impresion',
      'movimiento_kardex',
      'operacion_stock',
      'cliente',
      'cliente_direccion',
      'pedido_web',
      'entrega',
      'auditoria',
    ]) {
      expect(despues[tabla], tabla).toBe(antes[tabla]);
    }
    expect(despues.stock).toBe(antes.stock);
    expect(await conteoDeOrden(admin, p.id)).toEqual({
      envios: 0,
      items: 0,
      comandas: 0,
      trabajos: 0,
    });
    esperarError(await buscarCliente(ctx, await cajero(), telefono), 404, 'NO_ENCONTRADO');
    expect((await filaEntrega(admin, p.id))!.cliente_id).toBeNull();
    // El número no se devuelve: el siguiente pedido es otro.
    const siguiente = await crearOk(ctx, await L(), cuerpoW2(w.A));
    expect(siguiente.numero).toBeGreaterThan(p.numero);
    expect((await filaOrden(admin, p.id))!.numero_pedido).toBe(p.numero);
  });

  it('publica pedido.cambio con estado RECHAZADA en la sala de la sucursal y nada de cocina', async () => {
    const { w, p } = await pendienteW2();
    const { resultado, eventos } = await conEventos(ctx, async () =>
      rechazar(ctx, w.A.base.t.cajero, p.id, { motivo: 'Pedido falso' }),
    );
    exigirEstado(resultado, 200, 'rechazar');
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      nombre: 'pedido.cambio',
      empresaId: w.A.empresaId,
      sala: { tipo: 'sucursal', sucursalId: s1(w.A).sucursalId },
      datos: { ordenId: p.id, estado: 'RECHAZADA' },
    });
  });

  it('el pedido rechazado no se puede cobrar, anular ni comandar y el estado público dice RECHAZADO sin el motivo', async () => {
    const w = await mundo();
    const { p } = await pendienteW2();
    await rechazarOk(ctx, await cajero(), p.id, 'Pedido falso');
    const res = await verEstado(ctx, await L(), p.id);
    exigirEstado(res, 200, 'estado público');
    expect(estadoPedidoPublicoSchema.parse(res.body).estado).toBe('RECHAZADO');
    expect(res.text).not.toContain('Pedido falso');
    const comandar = await llamar(ctx, w.A.base.t.mozo, {
      metodo: 'post',
      ruta: `/ordenes/${p.id}/envios`,
      cuerpo: {
        id: randomUUID(),
        lineas: [{ productoId: w.A.base.carta.gaseosa, modificadorIds: [], cantidad: 1 }],
      },
      cabeceras: { 'Idempotency-Key': randomUUID() },
    });
    esperarError(comandar, 409, 'ORDEN_NO_ABIERTA');
  });
});

// ===================================================================================================
// Criterio 49 · anular un pedido confirmado
// ===================================================================================================

describe('criterio 49 · anular un DELIVERY confirmado con la ruta de 004', () => {
  const saldos = async (w: MundoDelivery) => ({
    hamburguesa: await saldoDe(admin, w.A.base.S1, w.A.base.carta.hamburguesa),
    gaseosa: await saldoDe(admin, w.A.base.S1, w.A.base.carta.gaseosa),
    incaKola: await saldoDe(admin, w.A.base.S1, w.A.base.carta.incaKola500),
  });

  it('con destino VUELVE, la orden queda ANULADA, el stock vuelve y el estado público dice ANULADO', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    expect(await saldos(w)).toEqual({ hamburguesa: 8, gaseosa: 11, incaKola: 22 });
    const res = await anularOrdenOk(w.A.base.ctx, w.A.base.t.supervisor, p.id, 'VUELVE');
    expect(res.body.estado).toBe('ANULADA');
    expect((await filaOrden(admin, p.id))!.estado).toBe('ANULADA');
    expect(await saldos(w)).toEqual({ hamburguesa: 10, gaseosa: 12, incaKola: 24 });
    const publico = await verEstado(ctx, await L(), p.id);
    exigirEstado(publico, 200, 'estado público de un anulado');
    expect(estadoPedidoPublicoSchema.parse(publico.body).estado).toBe('ANULADO');
  });

  it('con destino MERMA, la orden queda ANULADA y el stock no vuelve', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    await anularOrdenOk(w.A.base.ctx, w.A.base.t.supervisor, p.id, 'MERMA');
    expect((await filaOrden(admin, p.id))!.estado).toBe('ANULADA');
    expect(await saldos(w)).toEqual({ hamburguesa: 8, gaseosa: 11, incaKola: 22 });
  });

  it('la anulación aparece en la bandeja como reciente y no se puede volver a confirmar ni rechazar', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    await anularOrdenOk(w.A.base.ctx, w.A.base.t.supervisor, p.id, 'VUELVE');
    const lista = await bandeja(ctx, await cajero());
    exigirEstado(lista, 200, 'GET /pedidos');
    const reciente = (lista.body.recientes as { ordenId: string; estado: string }[]).find(
      (x) => x.ordenId === p.id,
    );
    expect(reciente?.estado).toBe('ANULADA');
    expect((lista.body.enCurso as { ordenId: string }[]).map((x) => x.ordenId)).not.toContain(p.id);
    esperarError(await rechazar(ctx, await cajero(), p.id, { motivo: 'x' }), 409, 'PEDIDO_CERRADO');
    esperarError(
      await confirmar(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) }),
      409,
      'PEDIDO_CERRADO',
    );
  });
});

// ===================================================================================================
// Criterios 50 y 51 · vencer
// ===================================================================================================

describe('criterio 50 · vencer a los 30 minutos', () => {
  it('se calcula al leer y se guarda como VENCIDA solo cuando alguien lo toca: un pedido nuevo con el mismo celular, confirmar o rechazar', async () => {
    const w = await mundo();
    const l = await L();
    const t = await cajero();
    const telefono = celularNuevo();
    const porCelular = await crearOk(
      ctx,
      l,
      cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } }),
    );
    const porConfirmar = await crearOk(ctx, l, cuerpoW2(w.A));
    const porRechazar = await crearOk(ctx, l, cuerpoW2(w.A));
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, t);
    ctx.reloj.avanzar(15 * MINUTO + 5_000); // todos vencieron
    // Solo leer no escribe.
    for (const p of [porCelular, porConfirmar, porRechazar]) {
      expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
    }
    const { eventos } = await conEventos(ctx, async () => {
      exigirEstado(
        await enviarPedido(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } })),
        201,
        'un pedido nuevo con el mismo celular',
      );
      esperarError(
        await confirmar(ctx, t, porConfirmar.id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
        409,
        'PEDIDO_VENCIDO',
      );
      esperarError(
        await rechazar(ctx, t, porRechazar.id, { motivo: 'Pedido falso' }),
        409,
        'PEDIDO_VENCIDO',
      );
    });
    // `descartada_en` es el mismo valor (venceEn) sin importar quién lo guardó.
    for (const p of [porCelular, porConfirmar, porRechazar]) {
      const orden = (await filaOrden(admin, p.id))!;
      expect(orden.estado, p.id).toBe('VENCIDA');
      expect(new Date(orden.descartada_en as string).getTime(), p.id).toBe(
        new Date(p.venceEn).getTime(),
      );
      expect(await conteoDeOrden(admin, p.id)).toEqual({
        envios: 0,
        items: 0,
        comandas: 0,
        trabajos: 0,
      });
    }
    // Vencer no publica eventos de cambio.
    expect(eventos.filter((e) => e.nombre === 'pedido.cambio')).toEqual([]);
  });

  it('un pedido vencido nunca llega a cocina y no descuenta stock', async () => {
    const w = await mundo();
    const { p } = await pendienteW1();
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const t = await cajero();
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, t);
    ctx.reloj.avanzar(15 * MINUTO);
    await confirmar(ctx, t, p.id, {
      lineas: [
        { posicion: 0, cantidad: 2 },
        { posicion: 1, cantidad: 1 },
      ],
    });
    const despues = await huellaDePedidos(admin, w.A.empresaId);
    for (const tabla of ['envio', 'item', 'comanda', 'trabajo_impresion', 'movimiento_kardex']) {
      expect(despues[tabla], tabla).toBe(antes[tabla]);
    }
    expect(despues.stock).toBe(antes.stock);
  });

  it('la hora de corte no vence al pendiente: vence por sus 30 minutos y conserva su número; la numeración del día siguiente empieza en 1', async () => {
    const w = await mundo();
    const l = await L();
    const p = await crearOk(ctx, l, cuerpoW2(w.A));
    await diaNuevo(w); // pasó la hora de corte: otro día operativo
    const d = await detalleOk(ctx, w.A.base.t.cajero, p.id);
    expect(d.estado).toBe('VENCIDA');
    expect(d.numero).toBe(p.numero);
    const nuevo = await crearOk(ctx, l, cuerpoW2(w.A));
    expect(nuevo.numero).toBe(1);
    expect((await filaOrden(admin, p.id))!.numero_pedido).toBe(p.numero);
  });
});

describe('criterio 51 · un pedido vencido no se revive', () => {
  it('no se puede confirmar ni rechazar (409 PEDIDO_VENCIDO) aunque pase más tiempo; el cliente puede volver a pedir con otro id', async () => {
    const w = await mundo();
    const { p } = await pendienteW2();
    const t = await cajero();
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, t);
    ctx.reloj.avanzar(16 * MINUTO);
    await bandeja(ctx, t);
    for (const llamada of [
      () => confirmar(ctx, t, p.id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
      () => rechazar(ctx, t, p.id, { motivo: 'Pedido falso' }),
    ]) {
      const res = await llamada();
      expect(res.status, res.text).toBe(409);
      expect(['PEDIDO_VENCIDO', 'PEDIDO_CERRADO']).toContain(res.body.codigo);
    }
    expect((await filaOrden(admin, p.id))!.estado).toBe('VENCIDA');
    const otra = await crearOk(
      ctx,
      await L(),
      cuerpoW2(w.A, { cliente: { nombre: 'Juan Pérez', telefono: celularNuevo() } }),
    );
    expect(otra.estado).toBe('PENDIENTE');
  });
});

// ===================================================================================================
// El trigger de la base
// ===================================================================================================

describe('el trigger orden_transiciones_pedido rechaza transiciones fuera de la tabla del criterio 7, también por SQL', () => {
  const comoApi = <T>(empresaId: string, fn: () => Promise<T>) =>
    enTransaccion(apiCliente, empresaId, fn);

  it('una orden ABIERTA no vuelve a PENDIENTE; una RECHAZADA o VENCIDA no sale de su estado (23514)', async () => {
    const w = await mundo();
    const abierta = await pendienteW2();
    await confirmarOk(ctx, await cajero(), abierta.p.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    const rechazada = await pendienteW2();
    await rechazarOk(ctx, await cajero(), rechazada.p.id, 'Pedido falso');
    const vencida = await pendienteW2();
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, await cajero());
    ctx.reloj.avanzar(16 * MINUTO);
    await confirmar(ctx, await cajero(), vencida.p.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    expect((await filaOrden(admin, vencida.p.id))!.estado).toBe('VENCIDA');

    const intentos: [string, string, string][] = [
      ['ABIERTA a PENDIENTE', abierta.p.id, 'PENDIENTE'],
      ['RECHAZADA a ABIERTA', rechazada.p.id, 'ABIERTA'],
      ['RECHAZADA a PENDIENTE', rechazada.p.id, 'PENDIENTE'],
      ['RECHAZADA a VENCIDA', rechazada.p.id, 'VENCIDA'],
      ['VENCIDA a ABIERTA', vencida.p.id, 'ABIERTA'],
      ['VENCIDA a PENDIENTE', vencida.p.id, 'PENDIENTE'],
      ['VENCIDA a RECHAZADA', vencida.p.id, 'RECHAZADA'],
    ];
    for (const [que, id, destino] of intentos) {
      const error = await comoApi(w.A.empresaId, () =>
        errorDe(apiCliente.query(`UPDATE orden SET estado = $1 WHERE id = $2`, [destino, id])),
      );
      expect(error.code, `${que}: ${error.message}`).toBe('23514');
    }
    expect((await filaOrden(admin, abierta.p.id))!.estado).toBe('ABIERTA');
    expect((await filaOrden(admin, rechazada.p.id))!.estado).toBe('RECHAZADA');
    expect((await filaOrden(admin, vencida.p.id))!.estado).toBe('VENCIDA');
  });

  it('un pedido sin canal WEB o sin vence_en no puede quedar PENDIENTE (CHECK de la orden)', async () => {
    const w = await mundo();
    const { p } = await pendienteW2();
    const error = await comoApi(w.A.empresaId, () =>
      errorDe(apiCliente.query(`UPDATE orden SET vence_en = NULL WHERE id = $1`, [p.id])),
    );
    expect(error.code, error.message).toBe('23514');
    expect((await filaOrden(admin, p.id))!.vence_en).not.toBeNull();
  });
});
