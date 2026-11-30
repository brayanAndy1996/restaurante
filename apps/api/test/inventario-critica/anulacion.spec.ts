// spec: 007-inventario (pruebas protegidas)
//
// P2 · Criterios 24 a 29 (ruta crítica): lo que las anulaciones hacen con el stock con el puerto real.
// - 24: anular un ítem con "vuelve" registra un DEVOLUCION por cada parte con la cantidad anulada (origen ANULACION con el
//   id de la anulación, autor quien anula) y reactiva una porción agotada por el sistema;
// - 25: con "merma", un DEVOLUCION y un MERMA de la misma cantidad por parte, en ese orden (motivo "Anulación"): el saldo
//   no cambia;
// - 26: anular la orden llama una vez con todas sus partes (origen ANULACION con el id de la orden); si el inventario
//   falla, la anulación responde ese error, nada se guarda y la autorización consumida se devuelve;
// - 27: manda el tipo de la parte (el que guardó la línea) y no el de la carta de ahora; el bloqueo y el agotado de un envío
//   usan el tipo de la carta en ese instante;
// - 28: el día anterior: una devolución o una venta de una porción con un cierre pendiente registra primero el cierre y
//   después su movimiento sobre el saldo del día nuevo;
// - 29: una operación que dejaría un saldo fuera de ±9 999 999 responde 422 CANTIDAD_FUERA_DE_RANGO sin guardar nada.
// Hoy falla: el puerto real lanza "No implementado" y las tablas de inventario no existen.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agotar,
  crearEnCarta,
  modificarEnCarta,
  reactivar,
  simpleNuevo,
  verOrden,
} from '../salon-critica/fabrica-p2';
import {
  anularItem,
  anularOrden,
  autorizacionGuardada,
  pedirAutorizacion,
} from '../salon-critica/fabrica-p3';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  anularItemOk,
  anularOrdenOk,
  arrancarInventario,
  auditoriaDe,
  cargarCrudo,
  cargarOk,
  conEventos,
  crearMundo,
  disponibles,
  enviarCrudo,
  enviarOk,
  esperarError,
  exigirEstado,
  fallasDelKardex,
  fijarSaldos,
  HOY,
  huella,
  kardexDe,
  kardexDesde,
  LIMITE_SALDO,
  lineas,
  lineasE1,
  lineasE2,
  normalizar,
  ordenNueva,
  SISTEMA_CIERRE,
  saldoDe,
  stockInicial,
  ultimoNumero,
  type AppInventario,
  type FilaKardex,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;
const L = () => lineas(A());

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  await stockInicial(A());
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

beforeEach(async () => normalizar(A(), admin));

const cuadra = async () => expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

/** Los movimientos de una operación (por su `origen_id`) sobre un producto de S1, en orden. */
async function delOrigen(origenId: string, productoId: string): Promise<FilaKardex[]> {
  return (await kardexDe(admin, A().S1, productoId)).filter((f) => f.origen_id === origenId);
}

const forma = (f: FilaKardex) => [f.tipo, f.cantidad, f.saldo] as const;

// ===================================================================================================
// Criterio 24 · anular con "vuelve"
// ===================================================================================================

describe('criterio 24 · anular un ítem con "vuelve" devuelve las partes', () => {
  it('después de E1, anular 2 del combo devuelve 2 a la Hamburguesa (7 → 9) y 2 a la Cerveza (21 → 23), a nombre de quien anula', async () => {
    const e = await enviarOk(A(), lineasE1(A()));
    const combo = e.items.find((i) => i.productoId === c().combo)!;
    const id = randomUUID();
    const antes = await Promise.all(
      [c().hamburguesa, c().cervezaPilsen].map((p) => ultimoNumero(admin, A().S1, p)),
    );
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, combo.id, 2, 'VUELVE', id);

    const hamburguesa = await delOrigen(id, c().hamburguesa);
    const cerveza = await delOrigen(id, c().cervezaPilsen);
    expect(hamburguesa).toHaveLength(1);
    expect(cerveza).toHaveLength(1);
    expect(hamburguesa[0]).toMatchObject({
      numero: antes[0]! + 1,
      tipo: 'DEVOLUCION',
      cantidad: 2,
      saldo: 9,
      origen: 'ANULACION',
      origen_id: id,
      dia_operativo: HOY,
      creado_por_usuario_id: A().personas.supervisor.id,
      creado_por_sistema: null,
    });
    expect(cerveza[0]).toMatchObject({
      numero: antes[1]! + 1,
      tipo: 'DEVOLUCION',
      cantidad: 2,
      saldo: 23,
      origen: 'ANULACION',
      origen_id: id,
    });
    expect(hamburguesa[0]!.fecha.toISOString()).toBe(ctx.reloj.ahora().toISOString());
    // Solo las partes del ítem anulado: nada para la Ensalada, el Huevo ni la Gaseosa del mismo envío.
    const total = await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE origen = 'ANULACION' AND origen_id = $1`,
      [id],
    );
    expect(total.rows[0].n).toBe(2);
    expect(
      await disponibles(A(), [c().hamburguesa, c().cervezaPilsen, c().huevoFrito, c().gaseosa]),
    ).toEqual({
      [c().hamburguesa]: 9,
      [c().cervezaPilsen]: 23,
      [c().huevoFrito]: 29,
      [c().gaseosa]: 10,
    });
    await cuadra();
  });

  it('la anulación total del ítem devuelve la cantidad de las tres unidades y una segunda anulación parcial devuelve lo suyo', async () => {
    const e = await enviarOk(A(), [L().combo(['Cerveza', 'Ensalada'], 3), L().gaseosa(2)]);
    const combo = e.items.find((i) => i.productoId === c().combo)!;
    const gaseosa = e.items.find((i) => i.productoId === c().gaseosa)!;
    const [a, b] = [randomUUID(), randomUUID()];
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, combo.id, 1, 'VUELVE', a);
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, combo.id, 2, 'VUELVE', b);
    expect((await delOrigen(a, c().hamburguesa)).map(forma)).toEqual([['DEVOLUCION', 1, 8]]);
    expect((await delOrigen(b, c().hamburguesa)).map(forma)).toEqual([['DEVOLUCION', 2, 10]]);
    // Un producto por unidades también vuelve.
    const g = randomUUID();
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, gaseosa.id, 2, 'VUELVE', g);
    expect((await delOrigen(g, c().gaseosa)).map(forma)).toEqual([['DEVOLUCION', 2, 12]]);
    await cuadra();
  });

  it('si la porción estaba agotada por el sistema, la devolución la reactiva (fila reactivar_agotado y evento)', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 3 });
    const e = await enviarOk(A(), [L().combo(['Inca Kola', 'Papas'], 3)]);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    const filasAntes = (await auditoriaDe(admin, A().empresaId, 'reactivar_agotado')).length;
    const { eventos } = await conEventos(ctx, () =>
      anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 1, 'VUELVE'),
    );
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(1);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toBeNull();
    const nuevas = (await auditoriaDe(admin, A().empresaId, 'reactivar_agotado')).slice(filasAntes);
    expect(nuevas).toHaveLength(1);
    expect(nuevas[0]).toMatchObject({ entidad: 'producto', entidad_id: c().hamburguesa });
    const disponibilidad = eventos.filter((ev) => ev.nombre === 'carta.disponibilidad');
    expect(disponibilidad).toHaveLength(1);
    expect(disponibilidad[0]!.datos).toMatchObject({
      productoId: c().hamburguesa,
      agotado: false,
      hasta: null,
      origen: null,
    });
    await cuadra();
  });

  it('un agotado manual no se toca con la devolución', async () => {
    const e = await enviarOk(A(), [L().combo(['Inca Kola', 'Papas'], 2)]);
    await agotar(ctx, A().t.cocina, c().hamburguesa);
    try {
      await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 2, 'VUELVE');
      expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
        hasta: 'FIN_DEL_DIA',
        origen: 'MANUAL',
      });
    } finally {
      await reactivar(ctx, A().t.cocina, c().hamburguesa);
    }
  });
});

// ===================================================================================================
// Criterio 25 · anular con "merma"
// ===================================================================================================

describe('criterio 25 · anular con "merma" deja una devolución y una merma que se compensan', () => {
  it('anular 1 Lomo saltado (3/4, Huevo) con merma deja en el kardex del Huevo frito +1 y −1, con el saldo en 29', async () => {
    const e = await enviarOk(A(), lineasE1(A()));
    const lomo = e.items.find((i) => i.productoId === c().lomo)!;
    const id = randomUUID();
    const antes = await ultimoNumero(admin, A().S1, c().huevoFrito);
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, lomo.id, 1, 'MERMA', id);
    const filas = await delOrigen(id, c().huevoFrito);
    expect(filas.map((f) => [f.numero, f.tipo, f.cantidad, f.saldo])).toEqual([
      [antes + 1, 'DEVOLUCION', 1, 30],
      [antes + 2, 'MERMA', -1, 29],
    ]);
    for (const fila of filas) {
      expect(fila).toMatchObject({
        origen: 'ANULACION',
        origen_id: id,
        creado_por_usuario_id: A().personas.supervisor.id,
        dia_operativo: HOY,
      });
    }
    expect(filas[1]!.motivo).toBe('Anulación');
    expect(await saldoDe(admin, A().S1, c().huevoFrito)).toBe(29);
    await cuadra();
  });

  it('con un combo anulado con merma, cada parte deja el par DEVOLUCION y MERMA de la misma cantidad y su saldo no cambia', async () => {
    const e = await enviarOk(A(), lineasE1(A()));
    const combo = e.items.find((i) => i.productoId === c().combo)!;
    const id = randomUUID();
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, combo.id, 2, 'MERMA', id);
    expect((await delOrigen(id, c().hamburguesa)).map(forma)).toEqual([
      ['DEVOLUCION', 2, 9],
      ['MERMA', -2, 7],
    ]);
    expect((await delOrigen(id, c().cervezaPilsen)).map(forma)).toEqual([
      ['DEVOLUCION', 2, 23],
      ['MERMA', -2, 21],
    ]);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(7);
    expect(await saldoDe(admin, A().S1, c().cervezaPilsen)).toBe(21);
    await cuadra();
  });

  it('una anulación con merma de una porción agotada: el saldo no cambia y el agotado sigue', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 3 });
    const e = await enviarOk(A(), [L().combo(['Inca Kola', 'Papas'], 3)]);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(0);
    const id = randomUUID();
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 1, 'MERMA', id);
    expect((await delOrigen(id, c().hamburguesa)).map(forma)).toEqual([
      ['DEVOLUCION', 1, 1],
      ['MERMA', -1, 0],
    ]);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(0);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    await cuadra();
  });
});

// ===================================================================================================
// Criterio 26 · anular la orden
// ===================================================================================================

describe('criterio 26 · anular la orden llama una vez con todas sus partes', () => {
  it('con "vuelve": un DEVOLUCION por producto con el id de la orden como origen y todos los saldos vuelven al inicial', async () => {
    const ordenId = await ordenNueva(A());
    await enviarOk(A(), lineasE1(A()), { ordenId });
    await enviarOk(A(), lineasE2(A()), { ordenId });
    await anularOrdenOk(ctx, A().t.supervisor, ordenId, 'VUELVE');
    const productos = [
      [c().hamburguesa, 3, 10],
      [c().cervezaPilsen, 3, 24],
      [c().huevoFrito, 1, 30],
      [c().gaseosa, 2, 12],
      [c().menu, 2, 20],
      [c().refresco, 2, 20],
      [c().sopaDeCasa, 2, 15],
      [c().ajiDeGallina, 2, 8],
    ] as const;
    for (const [productoId, cantidad, saldo] of productos) {
      const filas = await delOrigen(ordenId, productoId);
      expect(filas.map(forma), productoId).toEqual([['DEVOLUCION', cantidad, saldo]]);
      expect(filas[0]).toMatchObject({
        origen: 'ANULACION',
        creado_por_usuario_id: A().personas.supervisor.id,
      });
    }
    const total = await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE origen = 'ANULACION' AND origen_id = $1`,
      [ordenId],
    );
    expect(total.rows[0].n).toBe(8);
    await cuadra();
  });

  it('solo devuelve lo vigente: lo que ya se anuló antes de anular la orden no se devuelve dos veces', async () => {
    const e = await enviarOk(A(), [L().combo(['Cerveza', 'Ensalada'], 3)]);
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 1, 'VUELVE');
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(8);
    await anularOrdenOk(ctx, A().t.supervisor, e.ordenId, 'VUELVE');
    expect((await delOrigen(e.ordenId, c().hamburguesa)).map(forma)).toEqual([
      ['DEVOLUCION', 2, 10],
    ]);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(10);
    await cuadra();
  });

  it('con "merma": el par DEVOLUCION y MERMA por producto y los saldos quedan como estaban después de vender', async () => {
    const e = await enviarOk(A(), lineasE1(A()));
    await anularOrdenOk(ctx, A().t.supervisor, e.ordenId, 'MERMA');
    expect((await delOrigen(e.ordenId, c().hamburguesa)).map(forma)).toEqual([
      ['DEVOLUCION', 3, 10],
      ['MERMA', -3, 7],
    ]);
    expect((await delOrigen(e.ordenId, c().gaseosa)).map(forma)).toEqual([
      ['DEVOLUCION', 2, 12],
      ['MERMA', -2, 10],
    ]);
    expect(
      await disponibles(A(), [c().hamburguesa, c().cervezaPilsen, c().huevoFrito, c().gaseosa]),
    ).toEqual({
      [c().hamburguesa]: 7,
      [c().cervezaPilsen]: 21,
      [c().huevoFrito]: 29,
      [c().gaseosa]: 10,
    });
    await cuadra();
  });

  it('si el inventario falla (CANTIDAD_FUERA_DE_RANGO), la anulación responde ese error, nada se guarda y la autorización consumida se devuelve', async () => {
    const e = await enviarOk(A(), [L().gaseosa(2)]);
    await fijarSaldos(A(), { [c().gaseosa]: LIMITE_SALDO }); // devolver 2 pasaría el límite
    const mozo = A().t.mozo;
    const { autorizacionId } = await pedirAutorizacion(
      ctx,
      mozo,
      A().personas.supervisor.pin,
      'ANULAR_ORDEN',
    );
    const ordenAntes = await verOrden(ctx, mozo, e.ordenId);
    const antes = await huella(admin, A().empresaId);
    const res = await anularOrden(
      ctx,
      mozo,
      e.ordenId,
      { motivo: 'Se fueron sin pedir', destinoStock: 'VUELVE' },
      { autorizacion: autorizacionId },
    );
    esperarError(res, 422, 'CANTIDAD_FUERA_DE_RANGO');
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect((await verOrden(ctx, mozo, e.ordenId)).body).toEqual(ordenAntes.body);
    expect((await autorizacionGuardada(admin, autorizacionId)).usada_en).toBeNull();
    // La misma autorización sirve cuando el stock lo permite.
    await fijarSaldos(A(), { [c().gaseosa]: 100 });
    const ok = await anularOrden(
      ctx,
      mozo,
      e.ordenId,
      { motivo: 'Se fueron sin pedir', destinoStock: 'VUELVE' },
      { autorizacion: autorizacionId },
    );
    exigirEstado(ok, 200, 'la misma autorización, ahora que cabe');
    expect((await autorizacionGuardada(admin, autorizacionId)).usada_en).not.toBeNull();
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(102);
    await cuadra();
  });

  it('lo mismo con la anulación de un ítem: 422 CANTIDAD_FUERA_DE_RANGO, sin cambios y con la autorización devuelta', async () => {
    const e = await enviarOk(A(), [L().gaseosa(2)]);
    await fijarSaldos(A(), { [c().gaseosa]: LIMITE_SALDO });
    const mozo = A().t.mozo;
    const { autorizacionId } = await pedirAutorizacion(
      ctx,
      mozo,
      A().personas.supervisor.pin,
      'ANULAR_ITEM_ENVIADO',
    );
    const antes = await huella(admin, A().empresaId);
    const res = await anularItem(
      ctx,
      mozo,
      e.ordenId,
      e.items[0]!.id,
      { id: randomUUID(), cantidad: 2, motivo: 'No lo quiso', destinoStock: 'VUELVE' },
      { autorizacion: autorizacionId },
    );
    esperarError(res, 422, 'CANTIDAD_FUERA_DE_RANGO');
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect((await autorizacionGuardada(admin, autorizacionId)).usada_en).toBeNull();
  });
});

// ===================================================================================================
// Criterio 27 · manda el tipo de la parte
// ===================================================================================================

describe('criterio 27 · el movimiento sigue el tipo de control que guardó la línea', () => {
  async function productoNuevo(extra: Record<string, unknown>) {
    return crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(c(), { nombre: `Galleta ${randomUUID().slice(0, 8)}`, precio: '3.00', ...extra }),
    );
  }

  it('un producto que se vendió como UNIDADES y después pasó a SIN_CONTROL recibe igual su devolución al anular', async () => {
    const p = await productoNuevo({ tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p.id]: 10 });
    const e = await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 3 }]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(7);
    await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p.id}`, {
      tipoControlStock: 'SIN_CONTROL',
    });
    const id = randomUUID();
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 2, 'VUELVE', id);
    expect((await delOrigen(id, p.id)).map(forma)).toEqual([['DEVOLUCION', 2, 9]]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(9);
    await cuadra();
  });

  it('uno que se vendió como SIN_CONTROL y después pasó a tener control no recibe nada (no se le había descontado)', async () => {
    const p = await productoNuevo({ tipoControlStock: 'SIN_CONTROL' });
    const e = await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 3 }]);
    await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p.id}`, {
      tipoControlStock: 'UNIDADES',
    });
    await fijarSaldos(A(), { [p.id]: 10 });
    const id = randomUUID();
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 2, 'VUELVE', id);
    expect(await delOrigen(id, p.id)).toEqual([]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(10);
    await anularOrdenOk(ctx, A().t.supervisor, e.ordenId, 'MERMA');
    expect(await saldoDe(admin, A().S1, p.id)).toBe(10);
    await cuadra();
  });

  it('el bloqueo de un envío usa el tipo de la carta en ese instante: una porción que pasó a UNIDADES avisa y una UNIDADES que pasó a PORCIONES bloquea', async () => {
    const porcion = await productoNuevo({ tipoControlStock: 'PORCIONES' });
    await fijarSaldos(A(), { [porcion.id]: 2 });
    await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${porcion.id}`, {
      tipoControlStock: 'UNIDADES',
    });
    exigirEstado(
      await enviarCrudo(A(), [{ productoId: porcion.id, modificadorIds: [], cantidad: 3 }]),
      201,
      'una porción que ahora es por unidades avisa y se vende',
    );
    expect(await saldoDe(admin, A().S1, porcion.id)).toBe(-1);
    expect(await agotadoDe(admin, A().S1, porcion.id)).toBeNull();

    const unidad = await productoNuevo({ tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [unidad.id]: 2 });
    await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${unidad.id}`, {
      tipoControlStock: 'PORCIONES',
    });
    const res = await enviarCrudo(A(), [
      { productoId: unidad.id, modificadorIds: [], cantidad: 3 },
    ]);
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.faltantes).toEqual([
      { productoId: unidad.id, nombre: unidad.nombre, disponible: 2, pedido: 3 },
    ]);
  });
});

// ===================================================================================================
// Criterio 28 · el día anterior
// ===================================================================================================

describe('criterio 28 · una operación con un cierre pendiente registra primero el cierre', () => {
  const horaDe = (iso: string) => new Date(iso).toISOString();

  it('la Sopa de casa con 13 del día 3 y destino MERMA: a las 05:10 del día 4, anular con "vuelve" deja MERMA −13 (cierre, 05:00) y DEVOLUCION +1', async () => {
    // El envío E2 a las 23:00 del día 3: Sopa 15 → 13, Menú 20 → 18, Refresco 20 → 18, Ají 8 → 6.
    ctx.reloj.fijar('2026-11-03T23:00:00-05:00');
    await A().refrescarSesiones();
    const e2 = await enviarOk(A(), lineasE2(A()));
    expect(await saldoDe(admin, A().S1, c().sopaDeCasa)).toBe(13);

    ctx.reloj.fijar('2026-11-04T05:10:00-05:00');
    await A().refrescarSesiones();
    const antes = {
      sopa: await ultimoNumero(admin, A().S1, c().sopaDeCasa),
      aji: await ultimoNumero(admin, A().S1, c().ajiDeGallina),
    };
    const id = randomUUID();
    const menu = e2.items.find((i) => i.productoId === c().menu)!;
    await anularItemOk(ctx, A().t.supervisor, e2.ordenId, menu.id, 1, 'VUELVE', id);

    // Sopa: primero el cierre del día 3 (a la hora de corte), después la devolución sobre el saldo del día nuevo.
    const sopa = await kardexDesde(admin, A().S1, c().sopaDeCasa, antes.sopa);
    expect(sopa).toHaveLength(2);
    expect(sopa[0]).toMatchObject({
      numero: antes.sopa + 1,
      tipo: 'MERMA',
      cantidad: -13,
      saldo: 0,
      origen: 'CIERRE_DIA',
      origen_id: null,
      motivo: 'Sobrantes del día 2026-11-03',
      dia_operativo: '2026-11-03',
      dia_cerrado: '2026-11-03',
      creado_por_usuario_id: null,
      creado_por_sistema: SISTEMA_CIERRE,
    });
    expect(sopa[0]!.fecha.toISOString()).toBe(horaDe('2026-11-04T05:00:00-05:00'));
    expect(sopa[1]).toMatchObject({
      numero: antes.sopa + 2,
      tipo: 'DEVOLUCION',
      cantidad: 1,
      saldo: 1,
      origen: 'ANULACION',
      origen_id: id,
      dia_operativo: '2026-11-04',
      creado_por_usuario_id: A().personas.supervisor.id,
    });
    expect(sopa[1]!.fecha.toISOString()).toBe(horaDe('2026-11-04T05:10:00-05:00'));
    // La Sopa sale del agotado del sistema (el cierre la dejó en 0 y la devolución la reactivó).
    expect(await agotadoDe(admin, A().S1, c().sopaDeCasa)).toBeNull();
    expect(await saldoDe(admin, A().S1, c().sopaDeCasa)).toBe(1);

    // Ají de gallina (DIA_SIGUIENTE): el saldo pasa al día nuevo sin movimiento y la devolución se suma.
    const aji = await kardexDesde(admin, A().S1, c().ajiDeGallina, antes.aji);
    expect(aji).toHaveLength(1);
    expect(aji[0]).toMatchObject({
      tipo: 'DEVOLUCION',
      cantidad: 1,
      saldo: 7,
      dia_operativo: '2026-11-04',
    });
    await cuadra();
  });

  it('una venta con el cierre pendiente: la Hamburguesa del día anterior ya no alcanza (vigente 0), el rechazo no deja la venta pero sí el cierre confirmado y el agotado, y la primera carga ya no lo registra', async () => {
    ctx.reloj.fijar('2026-11-04T23:00:00-05:00');
    await A().refrescarSesiones();
    const antesNumero = await ultimoNumero(admin, A().S1, c().hamburguesa);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(10);

    ctx.reloj.fijar('2026-11-05T05:10:00-05:00');
    await A().refrescarSesiones();
    const ordenId = await ordenNueva(A());
    const antes = await huella(admin, A().empresaId);
    const res = await enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 1)], { ordenId });
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.faltantes).toEqual([
      { productoId: c().hamburguesa, nombre: 'Hamburguesa clásica', disponible: 0, pedido: 1 },
    ]);
    // La venta rechazada no deja nada suyo (ronda 8: el cierre pendiente se confirma aparte, antes de la venta)...
    const despues = await huella(admin, A().empresaId);
    for (const tabla of ['orden', 'envio', 'item', 'comanda', 'trabajo_impresion']) {
      expect(despues[tabla], tabla).toBe(antes[tabla]);
    }
    // ...pero el cierre ya quedó confirmado y la porción, agotada por el sistema.
    expect(
      (await kardexDesde(admin, A().S1, c().hamburguesa, antesNumero)).map((f) => [
        f.tipo,
        f.cantidad,
        f.saldo,
        f.origen,
      ]),
    ).toEqual([['MERMA', -10, 0, 'CIERRE_DIA']]);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });

    // La primera carga ya no tiene que registrar el cierre: solo suma y reactiva.
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().hamburguesa, cantidad: 5 }]);
    const filas = await kardexDesde(admin, A().S1, c().hamburguesa, antesNumero);
    expect(filas.map((f) => [f.tipo, f.cantidad, f.saldo, f.origen, f.dia_operativo])).toEqual([
      ['MERMA', -10, 0, 'CIERRE_DIA', '2026-11-04'],
      ['CARGA', 5, 5, 'CARGA', '2026-11-05'],
    ]);
    expect(filas[0]!.fecha.toISOString()).toBe(horaDe('2026-11-05T05:00:00-05:00'));
    await enviarOk(A(), [L().combo(['Inca Kola', 'Papas'], 2)]);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(3);
    await cuadra();
  });

  it('un producto que pasa al día siguiente conserva su saldo y se vende sobre él sin movimiento de cierre', async () => {
    ctx.reloj.fijar('2026-11-05T23:00:00-05:00');
    await A().refrescarSesiones();
    const sobras = await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(c(), {
        nombre: `Guiso ${randomUUID().slice(0, 8)}`,
        tipoControlStock: 'PORCIONES',
        destinoSobrantes: 'DIA_SIGUIENTE',
      }),
    );
    await cargarOk(ctx, A().t.cocina, [{ productoId: sobras.id, cantidad: 6 }]);
    ctx.reloj.fijar('2026-11-06T05:10:00-05:00');
    await A().refrescarSesiones();
    await enviarOk(A(), [{ productoId: sobras.id, modificadorIds: [], cantidad: 2 }]);
    const filas = await kardexDe(admin, A().S1, sobras.id);
    expect(filas.map((f) => [f.tipo, f.cantidad, f.saldo, f.origen, f.dia_operativo])).toEqual([
      ['CARGA', 6, 6, 'CARGA', '2026-11-05'],
      ['VENTA', -2, 4, 'ENVIO', '2026-11-06'],
    ]);
    await cuadra();
  });
});

// ===================================================================================================
// Criterio 29 · fuera de rango
// ===================================================================================================

describe('criterio 29 · una operación que dejaría un saldo fuera de ±9 999 999 responde 422 CANTIDAD_FUERA_DE_RANGO', () => {
  it('una carga que pasa del límite se rechaza y no guarda nada', async () => {
    await fijarSaldos(A(), { [c().chichaMorada]: LIMITE_SALDO });
    const antes = await huella(admin, A().empresaId);
    const res = await cargarCrudo(ctx, A().t.cocina, [
      { productoId: c().chichaMorada, cantidad: 1 },
    ]);
    esperarError(res, 422, 'CANTIDAD_FUERA_DE_RANGO');
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect(await saldoDe(admin, A().S1, c().chichaMorada)).toBe(LIMITE_SALDO);
  });

  it('el límite justo sí se permite: con 9 999 998 una carga de 1 llega a 9 999 999', async () => {
    await fijarSaldos(A(), { [c().chichaMorada]: LIMITE_SALDO - 1 });
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().chichaMorada, cantidad: 1 }]);
    expect(await saldoDe(admin, A().S1, c().chichaMorada)).toBe(LIMITE_SALDO);
  });

  it('una devolución que pasa del límite rechaza la anulación entera sin guardar nada', async () => {
    const e = await enviarOk(A(), [L().gaseosa(2), L().combo(['Inca Kola', 'Papas'], 1)]);
    await fijarSaldos(A(), { [c().gaseosa]: LIMITE_SALDO });
    const ordenAntes = (await verOrden(ctx, A().t.supervisor, e.ordenId)).body;
    const antes = await huella(admin, A().empresaId);
    const gaseosa = e.items.find((i) => i.productoId === c().gaseosa)!;
    const res = await anularItem(ctx, A().t.supervisor, e.ordenId, gaseosa.id, {
      id: randomUUID(),
      cantidad: 2,
      motivo: 'No lo quiso',
      destinoStock: 'VUELVE',
    });
    esperarError(res, 422, 'CANTIDAD_FUERA_DE_RANGO');
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect((await verOrden(ctx, A().t.supervisor, e.ordenId)).body).toEqual(ordenAntes);
    await cuadra();
  });
});
