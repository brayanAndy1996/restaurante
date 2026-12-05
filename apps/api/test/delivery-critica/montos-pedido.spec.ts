// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P4 · Montos del pedido para llevar y delivery por HTTP (ruta crítica), criterios 19, 39, 55, 60 y 61:
// - 19: el 422 de distrito sin cobertura, pedido mínimo (con `faltante`), "paga con" insuficiente y total fuera de rango
//   al crear un pedido web; el costo de envío que queda guardado es el de ese momento;
// - 39: el cargo de envío en la cuenta (un ítem del producto de envío, sin comandas ni stock), su ausencia con costo
//   `"0.00"`, el costo "a coordinar" obligatorio al confirmar, la entrada que no acepta `costoEnvio` con `FIJO` y
//   `POR_DISTRITO`, y el producto de envío desactivado;
// - 55: lo mismo al registrar por teléfono (con `pagaCon` menor que el total);
// - 60: `POST /pedidos/:id/costo-envio` y todos sus 409;
// - 61: W1 confirmado y cobrado en efectivo: comprobante con tres líneas, total 59.80, vuelto 40.20 y la orden `CERRADA`.
// Los montos puros (criterios 9 a 11) están en `packages/dominio/test/delivery/montos.spec.ts`.
// Hoy las rutas lanzan "No implementado" o responden 401: las pruebas fallan por eso.
import { cobroRespuestaSchema, pedidoDetalleSchema } from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cobrar, cobrarCrudo, cuerpoDeCobro, versionDe } from '../caja-critica/fabrica-caja';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { crearEnCarta, sesionContrasena } from '../salon-critica/fabrica-p2';
import { crearPersona } from '../carta-critica/fabrica-permisos-carta';
import { abrirCliente } from '../utilidades';
import {
  abrirCajaEn,
  arrancarDelivery,
  celularNuevo,
  comoCaja,
  conEventos,
  conteoDeOrden,
  configDeEjemplo,
  configurarLugar,
  confirmar,
  confirmarOk,
  costoEnvioDespues,
  crearOk,
  cuentaDe,
  cuerpoT1,
  cuerpoW1,
  cuerpoW2,
  detalleOk,
  efectivo,
  enviarPedido,
  esperarError,
  exigirEstado,
  filaEntrega,
  filaOrden,
  guardarDelivery,
  huellaDePedidos,
  lineasTalCual,
  llamar,
  prepararMundo,
  registrarPorTelefono,
  s1,
  ventanaNueva,
  type AppInventario,
  type CuerpoWeb,
  type Libre,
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
  const w = await mundo();
  await ventanaNueva(w);
  await normalizar(w.A.base, admin);
});

const L = async (): Promise<Lugar> => s1((await mundo()).A);
const cajero = async (): Promise<string> => (await mundo()).A.base.t.cajero;

// ------------------------------------------------------------------------------------------------
// S2: una sucursal con su propio producto de envío y cajero, para cambiar su configuración a gusto
// ------------------------------------------------------------------------------------------------

interface DeS2 {
  lugar: Lugar;
  productoEnvio: string;
  /** Abre una sesión nueva del Cajero de S2 (las anteriores caducan al mover el reloj). */
  token: () => Promise<string>;
}
let s2Pendiente: Promise<DeS2> | undefined;
async function s2(): Promise<DeS2> {
  s2Pendiente ??= (async () => {
    const w = await mundo();
    const producto = await crearEnCarta(w.A.base.ctx, w.A.base.t.admin, '/carta/productos', {
      tipo: 'SIMPLE',
      nombre: 'Envío especial',
      familiaId: w.A.base.carta.familiaId,
      seVendeSolo: false,
      estacionId: null,
      tipoControlStock: 'SIN_CONTROL',
    });
    const lugar = await configurarLugar(ctx, w.A, 'S2', 'surco', configDeEjemplo(producto.id));
    const persona = await crearPersona(w.A.base.ctx, w.A.base.t.admin, [
      { sucursalId: lugar.sucursalId, rol: 'CAJERO' },
    ]);
    return {
      lugar,
      productoEnvio: producto.id,
      token: () => sesionContrasena(ctx, persona, lugar.sucursalId),
    };
  })();
  return s2Pendiente;
}

let cajaS1Pendiente: Promise<{ cajaId: string; turnoId: string }> | undefined;
/** La caja de S1 con su turno abierto por el Cajero (una vez por archivo). */
const cajaDeS1 = async () => {
  const w = await mundo();
  cajaS1Pendiente ??= abrirCajaEn(w, w.A, s1(w.A), w.A.base.t.cajero);
  return cajaS1Pendiente;
};
let cajaS2Pendiente: Promise<{ cajaId: string; turnoId: string }> | undefined;
/** La caja de S2 con su turno abierto por su Cajero (una vez por archivo). */
const cajaDeS2 = async () => {
  const w = await mundo();
  const d = await s2();
  cajaS2Pendiente ??= d.token().then((token) => abrirCajaEn(w, w.A, d.lugar, token));
  return cajaS2Pendiente;
};

/** Una sesión nueva del Administrador de A con la sucursal activa del lugar. */
async function adminEn(lugar: Lugar): Promise<string> {
  const w = await mundo();
  return sesionContrasena(ctx, w.m.e.A.base.admin, lugar.sucursalId);
}

/** Guarda otra configuración de delivery en S2 (con su producto de envío salvo que se cambie). */
async function configurarS2(cambios: Libre = {}): Promise<DeS2> {
  const w = await mundo();
  const d = await s2();
  await guardarDelivery(
    ctx,
    w.A.base.t.admin,
    d.lugar.sucursalId,
    configDeEjemplo(d.productoEnvio, cambios),
  );
  return d;
}

/** Un delivery de Lomo saltado (3/4) × `cantidad`, sin stock que controlar (S2 no tiene stock cargado). */
function envioLomo(w: MundoDelivery, cantidad = 2, cambios: Libre = {}): CuerpoWeb {
  return {
    id: randomUUID(),
    tipo: 'ENVIO',
    lineas: [
      {
        productoId: w.A.base.carta.lomo,
        modificadorIds: [w.A.base.carta.mod['3/4']],
        cantidad,
      },
    ],
    cliente: { nombre: 'Rosa Quispe', telefono: celularNuevo() },
    entrega: {
      direccion: 'Av. Larco 345, dpto. 502',
      referencia: 'Frente al parque',
      distrito: 'Miraflores',
    },
    pago: { forma: 'EFECTIVO' },
    consentimiento: true,
    ...cambios,
  } as CuerpoWeb;
}

const campos = (res: { body: unknown }): string[] =>
  ((res.body as { campos?: { campo: string }[] }).campos ?? []).map((c) => c.campo);

// ===================================================================================================
// Criterio 19 · costo, mínimo y "paga con" al crear un pedido web
// ===================================================================================================

describe('criterio 19 · costo de envío, pedido mínimo y "paga con" al crear un pedido web', () => {
  it('un distrito sin tarifa es 422 DISTRITO_SIN_COBERTURA con campos entrega.distrito y no guarda nada', async () => {
    const w = await mundo();
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const cuerpo = cuerpoW1(w.A, {
      entrega: { direccion: 'Av. Grau 1', referencia: 'Cerca', distrito: 'Barranco' },
    });
    const res = await enviarPedido(ctx, await L(), cuerpo);
    esperarError(res, 422, 'DISTRITO_SIN_COBERTURA');
    expect(campos(res)).toContain('entrega.distrito');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('el distrito se compara sin tildes, mayúsculas ni espacios de más: " MIRAFLÓRES " y "san   isidro" tienen tarifa', async () => {
    const w = await mundo();
    const a = await crearOk(
      ctx,
      await L(),
      cuerpoW1(w.A, {
        entrega: { direccion: 'Av. Larco 345', referencia: 'Parque', distrito: ' MIRAFLÓRES ' },
      }),
    );
    expect(a.costoEnvio).toBe('5.00');
    const b = await crearOk(
      ctx,
      await L(),
      cuerpoW1(w.A, {
        entrega: { direccion: 'Av. Pardo 1', referencia: 'Cerca', distrito: 'san   isidro' },
      }),
    );
    expect(b.costoEnvio).toBe('7.00');
    expect(b.total).toBe('61.80');
  });

  it('un delivery bajo el mínimo (Gaseosa × 2 = 18.00) es 422 PEDIDO_MINIMO con faltante 12.00 y su mensaje', async () => {
    const w = await mundo();
    const g = { productoId: w.A.base.carta.gaseosa, modificadorIds: [], cantidad: 2 };
    const cuerpo = cuerpoW1(w.A, { lineas: [g] });
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const res = await enviarPedido(ctx, await L(), cuerpo);
    esperarError(res, 422, 'PEDIDO_MINIMO');
    expect(res.body.faltante).toBe('12.00');
    expect(res.body.mensaje).toBe('El pedido mínimo para delivery es S/ 30.00. Te faltan S/ 12.00');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('el mínimo se mide sobre el subtotal sin el envío: 29.00 no cumple (falta 1.00) y 30.00 sí; el recojo no tiene mínimo', async () => {
    const w = await mundo();
    const lomo = {
      productoId: w.A.base.carta.lomo,
      modificadorIds: [w.A.base.carta.mod['3/4']],
      cantidad: 1,
    };
    const taper = (cantidad: number) => ({ productoId: w.A.taper, modificadorIds: [], cantidad });
    const corto = await enviarPedido(ctx, await L(), cuerpoW1(w.A, { lineas: [lomo, taper(1)] }));
    esperarError(corto, 422, 'PEDIDO_MINIMO');
    expect(corto.body.faltante).toBe('1.00');
    const justo = await crearOk(ctx, await L(), cuerpoW1(w.A, { lineas: [lomo, taper(2)] }));
    expect(justo).toMatchObject({ subtotal: '30.00', costoEnvio: '5.00', total: '35.00' });
    const recojo = await crearOk(
      ctx,
      await L(),
      cuerpoW2(w.A, {
        lineas: [{ productoId: w.A.base.carta.gaseosa, modificadorIds: [], cantidad: 1 }],
      }),
    );
    expect(recojo.total).toBe('9.00');
  });

  it('un "paga con" menor que el total es 422 PAGA_CON_INSUFICIENTE con campos pago.pagaCon; el exacto da vuelto 0.00', async () => {
    const w = await mundo();
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    for (const pagaCon of ['50.00', '59.79']) {
      const res = await enviarPedido(
        ctx,
        await L(),
        cuerpoW1(w.A, { pago: { forma: 'EFECTIVO', pagaCon } }),
      );
      esperarError(res, 422, 'PAGA_CON_INSUFICIENTE');
      expect(campos(res)).toContain('pago.pagaCon');
    }
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    const exacto = await crearOk(
      ctx,
      await L(),
      cuerpoW1(w.A, { pago: { forma: 'EFECTIVO', pagaCon: '59.80' } }),
    );
    expect(exacto.vueltoEstimado).toBe('0.00');
    const sinPagaCon = await crearOk(
      ctx,
      await L(),
      cuerpoW1(w.A, { pago: { forma: 'EFECTIVO' } }),
    );
    expect(sinPagaCon.vueltoEstimado).toBeNull();
  });

  it('con el envío a coordinar, "paga con" se valida contra el subtotal y el vuelto no se sabe', async () => {
    const w = await mundo();
    const d = await configurarS2({
      costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
    });
    const corto = await enviarPedido(
      ctx,
      d.lugar,
      envioLomo(w, 2, { pago: { forma: 'EFECTIVO', pagaCon: '55.00' } }),
    );
    esperarError(corto, 422, 'PAGA_CON_INSUFICIENTE');
    const ok = await crearOk(
      ctx,
      d.lugar,
      envioLomo(w, 2, { pago: { forma: 'EFECTIVO', pagaCon: '56.00' } }),
    );
    expect(ok).toMatchObject({
      subtotal: '56.00',
      costoEnvio: null,
      envioPorCoordinar: true,
      total: '56.00',
      vueltoEstimado: null,
    });
  });

  it('un total que pasa de 99999999.99 es 422 MONTO_FUERA_DE_RANGO y no guarda nada', async () => {
    const w = await mundo();
    const caro = await crearEnCarta(w.A.base.ctx, w.A.base.t.admin, '/carta/productos', {
      tipo: 'SIMPLE',
      nombre: `Banquete ${randomUUID().slice(0, 6)}`,
      familiaId: w.A.base.carta.familiaId,
      precio: '99999999.00',
      estacionId: null,
      tipoControlStock: 'SIN_CONTROL',
    });
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const res = await enviarPedido(
      ctx,
      await L(),
      cuerpoW2(w.A, { lineas: [{ productoId: caro.id, modificadorIds: [], cantidad: 2 }] }),
    );
    esperarError(res, 422, 'MONTO_FUERA_DE_RANGO');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('el costo de envío que queda guardado es el de ese momento: si el Administrador cambia la tarifa, el pendiente conserva el suyo', async () => {
    const w = await mundo();
    const d = await configurarS2();
    const p = await crearOk(ctx, d.lugar, envioLomo(w, 2));
    expect(p.costoEnvio).toBe('5.00');
    await guardarDelivery(
      ctx,
      w.A.base.t.admin,
      d.lugar.sucursalId,
      configDeEjemplo(d.productoEnvio, {
        costoEnvio: {
          modo: 'POR_DISTRITO',
          fijo: null,
          distritos: [{ nombre: 'Miraflores', costo: '9.00' }],
        },
      }),
    );
    expect((await filaEntrega(admin, p.id))!.costo_envio).toBe('5.00');
    const token = await d.token();
    const res = await confirmar(ctx, token, p.id, { lineas: [{ posicion: 0, cantidad: 2 }] });
    exigirEstado(res, 200, 'confirmar con la tarifa que vio el cliente');
    expect(res.body.pedido.cuenta.total).toBe('61.00');
    // Un pedido nuevo ya paga la tarifa nueva.
    const nuevo = await crearOk(ctx, d.lugar, envioLomo(w, 2));
    expect(nuevo.costoEnvio).toBe('9.00');
  });
});

// ===================================================================================================
// Criterio 39 · el cargo de envío al confirmar
// ===================================================================================================

describe('criterio 39 · el cargo de envío en la cuenta', () => {
  it('en POR_DISTRITO el cargo es un ítem del producto de envío × 1 con el costo guardado, en un envío propio sin comandas, trabajos ni stock', async () => {
    const w = await mundo();
    const d = await configurarS2();
    const p = await crearOk(ctx, d.lugar, envioLomo(w, 2));
    const token = await d.token();
    const res = await confirmar(ctx, token, p.id, { lineas: [{ posicion: 0, cantidad: 2 }] });
    exigirEstado(res, 200, 'confirmar');
    const cuenta = await cuentaDe(ctx, token, p.id);
    exigirEstado(cuenta, 200, 'GET /cuentas/:ordenId');
    const lineas = cuenta.body.lineas as {
      nombre: string;
      cantidad: number;
      precioUnitario: string;
    }[];
    expect(lineas.map((l) => [l.nombre, l.cantidad, l.precioUnitario])).toEqual(
      expect.arrayContaining([
        ['Lomo saltado', 2, '28.00'],
        ['Envío especial', 1, '5.00'],
      ]),
    );
    expect(cuenta.body.totales.total).toBe('61.00');
    // Dos envíos: el de los productos y el del cargo; ninguna comanda ni trabajo es del cargo.
    const { rows } = await admin.query<{ n: number; comandas: number }>(
      `SELECT count(*)::int AS n,
              (SELECT count(*)::int FROM comanda c WHERE c.orden_id = $1) AS comandas
         FROM envio WHERE orden_id = $1`,
      [p.id],
    );
    expect(rows[0]!.n).toBe(2);
    const cargo = await admin.query(
      `SELECT i.id FROM item i JOIN envio e ON e.id = i.envio_id AND e.empresa_id = i.empresa_id
        WHERE i.orden_id = $1 AND i.nombre = 'Envío especial'
          AND NOT EXISTS (SELECT 1 FROM comanda_linea cl WHERE cl.item_id = i.id)`,
      [p.id],
    );
    expect(cargo.rows).toHaveLength(1);
  });

  it('un costo de 0.00 no agrega ítem: FIJO con 0.00 y sin producto de envío, la cuenta es solo de los productos', async () => {
    const w = await mundo();
    const d = await configurarS2({
      envio: true,
      costoEnvio: { modo: 'FIJO', fijo: '0.00', distritos: [] },
      productoEnvioId: null,
    });
    const p = await crearOk(ctx, d.lugar, envioLomo(w, 2));
    expect(p).toMatchObject({ costoEnvio: '0.00', total: '56.00' });
    const token = await d.token();
    exigirEstado(
      await confirmar(ctx, token, p.id, { lineas: [{ posicion: 0, cantidad: 2 }] }),
      200,
      'confirmar',
    );
    const cuenta = await cuentaDe(ctx, token, p.id);
    expect(cuenta.body.lineas).toHaveLength(1);
    expect(cuenta.body.totales.total).toBe('56.00');
    expect((await conteoDeOrden(admin, p.id)).envios).toBe(1);
  });

  it('con el envío a coordinar, costoEnvio es obligatorio al confirmar: sin él 422 COSTO_ENVIO_REQUERIDO y el pedido sigue pendiente; con 6.50 queda en la entrega y en la cuenta', async () => {
    const w = await mundo();
    const d = await configurarS2({
      costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
    });
    const p = await crearOk(ctx, d.lugar, envioLomo(w, 2));
    expect(p.envioPorCoordinar).toBe(true);
    const token = await d.token();
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const sin = await confirmar(ctx, token, p.id, { lineas: [{ posicion: 0, cantidad: 2 }] });
    esperarError(sin, 422, 'COSTO_ENVIO_REQUERIDO');
    expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    const con = await confirmar(ctx, token, p.id, {
      lineas: [{ posicion: 0, cantidad: 2 }],
      costoEnvio: '6.50',
    });
    exigirEstado(con, 200, 'confirmar con costo');
    expect(con.body.pedido.cuenta.total).toBe('62.50');
    expect((await filaEntrega(admin, p.id))!.costo_envio).toBe('6.50');
  });

  it('con el envío a coordinar y costoEnvio 0.00 no se agrega ítem; uno de 1000.00 es 400', async () => {
    const w = await mundo();
    const d = await configurarS2({
      costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
    });
    const a = await crearOk(ctx, d.lugar, envioLomo(w, 2));
    const token = await d.token();
    esperarError(
      await confirmar(ctx, token, a.id, {
        lineas: [{ posicion: 0, cantidad: 2 }],
        costoEnvio: '1000.00',
      }),
      400,
      'DATOS_INVALIDOS',
    );
    const ok = await confirmar(ctx, token, a.id, {
      lineas: [{ posicion: 0, cantidad: 2 }],
      costoEnvio: '0.00',
    });
    exigirEstado(ok, 200, 'confirmar con costo 0.00');
    expect(ok.body.pedido.cuenta.total).toBe('56.00');
    expect((await conteoDeOrden(admin, a.id)).envios).toBe(1);
  });

  it('con FIJO o POR_DISTRITO la entrada no acepta costoEnvio (422 DATOS_INVALIDOS)', async () => {
    const w = await mundo();
    for (const costoEnvio of [
      { modo: 'FIJO', fijo: '4.50', distritos: [] },
      { modo: 'POR_DISTRITO', fijo: null, distritos: [{ nombre: 'Miraflores', costo: '5.00' }] },
    ]) {
      const d = await configurarS2({ costoEnvio });
      const p = await crearOk(ctx, d.lugar, envioLomo(w, 2));
      const res = await confirmar(ctx, await d.token(), p.id, {
        lineas: [{ posicion: 0, cantidad: 2 }],
        costoEnvio: '3.00',
      });
      esperarError(res, 422, 'DATOS_INVALIDOS');
      expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
    }
  });

  it('con FIJO el cargo es el costo fijo', async () => {
    const w = await mundo();
    const d = await configurarS2({ costoEnvio: { modo: 'FIJO', fijo: '4.50', distritos: [] } });
    const p = await crearOk(
      ctx,
      d.lugar,
      envioLomo(w, 2, { entrega: { direccion: 'Av. A 1', referencia: 'B' } }),
    );
    expect(p).toMatchObject({ costoEnvio: '4.50', total: '60.50' });
    const res = await confirmar(ctx, await d.token(), p.id, {
      lineas: [{ posicion: 0, cantidad: 2 }],
    });
    exigirEstado(res, 200, 'confirmar');
    expect(res.body.pedido.cuenta.total).toBe('60.50');
  });

  it('si el producto de envío ya no es válido (lo desactivaron) confirmar es 409 PRODUCTO_ENVIO_NO_CONFIGURADO y nada se guarda', async () => {
    const w = await mundo();
    const d = await configurarS2();
    const p = await crearOk(ctx, d.lugar, envioLomo(w, 2));
    const token = await d.token();
    exigirEstado(
      await llamar(ctx, w.A.base.t.admin, {
        metodo: 'patch',
        ruta: `/carta/productos/${d.productoEnvio}`,
        cuerpo: { activo: false },
      }),
      200,
      'desactivar el producto de envío',
    );
    try {
      const antes = await huellaDePedidos(admin, w.A.empresaId);
      const res = await confirmar(ctx, token, p.id, { lineas: [{ posicion: 0, cantidad: 2 }] });
      esperarError(res, 409, 'PRODUCTO_ENVIO_NO_CONFIGURADO');
      expect((await filaOrden(admin, p.id))!.estado).toBe('PENDIENTE');
      expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    } finally {
      await llamar(ctx, w.A.base.t.admin, {
        metodo: 'patch',
        ruta: `/carta/productos/${d.productoEnvio}`,
        cuerpo: { activo: true },
      });
    }
    // Reactivado, el mismo pedido se confirma.
    exigirEstado(
      await confirmar(ctx, await d.token(), p.id, { lineas: [{ posicion: 0, cantidad: 2 }] }),
      200,
      'confirmar con el producto reactivado',
    );
  });
});

// ===================================================================================================
// Criterio 55 · el costo de envío por teléfono
// ===================================================================================================

describe('criterio 55 · el costo de envío al registrar por teléfono', () => {
  it('POR_DISTRITO: un distrito que no está es 422 DISTRITO_SIN_COBERTURA; el que sí está pone el cargo de su tarifa', async () => {
    const w = await mundo();
    const d = await configurarS2();
    const token = await d.token();
    const mal = envioLomo(w, 2, {
      entrega: { direccion: 'Av. Grau 1', referencia: 'Cerca', distrito: 'Barranco' },
    });
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    esperarError(await registrarPorTelefono(ctx, token, mal), 422, 'DISTRITO_SIN_COBERTURA');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    const bien = envioLomo(w, 2);
    const res = await registrarPorTelefono(ctx, token, bien);
    exigirEstado(res, 201, 'registrar en Miraflores');
    expect(res.body.pedido.cuenta.total).toBe('61.00');
    expect(res.body.pedido.entrega.costoEnvio).toBe('5.00');
  });

  it('FIJO y POR_DISTRITO no aceptan costoEnvio (422 DATOS_INVALIDOS)', async () => {
    const w = await mundo();
    const d = await configurarS2();
    const cuerpo = envioLomo(w, 2, { costoEnvio: '3.00' });
    const res = await registrarPorTelefono(ctx, await d.token(), cuerpo);
    esperarError(res, 422, 'DATOS_INVALIDOS');
    expect(await filaOrden(admin, cuerpo.id)).toBeNull();
  });

  it('A_COORDINAR: costoEnvio es obligatorio (422 COSTO_ENVIO_REQUERIDO) y con valor pone el cargo', async () => {
    const w = await mundo();
    const d = await configurarS2({
      costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
    });
    const token = await d.token();
    const sin = envioLomo(w, 2);
    esperarError(await registrarPorTelefono(ctx, token, sin), 422, 'COSTO_ENVIO_REQUERIDO');
    expect(await filaOrden(admin, sin.id)).toBeNull();
    const con = envioLomo(w, 2, { costoEnvio: '6.50' });
    const res = await registrarPorTelefono(ctx, token, con);
    exigirEstado(res, 201, 'registrar con costo');
    expect(res.body.pedido.cuenta.total).toBe('62.50');
    expect((await filaEntrega(admin, con.id))!.costo_envio).toBe('6.50');
  });

  it('con costo mayor que cero y sin producto de envío válido es 409 PRODUCTO_ENVIO_NO_CONFIGURADO y no guarda nada', async () => {
    const w = await mundo();
    const d = await configurarS2();
    const token = await d.token();
    exigirEstado(
      await llamar(ctx, w.A.base.t.admin, {
        metodo: 'patch',
        ruta: `/carta/productos/${d.productoEnvio}`,
        cuerpo: { activo: false },
      }),
      200,
      'desactivar el producto de envío',
    );
    try {
      const cuerpo = envioLomo(w, 2);
      const antes = await huellaDePedidos(admin, w.A.empresaId);
      esperarError(
        await registrarPorTelefono(ctx, token, cuerpo),
        409,
        'PRODUCTO_ENVIO_NO_CONFIGURADO',
      );
      expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    } finally {
      await llamar(ctx, w.A.base.t.admin, {
        metodo: 'patch',
        ruta: `/carta/productos/${d.productoEnvio}`,
        cuerpo: { activo: true },
      });
    }
  });

  it('un "paga con" menor que el total es 422 PAGA_CON_INSUFICIENTE con pago.pagaCon y no guarda nada', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A, { pago: { forma: 'EFECTIVO', pagaCon: '50.00' } });
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const res = await registrarPorTelefono(ctx, await cajero(), cuerpo);
    esperarError(res, 422, 'PAGA_CON_INSUFICIENTE');
    expect(campos(res)).toContain('pago.pagaCon');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    const ok = await registrarPorTelefono(
      ctx,
      await cajero(),
      cuerpoT1(w.A, { pago: { forma: 'EFECTIVO', pagaCon: '59.80' } }),
    );
    exigirEstado(ok, 201, 'paga con exacto');
    expect(ok.body.pedido.entrega.vueltoEstimado).toBe('0.00');
  });

  it('por teléfono no se exige el pedido mínimo: un delivery de una Gaseosa (9.00) se registra con su envío', async () => {
    const w = await mundo();
    const cuerpo = cuerpoT1(w.A, {
      lineas: [{ productoId: w.A.base.carta.gaseosa, modificadorIds: [], cantidad: 1 }],
      pago: { forma: 'EFECTIVO', pagaCon: '20.00' },
    });
    const res = await registrarPorTelefono(ctx, await cajero(), cuerpo);
    exigirEstado(res, 201, 'registrar bajo el mínimo');
    expect(res.body.pedido.cuenta.total).toBe('14.00');
  });
});

// ===================================================================================================
// Criterio 60 · agregar el costo de envío después
// ===================================================================================================

describe('criterio 60 · POST /pedidos/:id/costo-envio', () => {
  /** Un delivery confirmado en S2 con costo a coordinar "0.00": abierto y sin cargo. */
  async function sinCargo() {
    const w = await mundo();
    const d = await configurarS2({
      costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
    });
    const cuerpo = envioLomo(w, 2);
    const p = await crearOk(ctx, d.lugar, cuerpo);
    const token = await d.token();
    exigirEstado(
      await confirmar(ctx, token, p.id, {
        lineas: [{ posicion: 0, cantidad: 2 }],
        costoEnvio: '0.00',
      }),
      200,
      'confirmar sin cargo',
    );
    return { w, d, p, token };
  }

  it('agrega el cargo a un DELIVERY abierto sin cargo: 200 con el pedidoDetalle, la versión de la orden sube y se publica orden.cambio', async () => {
    const { d, p, token } = await sinCargo();
    const versionAntes = await versionDe(p.id);
    const { resultado, eventos } = await conEventos(ctx, async () =>
      costoEnvioDespues(ctx, token, p.id, { costoEnvio: '4.00' }),
    );
    exigirEstado(resultado, 200, 'agregar el costo');
    const detalle = pedidoDetalleSchema.parse(resultado.body);
    expect(detalle).toMatchObject({ ordenId: p.id, estado: 'ABIERTA', tipo: 'DELIVERY' });
    expect(detalle.cuenta).toEqual({ total: '60.00', saldo: '60.00', cobrado: '0.00' });
    expect(await versionDe(p.id)).toBeGreaterThan(versionAntes);
    expect(eventos.filter((e) => e.nombre === 'orden.cambio')).toHaveLength(1);
    expect(eventos.find((e) => e.nombre === 'orden.cambio')!.sala).toEqual({
      tipo: 'sucursal',
      sucursalId: d.lugar.sucursalId,
    });
    expect(eventos.filter((e) => e.nombre.startsWith('cocina.'))).toEqual([]);
    const cuenta = await cuentaDe(ctx, token, p.id);
    expect((cuenta.body.lineas as { nombre: string }[]).map((l) => l.nombre)).toContain(
      'Envío especial',
    );
  });

  it('la entrada es de 0.01 a 999.99 con Idempotency-Key obligatoria; un campo de más es 400', async () => {
    const { token, p } = await sinCargo();
    for (const cuerpo of [
      { costoEnvio: '0.00' },
      { costoEnvio: '1000.00' },
      { costoEnvio: '4.001' },
      { costoEnvio: '-1.00' },
      {},
      { costoEnvio: '4.00', productoId: randomUUID() },
    ]) {
      esperarError(await costoEnvioDespues(ctx, token, p.id, cuerpo), 400, 'DATOS_INVALIDOS');
    }
    const sinClave = await llamar(ctx, token, {
      metodo: 'post',
      ruta: `/pedidos/${p.id}/costo-envio`,
      cuerpo: { costoEnvio: '4.00' },
    });
    expect(sinClave.status, sinClave.text).toBe(400);
  });

  it('la misma Idempotency-Key devuelve la misma respuesta sin agregar otro cargo', async () => {
    const { token, p } = await sinCargo();
    const k = randomUUID();
    const a = await costoEnvioDespues(ctx, token, p.id, { costoEnvio: '4.00' }, k);
    const b = await costoEnvioDespues(ctx, token, p.id, { costoEnvio: '4.00' }, k);
    exigirEstado(a, 200, 'primera');
    exigirEstado(b, 200, 'réplica');
    expect(b.body).toEqual(a.body);
    expect((await conteoDeOrden(admin, p.id)).items).toBe(2);
  });

  it('con un cargo vigente es 409 CONFLICTO ("Para cambiar el costo, anula el cargo de envío y agrégalo otra vez")', async () => {
    const { token, p } = await sinCargo();
    exigirEstado(await costoEnvioDespues(ctx, token, p.id, { costoEnvio: '4.00' }), 200, 'agregar');
    const res = await costoEnvioDespues(ctx, token, p.id, { costoEnvio: '5.00' });
    esperarError(res, 409, 'CONFLICTO');
    expect(res.body.mensaje).toBe(
      'Para cambiar el costo, anula el cargo de envío y agrégalo otra vez',
    );
    expect((await conteoDeOrden(admin, p.id)).items).toBe(2);
  });

  it('un delivery ya confirmado con cargo (W1) responde 409 CONFLICTO', async () => {
    const w = await mundo();
    const cuerpo = cuerpoW1(w.A);
    const p = await crearOk(ctx, await L(), cuerpo);
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    esperarError(
      await costoEnvioDespues(ctx, await cajero(), p.id, { costoEnvio: '3.00' }),
      409,
      'CONFLICTO',
    );
  });

  it('un PARA_LLEVAR es 409 CONFLICTO', async () => {
    const w = await mundo();
    const cuerpo = cuerpoW2(w.A);
    const p = await crearOk(ctx, await L(), cuerpo);
    await confirmarOk(ctx, await cajero(), p.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    esperarError(
      await costoEnvioDespues(ctx, await cajero(), p.id, { costoEnvio: '3.00' }),
      409,
      'CONFLICTO',
    );
  });

  it('con cobros es 409 CUENTA_EN_COBRO', async () => {
    const { p, token } = await sinCargo();
    const { turnoId } = await cajaDeS2();
    // Un cobro parcial: la mitad de 56.00 entre dos partes iguales.
    await cobrar(
      comoCaja(ctx),
      token,
      { ordenId: p.id },
      {
        turnoId,
        total: '28.00',
        formato: 'CONSUMO',
        parte: { tipo: 'IGUALES', partesRestantes: 2 },
        pagos: [efectivo('28.00')],
      },
    );
    esperarError(
      await costoEnvioDespues(ctx, token, p.id, { costoEnvio: '4.00' }),
      409,
      'CUENTA_EN_COBRO',
    );
  });

  it('una orden cerrada o anulada es 409 ORDEN_NO_ABIERTA', async () => {
    const { w, d, token } = await sinCargo();
    const { turnoId } = await cajaDeS2();
    // Cerrada: cobrada por completo.
    const pc = await crearOk(ctx, d.lugar, envioLomo(w, 2));
    exigirEstado(
      await confirmar(ctx, token, pc.id, {
        lineas: [{ posicion: 0, cantidad: 2 }],
        costoEnvio: '0.00',
      }),
      200,
      'confirmar',
    );
    await cobrar(
      comoCaja(ctx),
      token,
      { ordenId: pc.id },
      { turnoId, total: '56.00', pagos: [efectivo('56.00')] },
    );
    expect((await filaOrden(admin, pc.id))!.estado).toBe('CERRADA');
    esperarError(
      await costoEnvioDespues(ctx, token, pc.id, { costoEnvio: '4.00' }),
      409,
      'ORDEN_NO_ABIERTA',
    );
    // Anulada con la ruta de 004 (el Administrador no pide clave).
    const pa = await crearOk(ctx, d.lugar, envioLomo(w, 2));
    exigirEstado(
      await confirmar(ctx, token, pa.id, {
        lineas: [{ posicion: 0, cantidad: 2 }],
        costoEnvio: '0.00',
      }),
      200,
      'confirmar',
    );
    exigirEstado(
      await llamar(ctx, await adminEn(d.lugar), {
        metodo: 'post',
        ruta: `/ordenes/${pa.id}/anulacion`,
        cuerpo: { motivo: 'Prueba', destinoStock: 'VUELVE' },
        cabeceras: { 'Idempotency-Key': randomUUID() },
      }),
      200,
      'anular',
    );
    esperarError(
      await costoEnvioDespues(ctx, token, pa.id, { costoEnvio: '4.00' }),
      409,
      'ORDEN_NO_ABIERTA',
    );
  });

  it('sin producto de envío válido es 409 PRODUCTO_ENVIO_NO_CONFIGURADO', async () => {
    const { w, d, p, token } = await sinCargo();
    await guardarDelivery(
      ctx,
      w.A.base.t.admin,
      d.lugar.sucursalId,
      configDeEjemplo(null, { envio: false }),
    );
    esperarError(
      await costoEnvioDespues(ctx, token, p.id, { costoEnvio: '4.00' }),
      409,
      'PRODUCTO_ENVIO_NO_CONFIGURADO',
    );
    expect((await conteoDeOrden(admin, p.id)).items).toBe(1);
  });

  it('un pedido de otra empresa o inexistente es 404', async () => {
    const w = await mundo();
    const deB = await crearOk(ctx, s1(w.B), cuerpoW2(w.B));
    for (const id of [deB.id, randomUUID()]) {
      esperarError(
        await costoEnvioDespues(ctx, await cajero(), id, { costoEnvio: '4.00' }),
        404,
        'NO_ENCONTRADO',
      );
    }
    expect((await filaOrden(admin, deB.id))!.estado).toBe('PENDIENTE');
  });
});

// ===================================================================================================
// Criterio 61 · cobrar W1
// ===================================================================================================

describe('criterio 61 · W1 confirmado y cobrado en efectivo', () => {
  it('el comprobante tiene tres líneas (Combo hamburguesa, Gaseosa 1 L y Delivery), total 59.80, vuelto 40.20 y la orden queda CERRADA', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A);
    const p = await crearOk(ctx, l, cuerpo);
    await confirmarOk(ctx, await cajero(), p.id, { lineas: lineasTalCual(cuerpo) });
    const { turnoId } = await cajaDeS1();
    const cobro = cobroRespuestaSchema.parse(
      await cobrar(
        comoCaja(ctx),
        await cajero(),
        { ordenId: p.id },
        {
          turnoId,
          total: '59.80',
          tipo: 'BOLETA',
          pagos: [efectivo('59.80', '100.00')],
        },
      ),
    );
    expect(cobro.total).toBe('59.80');
    expect(cobro.vuelto).toBe('40.20');
    expect(cobro.cuenta).toMatchObject({ estado: 'CERRADA', saldo: '0.00' });
    expect(cobro.comprobante.tipo).toBe('BOLETA');
    expect(cobro.comprobante.lineas).toHaveLength(3);
    const descripciones = cobro.comprobante.lineas.map((x) => x.descripcion).join(' | ');
    for (const nombre of ['Combo hamburguesa', 'Gaseosa 1 L', 'Delivery']) {
      expect(descripciones, nombre).toContain(nombre);
    }
    expect(cobro.comprobante.totales.total).toBe('59.80');
    expect((await filaOrden(admin, p.id))!.estado).toBe('CERRADA');
    const detalle = await detalleOk(ctx, await cajero(), p.id);
    expect(detalle.estado).toBe('CERRADA');
    expect(detalle.cuenta).toEqual({ total: '59.80', saldo: '0.00', cobrado: '59.80' });
  });

  it('la cuenta de un delivery sale en GET /cuentas con su tipo y se puede dividir en partes iguales', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A, {
      lineas: [
        {
          productoId: w.A.base.carta.lomo,
          modificadorIds: [w.A.base.carta.mod['3/4']],
          cantidad: 2,
        },
      ],
    });
    const p = await crearOk(ctx, l, cuerpo);
    await confirmarOk(ctx, await cajero(), p.id, { lineas: [{ posicion: 0, cantidad: 2 }] });
    const lista = await llamar(ctx, await cajero(), { metodo: 'get', ruta: '/cuentas' });
    exigirEstado(lista, 200, 'GET /cuentas');
    expect(
      (lista.body as { ordenId: string; tipo: string }[]).find((c) => c.ordenId === p.id)?.tipo,
    ).toBe('DELIVERY');
    const { turnoId } = await cajaDeS1();
    const res = await cobrarCrudo(
      comoCaja(ctx),
      await cajero(),
      p.id,
      cuerpoDeCobro({
        turnoId,
        version: await versionDe(p.id),
        total: '30.50',
        formato: 'CONSUMO',
        parte: { tipo: 'IGUALES', partesRestantes: 2 },
        pagos: [efectivo('30.50')],
      }),
    );
    exigirEstado(res, 201, 'cobrar la mitad');
    expect(res.body.cuenta.estado).toBe('ABIERTA');
  });
});
