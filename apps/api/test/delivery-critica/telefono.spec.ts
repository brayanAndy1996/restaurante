// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P3 · Pedido por teléfono (ruta crítica), criterios 53 a 57 (con el 40, el 71 y el 72 en lo que toca a la ficha del
// cliente y el 63 al ticket):
// - 53: T1 registrado por el Cajero con su número, su entrega, el envío de 004 (id = id de la orden, tiempo 1, "para
//   llevar"), el cargo de envío, el ticket, el cliente y el mensaje de WhatsApp; todo o nada con una línea rechazada,
//   `STOCK_INSUFICIENTE` y `MONTO_FUERA_DE_RANGO`;
// - 54: un teléfono fijo (sin mensaje), `consentimiento: false` sin tocar la ficha, sin horario, sin mínimo, sin
//   `recibePedidosWeb` y sin límites, cualquier forma de pago, de 1 a 50 líneas con cantidad hasta 999;
// - 56: réplicas por Idempotency-Key y por `id` (con otra clave), otra entrada con el mismo `id`, diez simultáneas;
// - 57: eventos `pedido.cambio` (sin `pedido.nuevo`) y los de 004.
// Hoy las rutas lanzan "No implementado" o responden 401: las pruebas fallan por eso.
import { registroTelefonicoRespuestaSchema } from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { crearEnCarta } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  buscarCliente,
  celularNuevo,
  conEventos,
  conteoDeOrden,
  configDeEjemplo,
  configurarLugar,
  cuentaDe,
  cuerpoT1,
  cuerpoW2,
  enElDia,
  ajustarOk,
  esperarError,
  exigirEstado,
  fila,
  filaEntrega,
  filaOrden,
  filaPedidoWeb,
  huellaDePedidos,
  kardexDe,
  personaConRol,
  ponerImpresoraDeCaja,
  prepararMundo,
  registrarPorTelefono,
  s1,
  saldoDe,
  trabajosDeTipo,
  ventanaNueva,
  type AppInventario,
  type Libre,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let mundoPendiente: Promise<MundoDelivery> | undefined;
const mundo = (): Promise<MundoDelivery> => (mundoPendiente ??= prepararMundo(ctx));
let impresoraPendiente: Promise<void> | undefined;
const conImpresora = async (): Promise<void> => {
  const w = await mundo();
  impresoraPendiente ??= ponerImpresoraDeCaja(w, w.A, s1(w.A));
  await impresoraPendiente;
};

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

const cajero = async (): Promise<string> => (await mundo()).A.base.t.cajero;

const saldos = async (w: MundoDelivery) => ({
  hamburguesa: await saldoDe(admin, w.A.base.S1, w.A.base.carta.hamburguesa),
  incaKola: await saldoDe(admin, w.A.base.S1, w.A.base.carta.incaKola500),
  gaseosa: await saldoDe(admin, w.A.base.S1, w.A.base.carta.gaseosa),
});

// ===================================================================================================
// Criterio 53 · registrar T1
// ===================================================================================================

describe('criterio 53 · registrar el pedido T1 (delivery, teléfono)', () => {
  it('responde 201 con la orden ABIERTA de canal TELEFONO, su número, el envío de 004 con el id de la orden y el mensaje CONFIRMADO', async () => {
    await conImpresora();
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' } });
    const res = await registrarPorTelefono(ctx, await cajero(), cuerpo);
    exigirEstado(res, 201, 'registrar T1');
    const r = registroTelefonicoRespuestaSchema.parse(res.body);
    expect(r.pedido).toMatchObject({
      ordenId: cuerpo.id,
      tipo: 'DELIVERY',
      canal: 'TELEFONO',
      estado: 'ABIERTA',
      venceEn: null,
      subtotalCliente: null,
      totalCliente: null,
    });
    expect(r.pedido.numero).toBeGreaterThanOrEqual(1);
    expect(r.pedido.entrega).toMatchObject({
      nombre: 'Rosa Quispe',
      celular: true,
      direccion: 'Av. Larco 345, dpto. 502',
      referencia: 'Frente al parque',
      distrito: 'Miraflores',
      formaPago: 'EFECTIVO',
      pagaCon: '100.00',
      costoEnvio: '5.00',
    });
    expect(r.pedido.cuenta).toEqual({ total: '59.80', saldo: '59.80', cobrado: '0.00' });
    expect(r.pedido.confirmado?.por?.id).toBe(w.A.base.personas.cajero.id);
    expect(r.envio.id).toBe(cuerpo.id);
    expect(r.envio.ordenId).toBe(cuerpo.id);
    expect(r.envio.items.map((i) => [i.nombre, i.cantidad, i.paraLlevar, i.tiempo])).toEqual(
      expect.arrayContaining([
        ['Combo hamburguesa', 2, true, 1],
        ['Gaseosa 1 L', 1, true, 1],
      ]),
    );
    const texto = `Hola Rosa Quispe, confirmamos tu pedido ${r.pedido.numero} de ${w.A.nombreCarta}. Total: S/ 59.80. Estará listo en 40 minutos. ¡Gracias!`;
    expect(r.mensaje).toEqual({
      tipo: 'CONFIRMADO',
      texto,
      url: `https://wa.me/51987111222?text=${encodeURIComponent(texto)}`,
    });
    expect(r.impresion).toBe('EN_COLA');
    expect(r.trabajoId).not.toBeNull();
  });

  it('guarda la orden (sin mozo, con su número del día y el nombre), la entrega con la huella de la entrada y ninguna fila de pedido_web', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A);
    exigirEstado(await registrarPorTelefono(ctx, await cajero(), cuerpo), 201, 'registrar T1');
    const orden = (await filaOrden(admin, cuerpo.id))!;
    expect(orden).toMatchObject({
      estado: 'ABIERTA',
      tipo: 'DELIVERY',
      canal: 'TELEFONO',
      mozo_id: null,
      comensales: 1,
      cliente_nombre: 'Rosa Quispe',
      vence_en: null,
      descartada_en: null,
      creado_por_usuario_id: w.A.base.personas.cajero.id,
    });
    expect(new Date(orden.abierta_en as string).getTime()).toBe(ctx.reloj.ahora().getTime());
    expect(orden.numero_pedido).toBeGreaterThanOrEqual(1);
    expect(await filaPedidoWeb(admin, cuerpo.id)).toBeNull();
    const entrega = (await filaEntrega(admin, cuerpo.id))!;
    expect(String(entrega.huella_entrada)).toMatch(/^\\x[0-9a-f]{64}$/);
    expect(entrega).toMatchObject({
      costo_envio: '5.00',
      consentimiento: true,
      consentimiento_version: '1',
    });
  });

  it('la cuenta queda con Combo × 2, Gaseosa × 1 y Delivery × 1 de 5.00 (total 59.80) y el stock baja como en cualquier envío', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A);
    expect(await saldos(w)).toEqual({ hamburguesa: 10, incaKola: 24, gaseosa: 12 });
    exigirEstado(await registrarPorTelefono(ctx, await cajero(), cuerpo), 201, 'registrar T1');
    const cuenta = await cuentaDe(ctx, await cajero(), cuerpo.id);
    exigirEstado(cuenta, 200, 'GET /cuentas/:ordenId');
    const lineas = cuenta.body.lineas as {
      nombre: string;
      cantidad: number;
      precioUnitario: string;
    }[];
    expect(lineas.map((l) => [l.nombre, l.cantidad, l.precioUnitario])).toEqual(
      expect.arrayContaining([
        ['Combo hamburguesa', 2, '22.90'],
        ['Gaseosa 1 L', 1, '9.00'],
        ['Delivery', 1, '5.00'],
      ]),
    );
    expect(cuenta.body.totales.total).toBe('59.80');
    expect(await saldos(w)).toEqual({ hamburguesa: 8, incaKola: 22, gaseosa: 11 });
    expect(await conteoDeOrden(admin, cuerpo.id)).toMatchObject({ envios: 2, items: 3 });
  });

  it('el ticket del pedido se encola en la impresora de caja (trabajo PEDIDO con "DELIVERY N" y la leyenda)', async () => {
    await conImpresora();
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A);
    const res = await registrarPorTelefono(ctx, await cajero(), cuerpo);
    exigirEstado(res, 201, 'registrar T1');
    const r = registroTelefonicoRespuestaSchema.parse(res.body);
    const trabajos = await trabajosDeTipo(admin, s1(w.A).sucursalId, 'PEDIDO', cuerpo.id);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0]!.id).toBe(r.trabajoId);
    const texto = JSON.stringify(trabajos[0]!.documento);
    expect(texto).toContain(`DELIVERY ${r.pedido.numero}`);
    expect(texto).toContain('No es un comprobante');
    expect(texto).toContain('Rosa Quispe');
  });

  it('sin impresora de caja la operación se hace igual: impresion SIN_IMPRESORA y trabajoId null', async () => {
    const w = await mundo();
    await w.B.base.refrescarSesiones();
    const cuerpo = cuerpoW2(w.B, { consentimiento: false });
    const res = await registrarPorTelefono(ctx, w.B.base.t.cajero, cuerpo);
    exigirEstado(res, 201, 'registrar W2 por teléfono en B');
    const r = registroTelefonicoRespuestaSchema.parse(res.body);
    expect(r.impresion).toBe('SIN_IMPRESORA');
    expect(r.trabajoId).toBeNull();
    expect(r.pedido.estado).toBe('ABIERTA');
  });

  it('con consentimiento true crea la ficha del cliente con el canal TELEFONO y la entrega queda con su cliente_id', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    const cuerpo = cuerpoT1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono } });
    exigirEstado(await registrarPorTelefono(ctx, await cajero(), cuerpo), 201, 'registrar T1');
    const res = await buscarCliente(ctx, await cajero(), telefono);
    exigirEstado(res, 200, 'GET /clientes');
    expect(res.body).toMatchObject({ nombre: 'Rosa Quispe', pedidosConfirmados: 1 });
    expect(res.body.direcciones).toHaveLength(1);
    const cliente = (await fila(admin, 'cliente', 'id = $1', [res.body.id]))!;
    expect(cliente).toMatchObject({
      empresa_id: w.A.empresaId,
      telefono: `+51${telefono.replace(/ /g, '')}`,
      consentimiento_canal: 'TELEFONO',
      consentimiento_version: '1',
    });
    expect((await filaEntrega(admin, cuerpo.id))!.cliente_id).toBe(res.body.id);
  });

  it('un recojo por teléfono es una orden PARA_LLEVAR; con entrega es 400, y un delivery sin entrega también', async () => {
    const w = await mundo();
    const recojo = cuerpoW2(w.A, { consentimiento: false });
    exigirEstado(await registrarPorTelefono(ctx, await cajero(), recojo), 201, 'registrar recojo');
    expect((await filaOrden(admin, recojo.id))!.tipo).toBe('PARA_LLEVAR');
    const conEntrega = cuerpoW2(w.A, {
      consentimiento: false,
      entrega: { direccion: 'Av. Larco 345', referencia: 'Frente al parque' },
    });
    esperarError(
      await registrarPorTelefono(ctx, await cajero(), conEntrega),
      400,
      'DATOS_INVALIDOS',
    );
    const sinEntrega = cuerpoT1(w.A);
    delete (sinEntrega as Libre).entrega;
    esperarError(
      await registrarPorTelefono(ctx, await cajero(), sinEntrega),
      400,
      'DATOS_INVALIDOS',
    );
    expect(await filaOrden(admin, conEntrega.id)).toBeNull();
    expect(await filaOrden(admin, sinEntrega.id)).toBeNull();
  });
});

// ===================================================================================================
// Criterio 54 · los datos
// ===================================================================================================

describe('criterio 54 · los datos del pedido por teléfono', () => {
  it('acepta un teléfono fijo: se registra sin mensaje de WhatsApp (mensaje null) y la ficha guarda +5114445555', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A, { cliente: { nombre: 'Doña Marta', telefono: '(01) 444-5555' } });
    const res = await registrarPorTelefono(ctx, await cajero(), cuerpo);
    exigirEstado(res, 201, 'registrar con un fijo');
    const r = registroTelefonicoRespuestaSchema.parse(res.body);
    expect(r.mensaje).toBeNull();
    expect(r.pedido.entrega).toMatchObject({ celular: false });
    expect((await filaEntrega(admin, cuerpo.id))!.telefono).toBe('+5114445555');
    const ficha = await buscarCliente(ctx, await cajero(), '(01) 444-5555');
    exigirEstado(ficha, 200, 'la ficha del fijo');
  });

  it('un teléfono que no es peruano (12345, 887654321) es 400 con cliente.telefono', async () => {
    const w = await mundo();
    for (const telefono of ['12345', '887654321', 'abc']) {
      const cuerpo = cuerpoT1(w.A, { cliente: { nombre: 'Ana', telefono } });
      const res = await registrarPorTelefono(ctx, await cajero(), cuerpo);
      esperarError(res, 400, 'DATOS_INVALIDOS');
      expect((res.body.campos as { campo: string }[]).map((c) => c.campo)).toContain(
        'cliente.telefono',
      );
      expect(await filaOrden(admin, cuerpo.id)).toBeNull();
    }
  });

  it('con consentimiento false el pedido se registra y la ficha no se crea ni se cambia, aunque el teléfono sea de un cliente guardado', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    exigirEstado(
      await registrarPorTelefono(
        ctx,
        await cajero(),
        cuerpoT1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono } }),
      ),
      201,
      'registrar con consentimiento',
    );
    const antes = await buscarCliente(ctx, await cajero(), telefono);
    exigirEstado(antes, 200, 'la ficha existe');
    const sinConsentimiento = cuerpoT1(w.A, {
      cliente: { nombre: 'Otra Persona', telefono },
      consentimiento: false,
      entrega: { direccion: 'Av. Nueva 999', referencia: 'Otra', distrito: 'Surquillo' },
    });
    const res = await registrarPorTelefono(ctx, await cajero(), sinConsentimiento);
    exigirEstado(res, 201, 'registrar sin consentimiento');
    const despues = await buscarCliente(ctx, await cajero(), telefono);
    expect(despues.body).toEqual(antes.body);
    const entrega = (await filaEntrega(admin, sinConsentimiento.id))!;
    expect(entrega.cliente_id).toBeNull();
    expect(entrega).toMatchObject({
      consentimiento: false,
      consentimiento_version: null,
      consentimiento_en: null,
    });
    expect(entrega.nombre).toBe('Otra Persona');
  });

  it('con consentimiento false y un teléfono nuevo, no nace ninguna ficha', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    exigirEstado(
      await registrarPorTelefono(
        ctx,
        await cajero(),
        cuerpoT1(w.A, { cliente: { nombre: 'Ana', telefono }, consentimiento: false }),
      ),
      201,
      'registrar sin consentimiento',
    );
    esperarError(await buscarCliente(ctx, await cajero(), telefono), 404, 'NO_ENCONTRADO');
  });

  it('el consentimiento es obligatorio aunque sea false: sin el campo es 400', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A);
    delete (cuerpo as Libre).consentimiento;
    esperarError(await registrarPorTelefono(ctx, await cajero(), cuerpo), 400, 'DATOS_INVALIDOS');
    expect(await filaOrden(admin, cuerpo.id)).toBeNull();
  });

  it('no se exigen el horario, el pedido mínimo, recibePedidosWeb ni los límites de la web', async () => {
    const w = await mundo();
    // Fuera del horario (23:30), con un delivery bajo el mínimo (una gaseosa, 9.00 < 30.00).
    enElDia(ctx, '23:30');
    await w.A.base.refrescarSesiones();
    const g = { productoId: w.A.base.carta.gaseosa, modificadorIds: [], cantidad: 1 };
    for (let i = 0; i < 7; i += 1) {
      const cuerpo = cuerpoT1(w.A, { lineas: [g], pago: { forma: 'YAPE' } });
      exigirEstado(
        await registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo),
        201,
        `registro ${i + 1} fuera de horario y bajo el mínimo`,
      );
    }
  });

  it('no exige recibePedidosWeb ni que la forma de pago esté entre las de la sucursal', async () => {
    const w = await mundo();
    const l2 = await configurarLugar(
      ctx,
      w.A,
      'S2',
      'surco',
      configDeEjemplo(w.A.delivery, { recibePedidosWeb: false, formasPago: ['EFECTIVO'] }),
    );
    const { token } = await personaConRol(w, w.A, 'CAJERO', l2);
    for (const forma of ['YAPE', 'PLIN', 'TARJETA']) {
      const cuerpo = cuerpoW2(w.A, { consentimiento: false, pago: { forma } });
      exigirEstado(await registrarPorTelefono(ctx, token, cuerpo), 201, `forma ${forma}`);
    }
  });

  it('de 1 a 50 líneas con cantidad de 1 a 999; fuera de eso, 400', async () => {
    const w = await mundo();
    const lomo = { productoId: w.A.base.carta.lomo, modificadorIds: [w.A.base.carta.mod['3/4']] };
    const ok = cuerpoW2(w.A, { consentimiento: false, lineas: [{ ...lomo, cantidad: 999 }] });
    const res = await registrarPorTelefono(ctx, await cajero(), ok);
    exigirEstado(res, 201, 'cantidad 999');
    expect(registroTelefonicoRespuestaSchema.parse(res.body).pedido.cuenta?.total).toBe('27972.00');
    const cincuenta = cuerpoW2(w.A, {
      consentimiento: false,
      lineas: Array.from({ length: 50 }, () => ({ ...lomo, cantidad: 1 })),
    });
    exigirEstado(await registrarPorTelefono(ctx, await cajero(), cincuenta), 201, '50 líneas');
    for (const lineas of [
      Array.from({ length: 51 }, () => ({ ...lomo, cantidad: 1 })),
      [{ ...lomo, cantidad: 1000 }],
      [{ ...lomo, cantidad: 0 }],
      [],
    ]) {
      const cuerpo = cuerpoW2(w.A, { consentimiento: false, lineas });
      esperarError(await registrarPorTelefono(ctx, await cajero(), cuerpo), 400, 'DATOS_INVALIDOS');
      expect(await filaOrden(admin, cuerpo.id)).toBeNull();
    }
  });

  it('la entrada es estricta: empresaId, canal, estado y campos de trazabilidad son 400', async () => {
    const w = await mundo();
    for (const extra of [
      { empresaId: w.A.empresaId },
      { canal: 'WEB' },
      { estado: 'PENDIENTE' },
      { numero: 5 },
      { creadoPorUsuarioId: randomUUID() },
    ]) {
      const cuerpo = cuerpoT1(w.A, extra);
      esperarError(await registrarPorTelefono(ctx, await cajero(), cuerpo), 400, 'DATOS_INVALIDOS');
      expect(await filaOrden(admin, cuerpo.id)).toBeNull();
    }
  });
});

// ===================================================================================================
// Criterio 53 · todo o nada
// ===================================================================================================

describe('criterio 53 · todo o nada', () => {
  async function exigirNadaGuardado(w: MundoDelivery, antes: Record<string, string>, id: string) {
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect(await filaOrden(admin, id)).toBeNull();
  }

  it('una línea rechazada (producto que no se vende solo) es 422 PRODUCTO_NO_VENDIBLE con campos por línea y no guarda nada', async () => {
    const w = await mundo();
    const base = cuerpoT1(w.A);
    const cuerpo = {
      ...base,
      lineas: [
        base.lineas[0]!,
        { productoId: w.A.base.carta.huevoFrito, modificadorIds: [], cantidad: 1 },
      ],
    };
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const res = await registrarPorTelefono(ctx, await cajero(), cuerpo);
    esperarError(res, 422, 'PRODUCTO_NO_VENDIBLE');
    expect((res.body.campos as { campo: string }[]).map((c) => c.campo)).toEqual(['lineas.1']);
    await exigirNadaGuardado(w, antes, cuerpo.id);
  });

  it('STOCK_INSUFICIENTE con faltantes no guarda nada: ni orden, ni número, ni cargo, ni cliente, ni ticket, ni eventos', async () => {
    await conImpresora();
    const w = await mundo();
    await ajustarOk(w.A.base.ctx, w.A.base.t.supervisor, [
      { productoId: w.A.base.carta.hamburguesa, cantidadContada: 1 },
    ]);
    const telefono = celularNuevo();
    const cuerpo = cuerpoT1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono } });
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const { resultado, eventos } = await conEventos(ctx, async () =>
      registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo),
    );
    esperarError(resultado, 422, 'STOCK_INSUFICIENTE');
    expect(resultado.body.faltantes).toEqual([
      {
        productoId: w.A.base.carta.hamburguesa,
        nombre: 'Hamburguesa clásica',
        disponible: 1,
        pedido: 2,
      },
    ]);
    await exigirNadaGuardado(w, antes, cuerpo.id);
    expect(eventos).toEqual([]);
    esperarError(await buscarCliente(ctx, w.A.base.t.cajero, telefono), 404, 'NO_ENCONTRADO');
    // El número no se consumió: el siguiente registro vuelve a usar el mismo.
    const ok = await registrarPorTelefono(
      ctx,
      w.A.base.t.cajero,
      cuerpoW2(w.A, { consentimiento: false }),
    );
    exigirEstado(ok, 201, 'el siguiente registro');
  });

  it('MONTO_FUERA_DE_RANGO (un total que pasa de 99999999.99) no guarda nada', async () => {
    const w = await mundo();
    const caro = await crearEnCarta(w.A.base.ctx, w.A.base.t.admin, '/carta/productos', {
      tipo: 'SIMPLE',
      nombre: `Banquete ${randomUUID().slice(0, 6)}`,
      familiaId: w.A.base.carta.familiaId,
      precio: '99999999.00',
      estacionId: null,
      tipoControlStock: 'SIN_CONTROL',
    });
    const cuerpo = cuerpoW2(w.A, {
      consentimiento: false,
      lineas: [{ productoId: caro.id, modificadorIds: [], cantidad: 2 }],
    });
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const res = await registrarPorTelefono(ctx, await cajero(), cuerpo);
    esperarError(res, 422, 'MONTO_FUERA_DE_RANGO');
    await exigirNadaGuardado(w, antes, cuerpo.id);
  });
});

// ===================================================================================================
// Criterio 56 · réplicas
// ===================================================================================================

describe('criterio 56 · réplicas del pedido por teléfono', () => {
  it('la misma Idempotency-Key devuelve lo guardado sin otra orden, número, envío, comanda, cargo, trabajo ni movimiento de stock', async () => {
    await conImpresora();
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A);
    const k = randomUUID();
    const primera = await registrarPorTelefono(ctx, await cajero(), cuerpo, k);
    exigirEstado(primera, 201, 'registrar');
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const { resultado, eventos } = await conEventos(ctx, async () =>
      registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo, k),
    );
    exigirEstado(resultado, 201, 'réplica por IK');
    expect(resultado.body).toEqual(primera.body);
    expect(eventos).toEqual([]);
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('el mismo id con otra Idempotency-Key y la misma entrada normalizada devuelve 201 con la respuesta original, sin repetir nada', async () => {
    await conImpresora();
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' } });
    const primera = await registrarPorTelefono(ctx, await cajero(), cuerpo);
    exigirEstado(primera, 201, 'registrar');
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const saldosAntes = await saldos(w);
    const movimientosAntes = (await kardexDe(admin, s1(w.A).sucursalId, w.A.base.carta.hamburguesa))
      .length;
    const equivalente = {
      ...cuerpo,
      id: cuerpo.id.toUpperCase(),
      cliente: { nombre: ' Rosa Quispe ', telefono: '+51 987-111-222' },
      pago: { forma: 'EFECTIVO', pagaCon: '100' },
    };
    const { resultado, eventos } = await conEventos(ctx, async () =>
      registrarPorTelefono(ctx, w.A.base.t.cajero, equivalente),
    );
    exigirEstado(resultado, 201, 'réplica por id con otra IK');
    expect(resultado.body).toEqual(primera.body);
    expect(eventos).toEqual([]);
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect(await saldos(w)).toEqual(saldosAntes);
    const kardex = await kardexDe(admin, s1(w.A).sucursalId, w.A.base.carta.hamburguesa);
    expect(kardex).toHaveLength(movimientosAntes);
  });

  it('el mismo id con otra entrada es 422 CLAVE_IDEMPOTENCIA_REUTILIZADA y no cambia nada', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A);
    exigirEstado(await registrarPorTelefono(ctx, await cajero(), cuerpo), 201, 'registrar');
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    for (const cambio of [
      { nota: 'otra cosa' },
      { lineas: [cuerpo.lineas[0]!] },
      { pago: { forma: 'YAPE' } },
    ]) {
      esperarError(
        await registrarPorTelefono(ctx, await cajero(), { ...cuerpo, ...cambio }),
        422,
        'CLAVE_IDEMPOTENCIA_REUTILIZADA',
      );
    }
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('diez registros simultáneos con el mismo id dejan exactamente un pedido', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A);
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const respuestas = await Promise.all(
      Array.from({ length: 10 }, () => registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo)),
    );
    const cuerpos: unknown[] = [];
    for (const res of respuestas) {
      if (res.status === 201) {
        cuerpos.push(res.body);
      } else {
        esperarError(res, 409, 'CONFLICTO');
        const otra = await registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo);
        exigirEstado(otra, 201, 'repetir tras CONFLICTO');
        cuerpos.push(otra.body);
      }
    }
    for (const c of cuerpos) expect(c).toEqual(cuerpos[0]);
    const despues = await huellaDePedidos(admin, w.A.empresaId);
    expect(despues.orden).toBe(String(Number(antes.orden) + 1));
    expect(await conteoDeOrden(admin, cuerpo.id)).toMatchObject({ envios: 2, items: 3 });
    expect(await saldos(w)).toEqual({ hamburguesa: 8, incaKola: 22, gaseosa: 11 });
  });

  it('el id es único por empresa: el mismo UUID usado por el Cajero de B crea su propio pedido sin tocar el de A', async () => {
    const w = await mundo();
    await w.B.base.refrescarSesiones();
    const id = randomUUID();
    const deA = cuerpoW2(w.A, { id, consentimiento: false });
    const deB = cuerpoW2(w.B, { id, consentimiento: false });
    exigirEstado(await registrarPorTelefono(ctx, w.A.base.t.cajero, deA), 201, 'registrar en A');
    exigirEstado(await registrarPorTelefono(ctx, w.B.base.t.cajero, deB), 201, 'registrar en B');
    const { rows } = await admin.query(
      `SELECT empresa_id FROM orden WHERE id = $1 ORDER BY empresa_id`,
      [id],
    );
    expect(rows).toHaveLength(2);
  });
});

// ===================================================================================================
// Criterio 57 · eventos
// ===================================================================================================

describe('criterio 57 · eventos del pedido por teléfono', () => {
  it('publica pedido.cambio { ordenId, estado: "ABIERTA" } en la sala de la sucursal, los de 004 y nunca pedido.nuevo', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A);
    const { resultado, eventos } = await conEventos(ctx, async () =>
      registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo),
    );
    exigirEstado(resultado, 201, 'registrar');
    const r = registroTelefonicoRespuestaSchema.parse(resultado.body);
    const cambios = eventos.filter((e) => e.nombre === 'pedido.cambio');
    expect(cambios).toHaveLength(1);
    expect(cambios[0]).toMatchObject({
      empresaId: w.A.empresaId,
      sala: { tipo: 'sucursal', sucursalId: s1(w.A).sucursalId },
      datos: { ordenId: cuerpo.id, estado: 'ABIERTA' },
    });
    expect(eventos.filter((e) => e.nombre === 'pedido.nuevo')).toEqual([]);
    expect(eventos.filter((e) => e.nombre === 'cocina.comanda')).toHaveLength(
      r.envio.comandas.length,
    );
    expect(eventos.filter((e) => e.nombre === 'orden.cambio').length).toBeGreaterThanOrEqual(1);
  });

  it('un registro rechazado no publica nada', async () => {
    const w = await mundo();
    const base = cuerpoT1(w.A);
    const cuerpo = {
      ...base,
      lineas: [{ productoId: w.A.base.carta.huevoFrito, modificadorIds: [], cantidad: 1 }],
    };
    const { eventos } = await conEventos(ctx, async () => {
      esperarError(
        await registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo),
        422,
        'PRODUCTO_NO_VENDIBLE',
      );
    });
    expect(eventos).toEqual([]);
  });
});
