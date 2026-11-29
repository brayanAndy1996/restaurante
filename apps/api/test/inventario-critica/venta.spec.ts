// spec: 007-inventario (pruebas protegidas)
//
// P2 · Criterios 11 a 17 (y 22 y 29 en lo que toca a la venta), ruta crítica: lo que el envío a cocina hace con el
// stock con el puerto real.
// - 11: E1 y E2 con el stock inicial: un movimiento VENTA por producto con control (tipo, cantidad, saldo, número,
//   origen ENVIO con el id del envío, día operativo, fecha y autor), nada para lo `SIN_CONTROL`; un producto en dos
//   líneas da un solo movimiento; un envío sin partes con control no escribe nada;
// - 12: bloqueo de las porciones con el cuerpo exacto de `faltantes`, mensaje con los nombres, todo o nada (ni envío,
//   ni ítems, ni comandas, ni trabajos, ni movimientos, ni agotados, ni eventos), también con una porción nunca cargada;
// - 13 y 14: las unidades avisan (y quedan negativas) o bloquean según la regla de la sucursal;
// - 15 y 16: agotado automático de las porciones (origen SIN_STOCK, auditoría y evento), sin pisar uno manual, y las
//   unidades no se agotan solas; 17: reactivación automática solo de los agotados del sistema;
// - 22: el invariante del kardex después de cada escenario.
// Hoy falla: el puerto real lanza "No implementado" y las tablas de inventario no existen.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { agotar, crearEnCarta, reactivar, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  ajustarOk,
  arrancarInventario,
  auditoriaDe,
  bloquearUnidades,
  cargarOk,
  conEventos,
  crearMundo,
  disponibles,
  enviarCrudo,
  enviarOk,
  esperarError,
  exigirEstado,
  fallasDelKardex,
  filaDeStock,
  fijarSaldos,
  HOY,
  huella,
  kardexDe,
  kardexDesde,
  lineas,
  lineasE1,
  lineasE2,
  llamar,
  mermarOk,
  normalizar,
  ordenNueva,
  saldoDe,
  stockInicial,
  ultimoNumero,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

/** Los ids de las filas de auditoría que ya hay de una acción. */
const idsDeAuditoria = async (accion: string) =>
  new Set((await auditoriaDe(admin, A().empresaId, accion)).map((f) => String(f.id)));
/**
 * Las filas nuevas de una acción, reconocidas por su id y no por su posición: con el reloj congelado las
 * filas empatan en `ocurrido_en` y su orden no es estable.
 */
const auditoriaNueva = async (accion: string, antes: Set<string>) =>
  (await auditoriaDe(admin, A().empresaId, accion)).filter((f) => !antes.has(String(f.id)));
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

/** Comprueba el invariante del kardex (criterio 22) de la empresa. */
const cuadra = async () => expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

// ===================================================================================================
// Criterio 11 · venta
// ===================================================================================================

describe('criterio 11 · el envío descuenta cada producto con control (stock inicial de spec.md)', () => {
  it('E1: Hamburguesa −3 → 7, Cerveza −3 → 21, Huevo frito −1 → 29, Gaseosa −2 → 10, con su origen y su autor', async () => {
    const productos = [c().hamburguesa, c().cervezaPilsen, c().huevoFrito, c().gaseosa];
    const antes = await Promise.all(productos.map((p) => ultimoNumero(admin, A().S1, p)));
    expect(antes).toEqual([1, 1, 1, 1]); // el movimiento 1 de cada uno es la carga o el conteo inicial

    const e1 = await enviarOk(A(), lineasE1(A()));
    const ahora = ctx.reloj.ahora().toISOString();

    const esperado: [string, string, number, number][] = [
      [c().hamburguesa, 'Hamburguesa clásica', -3, 7],
      [c().cervezaPilsen, 'Cerveza Pilsen', -3, 21],
      [c().huevoFrito, 'Huevo frito', -1, 29],
      [c().gaseosa, 'Gaseosa 1 L', -2, 10],
    ];
    for (const [productoId, nombre, cantidad, saldo] of esperado) {
      const nuevos = await kardexDesde(admin, A().S1, productoId, 1);
      expect(nuevos, nombre).toHaveLength(1);
      const fila = nuevos[0]!;
      expect({
        numero: fila.numero,
        tipo: fila.tipo,
        cantidad: fila.cantidad,
        saldo: fila.saldo,
        origen: fila.origen,
        origenId: fila.origen_id,
        diaOperativo: fila.dia_operativo,
        motivo: fila.motivo,
        diaCerrado: fila.dia_cerrado,
        autorUsuario: fila.creado_por_usuario_id,
        autorSistema: fila.creado_por_sistema,
      }).toEqual({
        numero: 2,
        tipo: 'VENTA',
        cantidad,
        saldo,
        origen: 'ENVIO',
        origenId: e1.envioId,
        diaOperativo: HOY,
        motivo: null,
        diaCerrado: null,
        autorUsuario: A().personas.mozo.id,
        autorSistema: null,
      });
      expect(fila.fecha.toISOString(), nombre).toBe(ahora);
      expect(await saldoDe(admin, A().S1, productoId), nombre).toBe(saldo);
      expect((await filaDeStock(admin, A().S1, productoId))?.ultimo_numero, nombre).toBe(2);
    }

    // Exactamente cuatro movimientos de este envío: el Lomo saltado, el Combo y los `SIN_CONTROL` no mueven nada.
    const delEnvio = await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE origen = 'ENVIO' AND origen_id = $1`,
      [e1.envioId],
    );
    expect(delEnvio.rows[0].n).toBe(4);
    const sinControl = await admin.query(
      `SELECT (SELECT count(*)::int FROM movimiento_kardex WHERE producto_id = ANY($1)) AS movimientos,
              (SELECT count(*)::int FROM stock_sucursal WHERE producto_id = ANY($1)) AS filas`,
      [[c().lomo, c().combo, c().platanoFrito, c().papasFritas]],
    );
    expect(sinControl.rows[0]).toEqual({ movimientos: 0, filas: 0 });
    // El comandero ve los saldos nuevos (criterio 49).
    expect(await disponibles(A(), productos)).toEqual({
      [c().hamburguesa]: 7,
      [c().cervezaPilsen]: 21,
      [c().huevoFrito]: 29,
      [c().gaseosa]: 10,
    });
    await cuadra();
  });

  it('E2: Menú del día −2 → 18, Refresco −2 → 18, Sopa −2 → 13 y Ají de gallina −2 → 6', async () => {
    const productos = [c().menu, c().refresco, c().sopaDeCasa, c().ajiDeGallina];
    const e2 = await enviarOk(A(), lineasE2(A()));
    const esperado: [string, number][] = [
      [c().menu, 18],
      [c().refresco, 18],
      [c().sopaDeCasa, 13],
      [c().ajiDeGallina, 6],
    ];
    for (const [productoId, saldo] of esperado) {
      const nuevos = await kardexDesde(admin, A().S1, productoId, 1);
      expect(nuevos).toHaveLength(1);
      expect(nuevos[0]).toMatchObject({
        numero: 2,
        tipo: 'VENTA',
        cantidad: -2,
        saldo,
        origen: 'ENVIO',
        origen_id: e2.envioId,
        dia_operativo: HOY,
        creado_por_usuario_id: A().personas.mozo.id,
      });
    }
    const delEnvio = await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE origen = 'ENVIO' AND origen_id = $1`,
      [e2.envioId],
    );
    expect(delEnvio.rows[0].n).toBe(4);
    expect(await disponibles(A(), productos)).toEqual({
      [c().menu]: 18,
      [c().refresco]: 18,
      [c().sopaDeCasa]: 13,
      [c().ajiDeGallina]: 6,
    });
    await cuadra();
  });
});

describe('criterio 11 · un producto da un solo movimiento por envío; sin partes con control no se escribe nada', () => {
  beforeEach(async () => normalizar(A(), admin));

  it('la Hamburguesa en dos líneas del mismo envío (Combo × 1 y Combo × 2) es un solo movimiento de −3', async () => {
    const antes = await ultimoNumero(admin, A().S1, c().hamburguesa);
    const e = await enviarOk(A(), [
      L().combo(['Inca Kola', 'Papas'], 1),
      L().combo(['Cerveza', 'Ensalada'], 2),
    ]);
    const nuevos = await kardexDesde(admin, A().S1, c().hamburguesa, antes);
    expect(nuevos).toHaveLength(1);
    expect(nuevos[0]).toMatchObject({
      tipo: 'VENTA',
      cantidad: -3,
      saldo: 7,
      origen: 'ENVIO',
      origen_id: e.envioId,
    });
    const cerveza = await kardexDesde(admin, A().S1, c().cervezaPilsen, antes);
    expect(cerveza.at(-1)).toMatchObject({ tipo: 'VENTA', cantidad: -2, saldo: 22 });
    await cuadra();
  });

  it('un envío con solo productos sin control (Lomo con Plátano) no escribe stock ni kardex ni auditoría', async () => {
    const ordenId = await ordenNueva(A());
    const antes = await huella(admin, A().empresaId);
    const res = await enviarCrudo(A(), [L().lomo(['3/4', 'Plátano'], 2)], { ordenId });
    exigirEstado(res, 201, 'envío sin partes con control');
    const despues = await huella(admin, A().empresaId);
    expect(despues).toMatchObject({
      movimiento_kardex: antes.movimiento_kardex,
      operacion_stock: antes.operacion_stock,
      producto_agotado: antes.producto_agotado,
      stock: antes.stock,
      auditoria: antes.auditoria,
    });
    await cuadra();
  });
});

// ===================================================================================================
// Criterio 12 · bloqueo de las porciones
// ===================================================================================================

describe('criterio 12 · una porción que no alcanza rechaza el envío entero (todo o nada)', () => {
  beforeEach(async () => normalizar(A(), admin));

  it('con la Hamburguesa en 2, E1 responde 422 con un faltante y no guarda nada; el mismo envío con Combo × 2 responde 201', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 2 });
    const productos = [c().hamburguesa, c().cervezaPilsen, c().huevoFrito, c().gaseosa];
    const ordenId = await ordenNueva(A());
    const antesSaldos = await Promise.all(productos.map((p) => saldoDe(admin, A().S1, p)));
    const antes = await huella(admin, A().empresaId);

    const { resultado: res, eventos } = await conEventos(ctx, () =>
      enviarCrudo(A(), lineasE1(A()), { ordenId }),
    );
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body).toEqual({
      codigo: 'STOCK_INSUFICIENTE',
      mensaje: 'No alcanza: Hamburguesa clásica (quedan 2)',
      faltantes: [
        {
          productoId: c().hamburguesa,
          nombre: 'Hamburguesa clásica',
          disponible: 2,
          pedido: 3,
        },
      ],
    });
    // Nada se guarda: ni envío, ni ítems, ni comandas, ni trabajos, ni movimientos, ni agotados, ni eventos.
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect(await Promise.all(productos.map((p) => saldoDe(admin, A().S1, p)))).toEqual(antesSaldos);
    expect(eventos).toEqual([]);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toBeNull();

    // El mismo envío (nuevo id) con Combo hamburguesa × 2 sale.
    const ok = await enviarCrudo(A(), [L().combo(['Cerveza', 'Ensalada'], 2)], { ordenId });
    exigirEstado(ok, 201, 'el mismo envío con Combo × 2');
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(0);
    await cuadra();
  });

  it('una porción que nunca se cargó en la sucursal (saldo 0) también se rechaza, sin dejar nada', async () => {
    const flan = await crearEnCarta(
      A().ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(c(), {
        nombre: `Flan del día ${randomUUID().slice(0, 8)}`,
        tipoControlStock: 'PORCIONES',
      }),
    );
    const ordenId = await ordenNueva(A());
    const antes = await huella(admin, A().empresaId);
    const { resultado: res, eventos } = await conEventos(ctx, () =>
      enviarCrudo(A(), [{ productoId: flan.id, modificadorIds: [], cantidad: 2 }], { ordenId }),
    );
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.faltantes).toEqual([
      { productoId: flan.id, nombre: flan.nombre, disponible: 0, pedido: 2 },
    ]);
    expect(res.body.mensaje).toBe(`No alcanza: ${flan.nombre} (quedan 0)`);
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect(eventos).toEqual([]);
    expect(await agotadoDe(admin, A().S1, flan.id)).toBeNull();
  });

  it('con dos porciones que faltan en el mismo envío, salen las dos faltantes ordenadas por nombre (Chicha morada primero)', async () => {
    // La Chicha queda en 1 y no en 0: un ajuste que deja una porción en 0 la agota sola (criterio 41) y
    // la carta rechazaría la opción antes de llegar al inventario.
    await fijarSaldos(A(), { [c().hamburguesa]: 2, [c().chichaMorada]: 1 });
    const res = await enviarCrudo(A(), [L().combo(['Chicha', 'Papas'], 3)]);
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.faltantes).toEqual([
      { productoId: c().chichaMorada, nombre: 'Chicha morada', disponible: 1, pedido: 3 },
      { productoId: c().hamburguesa, nombre: 'Hamburguesa clásica', disponible: 2, pedido: 3 },
    ]);
    expect(res.body.mensaje).toContain('Chicha morada');
    expect(res.body.mensaje).toContain('Hamburguesa clásica');
    await cuadra();
  });

  it('un faltante de porciones y unidades que solo avisan: se rechaza por la porción y las unidades no se descuentan', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 2, [c().gaseosa]: 1 });
    const ordenId = await ordenNueva(A());
    const antes = await huella(admin, A().empresaId);
    const res = await enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 3), L().gaseosa(5)], {
      ordenId,
    });
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.faltantes).toEqual([
      { productoId: c().hamburguesa, nombre: 'Hamburguesa clásica', disponible: 2, pedido: 3 },
    ]);
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(1);
    await cuadra();
  });
});

// ===================================================================================================
// Criterios 13 y 14 · unidades
// ===================================================================================================

describe('criterio 13 · las unidades avisan: se venden aunque no alcancen y quedan en negativo', () => {
  beforeEach(async () => normalizar(A(), admin));

  it('con la Gaseosa en 1, Gaseosa × 3 responde 201 y la Gaseosa queda en −2 con su movimiento', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 1 });
    const antes = await ultimoNumero(admin, A().S1, c().gaseosa);
    const e = await enviarOk(A(), [L().gaseosa(3)]);
    expect(e.items).toHaveLength(1);
    const nuevos = await kardexDesde(admin, A().S1, c().gaseosa, antes);
    expect(nuevos).toHaveLength(1);
    expect(nuevos[0]).toMatchObject({
      tipo: 'VENTA',
      cantidad: -3,
      saldo: -2,
      origen: 'ENVIO',
      origen_id: e.envioId,
    });
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(-2);
    await cuadra();
  });

  it('el comandero muestra el saldo negativo de lo vendido de más por unidades (criterio 49)', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 1 });
    await enviarOk(A(), [L().gaseosa(3)]);
    expect(await disponibles(A(), [c().gaseosa])).toEqual({ [c().gaseosa]: -2 });
  });

  it('la respuesta del envío no cambia por vender de más (misma forma que un envío con stock)', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 1 });
    const corto = await enviarCrudo(A(), [L().gaseosa(3)]);
    const largo = await enviarCrudo(A(), [L().gaseosa(1)]);
    exigirEstado(corto, 201, 'unidades de más');
    exigirEstado(largo, 201, 'unidades con saldo negativo');
    expect(Object.keys(corto.body).sort()).toEqual(Object.keys(largo.body).sort());
  });
});

describe('criterio 14 · las unidades bloquean cuando la sucursal lo pide', () => {
  beforeEach(async () => normalizar(A(), admin));

  it('con bloqueo, la Gaseosa en 1 y Gaseosa × 3: 422 con { Gaseosa 1 L, disponible 1, pedido 3 } y nada guardado', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 1 });
    await bloquearUnidades(A(), true);
    const ordenId = await ordenNueva(A());
    const antes = await huella(admin, A().empresaId);
    const { resultado: res, eventos } = await conEventos(ctx, () =>
      enviarCrudo(A(), [L().gaseosa(3)], { ordenId }),
    );
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body).toEqual({
      codigo: 'STOCK_INSUFICIENTE',
      mensaje: 'No alcanza: Gaseosa 1 L (quedan 1)',
      faltantes: [{ productoId: c().gaseosa, nombre: 'Gaseosa 1 L', disponible: 1, pedido: 3 }],
    });
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect(eventos).toEqual([]);
  });

  it('con bloqueo y un saldo negativo (−2), Gaseosa × 1: 422 con disponible 0', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 1 });
    await enviarOk(A(), [L().gaseosa(3)]); // sin bloqueo: queda en −2
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(-2);
    await bloquearUnidades(A(), true);
    const res = await enviarCrudo(A(), [L().gaseosa(1)]);
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.faltantes).toEqual([
      { productoId: c().gaseosa, nombre: 'Gaseosa 1 L', disponible: 0, pedido: 1 },
    ]);
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(-2);
    await cuadra();
  });

  it('con bloqueo, el faltante de unidades y el de porciones salen juntos, ordenados por nombre', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 2, [c().gaseosa]: 1 });
    await bloquearUnidades(A(), true);
    const res = await enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 3), L().gaseosa(3)]);
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.faltantes).toEqual([
      { productoId: c().gaseosa, nombre: 'Gaseosa 1 L', disponible: 1, pedido: 3 },
      { productoId: c().hamburguesa, nombre: 'Hamburguesa clásica', disponible: 2, pedido: 3 },
    ]);
    await cuadra();
  });

  it('con bloqueo, lo que alcanza se vende y lo que queda en 0 se vende justo (no se agota solo)', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 3 });
    await bloquearUnidades(A(), true);
    await enviarOk(A(), [L().gaseosa(3)]);
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(0);
    expect(await agotadoDe(admin, A().S1, c().gaseosa)).toBeNull();
    await cuadra();
  });

  it('rige desde la siguiente petición: al apagar el bloqueo, la misma venta de más sale', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 1 });
    await bloquearUnidades(A(), true);
    esperarError(await enviarCrudo(A(), [L().gaseosa(3)]), 422, 'STOCK_INSUFICIENTE');
    await bloquearUnidades(A(), false);
    exigirEstado(await enviarCrudo(A(), [L().gaseosa(3)]), 201, 'sin bloqueo');
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(-2);
  });
});

// ===================================================================================================
// Criterios 15 y 16 · agotado automático
// ===================================================================================================

describe('criterio 15 · una porción que llega a 0 queda agotada por el sistema', () => {
  beforeEach(async () => normalizar(A(), admin));

  it('con la Hamburguesa en 3, Combo (Inca Kola, Papas) × 3 responde 201, deja 0 y la agota con SIN_STOCK, auditoría y evento', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 3 });
    const filasAntes = await idsDeAuditoria('marcar_agotado');
    const { resultado: res, eventos } = await conEventos(ctx, () =>
      enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 3)]),
    );
    exigirEstado(res, 201, 'envío que agota la Hamburguesa');
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(0);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    // La fila de auditoría `marcar_agotado` de 003, con quien envió y el origen en el detalle.
    const filas = await auditoriaNueva('marcar_agotado', filasAntes);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      entidad: 'producto',
      entidad_id: c().hamburguesa,
      sucursal_id: A().S1,
      actor_usuario_id: A().personas.mozo.id,
    });
    expect(JSON.stringify(filas[0]!.detalle)).toContain('SIN_STOCK');
    expect(JSON.stringify(filas[0]!.detalle)).toContain('REACTIVAR');
    // El evento, después de confirmar, con el origen SIN_STOCK.
    const disponibilidad = eventos.filter((ev) => ev.nombre === 'carta.disponibilidad');
    expect(disponibilidad).toHaveLength(1);
    expect(disponibilidad[0]).toMatchObject({
      empresaId: A().empresaId,
      sala: { tipo: 'sucursal', sucursalId: A().S1 },
      datos: {
        sucursalId: A().S1,
        productoId: c().hamburguesa,
        agotado: true,
        hasta: 'REACTIVAR',
        origen: 'SIN_STOCK',
      },
    });
    await cuadra();
  });

  it('la carta de la sucursal muestra el combo no vendible por COMPONENTE_NO_DISPONIBLE y el siguiente envío del combo se rechaza antes del inventario', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 3 });
    await enviarOk(A(), [L().combo(['Inca Kola', 'Papas'], 3)]);
    const vista = await llamar(ctx, A().t.mozo, { metodo: 'get', ruta: '/carta/sucursal' });
    exigirEstado(vista, 200, 'carta de la sucursal');
    const productos = (
      vista.body.familias as {
        productos: { id: string; vendible: boolean; motivo: string | null }[];
      }[]
    ).flatMap((f) => f.productos);
    expect(productos.find((p) => p.id === c().combo)).toMatchObject({
      vendible: false,
      motivo: 'COMPONENTE_NO_DISPONIBLE',
    });
    const ordenId = await ordenNueva(A());
    const antes = await huella(admin, A().empresaId);
    const res = await enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 1)], { ordenId });
    esperarError(res, 422, 'PRODUCTO_NO_VENDIBLE');
    expect(await huella(admin, A().empresaId)).toEqual(antes);
  });

  it('un envío que deja una porción en 0 junto a otras que no: solo la que llegó a 0 se agota', async () => {
    await fijarSaldos(A(), {
      [c().menu]: 2,
      [c().refresco]: 2,
      [c().sopaDeCasa]: 2,
      [c().ajiDeGallina]: 5,
    });
    await enviarOk(A(), lineasE2(A()));
    expect(await saldoDe(admin, A().S1, c().menu)).toBe(0);
    expect(await saldoDe(admin, A().S1, c().ajiDeGallina)).toBe(3);
    for (const p of [c().menu, c().refresco, c().sopaDeCasa]) {
      expect(await agotadoDe(admin, A().S1, p), p).toEqual({
        hasta: 'REACTIVAR',
        origen: 'SIN_STOCK',
      });
    }
    expect(await agotadoDe(admin, A().S1, c().ajiDeGallina)).toBeNull();
    await cuadra();
  });

  it('un agotado manual vigente no se pisa: al llegar a 0 por una merma queda con su hasta y su origen, sin auditoría ni evento nuevos', async () => {
    await agotar(ctx, A().t.cocina, c().ajiDeGallina);
    const antes = await agotadoDe(admin, A().S1, c().ajiDeGallina);
    expect(antes).toEqual({ hasta: 'FIN_DEL_DIA', origen: 'MANUAL' });
    const filasAntes = (await auditoriaDe(admin, A().empresaId, 'marcar_agotado')).length;
    const { eventos } = await conEventos(ctx, () =>
      mermarOk(ctx, A().t.supervisor, [{ productoId: c().ajiDeGallina, cantidad: 8 }], 'Se cayó'),
    );
    expect(await saldoDe(admin, A().S1, c().ajiDeGallina)).toBe(0);
    expect(await agotadoDe(admin, A().S1, c().ajiDeGallina)).toEqual(antes);
    expect((await auditoriaDe(admin, A().empresaId, 'marcar_agotado')).length).toBe(filasAntes);
    expect(eventos.filter((ev) => ev.nombre === 'carta.disponibilidad')).toEqual([]);
  });

  it('un ajuste o una merma que deja en 0 una porción la agota por el sistema (criterio 41)', async () => {
    await mermarOk(ctx, A().t.supervisor, [{ productoId: c().refresco, cantidad: 20 }], 'Vencido');
    expect(await agotadoDe(admin, A().S1, c().refresco)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().sopaDeCasa, cantidadContada: 0 }]);
    expect(await agotadoDe(admin, A().S1, c().sopaDeCasa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    await cuadra();
  });
});

describe('criterio 16 · las unidades no se agotan solas', () => {
  beforeEach(async () => normalizar(A(), admin));

  it('una unidad que llega a 0 o menos no se marca agotada, bloquee o no la sucursal', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 3, [c().incaKola500]: 1 });
    await enviarOk(A(), [L().gaseosa(3)]);
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(0);
    expect(await agotadoDe(admin, A().S1, c().gaseosa)).toBeNull();
    // Y por debajo de 0 (sin bloqueo).
    await enviarOk(A(), [L().combo(['Inca Kola', 'Papas'], 2)]);
    expect(await saldoDe(admin, A().S1, c().incaKola500)).toBe(-1);
    expect(await agotadoDe(admin, A().S1, c().incaKola500)).toBeNull();
    // Con bloqueo, el envío siguiente se rechaza pero el producto sigue sin marcarse agotado.
    await bloquearUnidades(A(), true);
    esperarError(await enviarCrudo(A(), [L().gaseosa(1)]), 422, 'STOCK_INSUFICIENTE');
    expect(await agotadoDe(admin, A().S1, c().gaseosa)).toBeNull();
    // Ni una merma ni un ajuste a 0 de unidades las agota.
    await bloquearUnidades(A(), false);
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().cervezaPilsen, cantidadContada: 0 }]);
    expect(await agotadoDe(admin, A().S1, c().cervezaPilsen)).toBeNull();
    const eventosAgotado = await auditoriaDe(admin, A().empresaId, 'marcar_agotado');
    expect(
      eventosAgotado.filter((f) =>
        [c().gaseosa, c().incaKola500, c().cervezaPilsen].includes(f.entidad_id as string),
      ),
    ).toEqual([]);
    await cuadra();
  });
});

// ===================================================================================================
// Criterio 17 · reactivación automática
// ===================================================================================================

describe('criterio 17 · cuando el saldo de una porción vuelve a ser positivo, el agotado del sistema se quita solo', () => {
  beforeEach(async () => normalizar(A(), admin));

  /** Deja la Hamburguesa en 0 y agotada por el sistema con un envío. */
  async function agotarHamburguesa(): Promise<void> {
    await fijarSaldos(A(), { [c().hamburguesa]: 3 });
    await enviarOk(A(), [L().combo(['Inca Kola', 'Papas'], 3)]);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
  }

  it('una carga reactiva la porción: borra el agotado, deja `reactivar_agotado` y publica carta.disponibilidad con agotado false', async () => {
    await agotarHamburguesa();
    const filasAntes = await idsDeAuditoria('reactivar_agotado');
    const { eventos } = await conEventos(ctx, () =>
      cargarOk(ctx, A().t.cocina, [{ productoId: c().hamburguesa, cantidad: 5 }]),
    );
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(5);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toBeNull();
    const filas = await auditoriaNueva('reactivar_agotado', filasAntes);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ entidad: 'producto', entidad_id: c().hamburguesa });
    const disponibilidad = eventos.filter((ev) => ev.nombre === 'carta.disponibilidad');
    expect(disponibilidad).toHaveLength(1);
    expect(disponibilidad[0]).toMatchObject({
      sala: { tipo: 'sucursal', sucursalId: A().S1 },
      datos: {
        sucursalId: A().S1,
        productoId: c().hamburguesa,
        agotado: false,
        hasta: null,
        origen: null,
      },
    });
    // El combo vuelve a venderse.
    exigirEstado(
      await enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 1)]),
      201,
      'combo reactivado',
    );
    await cuadra();
  });

  it('un ajuste que deja la porción por encima de 0 también la reactiva', async () => {
    await agotarHamburguesa();
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().hamburguesa, cantidadContada: 4 }]);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toBeNull();
    await cuadra();
  });

  it('un agotado MANUAL no se toca nunca: ni una carga ni un ajuste lo quitan', async () => {
    await agotar(ctx, A().t.cocina, c().chichaMorada);
    const antes = await agotadoDe(admin, A().S1, c().chichaMorada);
    expect(antes).toEqual({ hasta: 'FIN_DEL_DIA', origen: 'MANUAL' });
    const filasAntes = (await auditoriaDe(admin, A().empresaId, 'reactivar_agotado')).length;
    const { eventos } = await conEventos(ctx, async () => {
      await cargarOk(ctx, A().t.cocina, [{ productoId: c().chichaMorada, cantidad: 5 }]);
      await ajustarOk(ctx, A().t.supervisor, [
        { productoId: c().chichaMorada, cantidadContada: 30 },
      ]);
    });
    expect(await agotadoDe(admin, A().S1, c().chichaMorada)).toEqual(antes);
    expect((await auditoriaDe(admin, A().empresaId, 'reactivar_agotado')).length).toBe(filasAntes);
    expect(eventos.filter((ev) => ev.nombre === 'carta.disponibilidad')).toEqual([]);
    await reactivar(ctx, A().t.cocina, c().chichaMorada);
  });

  it('si alguien reactiva a mano un agotado SIN_STOCK con el saldo en 0, la carta lo ofrece pero el envío sigue bloqueado hasta la próxima carga', async () => {
    await agotarHamburguesa();
    await reactivar(ctx, A().t.cocina, c().hamburguesa);
    const res = await enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 1)]);
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.faltantes).toEqual([
      { productoId: c().hamburguesa, nombre: 'Hamburguesa clásica', disponible: 0, pedido: 1 },
    ]);
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().hamburguesa, cantidad: 2 }]);
    exigirEstado(
      await enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 2)]),
      201,
      'tras la carga',
    );
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(0);
    await cuadra();
  });

  it('el agotado del sistema de una porción que vuelve a quedar en 0 se vuelve a marcar (un cambio real, una fila, un evento)', async () => {
    await agotarHamburguesa();
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().hamburguesa, cantidad: 1 }]);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toBeNull();
    const { eventos } = await conEventos(ctx, () =>
      enviarOk(A(), [L().combo(['Inca Kola', 'Papas'], 1)]),
    );
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    expect(eventos.filter((ev) => ev.nombre === 'carta.disponibilidad')).toHaveLength(1);
    await cuadra();
  });
});

describe('criterio 22 · el kardex de todo lo anterior cuadra', () => {
  it('los números van de 1 en 1, cada saldo es el anterior más su cantidad y la fila de stock es la suma', async () => {
    await cuadra();
    // Y es una consulta con significado: hay movimientos de varios tipos.
    const tipos = await admin.query(
      `SELECT DISTINCT tipo FROM movimiento_kardex WHERE empresa_id = $1 ORDER BY tipo`,
      [A().empresaId],
    );
    expect(tipos.rows.map((r: { tipo: string }) => r.tipo)).toEqual(
      expect.arrayContaining(['AJUSTE', 'CARGA', 'MERMA', 'VENTA']),
    );
    expect((await kardexDe(admin, A().S1, c().hamburguesa)).length).toBeGreaterThan(2);
  });
});
