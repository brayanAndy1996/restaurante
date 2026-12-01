// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P2 (parte 3) · Confirmar un pedido web (ruta crítica), criterios 35 a 46 (con el 39 y el 41 en lo que toca a la cuenta
// y al ticket; los montos del cargo de envío, a fondo, en `montos-pedido.spec.ts`):
// - 36 a 38 y 41: confirmar W1 tal cual y con las cantidades cambiadas y una línea quitada; los ítems con los precios
//   del sistema; la orden `ABIERTA` con su envío de 004 (id del envío = id de la orden, tiempo 1, "para llevar"); las
//   comandas por estación con "DELIVERY 1" y el cliente; el descuento de stock de 007; quién confirmó; el mensaje de
//   WhatsApp y el ticket del pedido; una línea agotada o `STOCK_INSUFICIENTE` sin guardar nada y con el pedido pendiente;
// - 35: vencido al leer en la lista, el detalle y el estado público, sin escribir nada;
// - 43: el borde de los 30 minutos (29:59.999 confirma, 30:00.000 es 409 `PEDIDO_VENCIDO` y queda guardado);
//   rechazado, por teléfono y de otra sucursal o empresa;
// - 42 y 44: réplica de la misma persona, otra persona, dos simultáneas, confirmar y rechazar a la vez; nunca dos envíos,
//   dos cargos ni dos descuentos de stock;
// - 45 y 46: eventos y sin mozo.
// Hoy las rutas lanzan "No implementado" o responden 401: las pruebas fallan por eso.
import {
  cocinaRespuestaSchema,
  confirmacionRespuestaSchema,
  estadoPedidoPublicoSchema,
} from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import { crearImpresora } from '../impresion-critica/fabrica-p5';
import { agotar, reactivar } from '../salon-critica/fabrica-p2';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import {
  MINUTO,
  ajustarOk,
  arrancarDelivery,
  bandeja,
  buscarCliente,
  celularNuevo,
  comandasDeOrden,
  comoCaja,
  conEventos,
  conteoDeOrden,
  confirmar,
  confirmarOk,
  contar,
  crearOk,
  cuentaDe,
  cuerpoT1,
  cuerpoW1,
  cuerpoW2,
  detalleOk,
  enviarPedido,
  esperarError,
  exigirEstado,
  filaEntrega,
  filaOrden,
  filaPedidoWeb,
  huellaDePedidos,
  kardexDe,
  lineasTalCual,
  llamar,
  ponerImpresoraDeCaja,
  prepararMundo,
  personaConRol,
  rechazar,
  rechazarOk,
  registrarPorTelefono,
  s1,
  saldoDe,
  trabajosDeComandas,
  trabajosDeTipo,
  ventanaNueva,
  verEstado,
  type AppInventario,
  type Lugar,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let mundoPendiente: Promise<MundoDelivery> | undefined;
const mundo = (): Promise<MundoDelivery> => (mundoPendiente ??= prepararMundo(ctx));
let impresoraPendiente: Promise<void> | undefined;
/** La impresora de caja de S1 (una vez por archivo). */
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
  // El stock inicial de 007 y sin agotados, para que cada prueba parta del mismo estado.
  await normalizar(w.A.base, admin);
});

const L = async (): Promise<Lugar> => s1((await mundo()).A);
const cajero = async (): Promise<string> => (await mundo()).A.base.t.cajero;

/** Un W1 pendiente nuevo (celular distinto) con su cuerpo. */
async function pendienteW1(cambios: Record<string, unknown> = {}) {
  const w = await mundo();
  const cuerpo = cuerpoW1(w.A, cambios);
  const p = await crearOk(ctx, await L(), cuerpo);
  return { w, cuerpo, p };
}

async function pendienteW2(cambios: Record<string, unknown> = {}) {
  const w = await mundo();
  const cuerpo = cuerpoW2(w.A, cambios);
  const p = await crearOk(ctx, await L(), cuerpo);
  return { w, cuerpo, p };
}

const saldos = async (w: MundoDelivery) => {
  const c = w.A.base.carta;
  const l = s1(w.A);
  return {
    hamburguesa: await saldoDe(admin, l.sucursalId, c.hamburguesa),
    incaKola: await saldoDe(admin, l.sucursalId, c.incaKola500),
    gaseosa: await saldoDe(admin, l.sucursalId, c.gaseosa),
  };
};

// ===================================================================================================
// Criterios 36 a 38 y 41 · confirmar
// ===================================================================================================

describe('criterios 36 a 38 y 41 · confirmar W1', () => {
  it('confirmar tal cual responde 200 con la orden ABIERTA, el envío de 004 con el id de la orden, tiempo 1 y "para llevar"', async () => {
    await conImpresora();
    const { w, cuerpo, p } = await pendienteW1();
    const res = await confirmar(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    exigirEstado(res, 200, 'confirmar W1');
    const r = confirmacionRespuestaSchema.parse(res.body);
    expect(r.pedido).toMatchObject({
      ordenId: p.id,
      numero: p.numero,
      tipo: 'DELIVERY',
      canal: 'WEB',
      estado: 'ABIERTA',
    });
    expect(r.envio.id).toBe(p.id);
    expect(r.envio.ordenId).toBe(p.id);
    expect(r.envio.numero).toBe(1);
    expect(r.envio.esAdicion).toBe(false);
    const combo = r.envio.items.find((i) => i.nombre === 'Combo hamburguesa')!;
    const gaseosa = r.envio.items.find((i) => i.nombre === 'Gaseosa 1 L')!;
    expect(combo).toMatchObject({
      cantidad: 2,
      precioUnitario: '22.90',
      totalVigente: '45.80',
      tiempo: 1,
      paraLlevar: true,
    });
    expect(gaseosa).toMatchObject({
      cantidad: 1,
      precioUnitario: '9.00',
      totalVigente: '9.00',
      tiempo: 1,
      paraLlevar: true,
    });
    expect(r.envio.comandas.length).toBeGreaterThanOrEqual(1);
    for (const c of r.envio.comandas) expect(c.tipo).toBe('COMANDA');
    // El autor del envío es quien confirma.
    expect(combo.comandadoPor?.id).toBe(w.A.base.personas.cajero.id);
    expect(r.pedido.confirmado?.por?.id).toBe(w.A.base.personas.cajero.id);
    expect(new Date(r.pedido.confirmado!.en).getTime()).toBe(ctx.reloj.ahora().getTime());
    expect(r.pedido.cuenta).toEqual({ total: '59.80', saldo: '59.80', cobrado: '0.00' });
    expect(r.pedido.rechazado).toBeNull();
  });

  it('la cuenta de 006 queda con Combo hamburguesa × 2, Gaseosa 1 L × 1 y Delivery × 1 de 5.00, total 59.80', async () => {
    const { p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    const res = await cuentaDe(ctx, await cajero(), p.id);
    exigirEstado(res, 200, 'GET /cuentas/:ordenId');
    const lineas = res.body.lineas as {
      nombre: string;
      cantidad: number;
      precioUnitario: string;
      neto: string;
    }[];
    expect(lineas.map((x) => [x.nombre, x.cantidad, x.precioUnitario])).toEqual(
      expect.arrayContaining([
        ['Combo hamburguesa', 2, '22.90'],
        ['Gaseosa 1 L', 1, '9.00'],
        ['Delivery', 1, '5.00'],
      ]),
    );
    expect(lineas).toHaveLength(3);
    expect(res.body.totales.total).toBe('59.80');
    expect(res.body.tipo).toBe('DELIVERY');
    expect(res.body.estado).toBe('ABIERTA');
    expect(res.body.mozo).toBeNull();
  });

  it('guarda quién lo confirmó (usuario, sesión), cuándo, las líneas confirmadas, el costo y el tiempo; la orden sin mozo y con abierta_en', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    const orden = (await filaOrden(admin, p.id))!;
    expect(orden).toMatchObject({
      estado: 'ABIERTA',
      mozo_id: null,
      tipo: 'DELIVERY',
      canal: 'WEB',
    });
    expect(new Date(orden.abierta_en as string).getTime()).toBe(ctx.reloj.ahora().getTime());
    expect(orden.descartada_en).toBeNull();
    const pedido = (await filaPedidoWeb(admin, p.id))!;
    expect(pedido.confirmado_por_usuario_id).toBe(w.A.base.personas.cajero.id);
    expect(pedido.confirmado_por_sesion_id).not.toBeNull();
    expect(new Date(pedido.confirmado_en as string).getTime()).toBe(ctx.reloj.ahora().getTime());
    expect(pedido.lineas_confirmadas).toEqual([
      { posicion: 0, cantidad: 2 },
      { posicion: 1, cantidad: 1 },
    ]);
    expect(pedido.rechazado_por_usuario_id).toBeNull();
    expect(pedido.respuesta_confirmacion).not.toBeNull();
    const entrega = (await filaEntrega(admin, p.id))!;
    expect(entrega.costo_envio).toBe('5.00');
    expect(entrega.tiempo_estimado_minutos).toBe(40);
  });

  it('el envío con el id de la orden: un solo envío principal y un envío propio para el cargo de envío, sin comandas ni stock', async () => {
    const { p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    const conteo = await conteoDeOrden(admin, p.id);
    expect(conteo.envios).toBe(2);
    expect(conteo.items).toBe(3);
    const { rows } = await admin.query<{ id: string }>(
      `SELECT id FROM envio WHERE orden_id = $1 AND id = $1`,
      [p.id],
    );
    expect(rows).toHaveLength(1);
    const comandas = await comandasDeOrden(admin, p.id);
    expect(comandas.length).toBeGreaterThanOrEqual(1);
    for (const c of comandas) expect(c.tipo).toBe('COMANDA');
  });

  it('descuenta el stock de 007 como cualquier envío: Hamburguesa 10 → 8, Inca Kola 24 → 22, Gaseosa 12 → 11', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    expect(await saldos(w)).toEqual({ hamburguesa: 10, incaKola: 24, gaseosa: 12 });
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    expect(await saldos(w)).toEqual({ hamburguesa: 8, incaKola: 22, gaseosa: 11 });
    const kardex = await kardexDe(admin, s1(w.A).sucursalId, w.A.base.carta.hamburguesa);
    expect(kardex.at(-1)).toMatchObject({ cantidad: -2, saldo: 8 });
  });

  it('con cantidades cambiadas y una línea quitada: Combo × 1 y sin Gaseosa; el cargo de envío se mantiene', async () => {
    const { w, p } = await pendienteW1();
    const res = await confirmar(ctx, await cajero(), p.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    exigirEstado(res, 200, 'confirmar con cambios');
    const r = confirmacionRespuestaSchema.parse(res.body);
    expect(r.envio.items.map((i) => [i.nombre, i.cantidad])).toEqual([['Combo hamburguesa', 1]]);
    expect(r.pedido.cuenta).toEqual({ total: '27.90', saldo: '27.90', cobrado: '0.00' });
    expect(await saldos(w)).toEqual({ hamburguesa: 9, incaKola: 23, gaseosa: 12 });
    const pedido = (await filaPedidoWeb(admin, p.id))!;
    expect(pedido.lineas_confirmadas).toEqual([{ posicion: 0, cantidad: 1 }]);
  });

  it('puede subir una cantidad (hasta 999 en la entrada) y las líneas pueden ir en otro orden', async () => {
    const { p } = await pendienteW1();
    const res = await confirmar(ctx, await cajero(), p.id, {
      lineas: [
        { posicion: 1, cantidad: 3 },
        { posicion: 0, cantidad: 1 },
      ],
    });
    exigirEstado(res, 200, 'confirmar con otro orden y más gaseosas');
    const r = confirmacionRespuestaSchema.parse(res.body);
    expect(r.envio.items.find((i) => i.nombre === 'Gaseosa 1 L')!.cantidad).toBe(3);
  });

  it('el tiempo estimado de la entrada gana al de la configuración; sin él, se usa el de la configuración (40 minutos)', async () => {
    const a = await pendienteW2();
    await confirmarOk(ctx, await cajero(), a.p.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
      tiempoEstimadoMinutos: 25,
    });
    expect((await filaEntrega(admin, a.p.id))!.tiempo_estimado_minutos).toBe(25);
    const b = await pendienteW2();
    await confirmarOk(ctx, await cajero(), b.p.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    expect((await filaEntrega(admin, b.p.id))!.tiempo_estimado_minutos).toBe(40);
  });

  it('el mensaje de WhatsApp es la plantilla CONFIRMADO con los datos del pedido y el enlace al celular del cliente', async () => {
    const { w, p, cuerpo } = await pendienteW1({
      cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' },
    });
    const r = confirmacionRespuestaSchema.parse(
      await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) }),
    );
    const texto = `Hola Rosa Quispe, confirmamos tu pedido ${p.numero} de ${w.A.nombreCarta}. Total: S/ 59.80. Estará listo en 40 minutos. ¡Gracias!`;
    expect(r.mensaje.tipo).toBe('CONFIRMADO');
    expect(r.mensaje.texto).toBe(texto);
    expect(r.mensaje.url).toBe(`https://wa.me/51987111222?text=${encodeURIComponent(texto)}`);
  });

  it('el ticket del pedido se encola en la impresora de caja: trabajo PEDIDO con los datos de entrega y la leyenda', async () => {
    await conImpresora();
    const { w, p, cuerpo } = await pendienteW1({
      cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' },
    });
    const res = await confirmar(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    exigirEstado(res, 200, 'confirmar W1 con impresora');
    const r = confirmacionRespuestaSchema.parse(res.body);
    expect(r.impresion).toBe('EN_COLA');
    expect(r.trabajoId).not.toBeNull();
    const trabajos = await trabajosDeTipo(admin, s1(w.A).sucursalId, 'PEDIDO', p.id);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0]!.id).toBe(r.trabajoId);
    expect(trabajos[0]!.mesa).toBe(`Delivery ${p.numero}`);
    const texto = JSON.stringify(trabajos[0]!.documento);
    for (const esperado of [
      `DELIVERY ${p.numero}`,
      'Rosa Quispe',
      'Av. Larco 345, dpto. 502',
      'Frente al parque',
      'Miraflores',
      'Combo hamburguesa',
      'Gaseosa 1 L',
      '59.80',
      'No es un comprobante',
    ]) {
      expect(texto, esperado).toContain(esperado);
    }
  });

  it('la comanda sale marcada: en el KDS, orden.tipo DELIVERY, el número del pedido y el cliente en lugar de la mesa y el mozo', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    const res = await llamar(ctx, w.A.base.t.cocina, { metodo: 'get', ruta: '/cocina/comandas' });
    exigirEstado(res, 200, 'GET /cocina/comandas');
    const kds = cocinaRespuestaSchema.parse(res.body);
    const deLaOrden = kds.pendientes.filter((c) => c.orden.id === p.id);
    expect(deLaOrden.length).toBeGreaterThanOrEqual(1);
    for (const c of deLaOrden) {
      expect(c.orden).toMatchObject({
        tipo: 'DELIVERY',
        numeroPedido: p.numero,
        cliente: 'Rosa Quispe',
        mozo: null,
        mesas: [],
      });
      expect(c.lineas.every((l) => l.paraLlevar)).toBe(true);
    }
  });

  it('la comanda impresa dice "DELIVERY N" y "Cliente: Rosa Quispe" en lugar de la mesa y del mozo (Cocina con impresora)', async () => {
    const w = await mundo();
    const l = s1(w.A);
    const imp = await crearImpresora(
      comoCaja(ctx),
      w.cierres,
      w.A.base.t.admin,
      l.sucursalId,
      `Cocina ${randomUUID().slice(0, 6)}`,
    );
    const dest = await llamar(ctx, w.A.base.t.admin, {
      metodo: 'put',
      ruta: `/sucursales/${l.sucursalId}/estaciones-destino/${w.A.base.carta.cocinaId}`,
      cuerpo: { destino: 'IMPRESORA', impresoraId: imp.id },
    });
    exigirEstado(dest, 200, 'la estación Cocina imprime');
    try {
      const { p, cuerpo } = await pendienteW1({
        cliente: { nombre: 'Rosa Quispe', telefono: celularNuevo() },
      });
      await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
      const trabajos = await trabajosDeComandas(admin, p.id);
      expect(trabajos.length).toBeGreaterThanOrEqual(1);
      const texto = JSON.stringify(trabajos.map((t) => t.documento));
      expect(texto).toContain(`DELIVERY ${p.numero}`);
      expect(texto).toContain('Cliente: Rosa Quispe');
      expect(texto).not.toContain('Mozo:');
    } finally {
      await llamar(ctx, w.A.base.t.admin, {
        metodo: 'put',
        ruta: `/sucursales/${l.sucursalId}/estaciones-destino/${w.A.base.carta.cocinaId}`,
        cuerpo: { destino: 'KDS' },
      });
    }
  });

  it('crea la ficha del cliente al confirmar (no al crear) con su teléfono y su dirección, y la entrega queda con cliente_id', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    const { p, cuerpo } = await pendienteW1({ cliente: { nombre: 'Rosa Quispe', telefono } });
    esperarError(await buscarCliente(ctx, await cajero(), telefono), 404, 'NO_ENCONTRADO');
    expect((await filaEntrega(admin, p.id))!.cliente_id).toBeNull();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    const res = await buscarCliente(ctx, await cajero(), telefono);
    exigirEstado(res, 200, 'GET /clientes');
    expect(res.body).toMatchObject({
      nombre: 'Rosa Quispe',
      pedidosConfirmados: 1,
    });
    expect(res.body.direcciones).toHaveLength(1);
    expect(res.body.direcciones[0]).toMatchObject({
      direccion: 'Av. Larco 345, dpto. 502',
      referencia: 'Frente al parque',
      distrito: 'Miraflores',
    });
    expect((await filaEntrega(admin, p.id))!.cliente_id).toBe(res.body.id);
    void w;
  });
});

// ===================================================================================================
// Criterio 37 · precios del sistema
// ===================================================================================================

describe('criterio 37 · los ítems llevan los precios de ahora', () => {
  it('un precio que cambió: el detalle muestra lo que vio el cliente y lo de ahora; confirmar usa el precio del sistema', async () => {
    const w = await mundo();
    const { p } = await pendienteW2();
    const t = w.A.base.t;
    const cambiar = async (precio: string) =>
      exigirEstado(
        await llamar(ctx, t.admin, {
          metodo: 'patch',
          ruta: `/carta/productos/${w.A.base.carta.lomo}`,
          cuerpo: { precio },
        }),
        200,
        'cambiar el precio del Lomo',
      );
    await cambiar('30.00');
    try {
      const d = await detalleOk(ctx, await cajero(), p.id);
      expect(d.estado).toBe('PENDIENTE');
      expect(d.subtotalCliente).toBe('28.00');
      expect(d.totalCliente).toBe('28.00');
      expect(d.lineas[0]).toMatchObject({
        posicion: 0,
        nombre: 'Lomo saltado',
        cantidad: 1,
        precioCliente: '28.00',
      });
      expect(d.subtotalActual).toBe('30.00');
      expect(d.totalActual).toBe('30.00');
      const res = await confirmar(ctx, await cajero(), p.id, {
        lineas: [{ posicion: 0, cantidad: 1 }],
      });
      exigirEstado(res, 200, 'confirmar con otro precio');
      const r = confirmacionRespuestaSchema.parse(res.body);
      expect(r.envio.items[0]).toMatchObject({ precioUnitario: '30.00', totalVigente: '30.00' });
      expect(r.pedido.cuenta?.total).toBe('30.00');
    } finally {
      await cambiar('28.00');
    }
  });

  it('una línea agotada después del pedido: el detalle la marca no disponible y confirmarla es 422 con campos lineas.<i>; sin esa línea se confirma', async () => {
    const w = await mundo();
    const { p } = await pendienteW1();
    const t = w.A.base.t;
    await agotar(w.A.base.ctx, t.cocina, w.A.base.carta.gaseosa);
    try {
      const d = await detalleOk(ctx, await cajero(), p.id);
      const gaseosa = d.lineas.find((x) => x.nombre === 'Gaseosa 1 L')!;
      expect(gaseosa.revision).toMatchObject({ disponible: false });
      expect(typeof (gaseosa.revision as { codigo: string }).codigo).toBe('string');
      expect(typeof (gaseosa.revision as { motivo: string }).motivo).toBe('string');
      expect(d.lineas.find((x) => x.nombre === 'Combo hamburguesa')!.revision).toEqual({
        disponible: true,
        precioUnitario: '22.90',
        total: '45.80',
      });
      expect(d.subtotalActual).toBe('45.80');

      const antes = await huellaDePedidos(admin, w.A.empresaId);
      const res = await confirmar(ctx, await cajero(), p.id, {
        lineas: [
          { posicion: 0, cantidad: 2 },
          { posicion: 1, cantidad: 1 },
        ],
      });
      esperarError(res, 422, 'PRODUCTO_NO_VENDIBLE');
      expect((res.body.campos as { campo: string }[]).map((c) => c.campo)).toEqual(['lineas.1']);
      expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
      expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);

      const ok = await confirmar(ctx, await cajero(), p.id, {
        lineas: [{ posicion: 0, cantidad: 2 }],
      });
      exigirEstado(ok, 200, 'confirmar sin la línea agotada');
    } finally {
      await reactivar(w.A.base.ctx, t.cocina, w.A.base.carta.gaseosa).catch(() => undefined);
    }
  });

  it('una selección que ya no es válida (opción agotada) es 422 SELECCION_INVALIDA en su línea y el pedido sigue pendiente', async () => {
    const w = await mundo();
    const { p, cuerpo } = await pendienteW1();
    await agotar(w.A.base.ctx, w.A.base.t.cocina, w.A.base.carta.incaKola500);
    try {
      const res = await confirmar(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
      expect(res.status, res.text).toBe(422);
      expect(['SELECCION_INVALIDA', 'PRODUCTO_NO_VENDIBLE']).toContain(res.body.codigo);
      expect((res.body.campos as { campo: string }[]).map((c) => c.campo)).toContain('lineas.0');
      expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
    } finally {
      await reactivar(w.A.base.ctx, w.A.base.t.cocina, w.A.base.carta.incaKola500).catch(
        () => undefined,
      );
    }
  });
});

// ===================================================================================================
// Criterio 38 · STOCK_INSUFICIENTE: todo o nada
// ===================================================================================================

describe('criterio 38 · si el envío es 422, no se guarda nada y el pedido sigue PENDIENTE', () => {
  it('STOCK_INSUFICIENTE con faltantes: ni cambio de estado, ni envío, ítems, comandas, trabajos, movimientos, cliente ni eventos', async () => {
    const w = await mundo();
    await conImpresora();
    const { p, cuerpo } = await pendienteW1();
    await ajustarOk(w.A.base.ctx, w.A.base.t.supervisor, [
      { productoId: w.A.base.carta.hamburguesa, cantidadContada: 1 },
    ]);
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const { resultado, eventos } = await conEventos(ctx, () =>
      (async () => confirmar(ctx, w.A.base.t.cajero, p.id, { lineas: lineasTalCual(cuerpo) }))(),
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
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect(eventos).toEqual([]);
    const orden = (await filaOrden(admin, p.id))!;
    expect(orden.estado).toBe('PENDIENTE');
    expect(orden.abierta_en).toBeNull();
    const pedido = (await filaPedidoWeb(admin, p.id))!;
    expect(pedido.confirmado_por_usuario_id).toBeNull();
    expect(pedido.confirmado_en).toBeNull();
    expect((await filaEntrega(admin, p.id))!.cliente_id).toBeNull();
    expect(await conteoDeOrden(admin, p.id)).toEqual({
      envios: 0,
      items: 0,
      comandas: 0,
      trabajos: 0,
    });
    // Con menos cantidad sí alcanza: el pedido se confirma.
    const ok = await confirmar(ctx, w.A.base.t.cajero, p.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    exigirEstado(ok, 200, 'confirmar con la cantidad que alcanza');
  });
});

// ===================================================================================================
// Criterio 36 · la entrada
// ===================================================================================================

describe('criterio 36 · la entrada de la confirmación', () => {
  it('la entrada rechazada no cambia nada: posiciones fuera de rango o repetidas son 422 DATOS_INVALIDOS con campos; el resto es 400', async () => {
    const w = await mundo();
    const { p } = await pendienteW1();
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const t = await cajero();
    for (const lineas of [
      [{ posicion: 5, cantidad: 1 }],
      [
        { posicion: 0, cantidad: 1 },
        { posicion: 0, cantidad: 2 },
      ],
    ]) {
      const res = await confirmar(ctx, t, p.id, { lineas });
      esperarError(res, 422, 'DATOS_INVALIDOS');
      expect(Array.isArray(res.body.campos)).toBe(true);
    }
    for (const cuerpo of [
      { lineas: [] },
      { lineas: [{ posicion: 0, cantidad: 0 }] },
      { lineas: [{ posicion: 0, cantidad: 1000 }] },
      { lineas: [{ posicion: -1, cantidad: 1 }] },
      { lineas: [{ posicion: 0, cantidad: 1, productoId: randomUUID() }] },
      { lineas: [{ posicion: 0, cantidad: 1, observacion: 'otra' }] },
      { lineas: [{ posicion: 0, cantidad: 1 }], tiempoEstimadoMinutos: 4 },
      { lineas: [{ posicion: 0, cantidad: 1 }], tiempoEstimadoMinutos: 241 },
      { lineas: [{ posicion: 0, cantidad: 1 }], empresaId: w.A.empresaId },
      {},
    ]) {
      esperarError(await confirmar(ctx, t, p.id, cuerpo), 400, 'DATOS_INVALIDOS');
    }
    // Sin Idempotency-Key también es 400.
    const sinClave = await llamar(ctx, t, {
      metodo: 'post',
      ruta: `/pedidos/${p.id}/confirmacion`,
      cuerpo: { lineas: [{ posicion: 0, cantidad: 1 }] },
    });
    expect(sinClave.status, sinClave.text).toBe(400);
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
  });

  it('con el costo de envío POR_DISTRITO la entrada no acepta costoEnvio (422 DATOS_INVALIDOS)', async () => {
    const { p, cuerpo } = await pendienteW1();
    const res = await confirmar(ctx, await cajero(), p.id, {
      lineas: lineasTalCual(cuerpo),
      costoEnvio: '3.00',
    });
    esperarError(res, 422, 'DATOS_INVALIDOS');
    expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
  });
});

// ===================================================================================================
// Criterio 35 · vencido al leer
// ===================================================================================================

describe('criterio 35 · un pendiente vencido sale VENCIDA al leer, sin escribir nada', () => {
  it('en la lista, el detalle y el estado público; la base sigue con PENDIENTE', async () => {
    const w = await mundo();
    const { p } = await pendienteW2();
    const t = await cajero();
    const antes = await bandeja(ctx, t);
    exigirEstado(antes, 200, 'GET /pedidos');
    expect((antes.body.porConfirmar as { ordenId: string }[]).map((x) => x.ordenId)).toContain(
      p.id,
    );
    ctx.reloj.fijar(new Date(p.venceEn).getTime() - 1);
    await bandeja(ctx, t); // renueva la sesión
    ctx.reloj.fijar(new Date(p.venceEn));
    const fotoAntes = await filaOrden(admin, p.id);
    const huellaAntes = await huellaDePedidos(admin, w.A.empresaId);

    const lista = await bandeja(ctx, t);
    exigirEstado(lista, 200, 'GET /pedidos vencido');
    expect((lista.body.porConfirmar as { ordenId: string }[]).map((x) => x.ordenId)).not.toContain(
      p.id,
    );
    const reciente = (lista.body.recientes as { ordenId: string; estado: string }[]).find(
      (x) => x.ordenId === p.id,
    );
    expect(reciente?.estado).toBe('VENCIDA');

    const d = await detalleOk(ctx, t, p.id);
    expect(d.estado).toBe('VENCIDA');

    const publico = await verEstado(ctx, await L(), p.id);
    exigirEstado(publico, 200, 'estado público de un vencido');
    expect(estadoPedidoPublicoSchema.parse(publico.body).estado).toBe('VENCIDO');

    expect(await filaOrden(admin, p.id)).toEqual(fotoAntes);
    expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(huellaAntes);
  });
});

// ===================================================================================================
// Criterio 43 · lo que no se confirma
// ===================================================================================================

describe('criterio 43 · lo que no se confirma', () => {
  it('a los 29:59.999 se confirma', async () => {
    const { p } = await pendienteW2();
    const t = await cajero();
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, t);
    ctx.reloj.fijar(new Date(p.venceEn).getTime() - 1);
    const res = await confirmar(ctx, t, p.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    exigirEstado(res, 200, 'confirmar a los 29:59.999');
  });

  it('a los 30:00.000 es 409 PEDIDO_VENCIDO y el pedido queda guardado como VENCIDA (descartada_en = venceEn), sin envío ni stock', async () => {
    const w = await mundo();
    const { p } = await pendienteW1();
    const t = await cajero();
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, t);
    ctx.reloj.fijar(new Date(p.venceEn));
    const antes = await saldos(w);
    const res = await confirmar(ctx, t, p.id, {
      lineas: [
        { posicion: 0, cantidad: 2 },
        { posicion: 1, cantidad: 1 },
      ],
    });
    esperarError(res, 409, 'PEDIDO_VENCIDO');
    const orden = (await filaOrden(admin, p.id))!;
    expect(orden.estado).toBe('VENCIDA');
    expect(new Date(orden.descartada_en as string).getTime()).toBe(new Date(p.venceEn).getTime());
    expect(await conteoDeOrden(admin, p.id)).toEqual({
      envios: 0,
      items: 0,
      comandas: 0,
      trabajos: 0,
    });
    expect(await saldos(w)).toEqual(antes);
    // Confirmar de nuevo: ya está guardado como vencido.
    const otra = await confirmar(ctx, t, p.id, { lineas: [{ posicion: 0, cantidad: 2 }] });
    expect(otra.status, otra.text).toBe(409);
    expect(['PEDIDO_VENCIDO', 'PEDIDO_CERRADO']).toContain(otra.body.codigo);
  });

  it('un pedido rechazado es 409 PEDIDO_CERRADO con su estado', async () => {
    const { p } = await pendienteW2();
    await rechazarOk(ctx, await cajero(), p.id, 'Se agotó');
    const res = await confirmar(ctx, await cajero(), p.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    esperarError(res, 409, 'PEDIDO_CERRADO');
    expect(res.body.estado).toBe('RECHAZADA');
  });

  it('un pedido por teléfono (ya nace confirmado) es 409 PEDIDO_CERRADO con estado ABIERTA', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A);
    const reg = await registrarPorTelefono(ctx, await cajero(), cuerpo);
    exigirEstado(reg, 201, 'registrar T1');
    const res = await confirmar(ctx, await cajero(), cuerpo.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    esperarError(res, 409, 'PEDIDO_CERRADO');
    expect(res.body.estado).toBe('ABIERTA');
  });

  it('un pedido de otra sucursal, de otra empresa o inexistente es 404 y no cambia nada', async () => {
    const w = await mundo();
    const { p } = await pendienteW2();
    const deB = await crearOk(ctx, s1(w.B), cuerpoW2(w.B));
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const antesB = await huellaDePedidos(admin, w.B.empresaId);
    const otraSucursal = await personaConRol(w, w.A, 'CAJERO', { sucursalId: w.A.base.S2 });
    for (const id of [deB.id, randomUUID()]) {
      const res = await confirmar(ctx, await cajero(), id, {
        lineas: [{ posicion: 0, cantidad: 1 }],
      });
      esperarError(res, 404, 'NO_ENCONTRADO');
    }
    const desdeOtraSucursal = await confirmar(ctx, otraSucursal.token, p.id, {
      lineas: [{ posicion: 0, cantidad: 1 }],
    });
    esperarError(desdeOtraSucursal, 404, 'NO_ENCONTRADO');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect(await huellaDePedidos(admin, w.B.empresaId)).toEqual(antesB);
    expect((await filaOrden(admin, deB.id))!.estado).toBe('PENDIENTE');
  });
});

// ===================================================================================================
// Criterios 42 y 44 · réplicas y dos a la vez
// ===================================================================================================

describe('criterio 42 · réplicas de la confirmación', () => {
  it('la misma Idempotency-Key devuelve la respuesta guardada sin cambiar nada ni publicar eventos', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    const k = randomUUID();
    const entrada = { lineas: lineasTalCual(cuerpo) };
    const primera = await confirmar(ctx, await cajero(), p.id, entrada, k);
    exigirEstado(primera, 200, 'confirmar');
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const { resultado, eventos } = await conEventos(ctx, async () =>
      confirmar(ctx, w.A.base.t.cajero, p.id, entrada, k),
    );
    exigirEstado(resultado, 200, 'réplica por IK');
    expect(resultado.body).toEqual(primera.body);
    expect(eventos).toEqual([]);
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('otra Idempotency-Key de la misma persona con las mismas líneas responde 200 con la respuesta original, sin cambios ni eventos', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    const entrada = { lineas: lineasTalCual(cuerpo) };
    const primera = await confirmar(ctx, await cajero(), p.id, entrada);
    exigirEstado(primera, 200, 'confirmar');
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const saldosAntes = await saldos(w);
    const { resultado, eventos } = await conEventos(ctx, async () =>
      confirmar(ctx, w.A.base.t.cajero, p.id, entrada),
    );
    exigirEstado(resultado, 200, 'réplica con otra IK de la misma persona');
    expect(resultado.body).toEqual(primera.body);
    expect(eventos).toEqual([]);
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect(await saldos(w)).toEqual(saldosAntes);
  });

  it('otra persona que repite recibe 409 PEDIDO_CERRADO con estado y quién lo confirmó', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    const res = await confirmar(ctx, w.A.base.t.supervisor, p.id, {
      lineas: lineasTalCual(cuerpo),
    });
    esperarError(res, 409, 'PEDIDO_CERRADO');
    expect(res.body.estado).toBe('ABIERTA');
    expect(res.body.confirmadoPor).toEqual({
      id: w.A.base.personas.cajero.id,
      nombre: w.A.base.personas.cajero.respuesta.nombre,
    });
  });

  it('la misma persona con otra entrada (otra cantidad) recibe 409 PEDIDO_CERRADO', async () => {
    const { p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    const res = await confirmar(ctx, await cajero(), p.id, {
      lineas: [
        { posicion: 0, cantidad: 1 },
        { posicion: 1, cantidad: 1 },
      ],
    });
    esperarError(res, 409, 'PEDIDO_CERRADO');
  });

  it('dos confirmaciones simultáneas de la misma persona: ambas 200 con la misma respuesta y un solo envío, cargo y descuento', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    const entrada = { lineas: lineasTalCual(cuerpo) };
    const t = await cajero();
    const [a, b] = await Promise.all([
      confirmar(ctx, t, p.id, entrada),
      confirmar(ctx, t, p.id, entrada),
    ]);
    exigirEstado(a, 200, 'primera simultánea');
    exigirEstado(b, 200, 'segunda simultánea');
    expect(a.body).toEqual(b.body);
    expect(await conteoDeOrden(admin, p.id)).toMatchObject({ envios: 2, items: 3 });
    expect(await saldos(w)).toEqual({ hamburguesa: 8, incaKola: 22, gaseosa: 11 });
    expect(
      await contar(admin, `SELECT 1 FROM item WHERE orden_id = '${p.id}' AND nombre = 'Delivery'`),
    ).toBe(1);
  });

  it('dos confirmaciones simultáneas de personas distintas: una 200 y la otra 409; nunca dos envíos, dos cargos ni dos descuentos', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    const entrada = { lineas: lineasTalCual(cuerpo) };
    const movimientosAntes = (await kardexDe(admin, s1(w.A).sucursalId, w.A.base.carta.hamburguesa))
      .length;
    const [a, b] = await Promise.all([
      confirmar(ctx, w.A.base.t.cajero, p.id, entrada),
      confirmar(ctx, w.A.base.t.supervisor, p.id, entrada),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const perdedora = a.status === 409 ? a : b;
    esperarError(perdedora, 409, 'PEDIDO_CERRADO');
    expect(await conteoDeOrden(admin, p.id)).toMatchObject({ envios: 2, items: 3 });
    expect(await saldos(w)).toEqual({ hamburguesa: 8, incaKola: 22, gaseosa: 11 });
    const kardex = await kardexDe(admin, s1(w.A).sucursalId, w.A.base.carta.hamburguesa);
    expect(kardex).toHaveLength(movimientosAntes + 1);
  });
});

describe('criterio 44 · confirmar, rechazar y vencer a la vez', () => {
  it('una confirmación y un rechazo simultáneos terminan con exactamente uno aplicado y el otro en 409 PEDIDO_CERRADO', async () => {
    for (let i = 0; i < 3; i += 1) {
      const { w, p, cuerpo } = await pendienteW1();
      const [c, r] = await Promise.all([
        confirmar(ctx, w.A.base.t.cajero, p.id, { lineas: lineasTalCual(cuerpo) }),
        rechazar(ctx, w.A.base.t.supervisor, p.id, { motivo: 'Pedido falso' }),
      ]);
      expect([c.status, r.status].sort(), `${c.text} | ${r.text}`).toEqual([200, 409]);
      const perdedora = c.status === 409 ? c : r;
      esperarError(perdedora, 409, 'PEDIDO_CERRADO');
      const estado = (await filaOrden(admin, p.id))!.estado;
      expect(estado).toBe(c.status === 200 ? 'ABIERTA' : 'RECHAZADA');
      const conteo = await conteoDeOrden(admin, p.id);
      if (estado === 'RECHAZADA')
        expect(conteo).toEqual({ envios: 0, items: 0, comandas: 0, trabajos: 0 });
      else expect(conteo.envios).toBe(2);
      await ventanaNueva(w);
    }
  });

  it('en el instante del vencimiento, una confirmación y un pedido nuevo con el mismo celular no dejan el pedido ABIERTA y VENCIDA a la vez', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    const primero = await crearOk(
      ctx,
      await L(),
      cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } }),
    );
    const t = await cajero();
    ctx.reloj.avanzar(15 * MINUTO);
    await bandeja(ctx, t);
    ctx.reloj.fijar(new Date(primero.venceEn));
    const [confirmacion, nuevo] = await Promise.all([
      confirmar(ctx, t, primero.id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
      enviarPedido(ctx, await L(), cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } })),
    ]);
    expect(confirmacion.status, confirmacion.text).toBe(409);
    expect(nuevo.status, nuevo.text).toBe(201);
    const orden = (await filaOrden(admin, primero.id))!;
    expect(orden.estado).toBe('VENCIDA');
    expect(orden.abierta_en).toBeNull();
    expect(await conteoDeOrden(admin, primero.id)).toEqual({
      envios: 0,
      items: 0,
      comandas: 0,
      trabajos: 0,
    });
  });
});

// ===================================================================================================
// Criterios 45 y 46 · eventos, sin mozo
// ===================================================================================================

describe('criterio 45 · eventos de la confirmación', () => {
  it('publica pedido.cambio { ordenId, estado: "ABIERTA" } en la sala de la sucursal, más los de 004 (cocina.comanda por comanda y orden.cambio)', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    const { resultado, eventos } = await conEventos(ctx, async () =>
      confirmar(ctx, w.A.base.t.cajero, p.id, { lineas: lineasTalCual(cuerpo) }),
    );
    exigirEstado(resultado, 200, 'confirmar');
    const r = confirmacionRespuestaSchema.parse(resultado.body);
    const cambios = eventos.filter((e) => e.nombre === 'pedido.cambio');
    expect(cambios).toHaveLength(1);
    expect(cambios[0]!.sala).toEqual({ tipo: 'sucursal', sucursalId: s1(w.A).sucursalId });
    expect(cambios[0]!.empresaId).toBe(w.A.empresaId);
    expect(cambios[0]!.datos).toEqual({ ordenId: p.id, estado: 'ABIERTA' });
    expect(eventos.filter((e) => e.nombre === 'cocina.comanda')).toHaveLength(
      r.envio.comandas.length,
    );
    expect(eventos.filter((e) => e.nombre === 'orden.cambio').length).toBeGreaterThanOrEqual(1);
    for (const e of eventos) {
      expect(e.sala).toEqual({ tipo: 'sucursal', sucursalId: s1(w.A).sucursalId });
      expect(Buffer.byteLength(JSON.stringify(e.datos))).toBeLessThan(4096);
    }
  });

  it('una réplica o un rechazo (409, 422) no publican nada', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    await confirmarOk(ctx, w.A.base.t.cajero, p.id, { lineas: lineasTalCual(cuerpo) });
    const { eventos } = await conEventos(ctx, async () => {
      await confirmar(ctx, w.A.base.t.cajero, p.id, { lineas: lineasTalCual(cuerpo) });
      await confirmar(ctx, w.A.base.t.supervisor, p.id, { lineas: lineasTalCual(cuerpo) });
      await confirmar(ctx, w.A.base.t.cajero, p.id, { lineas: [] });
    });
    expect(eventos).toEqual([]);
  });
});

describe('criterio 46 · sin mozo', () => {
  it('la orden no tiene mozo y el envío lo firma quien confirma; la cuenta no lleva mozo', async () => {
    const { w, p, cuerpo } = await pendienteW1();
    const r = confirmacionRespuestaSchema.parse(
      await confirmarOk(ctx, w.A.base.t.supervisor, p.id, { lineas: lineasTalCual(cuerpo) }),
    );
    expect((await filaOrden(admin, p.id))!.mozo_id).toBeNull();
    for (const item of r.envio.items) {
      expect(item.comandadoPor?.id).toBe(w.A.base.personas.supervisor.id);
    }
    const cuenta = await cuentaDe(ctx, w.A.base.t.supervisor, p.id);
    expect(cuenta.body.mozo).toBeNull();
  });
});
