// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P2 (parte 1) · Crear un pedido web (ruta crítica), criterios 16 a 24, 29 y 30:
// - 16 y 21: W1 y W2 con su respuesta exacta y lo guardado (orden `PENDIENTE`, `pedido_web`, entrega, sin cliente),
//   todo creado por el actor `carta-web`;
// - 17: las líneas rechazadas, todo o nada, con una entrada de `campos` por línea y el código de la primera;
// - 18: datos inválidos, consentimiento, modalidad y forma de pago;
// - 20: horario y sucursal sin pedidos (también sin WhatsApp, sin horario o sin configuración);
// - 22: el número del día (desde 1, con la hora de corte), concurrente y revertido;
// - 23: crear no llega a cocina (ni envío, ni comanda, ni stock, ni eventos, ni salón, cuentas o KDS) y la orden
//   pendiente rechazada por envíos, anulaciones, mover, unir, pre-cuenta y cobro;
// - 24: el enlace de WhatsApp con el texto exacto del criterio 13;
// - 29: el orden de los rechazos; 30: el evento `pedido.nuevo` solo en la sala de S1 y nunca en réplicas ni rechazos.
// Hoy las rutas públicas responden 401 (sin `@Publica`) y la configuración lanza "No implementado": las pruebas
// fallan por eso.
import { condicionesPedidoSchema, pedidoPublicoSchema } from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import { cuerpoDeCobro, cobrarCrudo } from '../caja-critica/fabrica-caja';
import { agotar, reactivar } from '../salon-critica/fabrica-p2';
import {
  HORARIO,
  MINUTO,
  WHATSAPP,
  abrirCajaEn,
  arrancarDelivery,
  camposDe,
  clienteNuevo,
  configDeEjemplo,
  configurarLugar,
  conEventos,
  conteoDeOrden,
  crearOk,
  cuerpoW1,
  cuerpoW2,
  diaNuevo,
  enElDia,
  enviarPedido,
  esperarError,
  eventosDe,
  fechaDeLima,
  eventosDeCocinaYSalon,
  exigirEstado,
  filaEntrega,
  filaOrden,
  filaPedidoWeb,
  guardarDelivery,
  huellaDePedidos,
  leerEnlaceWhatsapp,
  llamar,
  numeroDelDia,
  prepararMundo,
  s1,
  textoW1,
  type AppInventario,
  type CuerpoWeb,
  type Lugar,
  type MundoDelivery,
  ventanaNueva,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

let ctx: AppInventario;
let admin: Client;
let mundoPendiente: Promise<MundoDelivery> | undefined;
const mundo = (): Promise<MundoDelivery> => (mundoPendiente ??= prepararMundo(ctx));

beforeAll(async () => {
  ctx = await arrancarDelivery();
  admin = await abrirCliente('admin');
});

afterAll(async () => {
  await mundoPendiente?.then((w) => w.cierres.cerrarTodo()).catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
});

/** Cada prueba corre en una ventana nueva: los pendientes de las anteriores ya vencieron y no estorban. */
beforeEach(async () => {
  await ventanaNueva(await mundo());
});

const A = async () => (await mundo()).A;
const L = async (): Promise<Lugar> => s1(await A());

/** Un lugar nuevo de A (S2 o S3) con su propia configuración, para no afectar a S1. */
async function lugarAparte(
  nombre: 'S2' | 'S3',
  slug: string,
  config: Record<string, unknown> | null,
): Promise<Lugar> {
  const w = await mundo();
  return configurarLugar(ctx, w.A, nombre, slug, config);
}

// ===================================================================================================
// Criterios 16 y 21 · W1 y W2
// ===================================================================================================

describe('criterios 16 y 21 · crear W1 (delivery) y W2 (recojo)', () => {
  it('W1 responde 201 con el pedidoPublico exacto: líneas, subtotal, envío, total y vuelto', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A);
    const res = await enviarPedido(ctx, l, cuerpo);
    exigirEstado(res, 201, 'crear W1');
    const p = pedidoPublicoSchema.parse(res.body);
    expect(p.id).toBe(cuerpo.id);
    expect(p.tipo).toBe('ENVIO');
    expect(p.estado).toBe('PENDIENTE');
    expect(p.numero).toBeGreaterThanOrEqual(1);
    expect(p.lineas).toHaveLength(2);
    expect(p.lineas[0]).toMatchObject({
      nombre: 'Combo hamburguesa',
      cantidad: 2,
      observacion: null,
      precioUnitario: '22.90',
      total: '45.80',
    });
    expect([...p.lineas[0]!.modificadores].sort()).toEqual(['Inca Kola', 'Papas']);
    expect(p.lineas[1]).toEqual({
      nombre: 'Gaseosa 1 L',
      modificadores: [],
      cantidad: 1,
      observacion: null,
      precioUnitario: '9.00',
      total: '9.00',
    });
    expect(p.subtotal).toBe('54.80');
    expect(p.costoEnvio).toBe('5.00');
    expect(p.envioPorCoordinar).toBe(false);
    expect(p.total).toBe('59.80');
    expect(p.vueltoEstimado).toBe('40.20');
    // creadoEn es la hora del reloj de la API y venceEn = creadoEn + 30 minutos.
    expect(new Date(p.creadoEn).getTime()).toBe(ctx.reloj.ahora().getTime());
    expect(new Date(p.venceEn).getTime()).toBe(ctx.reloj.ahora().getTime() + 30 * MINUTO);
    expect(p.whatsapp.url).toMatch(/^https:\/\/wa\.me\/51987654321\?text=/);
  });

  it('W1 guarda la orden PENDIENTE (tipo DELIVERY, canal WEB, sin mozo, 1 comensal) por el actor carta-web', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A);
    const p = await crearOk(ctx, l, cuerpo);
    const orden = (await filaOrden(admin, p.id))!;
    expect(orden).toMatchObject({
      id: cuerpo.id,
      empresa_id: w.A.empresaId,
      sucursal_id: l.sucursalId,
      estado: 'PENDIENTE',
      tipo: 'DELIVERY',
      canal: 'WEB',
      mozo_id: null,
      comensales: 1,
      cliente_nombre: 'Rosa Quispe',
      numero_pedido: p.numero,
      dia_operativo_pedido: fechaDeLima(ctx.reloj.ahora()),
      descartada_en: null,
    });
    expect(new Date(orden.vence_en as string).getTime()).toBe(new Date(p.venceEn).getTime());
    expect(orden.creado_por_sistema).toBe('carta-web');
    expect(orden.creado_por_usuario_id).toBeNull();
    expect(orden.creado_por_equipo_id).toBeNull();
  });

  it('W1 guarda el pedido_web con las líneas, los totales y las huellas (nunca la IP)', async () => {
    const w = await mundo();
    const l = await L();
    const cliente = clienteNuevo(ctx);
    const cuerpo = cuerpoW1(w.A);
    const p = await crearOk(ctx, l, cuerpo, cliente);
    const pedido = (await filaPedidoWeb(admin, p.id))!;
    expect(pedido).toMatchObject({
      orden_id: p.id,
      sucursal_id: l.sucursalId,
      subtotal: '54.80',
      total: '59.80',
      confirmado_por_usuario_id: null,
      confirmado_en: null,
      rechazado_por_usuario_id: null,
      rechazado_en: null,
      motivo_rechazo: null,
      creado_por_sistema: 'carta-web',
    });
    expect(Array.isArray(pedido.lineas)).toBe(true);
    expect(pedido.lineas as unknown[]).toHaveLength(2);
    // Las huellas son de 32 bytes (`bytea` sale como `\x…` en JSON) y no contienen la IP en claro.
    expect(String(pedido.huella_entrada)).toMatch(/^\\x[0-9a-f]{64}$/);
    expect(String(pedido.huella_ip)).toMatch(/^\\x[0-9a-f]{64}$/);
    expect(JSON.stringify(pedido)).not.toContain(cliente.ip!);
    expect(pedido.respuesta_creacion).toMatchObject({ id: p.id, numero: p.numero, total: '59.80' });
  });

  it('W1 guarda la entrega con los datos del cliente, el costo calculado, el consentimiento y sin cliente', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A, {
      cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' },
    });
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const p = await crearOk(ctx, l, cuerpo);
    const entrega = (await filaEntrega(admin, p.id))!;
    expect(entrega).toMatchObject({
      orden_id: p.id,
      sucursal_id: l.sucursalId,
      nombre: 'Rosa Quispe',
      telefono: '+51987111222',
      direccion: 'Av. Larco 345, dpto. 502',
      referencia: 'Frente al parque',
      distrito: 'Miraflores',
      forma_pago: 'EFECTIVO',
      paga_con: '100.00',
      ruc: null,
      nota: null,
      costo_envio: '5.00',
      cliente_id: null,
      consentimiento: true,
      consentimiento_version: '1',
      creado_por_sistema: 'carta-web',
    });
    expect(new Date(entrega.consentimiento_en as string).getTime()).toBe(
      ctx.reloj.ahora().getTime(),
    );
    // Crear un pedido no lee ni escribe la ficha de clientes (criterio 71).
    const despues = await huellaDePedidos(admin, w.A.empresaId);
    expect(despues.cliente).toBe(antes.cliente);
    expect(despues.cliente_direccion).toBe(antes.cliente_direccion);
    expect(despues.pedido_web).toBe(String(Number(antes.pedido_web) + 1));
    expect(despues.entrega).toBe(String(Number(antes.entrega) + 1));
    expect(despues.orden).toBe(String(Number(antes.orden) + 1));
  });

  it('W2 (recojo, Yape) responde el total 28.00 sin envío ni vuelto y guarda una orden PARA_LLEVAR', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW2(w.A);
    const p = await crearOk(ctx, l, cuerpo);
    expect(p).toMatchObject({
      tipo: 'RECOJO',
      estado: 'PENDIENTE',
      subtotal: '28.00',
      costoEnvio: '0.00',
      envioPorCoordinar: false,
      total: '28.00',
      vueltoEstimado: null,
    });
    expect(p.lineas).toHaveLength(1);
    expect(p.lineas[0]).toMatchObject({
      nombre: 'Lomo saltado',
      modificadores: ['3/4'],
      cantidad: 1,
      precioUnitario: '28.00',
      total: '28.00',
    });
    const orden = (await filaOrden(admin, p.id))!;
    expect(orden).toMatchObject({ estado: 'PENDIENTE', tipo: 'PARA_LLEVAR', canal: 'WEB' });
    const entrega = (await filaEntrega(admin, p.id))!;
    expect(entrega).toMatchObject({
      nombre: 'Juan Pérez',
      forma_pago: 'YAPE',
      paga_con: null,
      direccion: null,
      referencia: null,
      cliente_id: null,
    });
  });

  it('guarda las líneas preparadas tal como las vio el cliente: una observación y los precios de ese momento', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW2(w.A);
    cuerpo.lineas = [{ ...cuerpo.lineas[0]!, observacion: 'sin cebolla', cantidad: 2 }];
    const p = await crearOk(ctx, l, cuerpo);
    expect(p.lineas[0]).toMatchObject({ observacion: 'sin cebolla', cantidad: 2, total: '56.00' });
    const pedido = (await filaPedidoWeb(admin, p.id))!;
    expect(JSON.stringify(pedido.lineas)).toContain('sin cebolla');
    expect(JSON.stringify(pedido.lineas)).toContain('Lomo saltado');
  });

  it('acepta una nota y un RUC válido y los guarda en la entrega', async () => {
    const w = await mundo();
    const l = await L();
    const p = await crearOk(
      ctx,
      l,
      cuerpoW2(w.A, { nota: 'Tocar el timbre', ruc: '20100070970', pago: { forma: 'TARJETA' } }),
    );
    const entrega = (await filaEntrega(admin, p.id))!;
    expect(entrega).toMatchObject({
      nota: 'Tocar el timbre',
      ruc: '20100070970',
      forma_pago: 'TARJETA',
    });
  });

  it('el id es único por empresa y es el id de la orden; las mayúsculas del UUID se normalizan', async () => {
    const w = await mundo();
    const l = await L();
    const id = randomUUID();
    const p = await crearOk(ctx, l, cuerpoW2(w.A, { id: id.toUpperCase() }));
    expect(p.id).toBe(id);
    expect(await filaOrden(admin, id)).not.toBeNull();
  });
});

// ===================================================================================================
// Criterio 17 · las líneas se validan con la carta, todo o nada
// ===================================================================================================

describe('criterio 17 · las líneas rechazadas no guardan nada', () => {
  async function rechazaLaSegunda(
    linea: Record<string, unknown>,
    estado: number,
    codigo: string | null,
  ) {
    const w = await mundo();
    const l = await L();
    const base = cuerpoW2(w.A);
    const cuerpo = { ...base, lineas: [base.lineas[0]!, linea] };
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const res = await enviarPedido(ctx, l, cuerpo);
    if (codigo === null) expect(res.status, res.text).toBe(estado);
    else esperarError(res, estado, codigo);
    expect(camposDe(res)).toEqual(['lineas.1']);
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect(await filaOrden(admin, cuerpo.id)).toBeNull();
    return { res, cuerpo };
  }

  it('un producto que no se vende solo (Huevo frito) es 422 PRODUCTO_NO_VENDIBLE en su línea', async () => {
    const w = await mundo();
    await rechazaLaSegunda(
      { productoId: w.A.base.carta.huevoFrito, modificadorIds: [], cantidad: 1 },
      422,
      'PRODUCTO_NO_VENDIBLE',
    );
  });

  it('un producto que no existe es 422 en su línea', async () => {
    await rechazaLaSegunda(
      { productoId: randomUUID(), modificadorIds: [], cantidad: 1 },
      422,
      null,
    );
  });

  it('una selección que falta (Lomo sin término) es 422 SELECCION_INVALIDA en su línea', async () => {
    const w = await mundo();
    await rechazaLaSegunda(
      { productoId: w.A.base.carta.lomo, modificadorIds: [], cantidad: 1 },
      422,
      'SELECCION_INVALIDA',
    );
  });

  it('un producto agotado es 422 PRODUCTO_NO_VENDIBLE; al reactivarlo, el mismo id crea el pedido', async () => {
    const w = await mundo();
    await agotar(w.A.base.ctx, w.A.base.t.cocina, w.A.base.carta.gaseosa);
    try {
      const { cuerpo } = await rechazaLaSegunda(
        { productoId: w.A.base.carta.gaseosa, modificadorIds: [], cantidad: 1 },
        422,
        'PRODUCTO_NO_VENDIBLE',
      );
      await reactivar(w.A.base.ctx, w.A.base.t.cocina, w.A.base.carta.gaseosa);
      const ok = await crearOk(ctx, await L(), {
        ...cuerpo,
        lineas: [cuerpo.lineas[0]!, cuerpo.lineas[1]!],
      });
      expect(ok.id).toBe(cuerpo.id);
      expect(ok.total).toBe('37.00');
    } finally {
      await reactivar(w.A.base.ctx, w.A.base.t.cocina, w.A.base.carta.gaseosa).catch(
        () => undefined,
      );
    }
  });

  it('campos lleva una entrada por línea rechazada y el código es el de la primera', async () => {
    const w = await mundo();
    const l = await L();
    const c = w.A.base.carta;
    const cuerpo = cuerpoW2(w.A, {
      lineas: [
        { productoId: c.lomo, modificadorIds: [c.mod['3/4']], cantidad: 1 },
        { productoId: c.huevoFrito, modificadorIds: [], cantidad: 1 },
        { productoId: c.gaseosa, modificadorIds: [], cantidad: 2 },
        { productoId: c.lomo, modificadorIds: [], cantidad: 1 },
      ],
    });
    const res = await enviarPedido(ctx, l, cuerpo);
    esperarError(res, 422, 'PRODUCTO_NO_VENDIBLE');
    expect(camposDe(res).sort()).toEqual(['lineas.1', 'lineas.3']);
    const otra = await enviarPedido(
      ctx,
      l,
      cuerpoW2(w.A, {
        lineas: [
          { productoId: c.lomo, modificadorIds: [c.mod['3/4']], cantidad: 1 },
          { productoId: c.lomo, modificadorIds: [], cantidad: 1 },
          { productoId: c.huevoFrito, modificadorIds: [], cantidad: 1 },
        ],
      }),
    );
    esperarError(otra, 422, 'SELECCION_INVALIDA');
    expect(camposDe(otra).sort()).toEqual(['lineas.1', 'lineas.2']);
  });

  it('una creación rechazada no consume el número del día', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja', configDeEjemplo(w.A.delivery));
    const uno = await crearOk(ctx, l, cuerpoW2(w.A));
    esperarError(
      await enviarPedido(
        ctx,
        l,
        cuerpoW2(w.A, {
          lineas: [{ productoId: w.A.base.carta.huevoFrito, modificadorIds: [], cantidad: 1 }],
        }),
      ),
      422,
      'PRODUCTO_NO_VENDIBLE',
    );
    const dos = await crearOk(ctx, l, cuerpoW2(w.A));
    expect(dos.numero).toBe(uno.numero + 1);
  });
});

// ===================================================================================================
// Criterio 18 · datos del cliente, consentimiento, modalidad y forma de pago
// ===================================================================================================

describe('criterio 18 · los datos del cliente', () => {
  const sinGuardar = async (cuerpo: CuerpoWeb) => {
    const w = await mundo();
    expect(await filaOrden(admin, cuerpo.id)).toBeNull();
    return w;
  };

  it('el nombre va recortado (de 1 a 80); vacío o de 81 caracteres es 400', async () => {
    const w = await mundo();
    const l = await L();
    const ok = await crearOk(
      ctx,
      l,
      cuerpoW2(w.A, { cliente: { nombre: '  Juan Pérez  ', telefono: '912 345 678' } }),
    );
    expect((await filaEntrega(admin, ok.id))!.nombre).toBe('Juan Pérez');
    for (const nombre of ['', '   ', 'x'.repeat(81)]) {
      const cuerpo = cuerpoW2(w.A, { cliente: { nombre, telefono: '912 345 678' } });
      const res = await enviarPedido(ctx, l, cuerpo);
      esperarError(res, 400, 'DATOS_INVALIDOS');
      await sinGuardar(cuerpo);
    }
  });

  it('el celular se normaliza ("+51 987-111-222" y "51987111222" son el mismo +51987111222); un fijo o un número corto es 400 con cliente.telefono', async () => {
    const w = await mundo();
    const l = await L();
    for (const telefono of ['+51 987-111-222', '51987111222', '0051 987 111 222']) {
      await ventanaNueva(w); // el anterior vence y no bloquea el siguiente
      const p = await crearOk(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } }));
      expect((await filaEntrega(admin, p.id))!.telefono, telefono).toBe('+51987111222');
    }
    for (const telefono of ['12345', '(01) 444-5555', '887654321', 'abc', '9871112223']) {
      const cuerpo = cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } });
      const res = await enviarPedido(ctx, l, cuerpo);
      esperarError(res, 400, 'DATOS_INVALIDOS');
      expect(camposDe(res), telefono).toContain('cliente.telefono');
      await sinGuardar(cuerpo);
    }
  });

  it('un delivery sin entrega es 400; un recojo con entrega es 400', async () => {
    const w = await mundo();
    const l = await L();
    const sinEntrega = cuerpoW1(w.A);
    delete (sinEntrega as Record<string, unknown>).entrega;
    esperarError(await enviarPedido(ctx, l, sinEntrega), 400, 'DATOS_INVALIDOS');
    await sinGuardar(sinEntrega);
    const conEntrega = cuerpoW2(w.A, {
      entrega: { direccion: 'Av. Larco 345', referencia: 'Frente al parque' },
    });
    esperarError(await enviarPedido(ctx, l, conEntrega), 400, 'DATOS_INVALIDOS');
    await sinGuardar(conEntrega);
  });

  it('la dirección y la referencia son obligatorias (de 1 a 200)', async () => {
    const w = await mundo();
    const l = await L();
    for (const entrega of [
      { direccion: '', referencia: 'Frente al parque', distrito: 'Miraflores' },
      { direccion: 'Av. Larco 345', referencia: '', distrito: 'Miraflores' },
      { direccion: 'x'.repeat(201), referencia: 'Frente al parque', distrito: 'Miraflores' },
      { direccion: 'Av. Larco 345', referencia: 'x'.repeat(201), distrito: 'Miraflores' },
      { referencia: 'Frente al parque', distrito: 'Miraflores' },
    ]) {
      const cuerpo = cuerpoW1(w.A, { entrega });
      esperarError(await enviarPedido(ctx, l, cuerpo), 400, 'DATOS_INVALIDOS');
      await sinGuardar(cuerpo);
    }
  });

  it('con POR_DISTRITO el distrito es obligatorio; con otro modo es opcional', async () => {
    const w = await mundo();
    const l = await L();
    const sinDistrito = cuerpoW1(w.A, {
      entrega: { direccion: 'Av. Larco 345', referencia: 'Frente al parque' },
    });
    const res = await enviarPedido(ctx, l, sinDistrito);
    expect([400, 422], `${res.status} ${res.text}`).toContain(res.status);
    expect(camposDe(res)).toContain('entrega.distrito');
    await sinGuardar(sinDistrito);

    const fijo = await lugarAparte(
      'S2',
      'surco',
      configDeEjemplo(w.A.delivery, {
        costoEnvio: { modo: 'FIJO', fijo: '4.50', distritos: [] },
      }),
    );
    const ok = await crearOk(
      ctx,
      fijo,
      cuerpoW1(w.A, { entrega: { direccion: 'Av. Primavera 100', referencia: 'Esquina' } }),
    );
    expect(ok.costoEnvio).toBe('4.50');
    expect(ok.total).toBe('59.30');
  });

  it('el RUC debe ser válido (400 con campos ruc); uno de 11 dígitos con otro verificador se rechaza', async () => {
    const w = await mundo();
    const l = await L();
    for (const ruc of ['12345678901', '2010007097', 'abc', '20100070971']) {
      const cuerpo = cuerpoW2(w.A, { ruc });
      const res = await enviarPedido(ctx, l, cuerpo);
      esperarError(res, 400, 'DATOS_INVALIDOS');
      expect(camposDe(res), ruc).toContain('ruc');
      await sinGuardar(cuerpo);
    }
  });

  it('pagaCon solo con EFECTIVO (400) y de 0.01 a 99999999.99 con 2 decimales', async () => {
    const w = await mundo();
    const l = await L();
    for (const pago of [
      { forma: 'YAPE', pagaCon: '100.00' },
      { forma: 'EFECTIVO', pagaCon: '0.00' },
      { forma: 'EFECTIVO', pagaCon: '10.005' },
      { forma: 'EFECTIVO', pagaCon: '100000000.00' },
      { forma: 'EFECTIVO', pagaCon: '-5.00' },
    ]) {
      const cuerpo = cuerpoW2(w.A, { pago });
      esperarError(await enviarPedido(ctx, l, cuerpo), 400, 'DATOS_INVALIDOS');
      await sinGuardar(cuerpo);
    }
  });

  it('la nota y la observación de una línea no pasan de 140; cantidad de 1 a 20; de 1 a 30 líneas; sin modificadores repetidos', async () => {
    const w = await mundo();
    const l = await L();
    const c = w.A.base.carta;
    const gaseosa = (extra: Record<string, unknown> = {}) => ({
      productoId: c.gaseosa,
      modificadorIds: [],
      cantidad: 1,
      ...extra,
    });
    const malos: Record<string, unknown>[] = [
      { nota: 'x'.repeat(141) },
      { lineas: [gaseosa({ observacion: 'x'.repeat(141) })] },
      { lineas: [gaseosa({ cantidad: 21 })] },
      { lineas: [gaseosa({ cantidad: 0 })] },
      { lineas: [gaseosa({ cantidad: 1.5 })] },
      { lineas: [] },
      { lineas: Array.from({ length: 31 }, () => gaseosa()) },
      {
        lineas: [{ productoId: c.lomo, modificadorIds: [c.mod['3/4'], c.mod['3/4']], cantidad: 1 }],
      },
      { id: 'no-es-uuid' },
    ];
    for (const cambio of malos) {
      const cuerpo = cuerpoW2(w.A, cambio);
      const res = await enviarPedido(ctx, l, cuerpo);
      esperarError(res, 400, 'DATOS_INVALIDOS');
    }
    // Los límites exactos sí pasan: 20 unidades y 140 caracteres.
    const ok = await crearOk(
      ctx,
      l,
      cuerpoW2(w.A, {
        nota: 'x'.repeat(140),
        lineas: [gaseosa({ cantidad: 20, observacion: 'y'.repeat(140) })],
      }),
    );
    expect(ok.total).toBe('180.00');
  });

  it('un campo desconocido, empresaId, sucursalId o los de trazabilidad son 400', async () => {
    const w = await mundo();
    const l = await L();
    for (const extra of [
      { empresaId: w.A.empresaId },
      { sucursalId: l.sucursalId },
      { creadoPorSistema: 'otro' },
      { creadoPorUsuarioId: randomUUID() },
      { estado: 'ABIERTA' },
      { numero: 99 },
      { cualquiera: true },
    ]) {
      const cuerpo = cuerpoW2(w.A, extra);
      esperarError(await enviarPedido(ctx, l, cuerpo), 400, 'DATOS_INVALIDOS');
      await sinGuardar(cuerpo);
    }
  });

  it('el consentimiento ausente o false es 422 CONSENTIMIENTO_REQUERIDO y nada se guarda', async () => {
    const w = await mundo();
    const l = await L();
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const ausente = cuerpoW2(w.A);
    delete (ausente as Record<string, unknown>).consentimiento;
    esperarError(await enviarPedido(ctx, l, ausente), 422, 'CONSENTIMIENTO_REQUERIDO');
    esperarError(
      await enviarPedido(ctx, l, cuerpoW2(w.A, { consentimiento: false })),
      422,
      'CONSENTIMIENTO_REQUERIDO',
    );
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('una forma de pago que la sucursal no acepta es 422 DATOS_INVALIDOS con pago.forma', async () => {
    const w = await mundo();
    const l = await lugarAparte(
      'S2',
      'surco',
      configDeEjemplo(w.A.delivery, { formasPago: ['EFECTIVO', 'YAPE'] }),
    );
    const cuerpo = cuerpoW2(w.A, { pago: { forma: 'TARJETA' } });
    const res = await enviarPedido(ctx, l, cuerpo);
    esperarError(res, 422, 'DATOS_INVALIDOS');
    expect(camposDe(res)).toContain('pago.forma');
    await sinGuardar(cuerpo);
    const ok = await crearOk(ctx, l, cuerpoW2(w.A, { pago: { forma: 'YAPE' } }));
    expect(ok.estado).toBe('PENDIENTE');
  });

  it('una modalidad que la sucursal no tiene es 422 MODALIDAD_NO_DISPONIBLE (envío apagado, recojo apagado)', async () => {
    const w = await mundo();
    const soloRecojo = await lugarAparte(
      'S2',
      'surco',
      configDeEjemplo(w.A.delivery, { envio: false }),
    );
    const cuerpoEnvio = cuerpoW1(w.A);
    esperarError(await enviarPedido(ctx, soloRecojo, cuerpoEnvio), 422, 'MODALIDAD_NO_DISPONIBLE');
    await sinGuardar(cuerpoEnvio);
    const soloEnvio = await lugarAparte(
      'S2',
      'surco',
      configDeEjemplo(w.A.delivery, { recojo: false }),
    );
    const cuerpoRecojo = cuerpoW2(w.A);
    esperarError(await enviarPedido(ctx, soloEnvio, cuerpoRecojo), 422, 'MODALIDAD_NO_DISPONIBLE');
    await sinGuardar(cuerpoRecojo);
  });

  it('un envío con costo posible sin producto de envío no está disponible: MODALIDAD_NO_DISPONIBLE', async () => {
    const w = await mundo();
    const l = await lugarAparte(
      'S2',
      'surco',
      configDeEjemplo(null, {
        costoEnvio: { modo: 'FIJO', fijo: '0.00', distritos: [] },
      }),
    );
    // Con costo 0.00 el producto de envío no hace falta: el envío está disponible.
    const ok = await crearOk(
      ctx,
      l,
      cuerpoW1(w.A, { entrega: { direccion: 'Av. Primavera 100', referencia: 'Esquina' } }),
    );
    expect(ok.costoEnvio).toBe('0.00');
  });
});

// ===================================================================================================
// Criterio 20 · horario y sucursal sin pedidos
// ===================================================================================================

describe('criterio 20 · horario y sucursal sin pedidos', () => {
  const mensajeCerrado = 'El local está cerrado. Vuelve a pedir en nuestro horario';
  const mensajeNoRecibe = 'Este local no está recibiendo pedidos por la web';

  it('fuera del horario es 409 FUERA_DE_HORARIO y no se guarda nada; a las 12:00 y a las 22:59 se acepta; a las 23:00, no', async () => {
    const w = await mundo();
    const l = await L();
    await diaNuevo(w);
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    for (const [instante, acepta] of [
      ['10:00:00', false],
      ['11:59:59', false],
      ['12:00:00', true],
      ['22:59:00', true],
      ['23:00:00', false],
      ['23:30:00', false],
    ] as const) {
      enElDia(ctx, instante);
      const cuerpo = cuerpoW2(w.A);
      const res = await enviarPedido(ctx, l, cuerpo);
      if (acepta) {
        exigirEstado(res, 201, `a las ${instante}`);
      } else {
        esperarError(res, 409, 'FUERA_DE_HORARIO');
        expect(res.body.mensaje).toBe(mensajeCerrado);
        expect(await filaOrden(admin, cuerpo.id)).toBeNull();
      }
    }
    expect(Number((await huellaDePedidos(admin, w.A.empresaId)).orden)).toBe(
      Number(antes.orden) + 2,
    );
  });

  it('sin WhatsApp, sin horario, con recibePedidosWeb en false o sin configuración: 409 PEDIDOS_NO_DISPONIBLES', async () => {
    const w = await mundo();
    const t = w.A.base.t.admin;
    const l = await lugarAparte('S2', 'surco', configDeEjemplo(w.A.delivery));
    const rechaza = async (que: string) => {
      const cuerpo = cuerpoW2(w.A);
      const res = await enviarPedido(ctx, l, cuerpo);
      esperarError(res, 409, 'PEDIDOS_NO_DISPONIBLES');
      expect(res.body.mensaje, que).toBe(mensajeNoRecibe);
      expect(await filaOrden(admin, cuerpo.id), que).toBeNull();
    };
    const patch = (cuerpo: unknown) =>
      llamar(ctx, t, { metodo: 'patch', ruta: `/sucursales/${l.sucursalId}`, cuerpo });
    exigirEstado(await patch({ whatsapp: null }), 200, 'quitar el WhatsApp');
    await rechaza('sin WhatsApp');
    exigirEstado(await patch({ whatsapp: WHATSAPP, horario: [] }), 200, 'quitar el horario');
    await rechaza('sin horario');
    exigirEstado(await patch({ horario: HORARIO }), 200, 'volver el horario');
    await guardarDelivery(
      ctx,
      t,
      l.sucursalId,
      configDeEjemplo(w.A.delivery, { recibePedidosWeb: false }),
    );
    await rechaza('recibePedidosWeb en false');
    await guardarDelivery(ctx, t, l.sucursalId, configDeEjemplo(w.A.delivery));
    exigirEstado((await enviarPedido(ctx, l, cuerpoW2(w.A))) as never, 201, 'otra vez recibe');
  });

  it('una sucursal sin configuración de delivery guardada responde 409 PEDIDOS_NO_DISPONIBLES', async () => {
    // Un mundo aparte, sin delivery configurado en ninguna sucursal: el S3 del mundo compartido ya lo configuró otra
    // prueba de este archivo (y no hay ruta para "desconfigurarlo"), así que no sirve para esta.
    const aparte = await prepararMundo(ctx, { configurarDelivery: false });
    try {
      const l = await configurarLugar(ctx, aparte.A, 'S3', 'san-borja', null);
      const res = await enviarPedido(ctx, l, cuerpoW2(aparte.A));
      esperarError(res, 409, 'PEDIDOS_NO_DISPONIBLES');
      expect(res.body.mensaje).toBe(mensajeNoRecibe);
    } finally {
      await aparte.cierres.cerrarTodo();
    }
  });
});

// ===================================================================================================
// Criterio 22 · el número del pedido
// ===================================================================================================

describe('criterio 22 · el número del pedido por sucursal y día operativo', () => {
  /** Una sucursal con horario de todo el día para poder crear de madrugada y probar la hora de corte. */
  async function lugarTodoElDia(): Promise<{ w: MundoDelivery; l: Lugar }> {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja', configDeEjemplo(w.A.delivery));
    exigirEstado(
      await llamar(ctx, w.A.base.t.admin, {
        metodo: 'patch',
        ruta: `/sucursales/${l.sucursalId}`,
        cuerpo: {
          horario: [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, desde: '00:00', hasta: '23:59' })),
        },
      }),
      200,
      'horario de todo el día',
    );
    return { w, l };
  }

  it('empieza en 1, sube de uno en uno y no lo devuelve un pedido vencido (deja un hueco)', async () => {
    const { w, l } = await lugarTodoElDia();
    await diaNuevo(w);
    enElDia(ctx, '14:00');
    const uno = await crearOk(ctx, l, cuerpoW2(w.A));
    expect(uno.numero).toBe(1);
    ctx.reloj.avanzar(31 * MINUTO); // el primero venció
    const dos = await crearOk(ctx, l, cuerpoW2(w.A));
    expect(dos.numero).toBe(2);
    expect(await numeroDelDia(admin, l.sucursalId)).toBe(2);
  });

  it('se reinicia con la hora de corte (05:00): a las 04:59 sigue el día anterior y a las 05:00 vuelve a 1', async () => {
    const { w, l } = await lugarTodoElDia();
    await diaNuevo(w);
    const dia1 = fechaDeLima(ctx.reloj.ahora());
    const dia2 = fechaDeLima(new Date(ctx.reloj.ahora().getTime() + 24 * 60 * MINUTO));
    enElDia(ctx, '14:00');
    const previo = await crearOk(ctx, l, cuerpoW2(w.A));
    expect(previo.numero).toBe(1);
    ctx.reloj.fijar(`${dia2}T04:59:00-05:00`);
    const antes = await crearOk(ctx, l, cuerpoW2(w.A));
    expect((await filaOrden(admin, antes.id))!.dia_operativo_pedido).toBe(dia1);
    expect(antes.numero).toBe(2);
    ctx.reloj.fijar(`${dia2}T05:00:00-05:00`);
    const despues = await crearOk(ctx, l, cuerpoW2(w.A));
    expect(despues.numero).toBe(1);
    expect((await filaOrden(admin, despues.id))!.dia_operativo_pedido).toBe(dia2);
  });

  it('cuatro creaciones simultáneas de celulares e IP distintos reciben números distintos y seguidos', async () => {
    const { w, l } = await lugarTodoElDia();
    await diaNuevo(w); // un día operativo nuevo: la numeración parte de 1
    const respuestas = await Promise.all(
      Array.from({ length: 4 }, () => enviarPedido(ctx, l, cuerpoW2(w.A))),
    );
    for (const r of respuestas) exigirEstado(r, 201, 'creación simultánea');
    const numeros = respuestas
      .map((r) => pedidoPublicoSchema.parse(r.body).numero)
      .sort((a, b) => a - b);
    expect(numeros).toEqual([1, 2, 3, 4]);
  });

  it('el número es propio de los pedidos: no usa ni cambia el número de llamado del mostrador', async () => {
    const w = await mundo();
    const l = await L();
    const p = await crearOk(ctx, l, cuerpoW2(w.A));
    const orden = (await filaOrden(admin, p.id))!;
    expect(orden.numero_llamado ?? null).toBeNull();
    expect(orden.numero_pedido).toBe(p.numero);
  });
});

// ===================================================================================================
// Criterio 23 · crear no llega a cocina
// ===================================================================================================

describe('criterio 23 · crear un pedido web no llega a cocina', () => {
  it('no crea envío, ítem, comanda ni trabajo de impresión, no toca el stock ni publica eventos de cocina, salón u orden', async () => {
    const w = await mundo();
    const l = await L();
    const c = w.A.base.carta;
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const saldosAntes = antes.stock;
    const { resultado, eventos } = await conEventos(ctx, () => enviarPedido(ctx, l, cuerpoW1(w.A)));
    exigirEstado(resultado, 201, 'crear W1');
    const p = pedidoPublicoSchema.parse(resultado.body);
    const despues = await huellaDePedidos(admin, w.A.empresaId);
    for (const tabla of [
      'envio',
      'item',
      'comanda',
      'comanda_linea',
      'trabajo_impresion',
      'movimiento_kardex',
      'operacion_stock',
    ]) {
      expect(despues[tabla], tabla).toBe(antes[tabla]);
    }
    expect(despues.stock).toBe(saldosAntes);
    expect(await conteoDeOrden(admin, p.id)).toEqual({
      envios: 0,
      items: 0,
      comandas: 0,
      trabajos: 0,
    });
    const nombres = eventos.map((e) => e.nombre);
    expect(nombres.filter((n) => n.startsWith('cocina.'))).toEqual([]);
    expect(nombres).not.toContain('salon.cambio');
    expect(nombres).not.toContain('orden.cambio');
    expect(await eventosDeCocinaYSalon(ctx)).toEqual([]);
    void c;
  });

  it('la orden PENDIENTE no aparece en GET /salon, GET /cuentas ni GET /cocina/comandas', async () => {
    const w = await mundo();
    const l = await L();
    const p = await crearOk(ctx, l, cuerpoW1(w.A));
    const t = w.A.base.t;
    for (const [token, ruta] of [
      [t.mozo, '/salon'],
      [t.cajero, '/cuentas'],
      [t.cocina, '/cocina/comandas'],
    ] as const) {
      const res = await llamar(ctx, token, { metodo: 'get', ruta });
      exigirEstado(res, 200, `GET ${ruta}`);
      expect(res.text, ruta).not.toContain(p.id);
    }
  });

  it('no se puede comandar, anular, mover, unir ni pedir la pre-cuenta de una orden PENDIENTE (409, nunca 2xx)', async () => {
    const w = await mundo();
    const l = await L();
    const p = await crearOk(ctx, l, cuerpoW1(w.A));
    const t = w.A.base.t;
    const c = w.A.base.carta;
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const conIk = { 'Idempotency-Key': randomUUID() };
    const intentos: {
      que: string;
      res: Promise<{ status: number; body: unknown; text: string }>;
    }[] = [
      {
        que: 'comandar',
        res: llamar(ctx, t.mozo, {
          metodo: 'post',
          ruta: `/ordenes/${p.id}/envios`,
          cuerpo: {
            id: randomUUID(),
            lineas: [{ productoId: c.gaseosa, modificadorIds: [], cantidad: 1 }],
          },
          cabeceras: conIk,
        }),
      },
      {
        que: 'anular',
        res: llamar(ctx, t.supervisor, {
          metodo: 'post',
          ruta: `/ordenes/${p.id}/anulacion`,
          cuerpo: { motivo: 'Prueba', destinoStock: 'VUELVE' },
          cabeceras: { 'Idempotency-Key': randomUUID() },
        }),
      },
      {
        que: 'mover',
        res: llamar(ctx, t.mozo, {
          metodo: 'post',
          ruta: `/ordenes/${p.id}/movimiento`,
          cuerpo: { mesaDestinoId: randomUUID() },
        }),
      },
      {
        que: 'unir',
        res: llamar(ctx, t.mozo, {
          metodo: 'post',
          ruta: `/ordenes/${p.id}/union`,
          cuerpo: { mesaIds: [randomUUID()] },
        }),
      },
      {
        que: 'pre-cuenta',
        res: llamar(ctx, t.mozo, {
          metodo: 'post',
          ruta: `/ordenes/${p.id}/precuentas`,
          cuerpo: { id: randomUUID() },
          cabeceras: { 'Idempotency-Key': randomUUID() },
        }),
      },
    ];
    for (const { que, res: promesa } of intentos) {
      const res = await promesa;
      expect(res.status, `${que}: ${res.text}`).toBe(409);
      expect(['ORDEN_NO_ABIERTA', 'ORDEN_SIN_MESA'], `${que}: ${res.text}`).toContain(
        (res.body as { codigo: string }).codigo,
      );
    }
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('no se puede cobrar una orden PENDIENTE: 409 ORDEN_NO_ABIERTA sin cobros ni comprobantes', async () => {
    const w = await mundo();
    const l = await L();
    const p = await crearOk(ctx, l, cuerpoW1(w.A));
    const { turnoId } = await abrirCajaEn(w, w.A, l, w.A.base.t.cajero);
    const res = await cobrarCrudo(
      w.ctx as never,
      w.A.base.t.cajero,
      p.id,
      cuerpoDeCobro({ turnoId, version: 1, total: '59.80' }),
    );
    esperarError(res, 409, 'ORDEN_NO_ABIERTA');
    const { rows } = await admin.query(`SELECT count(*)::int AS n FROM cobro WHERE orden_id = $1`, [
      p.id,
    ]);
    expect(rows[0].n).toBe(0);
  });
});

// ===================================================================================================
// Criterio 24 · WhatsApp al crear
// ===================================================================================================

describe('criterio 24 · el enlace de WhatsApp del pedido', () => {
  it('whatsapp.url abre el chat de la sucursal con el texto exacto del criterio 13 para W1', async () => {
    const w = await mundo();
    const l = await L();
    const p = await crearOk(
      ctx,
      l,
      cuerpoW1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' } }),
    );
    const { numero, texto } = leerEnlaceWhatsapp(p.whatsapp.url);
    expect(numero).toBe('51987654321');
    expect(texto).toBe(textoW1(p.numero));
    expect(p.whatsapp.url).toBe(
      `https://wa.me/51987654321?text=${encodeURIComponent(textoW1(p.numero))}`,
    );
  });

  it('con recojo dice "Para recoger" y no lleva envío ni dirección; con una observación, su propia línea', async () => {
    const w = await mundo();
    const l = await L();
    const base = cuerpoW2(w.A, { ruc: '20100070970', nota: 'Sin ají' });
    base.lineas = [{ ...base.lineas[0]!, observacion: 'sin cebolla' }];
    const p = await crearOk(ctx, l, base);
    const { texto } = leerEnlaceWhatsapp(p.whatsapp.url);
    expect(texto).toContain(`Pedido ${p.numero} · Para recoger`);
    expect(texto).toContain('1 × Lomo saltado (3/4) · S/ 28.00');
    expect(texto).toContain('\n  Obs: sin cebolla');
    expect(texto).toContain('Pago: Yape');
    expect(texto).toContain('Factura con RUC 20100070970');
    expect(texto).toContain('Nota: Sin ají');
    expect(texto).not.toContain('Envío');
    expect(texto).not.toContain('Dirección');
    expect(texto).not.toContain('Referencia');
    expect(texto.length).toBeLessThanOrEqual(1500);
  });

  it('con el envío a coordinar dice "Envío: a coordinar" y "Total: S/ 54.80 + envío"', async () => {
    const w = await mundo();
    const l = await lugarAparte(
      'S2',
      'surco',
      configDeEjemplo(w.A.delivery, {
        costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
      }),
    );
    const p = await crearOk(
      ctx,
      l,
      cuerpoW1(w.A, { entrega: { direccion: 'Av. Primavera 100', referencia: 'Esquina' } }),
    );
    expect(p).toMatchObject({
      subtotal: '54.80',
      costoEnvio: null,
      envioPorCoordinar: true,
      total: '54.80',
      vueltoEstimado: null,
    });
    const { texto } = leerEnlaceWhatsapp(p.whatsapp.url);
    expect(texto).toContain('Envío: a coordinar');
    expect(texto).toContain('Total: S/ 54.80 + envío');
  });

  it('un pedido de muchos productos no pasa de 1500 caracteres: las líneas que no caben dicen "… y N productos más"', async () => {
    const w = await mundo();
    const l = await L();
    const c = w.A.base.carta;
    const lineas = Array.from({ length: 30 }, (_, i) => ({
      productoId: i % 2 === 0 ? c.gaseosa : c.lomo,
      modificadorIds: i % 2 === 0 ? [] : [c.mod['Bien cocido']],
      cantidad: 1,
      observacion: 'con mucho cuidado y una nota larga para ocupar espacio en el resumen',
    }));
    const p = await crearOk(ctx, l, cuerpoW2(w.A, { lineas }));
    const { texto } = leerEnlaceWhatsapp(p.whatsapp.url);
    expect(texto.length).toBeLessThanOrEqual(1500);
    expect(texto).toMatch(/… y \d+ productos más/);
  });
});

// ===================================================================================================
// Criterio 29 · el orden de los rechazos
// ===================================================================================================

describe('criterio 29 · el orden de los rechazos', () => {
  it('413 y 400 de forma van antes que el 404 de la carta', async () => {
    const w = await mundo();
    const noExiste = { empresaSlug: 'no-existe', sucursalSlug: 'tampoco' } as Lugar;
    const grande = cuerpoW2(w.A, { nota: 'x'.repeat(20_000) });
    const res = await enviarPedido(ctx, noExiste, grande);
    expect(res.status, res.text).toBe(413);
    esperarError(res, 413, 'CUERPO_DEMASIADO_GRANDE');
    const malo = await enviarPedido(ctx, noExiste, { id: 'x' });
    esperarError(malo, 400, 'DATOS_INVALIDOS');
  });

  it('el 404 va antes que el horario', async () => {
    const w = await mundo();
    enElDia(ctx, '23:30');
    const res = await enviarPedido(
      ctx,
      { empresaSlug: w.A.empresaSlug, sucursalSlug: 'no-existe' } as Lugar,
      cuerpoW2(w.A),
    );
    expect(res.status, res.text).toBe(404);
  });

  it('la réplica por id (201) va antes que el horario', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW2(w.A);
    const cliente = clienteNuevo(ctx);
    const primera = await crearOk(ctx, l, cuerpo, cliente);
    enElDia(ctx, '23:30');
    const res = await enviarPedido(ctx, l, cuerpo, cliente);
    exigirEstado(res, 201, 'réplica fuera de horario');
    expect(res.body).toEqual(primera);
  });

  it('el horario (409) va antes que el consentimiento (422)', async () => {
    const w = await mundo();
    const l = await L();
    enElDia(ctx, '23:30');
    esperarError(
      await enviarPedido(ctx, l, cuerpoW2(w.A, { consentimiento: false })),
      409,
      'FUERA_DE_HORARIO',
    );
  });

  it('el consentimiento (422) va antes que PEDIDO_PENDIENTE, y este antes que las líneas y el distrito', async () => {
    const w = await mundo();
    const l = await L();
    const telefono = '934 567 890';
    await crearOk(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } }));
    esperarError(
      await enviarPedido(
        ctx,
        l,
        cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono }, consentimiento: false }),
      ),
      422,
      'CONSENTIMIENTO_REQUERIDO',
    );
    // El celular ya tiene un pendiente: el 409 va antes que las líneas rechazadas.
    esperarError(
      await enviarPedido(
        ctx,
        l,
        cuerpoW2(w.A, {
          cliente: { nombre: 'Ana', telefono },
          lineas: [{ productoId: w.A.base.carta.huevoFrito, modificadorIds: [], cantidad: 1 }],
        }),
      ),
      409,
      'PEDIDO_PENDIENTE',
    );
  });

  it('lo barato va antes que validar la carta: un límite por conexión agotado no consulta las líneas', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja', configDeEjemplo(w.A.delivery));
    const cliente = clienteNuevo(ctx);
    for (let i = 0; i < 5; i += 1) await crearOk(ctx, l, cuerpoW2(w.A), cliente);
    const res = await enviarPedido(
      ctx,
      l,
      cuerpoW2(w.A, {
        lineas: [{ productoId: w.A.base.carta.huevoFrito, modificadorIds: [], cantidad: 1 }],
      }),
      cliente,
    );
    esperarError(res, 429, 'DEMASIADOS_PEDIDOS');
  });

  it('las líneas rechazadas (422) van antes que el distrito sin cobertura, el mínimo y "paga con"', async () => {
    const w = await mundo();
    const l = await L();
    const res = await enviarPedido(
      ctx,
      l,
      cuerpoW1(w.A, {
        lineas: [{ productoId: w.A.base.carta.huevoFrito, modificadorIds: [], cantidad: 1 }],
        entrega: { direccion: 'Av. Grau 1', referencia: 'Cerca', distrito: 'Barranco' },
        pago: { forma: 'EFECTIVO', pagaCon: '1.00' },
      }),
    );
    esperarError(res, 422, 'PRODUCTO_NO_VENDIBLE');
  });
});

// ===================================================================================================
// Criterio 30 · el aviso a la bandeja
// ===================================================================================================

describe('criterio 30 · pedido.nuevo', () => {
  it('publica pedido.nuevo { ordenId, numero, tipo } en la sala de la sucursal, después de confirmar', async () => {
    const w = await mundo();
    const l = await L();
    const { resultado, eventos } = await conEventos(ctx, () => enviarPedido(ctx, l, cuerpoW1(w.A)));
    exigirEstado(resultado, 201, 'crear W1');
    const p = pedidoPublicoSchema.parse(resultado.body);
    const nuevos = eventos.filter((e) => e.nombre === 'pedido.nuevo');
    expect(nuevos).toHaveLength(1);
    expect(nuevos[0]!.empresaId).toBe(w.A.empresaId);
    expect(nuevos[0]!.sala).toEqual({ tipo: 'sucursal', sucursalId: l.sucursalId });
    expect(nuevos[0]!.datos).toEqual({ ordenId: p.id, numero: p.numero, tipo: 'DELIVERY' });
    expect(Buffer.byteLength(JSON.stringify(nuevos[0]!.datos))).toBeLessThan(4096);
  });

  it('un recojo publica tipo PARA_LLEVAR', async () => {
    const w = await mundo();
    const l = await L();
    const { resultado, eventos } = await conEventos(ctx, () => enviarPedido(ctx, l, cuerpoW2(w.A)));
    const p = pedidoPublicoSchema.parse(resultado.body);
    expect((await eventosDe(ctx, 'pedido.nuevo')).length).toBeGreaterThanOrEqual(1);
    expect(eventos.find((e) => e.nombre === 'pedido.nuevo')!.datos).toEqual({
      ordenId: p.id,
      numero: p.numero,
      tipo: 'PARA_LLEVAR',
    });
  });

  it('una réplica o un rechazo no publican nada', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW2(w.A);
    const cliente = clienteNuevo(ctx);
    await crearOk(ctx, l, cuerpo, cliente);
    const { eventos } = await conEventos(ctx, async () => {
      exigirEstado(await enviarPedido(ctx, l, cuerpo, cliente), 201, 'réplica');
      esperarError(
        await enviarPedido(ctx, l, cuerpoW2(w.A, { consentimiento: false })),
        422,
        'CONSENTIMIENTO_REQUERIDO',
      );
      esperarError(
        await enviarPedido(
          ctx,
          l,
          cuerpoW2(w.A, {
            lineas: [{ productoId: w.A.base.carta.huevoFrito, modificadorIds: [], cantidad: 1 }],
          }),
        ),
        422,
        'PRODUCTO_NO_VENDIBLE',
      );
    });
    expect(eventos.filter((e) => e.nombre.startsWith('pedido.'))).toEqual([]);
  });
});

// ===================================================================================================
// Control: la condición de las condiciones públicas sigue el mismo reloj
// ===================================================================================================

describe('las condiciones y el pedido usan el mismo reloj y la misma configuración', () => {
  it('lo que dice condiciones-pedido en un instante es lo que decide crear en ese instante', async () => {
    const w = await mundo();
    const l = await L();
    for (const [instante, recibe] of [
      ['14:00', true],
      ['23:30', false],
    ] as const) {
      enElDia(ctx, instante);
      const cond = await clienteNuevo(ctx).get(
        `/publico/cartas/${l.empresaSlug}/${l.sucursalSlug}/condiciones-pedido`,
      );
      exigirEstado(cond, 200, 'condiciones-pedido');
      expect(condicionesPedidoSchema.parse(cond.body).recibePedidos).toBe(recibe);
      const res = await enviarPedido(ctx, l, cuerpoW2(w.A));
      expect(res.status === 201).toBe(recibe);
    }
  });
});
