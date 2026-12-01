// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P1 (parte 3) · Lo que sale por las rutas públicas del pedido web (ruta crítica), criterios 15, 31 y 32:
// - 15: `GET .../condiciones-pedido` tiene exactamente las claves de `condicionesPedido` (nada del WhatsApp, del producto
//   de envío ni de ids), lleva `ETag` (304) y `Cache-Control: public, max-age=0, s-maxage=30`, sigue el reloj de la API y
//   responde el mismo 404 en los casos del criterio 14 de 005;
// - 31: `pedidoPublico` y `estadoPedidoPublico` tienen exactamente las claves de su esquema estricto: ningún id de
//   empresa, sucursal, producto o modificador, ninguna huella, ni datos de otro pedido, de un cliente guardado, del
//   producto de envío, costos internos o stock;
// - 32: el estado del pedido (PENDIENTE, CONFIRMADO, RECHAZADO, VENCIDO, ANULADO), `Cache-Control: no-store` y
//   `X-Robots-Tag: noindex`, sin el motivo del rechazo ni nombres, y el mismo 404 para un `id` que no es UUID, de otra
//   sucursal, de B, inexistente o de un pedido que no es web.
// Las rutas se ejercen con un cliente sin sesión (`ClientePublico` de 005). Hoy las rutas responden 401 (sin `@Publica`)
// y la configuración lanza "No implementado": las pruebas fallan por eso.
import {
  condicionesPedidoSchema,
  estadoPedidoPublicoSchema,
  pedidoPublicoSchema,
} from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { anularOrdenOk, abrirOrden } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  CUERPO_404_PUBLICO,
  TODOS_LOS_MODULOS,
  UUID_RE,
  WHATSAPP,
  abrirCajaEn,
  arrancarDelivery,
  cambiarPlan,
  clavesEn,
  clienteNuevo,
  comoCaja,
  configDeEjemplo,
  configurarLugar,
  confirmarOk,
  crearOk,
  cuerpoT1,
  cuerpoW1,
  cuerpoW2,
  efectivo,
  enElDia,
  esperarNoDisponible,
  exigirEstado,
  guardarDelivery,
  leerEnlaceWhatsapp,
  lineasTalCual,
  llamar,
  prepararMundo,
  registrarPorTelefono,
  rechazarOk,
  rutaCarta,
  rutaCondiciones,
  s1,
  ventanaNueva,
  verEstado,
  type AppInventario,
  type Lugar,
  type MundoDelivery,
} from './fabrica-delivery';
import { cobrar } from '../caja-critica/fabrica-caja';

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

const CLAVES_CONDICIONES = [
  'costoEnvio',
  'envio',
  'formasPago',
  'motivo',
  'pedidoMinimo',
  'recibePedidos',
  'recojo',
  'tiempoEstimadoMinutos',
];
const CLAVES_PEDIDO_PUBLICO = [
  'costoEnvio',
  'creadoEn',
  'envioPorCoordinar',
  'id',
  'lineas',
  'numero',
  'estado',
  'subtotal',
  'tipo',
  'total',
  'venceEn',
  'vueltoEstimado',
  'whatsapp',
].sort();
const CLAVES_ESTADO = [
  'estado',
  'id',
  'numero',
  'tiempoEstimadoMinutos',
  'tipo',
  'total',
  'venceEn',
  'whatsapp',
].sort();
const CLAVES_LINEA_PUBLICA = [
  'cantidad',
  'modificadores',
  'nombre',
  'observacion',
  'precioUnitario',
  'total',
];

// ===================================================================================================
// Criterio 15 · condiciones del pedido
// ===================================================================================================

describe('criterio 15 · GET .../condiciones-pedido', () => {
  it('responde 200 con exactamente las claves del esquema y los valores de S1', async () => {
    const l = await L();
    const res = await clienteNuevo(ctx).get(rutaCondiciones(l));
    exigirEstado(res, 200, 'condiciones-pedido');
    const c = condicionesPedidoSchema.parse(res.body);
    expect(Object.keys(res.body).sort()).toEqual(CLAVES_CONDICIONES);
    expect(Object.keys(res.body.costoEnvio).sort()).toEqual(['distritos', 'fijo', 'modo']);
    for (const d of res.body.costoEnvio.distritos)
      expect(Object.keys(d).sort()).toEqual(['costo', 'nombre']);
    expect(c).toEqual({
      recibePedidos: true,
      motivo: null,
      recojo: true,
      envio: true,
      costoEnvio: {
        modo: 'POR_DISTRITO',
        fijo: null,
        distritos: expect.arrayContaining([
          { nombre: 'Miraflores', costo: '5.00' },
          { nombre: 'San Isidro', costo: '7.00' },
          { nombre: 'Surquillo', costo: '6.00' },
        ]),
      },
      pedidoMinimo: '30.00',
      formasPago: ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'],
      tiempoEstimadoMinutos: 40,
    });
    expect(c.costoEnvio.distritos).toHaveLength(3);
  });

  it('no trae el WhatsApp, el producto de envío, ids ni nada de la configuración que no esté en el esquema', async () => {
    const w = await mundo();
    const res = await clienteNuevo(ctx).get(rutaCondiciones(await L()));
    exigirEstado(res, 200, 'condiciones-pedido');
    expect(res.text).not.toContain('51987654321');
    expect(res.text).not.toContain(WHATSAPP);
    expect(res.text).not.toContain(w.A.delivery);
    expect(res.text.match(new RegExp(UUID_RE.source.slice(1, -1), 'g')) ?? []).toEqual([]);
    for (const prohibida of [
      'whatsapp',
      'productoEnvio',
      'productoEnvioId',
      'sucursalId',
      'empresaId',
      'recibePedidosWeb',
      'faltantes',
    ]) {
      expect(clavesEn(res.body).has(prohibida), prohibida).toBe(false);
    }
  });

  it('lleva ETag (304 con If-None-Match) y Cache-Control: public, max-age=0, s-maxage=30', async () => {
    const l = await L();
    const cliente = clienteNuevo(ctx);
    const res = await cliente.get(rutaCondiciones(l));
    exigirEstado(res, 200, 'condiciones-pedido');
    const etag = res.headers.etag as string;
    expect(etag).toBeTruthy();
    expect(res.headers['cache-control']).toBe('public, max-age=0, s-maxage=30');
    const mismo = await cliente.get(rutaCondiciones(l)).set('If-None-Match', etag);
    expect(mismo.status, mismo.text).toBe(304);
    expect(mismo.text).toBe('');
    const otro = await cliente.get(rutaCondiciones(l)).set('If-None-Match', '"otro"');
    exigirEstado(otro, 200, 'otro ETag');
  });

  it('el ETag cambia cuando cambia la configuración o el reloj cruza el horario', async () => {
    const w = await mundo();
    const l = await L();
    const cliente = clienteNuevo(ctx);
    const base = await cliente.get(rutaCondiciones(l));
    exigirEstado(base, 200, 'condiciones-pedido');
    const etag = base.headers.etag as string;
    await guardarDelivery(
      ctx,
      w.A.base.t.admin,
      l.sucursalId,
      configDeEjemplo(w.A.delivery, { pedidoMinimo: '35.00' }),
    );
    try {
      const cambiada = await cliente.get(rutaCondiciones(l)).set('If-None-Match', etag);
      exigirEstado(cambiada, 200, 'con otra configuración');
      expect(cambiada.body.pedidoMinimo).toBe('35.00');
      expect(cambiada.headers.etag).not.toBe(etag);
    } finally {
      await guardarDelivery(ctx, w.A.base.t.admin, l.sucursalId, configDeEjemplo(w.A.delivery));
    }
    enElDia(ctx, '23:30');
    const cerrado = await cliente.get(rutaCondiciones(l)).set('If-None-Match', etag);
    exigirEstado(cerrado, 200, 'fuera de horario');
    expect(cerrado.body.recibePedidos).toBe(false);
    expect(cerrado.headers.etag).not.toBe(etag);
  });

  it('fuera del horario: recibePedidos false con motivo FUERA_DE_HORARIO y las modalidades siguen disponibles', async () => {
    const l = await L();
    enElDia(ctx, '23:00');
    const res = await clienteNuevo(ctx).get(rutaCondiciones(l));
    exigirEstado(res, 200, 'condiciones-pedido');
    expect(condicionesPedidoSchema.parse(res.body)).toMatchObject({
      recibePedidos: false,
      motivo: 'FUERA_DE_HORARIO',
      recojo: true,
      envio: true,
    });
  });

  it('sin WhatsApp, sin horario o con recibePedidosWeb apagado: recibePedidos false con motivo NO_RECIBE_PEDIDOS', async () => {
    const w = await mundo();
    const l2 = await configurarLugar(ctx, w.A, 'S2', 'surco', configDeEjemplo(w.A.delivery));
    const t = w.A.base.t.admin;
    const condiciones = async () =>
      condicionesPedidoSchema.parse((await clienteNuevo(ctx).get(rutaCondiciones(l2))).body);
    expect(await condiciones()).toMatchObject({ recibePedidos: true, motivo: null });
    exigirEstado(
      await llamar(ctx, t, {
        metodo: 'patch',
        ruta: `/sucursales/${l2.sucursalId}`,
        cuerpo: { whatsapp: null },
      }),
      200,
      'quitar el WhatsApp',
    );
    expect(await condiciones()).toMatchObject({
      recibePedidos: false,
      motivo: 'NO_RECIBE_PEDIDOS',
    });
    exigirEstado(
      await llamar(ctx, t, {
        metodo: 'patch',
        ruta: `/sucursales/${l2.sucursalId}`,
        cuerpo: { whatsapp: WHATSAPP, horario: [] },
      }),
      200,
      'quitar el horario',
    );
    expect(await condiciones()).toMatchObject({
      recibePedidos: false,
      motivo: 'NO_RECIBE_PEDIDOS',
    });
    await configurarLugar(
      ctx,
      w.A,
      'S2',
      'surco',
      configDeEjemplo(w.A.delivery, { recibePedidosWeb: false }),
    );
    expect(await condiciones()).toMatchObject({
      recibePedidos: false,
      motivo: 'NO_RECIBE_PEDIDOS',
    });
  });

  it('un envío que podría costar sin producto de envío no se ofrece: envio false y recojo true', async () => {
    const w = await mundo();
    const l2 = await configurarLugar(
      ctx,
      w.A,
      'S2',
      'surco',
      configDeEjemplo(null, { envio: false }),
    );
    exigirEstado(
      await llamar(ctx, w.A.base.t.admin, {
        metodo: 'put',
        ruta: `/sucursales/${l2.sucursalId}/delivery`,
        cuerpo: configDeEjemplo(null, {
          envio: true,
          costoEnvio: { modo: 'FIJO', fijo: '0.00', distritos: [] },
        }),
      }),
      200,
      'envío gratis sin producto',
    );
    const gratis = condicionesPedidoSchema.parse(
      (await clienteNuevo(ctx).get(rutaCondiciones(l2))).body,
    );
    expect(gratis).toMatchObject({ recojo: true, envio: true });
    exigirEstado(
      await llamar(ctx, w.A.base.t.admin, {
        metodo: 'put',
        ruta: `/sucursales/${l2.sucursalId}/delivery`,
        cuerpo: configDeEjemplo(w.A.delivery, { envio: true }),
      }),
      200,
      'envío con producto',
    );
    await configurarLugar(ctx, w.A, 'S2', 'surco', configDeEjemplo(w.A.delivery));
  });

  it('responde el mismo 404 en todo lo que no se ve: carta sin publicar, direcciones desconocidas o mal formadas, otra empresa, sin PEDIDOS_WEB', async () => {
    const w = await mundo();
    const l = await L();
    const sinPublicar: Lugar = { ...l, sucursalSlug: 'san-borja' };
    const casos: { que: string; ruta: string }[] = [
      { que: 'sucursal sin publicar', ruta: rutaCondiciones(sinPublicar) },
      {
        que: 'empresa inexistente',
        ruta: rutaCondiciones({ ...l, empresaSlug: 'no-existe-nada' }),
      },
      { que: 'sucursal inexistente', ruta: rutaCondiciones({ ...l, sucursalSlug: 'no-existe' }) },
      {
        que: 'sucursal de otra empresa bajo la empresa A',
        ruta: rutaCondiciones({ ...l, sucursalSlug: s1(w.B).sucursalSlug }),
      },
      {
        que: 'dirección que no existe (con un sufijo al azar)',
        ruta: rutaCondiciones({ ...l, sucursalSlug: `no-existe-${randomUUID().slice(0, 8)}` }),
      },
      {
        que: 'dirección con caracteres raros',
        ruta: rutaCondiciones({ ...l, sucursalSlug: 'mira..flores' }),
      },
      {
        que: 'dirección larguísima',
        ruta: rutaCondiciones({ ...l, sucursalSlug: 'a'.repeat(300) }),
      },
    ];
    for (const caso of casos) {
      const res = await clienteNuevo(ctx).get(caso.ruta);
      try {
        esperarNoDisponible(res);
      } catch (error) {
        throw new Error(`${caso.que}: ${(error as Error).message}`);
      }
    }
    // Sin PEDIDOS_WEB en el plan, también 404.
    await cambiarPlan(
      w,
      'A',
      l.sucursalId,
      TODOS_LOS_MODULOS.filter((m) => m !== 'PEDIDOS_WEB'),
    );
    try {
      esperarNoDisponible(await clienteNuevo(ctx).get(rutaCondiciones(l)));
    } finally {
      await cambiarPlan(w, 'A', l.sucursalId, TODOS_LOS_MODULOS);
    }
    exigirEstado(await clienteNuevo(ctx).get(rutaCondiciones(l)), 200, 'con el plan completo');
  });

  it('ignora Authorization y x-empresa-id: el resultado es el mismo con o sin ellos', async () => {
    const w = await mundo();
    const l = await L();
    const sin = await clienteNuevo(ctx).get(rutaCondiciones(l));
    const con = await clienteNuevo(ctx)
      .get(rutaCondiciones(l))
      .set('Authorization', `Bearer ${w.B.base.t.admin}`)
      .set('x-empresa-id', w.B.empresaId);
    exigirEstado(con, 200, 'con cabeceras de otra empresa');
    expect(con.body).toEqual(sin.body);
  });
});

// ===================================================================================================
// Criterio 31 · lo que nunca sale del pedido
// ===================================================================================================

describe('criterio 31 · pedidoPublico tiene exactamente las claves de su esquema', () => {
  it('claves exactas, líneas con solo nombre, modificadores, cantidad, observación y montos; ningún id salvo el del pedido', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A);
    const res = await clienteNuevo(ctx).post(`${rutaCarta(l)}/pedidos`, cuerpo);
    exigirEstado(res, 201, 'crear W1');
    pedidoPublicoSchema.parse(res.body);
    expect(Object.keys(res.body).sort()).toEqual(CLAVES_PEDIDO_PUBLICO);
    for (const linea of res.body.lineas)
      expect(Object.keys(linea).sort()).toEqual(CLAVES_LINEA_PUBLICA);
    expect(Object.keys(res.body.whatsapp)).toEqual(['url']);
    const uuids = res.text.match(new RegExp(UUID_RE.source.slice(1, -1), 'g')) ?? [];
    expect(uuids).toEqual([cuerpo.id]);
    for (const prohibida of [
      'empresaId',
      'sucursalId',
      'productoId',
      'modificadorIds',
      'huellaEntrada',
      'huellaIp',
      'creadoPor',
      'costoInterno',
      'stock',
      'productoEnvio',
      'cliente',
      'clienteId',
      'telefono',
      'direccion',
    ]) {
      expect(clavesEn(res.body).has(prohibida), prohibida).toBe(false);
    }
    // Los datos personales del cliente no vuelven en la respuesta pública (salvo lo que ya está en el enlace de WhatsApp).
    const sinEnlace = JSON.stringify({ ...res.body, whatsapp: undefined });
    expect(sinEnlace).not.toContain('Rosa Quispe');
    expect(sinEnlace).not.toContain('Av. Larco');
  });

  it('la réplica devuelve las mismas claves exactas', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW2(w.A);
    const cliente = clienteNuevo(ctx);
    await crearOk(ctx, l, cuerpo, cliente);
    const res = await cliente.post(`${rutaCarta(l)}/pedidos`, cuerpo);
    exigirEstado(res, 201, 'réplica');
    expect(Object.keys(res.body).sort()).toEqual(CLAVES_PEDIDO_PUBLICO);
  });

  it('un rechazo (422, 409, 429) no trae datos de otros pedidos ni de clientes guardados', async () => {
    const w = await mundo();
    const l = await L();
    const telefono = '934 000 111';
    const primero = cuerpoW2(w.A, { cliente: { nombre: 'Secreta Nombre', telefono } });
    await crearOk(ctx, l, primero);
    const res = await clienteNuevo(ctx).post(
      `${rutaCarta(l)}/pedidos`,
      cuerpoW2(w.A, { cliente: { nombre: 'Otra', telefono } }),
    );
    expect(res.status).toBe(409);
    expect(res.text).not.toContain(primero.id);
    expect(res.text).not.toContain('Secreta Nombre');
    expect(res.text).not.toContain(telefono.replace(/ /g, ''));
  });
});

// ===================================================================================================
// Criterio 32 · el estado del pedido
// ===================================================================================================

describe('criterio 32 · GET .../pedidos/:id', () => {
  it('un pedido pendiente: 200 con exactamente las claves del esquema, el total del pedido y las cabeceras no-store y noindex', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A);
    const p = await crearOk(ctx, l, cuerpo);
    const res = await verEstado(ctx, l, p.id);
    exigirEstado(res, 200, 'estado público');
    const e = estadoPedidoPublicoSchema.parse(res.body);
    expect(Object.keys(res.body).sort()).toEqual(CLAVES_ESTADO);
    expect(Object.keys(res.body.whatsapp)).toEqual(['url']);
    expect(e).toMatchObject({
      id: p.id,
      numero: p.numero,
      tipo: 'ENVIO',
      estado: 'PENDIENTE',
      total: '59.80',
    });
    expect(new Date(e.venceEn).getTime()).toBe(new Date(p.venceEn).getTime());
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.headers['x-robots-tag']).toMatch(/noindex/);
    const { numero, texto } = leerEnlaceWhatsapp(e.whatsapp.url);
    expect(numero).toBe('51987654321');
    expect(texto).toBe(`Hola, consulto por mi pedido ${p.numero}`);
    expect(res.text).not.toContain('Rosa Quispe');
  });

  it('CONFIRMADO con la cuenta como total y el tiempo estimado; RECHAZADO sin el motivo ni nombres; VENCIDO; ANULADO', async () => {
    const w = await mundo();
    const l = await L();
    const t = await cajero();
    // Confirmado con una línea quitada: el total es el de la cuenta.
    const a = cuerpoW1(w.A);
    const pa = await crearOk(ctx, l, a);
    await confirmarOk(ctx, t, pa.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
      tiempoEstimadoMinutos: 25,
    });
    const confirmado = estadoPedidoPublicoSchema.parse((await verEstado(ctx, l, pa.id)).body);
    expect(confirmado).toMatchObject({
      estado: 'CONFIRMADO',
      total: '27.90',
      tiempoEstimadoMinutos: 25,
    });
    // Rechazado: el motivo y los nombres no salen.
    const pr = await crearOk(ctx, l, cuerpoW2(w.A));
    await rechazarOk(ctx, t, pr.id, 'Motivo muy interno del local');
    const rechazadoRes = await verEstado(ctx, l, pr.id);
    expect(estadoPedidoPublicoSchema.parse(rechazadoRes.body).estado).toBe('RECHAZADO');
    expect(rechazadoRes.text).not.toContain('Motivo muy interno');
    expect(rechazadoRes.text).not.toContain(w.A.base.personas.cajero.respuesta.nombre as string);
    // Vencido (sin que nadie lo toque).
    const pv = await crearOk(ctx, l, cuerpoW2(w.A));
    ctx.reloj.fijar(new Date(pv.venceEn));
    expect(estadoPedidoPublicoSchema.parse((await verEstado(ctx, l, pv.id)).body).estado).toBe(
      'VENCIDO',
    );
    // Anulado: confirmado y luego anulado con la ruta de 004.
    await ventanaNueva(w);
    const pn = cuerpoW1(w.A);
    const pna = await crearOk(ctx, l, pn);
    await confirmarOk(ctx, w.A.base.t.cajero, pna.id, { lineas: lineasTalCual(pn) });
    await anularOrdenOk(w.A.base.ctx, w.A.base.t.supervisor, pna.id, 'VUELVE');
    expect(estadoPedidoPublicoSchema.parse((await verEstado(ctx, l, pna.id)).body).estado).toBe(
      'ANULADO',
    );
  });

  it('un pedido confirmado y cobrado sigue siendo CONFIRMADO', async () => {
    const w = await mundo();
    const l = await L();
    await ventanaNueva(w);
    const cuerpo = cuerpoW2(w.A);
    const p = await crearOk(ctx, l, cuerpo);
    await confirmarOk(ctx, w.A.base.t.cajero, p.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    const { turnoId } = await abrirCajaEn(w, w.A, l, w.A.base.t.cajero);
    await cobrar(
      comoCaja(ctx),
      w.A.base.t.cajero,
      { ordenId: p.id },
      { turnoId, total: '28.00', pagos: [efectivo('28.00')] },
    );
    expect(estadoPedidoPublicoSchema.parse((await verEstado(ctx, l, p.id)).body)).toMatchObject({
      estado: 'CONFIRMADO',
      total: '28.00',
    });
  });

  it('responde el mismo 404 para un id que no es UUID, de otra sucursal, de B, inexistente o de un pedido que no es web', async () => {
    const w = await mundo();
    const l = await L();
    const t = w.A.base.t;
    const web = await crearOk(ctx, l, cuerpoW2(w.A));
    const deB = await crearOk(ctx, s1(w.B), cuerpoW2(w.B));
    const telefonico = cuerpoT1(w.A, { consentimiento: false });
    exigirEstado(
      await registrarPorTelefono(ctx, t.cajero, telefonico),
      201,
      'registrar por teléfono',
    );
    const mesa = await abrirOrden(w.A.base.ctx, w.A.base.salon, t.mozo);
    const l2 = await configurarLugar(ctx, w.A, 'S2', 'surco', configDeEjemplo(w.A.delivery));
    const casos: { que: string; ruta: string }[] = [
      { que: 'id que no es UUID', ruta: `${rutaCarta(l)}/pedidos/no-es-un-uuid` },
      {
        que: 'id vacío de ceros',
        ruta: `${rutaCarta(l)}/pedidos/${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}`,
      },
      { que: 'pedido de otra sucursal', ruta: `${rutaCarta(l2)}/pedidos/${web.id}` },
      { que: 'pedido de B con las direcciones de A', ruta: `${rutaCarta(l)}/pedidos/${deB.id}` },
      { que: 'pedido inexistente', ruta: `${rutaCarta(l)}/pedidos/${randomUUID()}` },
      { que: 'pedido por teléfono', ruta: `${rutaCarta(l)}/pedidos/${telefonico.id}` },
      { que: 'orden de una mesa', ruta: `${rutaCarta(l)}/pedidos/${mesa.id}` },
      {
        que: 'dirección que no existe',
        ruta: `/publico/cartas/no-existe/miraflores/pedidos/${web.id}`,
      },
    ];
    const cuerpos: unknown[] = [];
    for (const caso of casos) {
      const res = await clienteNuevo(ctx).get(caso.ruta);
      try {
        esperarNoDisponible(res);
      } catch (error) {
        throw new Error(`${caso.que}: ${(error as Error).message}`);
      }
      cuerpos.push(res.body);
    }
    for (const c of cuerpos) expect(c).toEqual(CUERPO_404_PUBLICO);
    // Control: el pedido de B con las direcciones de B sí se ve.
    exigirEstado(
      await verEstado(ctx, s1(w.B), deB.id),
      200,
      'el pedido de B con las direcciones de B',
    );
  });

  it('el pendiente que ya venció sale VENCIDO sin escribir nada y sigue con sus cabeceras', async () => {
    const w = await mundo();
    const l = await L();
    const p = await crearOk(ctx, l, cuerpoW2(w.A));
    ctx.reloj.fijar(new Date(new Date(p.venceEn).getTime() - 1));
    expect(estadoPedidoPublicoSchema.parse((await verEstado(ctx, l, p.id)).body).estado).toBe(
      'PENDIENTE',
    );
    ctx.reloj.fijar(new Date(p.venceEn));
    const res = await verEstado(ctx, l, p.id);
    expect(estadoPedidoPublicoSchema.parse(res.body).estado).toBe('VENCIDO');
    expect(res.headers['cache-control']).toMatch(/no-store/);
    const { rows } = await admin.query(`SELECT estado FROM orden WHERE id = $1`, [p.id]);
    expect(rows[0].estado).toBe('PENDIENTE');
  });

  it('ignora Authorization y x-empresa-id', async () => {
    const w = await mundo();
    const l = await L();
    const p = await crearOk(ctx, l, cuerpoW2(w.A));
    const con = await clienteNuevo(ctx)
      .get(`${rutaCarta(l)}/pedidos/${p.id}`)
      .set('Authorization', `Bearer ${w.B.base.t.admin}`)
      .set('x-empresa-id', w.B.empresaId);
    exigirEstado(con, 200, 'con cabeceras de otra empresa');
    expect(con.body.id).toBe(p.id);
  });
});
