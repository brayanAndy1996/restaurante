// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Revisión de 8a, criterio 59 (con apoyo en 49 y 60): el cargo de envío de un delivery ya confirmado se anula con la
// ruta de anulación de ítem de 004 (`POST /ordenes/:id/items/:itemId/anulaciones`, clave de supervisor, motivo y destino
// del stock) igual que cualquier ítem, pero como no tiene estación no sale ticket de anulación de cocina ni se mueve
// stock; y después se puede volver a agregar el costo de envío con `POST /pedidos/:id/costo-envio` (criterio 60).
// Lo que ya prueban `montos-pedido.spec.ts` (el 200 de agregar el costo y todos sus 409) no se repite aquí: esta prueba
// cubre el camino "anular y volver a agregar" y que el 409 por cargo vigente siga valiendo después.
import { anulacionRespuestaSchema, pedidoDetalleSchema } from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autorizar } from '../caja-critica/fabrica-caja';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  clave,
  comoCaja,
  conEventos,
  confirmarOk,
  conteoDeOrden,
  costoEnvioDespues,
  crearOk,
  cuentaDe,
  cuerpoW1,
  esperarError,
  exigirEstado,
  huellaDePedidos,
  lineasTalCual,
  llamar,
  prepararMundo,
  s1,
  ventanaNueva,
  type AppInventario,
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

interface LineaDeCuenta {
  itemId: string;
  nombre: string;
  cantidad: number;
  precioUnitario: string;
}

/** W1 confirmado por el Cajero: 2 Combos hamburguesa y 1 Gaseosa 1 L más el cargo "Delivery" de 5.00 (total 59.80). */
async function w1Confirmado() {
  const w = await mundo();
  const cuerpo = cuerpoW1(w.A);
  const p = await crearOk(ctx, s1(w.A), cuerpo);
  await confirmarOk(ctx, w.A.base.t.cajero, p.id, { lineas: lineasTalCual(cuerpo) });
  return { w, p };
}

/** Las líneas vigentes de la cuenta (cantidad mayor que cero) con el nombre dado. */
async function lineasVigentes(token: string, ordenId: string, nombre: string) {
  const cuenta = await cuentaDe(ctx, token, ordenId);
  exigirEstado(cuenta, 200, 'GET /cuentas/:ordenId');
  const lineas = (cuenta.body.lineas as LineaDeCuenta[]).filter(
    (l) => l.nombre === nombre && l.cantidad > 0,
  );
  return { cuenta, lineas };
}

/** `POST /ordenes/:id/items/:itemId/anulaciones` con el cuerpo de 004 (criterio 35) sobre el ítem dado. */
function anularCargo(
  token: string,
  ordenId: string,
  itemId: string,
  cuerpo: Record<string, unknown> = {},
  cabeceras: Record<string, string> = {},
) {
  return llamar(ctx, token, {
    metodo: 'post',
    ruta: `/ordenes/${ordenId}/items/${itemId}/anulaciones`,
    cuerpo: {
      id: randomUUID(),
      cantidad: 1,
      motivo: 'El costo de envío estaba mal puesto',
      destinoStock: 'VUELVE',
      ...cuerpo,
    },
    cabeceras: { ...clave(), ...cabeceras },
  });
}

/** Lo que una anulación del cargo no debe mover: stock y kardex de la empresa, comandas y trabajos de impresión. */
async function huellaDeCocinaYStock(empresaId: string) {
  const h = await huellaDePedidos(admin, empresaId);
  return {
    movimiento_kardex: h.movimiento_kardex,
    stock: h.stock,
    comanda: h.comanda,
    comanda_linea: h.comanda_linea,
    trabajo_impresion: h.trabajo_impresion,
  };
}

describe('criterio 59 · anular el cargo de envío de un delivery confirmado', () => {
  it('el Supervisor lo anula con motivo y destino del stock: 201 sin ticket de cocina, sin stock movido y la cuenta baja el envío', async () => {
    const { w, p } = await w1Confirmado();
    const supervisor = w.A.base.t.supervisor;
    const antes = await lineasVigentes(supervisor, p.id, 'Delivery');
    expect(antes.lineas).toHaveLength(1);
    expect(antes.lineas[0]).toMatchObject({ cantidad: 1, precioUnitario: '5.00' });
    expect(antes.cuenta.body.totales.total).toBe('59.80');
    const cargoId = antes.lineas[0]!.itemId;
    const huella = await huellaDeCocinaYStock(w.A.empresaId);

    const { resultado, eventos } = await conEventos(ctx, () =>
      anularCargo(supervisor, p.id, cargoId, { destinoStock: 'MERMA' }),
    );
    exigirEstado(resultado, 201, 'anular el cargo de envío (004, criterio 35)');
    const anulacion = anulacionRespuestaSchema.parse(resultado.body);
    expect(anulacion).toMatchObject({
      itemId: cargoId,
      cantidad: 1,
      motivo: 'El costo de envío estaba mal puesto',
      destinoStock: 'MERMA',
      autorizadoPor: null,
    });
    expect(anulacion.item).toMatchObject({
      id: cargoId,
      nombre: 'Delivery',
      cantidadAnulada: 1,
      cantidadVigente: 0,
      estado: 'ANULADO',
    });
    // No tiene estación: ni un ticket de anulación en la respuesta, ni comandas, ni trabajos, ni eventos de cocina.
    expect(anulacion.comandas).toEqual([]);
    expect(eventos.filter((e) => e.nombre.startsWith('cocina.'))).toEqual([]);
    expect(eventos.filter((e) => e.nombre === 'orden.cambio')).toHaveLength(1);
    expect(await huellaDeCocinaYStock(w.A.empresaId)).toEqual(huella);
    const { rows } = await admin.query(
      `SELECT 1 FROM comanda WHERE orden_id = $1 AND tipo = 'ANULACION'`,
      [p.id],
    );
    expect(rows).toHaveLength(0);

    // La cuenta baja el monto del envío (59.80 - 5.00) y el pedido sigue abierto.
    const despues = await lineasVigentes(supervisor, p.id, 'Delivery');
    expect(despues.lineas).toEqual([]);
    expect(despues.cuenta.body.totales.total).toBe('54.80');
    expect(despues.cuenta.body.estado).toBe('ABIERTA');
  });

  it('con "VUELVE" también se acepta (el destino no cambia nada para un ítem sin stock)', async () => {
    const { w, p } = await w1Confirmado();
    const supervisor = w.A.base.t.supervisor;
    const cargo = (await lineasVigentes(supervisor, p.id, 'Delivery')).lineas[0]!;
    const huella = await huellaDeCocinaYStock(w.A.empresaId);
    const res = await anularCargo(supervisor, p.id, cargo.itemId, { destinoStock: 'VUELVE' });
    exigirEstado(res, 201, 'anular el cargo con destino VUELVE');
    expect(anulacionRespuestaSchema.parse(res.body).destinoStock).toBe('VUELVE');
    expect(await huellaDeCocinaYStock(w.A.empresaId)).toEqual(huella);
  });

  it('el Cajero sin clave recibe 403 CLAVE_REQUERIDA y nada cambia; con la clave de un Supervisor la anulación se hace y queda su autor', async () => {
    const { w, p } = await w1Confirmado();
    const cajero = w.A.base.t.cajero;
    const cargo = (await lineasVigentes(cajero, p.id, 'Delivery')).lineas[0]!;
    const sinClave = await anularCargo(cajero, p.id, cargo.itemId);
    esperarError(sinClave, 403, 'CLAVE_REQUERIDA');
    const intacta = await lineasVigentes(cajero, p.id, 'Delivery');
    expect(intacta.lineas).toHaveLength(1);
    expect(intacta.cuenta.body.totales.total).toBe('59.80');

    const supervisor = w.A.base.personas.supervisor!;
    const auth = await autorizar(comoCaja(ctx), cajero, supervisor.pin, 'ANULAR_ITEM_ENVIADO');
    const res = await anularCargo(
      cajero,
      p.id,
      cargo.itemId,
      {},
      { 'X-Autorizacion': auth.autorizacionId },
    );
    exigirEstado(res, 201, 'anular el cargo con clave de supervisor');
    const anulacion = anulacionRespuestaSchema.parse(res.body);
    expect(anulacion.autorizadoPor?.id).toBe(supervisor.id);
    expect(anulacion.comandas).toEqual([]);
    expect((await cuentaDe(ctx, cajero, p.id)).body.totales.total).toBe('54.80');
  });
});

describe('criterios 59 y 60 · anular el cargo y volver a agregar el costo de envío', () => {
  it('después de anular el cargo, POST /pedidos/:id/costo-envio lo agrega otra vez (200) y la cuenta vuelve a subir; sin tickets ni stock', async () => {
    const { w, p } = await w1Confirmado();
    const supervisor = w.A.base.t.supervisor;
    const cajero = w.A.base.t.cajero;
    const cargo = (await lineasVigentes(supervisor, p.id, 'Delivery')).lineas[0]!;
    exigirEstado(
      await anularCargo(supervisor, p.id, cargo.itemId),
      201,
      'anular el cargo de envío mal puesto',
    );
    expect((await cuentaDe(ctx, supervisor, p.id)).body.totales.total).toBe('54.80');
    const huella = await huellaDeCocinaYStock(w.A.empresaId);

    // Sin un cargo vigente, agregar el costo es posible (criterio 60), con otro monto.
    const { resultado, eventos } = await conEventos(ctx, () =>
      costoEnvioDespues(ctx, cajero, p.id, { costoEnvio: '4.00' }),
    );
    exigirEstado(resultado, 200, 'agregar el costo de envío después de anular el cargo');
    const detalle = pedidoDetalleSchema.parse(resultado.body);
    expect(detalle).toMatchObject({ ordenId: p.id, estado: 'ABIERTA', tipo: 'DELIVERY' });
    expect(detalle.cuenta).toEqual({ total: '58.80', saldo: '58.80', cobrado: '0.00' });
    expect(eventos.filter((e) => e.nombre === 'orden.cambio')).toHaveLength(1);
    expect(eventos.filter((e) => e.nombre.startsWith('cocina.'))).toEqual([]);

    const despues = await lineasVigentes(cajero, p.id, 'Delivery');
    expect(despues.lineas).toHaveLength(1);
    expect(despues.lineas[0]).toMatchObject({ cantidad: 1, precioUnitario: '4.00' });
    expect(despues.cuenta.body.totales.total).toBe('58.80');
    // El cargo anulado y el nuevo son dos ítems distintos; el nuevo no genera comandas, trabajos ni stock.
    expect(despues.lineas[0]!.itemId).not.toBe(cargo.itemId);
    expect(await huellaDeCocinaYStock(w.A.empresaId)).toEqual(huella);
  });

  it('control: con el cargo nuevo ya vigente, agregar otro vuelve a ser 409 CONFLICTO y no cambia la cuenta', async () => {
    const { w, p } = await w1Confirmado();
    const supervisor = w.A.base.t.supervisor;
    const cargo = (await lineasVigentes(supervisor, p.id, 'Delivery')).lineas[0]!;
    exigirEstado(await anularCargo(supervisor, p.id, cargo.itemId), 201, 'anular el cargo');
    exigirEstado(
      await costoEnvioDespues(ctx, supervisor, p.id, { costoEnvio: '4.00' }),
      200,
      'agregar el costo de envío otra vez',
    );
    const items = (await conteoDeOrden(admin, p.id)).items;
    const res = await costoEnvioDespues(ctx, supervisor, p.id, { costoEnvio: '6.00' });
    esperarError(res, 409, 'CONFLICTO');
    expect(res.body.mensaje).toBe(
      'Para cambiar el costo, anula el cargo de envío y agrégalo otra vez',
    );
    expect((await conteoDeOrden(admin, p.id)).items).toBe(items);
    expect((await cuentaDe(ctx, supervisor, p.id)).body.totales.total).toBe('58.80');
  });

  it('se puede anular y volver a agregar más de una vez, y la orden cobra el total vigente', async () => {
    const { w, p } = await w1Confirmado();
    const supervisor = w.A.base.t.supervisor;
    for (const costo of ['4.00', '3.50']) {
      const cargo = (await lineasVigentes(supervisor, p.id, 'Delivery')).lineas[0]!;
      exigirEstado(await anularCargo(supervisor, p.id, cargo.itemId), 201, 'anular el cargo');
      exigirEstado(
        await costoEnvioDespues(ctx, supervisor, p.id, { costoEnvio: costo }),
        200,
        `agregar el costo ${costo}`,
      );
    }
    const { cuenta, lineas } = await lineasVigentes(supervisor, p.id, 'Delivery');
    expect(lineas).toHaveLength(1);
    expect(lineas[0]).toMatchObject({ precioUnitario: '3.50' });
    expect(cuenta.body.totales.total).toBe('58.30');
    expect(cuenta.body.saldo).toBe('58.30');
  });
});
