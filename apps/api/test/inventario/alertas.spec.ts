// Historia 007, entrega 7b (T31, criterios 84 a 89, no protegida): pruebas del desarrollador del stock mínimo, las
// alertas y su evento. Recorren fijar y quitar el mínimo (con su `stockProducto`), "bajo mínimo" justo en el límite
// (12 con 12 no, 11 sí), la lista de alertas con su `desde` y su orden, y `inventario.alerta` en cada operación que
// puede cruzar el mínimo (venta, merma, ajuste, ingreso, cierre del día y cambio de mínimo), con las réplicas, los
// rechazos y los avisos repetidos sin publicar nada. La clasificación por rol, la auditoría exacta y el aislamiento
// de las rutas los cubren las pruebas protegidas P5 y P6.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearWorker, type WorkerEnvios } from '../../src/crear-worker';
import { EmpresasConsulta } from '../../src/modulos/plataforma';
import { abrirCliente } from '../utilidades';
import {
  ajustarOk,
  arrancarInventario,
  conEventos,
  crearMundo,
  enviarOk,
  esperarError,
  exigirEstado,
  fijarSaldos,
  lineas,
  llamar,
  mermarCrudo,
  mermarOk,
  stockInicial,
  cargarOk,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from '../inventario-critica/fabrica-inventario';
import {
  alertasCrudo,
  fijarMinimoCrudo,
  fijarMinimoOk,
  filaDeStockHttp,
  ingresarCrudo,
  ingresarOk,
  proveedorOk,
  stockConCostos,
} from '../inventario-critica/fabrica-compras';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 600_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
let worker: WorkerEnvios;
let proveedorId: string;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  // Fechas propias: otros archivos comparten la base y el barrido solo mira la empresa dada.
  ctx = await arrancarInventario({
    puerto: 'real',
    poolMax: 8,
    inicio: '2026-05-04T10:00:00-05:00',
  });
  mundo = await crearMundo(ctx);
  await stockInicial(A());
  proveedorId = (await proveedorOk(ctx, A().t.cajero)).id as string;
  worker = await crearWorker({
    reloj: ctx.reloj,
    publicadorEventos: ctx.publicador,
    inventario: 'real',
  });
  vi.spyOn(worker.contexto.get(EmpresasConsulta), 'ids').mockResolvedValue([A().empresaId]);
});
afterAll(async () => {
  await worker?.cerrar();
  await ctx?.cerrar();
  await admin?.end();
});

/** Los eventos `inventario.alerta` de lo que publicó `hacer`, con sus datos. */
async function alertasPublicadas(hacer: () => Promise<unknown>): Promise<Libre[]> {
  const { eventos } = await conEventos(ctx, hacer);
  for (const ev of eventos.filter((e) => e.nombre === 'inventario.alerta')) {
    expect(ev.empresaId).toBe(A().empresaId);
    expect(ev.sala).toEqual({ tipo: 'sucursal', sucursalId: A().S1 });
  }
  return eventos.filter((e) => e.nombre === 'inventario.alerta').map((e) => e.datos as Libre);
}

const alerta = (productoId: string, bajoMinimo: boolean): Libre => ({
  sucursalId: A().S1,
  productoId,
  bajoMinimo,
});

const minutos = (n: number) => ctx.reloj.avanzar(n * 60_000);

/** La fecha de los documentos: el día de hoy de este archivo (el reloj de la API arranca el 2026-05-04). */
const FECHA = '2026-05-04';

/** Registra un ingreso de un producto sin documento y exige 201. */
const ingresar = (productoId: string, cantidad: number, costoTotal: string) =>
  ingresarOk(ctx, A().t.cajero, proveedorId, [{ productoId, cantidad, costoTotal }], {
    fechaDocumento: FECHA,
    documento: { tipo: 'SIN_DOCUMENTO' },
  });

// ===================================================================================================
// Criterios 86 y 87 · fijar el mínimo y estar bajo mínimo
// ===================================================================================================

describe('criterios 86 y 87 · fijar el mínimo', () => {
  it('responde el stockProducto de la sucursal; con mínimo 12 y saldo 12 no está bajo mínimo, con 11 sí', async () => {
    const gaseosa = c().gaseosa;
    await fijarSaldos(A(), { [gaseosa]: 12 });
    const fijado = await fijarMinimoOk(ctx, A().t.supervisor, gaseosa, 12);
    expect(fijado).toEqual({
      productoId: gaseosa,
      nombre: 'Gaseosa 1 L',
      familia: { id: c().familiaId, nombre: expect.any(String) },
      tipoControlStock: 'UNIDADES',
      activo: true,
      saldo: 12,
      costoPromedio: null,
      valorizado: null,
      stockMinimo: 12,
      bajoMinimo: false,
      ultimoMovimientoEn: expect.any(String),
    });
    await mermarOk(ctx, A().t.supervisor, [{ productoId: gaseosa, cantidad: 1 }]);
    expect(await filaDeStockHttp(ctx, A().t.supervisor, gaseosa)).toMatchObject({
      saldo: 11,
      stockMinimo: 12,
      bajoMinimo: true,
    });
    const quitado = await fijarMinimoOk(ctx, A().t.supervisor, gaseosa, null);
    expect(quitado).toMatchObject({ saldo: 11, stockMinimo: null, bajoMinimo: false });
    const fila = await stockConCostos(admin, A().S1, gaseosa);
    expect(fila).toMatchObject({ stock_minimo: null, bajo_minimo_desde: null });
  });

  it('un valor fuera de rango es 400; un producto sin control, 422; uno inexistente, 404; sin el campo, 400', async () => {
    for (const valor of [0, -1, 10_000_000, 1.5]) {
      esperarError(
        await fijarMinimoCrudo(ctx, A().t.supervisor, c().gaseosa, valor),
        400,
        'DATOS_INVALIDOS',
      );
    }
    esperarError(
      await llamar(ctx, A().t.supervisor, {
        metodo: 'put',
        ruta: `/inventario/productos/${c().gaseosa}/minimo`,
        cuerpo: {},
      }),
      400,
      'DATOS_INVALIDOS',
    );
    const sinControl = await fijarMinimoCrudo(ctx, A().t.supervisor, c().lomo, 5);
    esperarError(sinControl, 422, 'REFERENCIA_INVALIDA');
    expect(sinControl.body.campos).toEqual([{ campo: 'productoId', mensaje: expect.any(String) }]);
    expect((await fijarMinimoCrudo(ctx, A().t.supervisor, randomUUID(), 5)).status).toBe(404);
  });

  it('un producto por porciones también admite mínimo', async () => {
    const res = await fijarMinimoOk(ctx, A().t.supervisor, c().hamburguesa, 3);
    expect(res).toMatchObject({ tipoControlStock: 'PORCIONES', stockMinimo: 3, bajoMinimo: false });
    await fijarMinimoOk(ctx, A().t.supervisor, c().hamburguesa, null);
  });
});

// ===================================================================================================
// Criterio 88 · las alertas
// ===================================================================================================

describe('criterio 88 · GET /inventario/alertas', () => {
  it('lista los productos bajo mínimo del que bajó hace más tiempo al más reciente, con su `desde`', async () => {
    const [huevo, inca, cerveza] = [c().huevoFrito, c().incaKola500, c().cervezaPilsen];
    await fijarSaldos(A(), { [huevo]: 30, [inca]: 24, [cerveza]: 24 });
    for (const id of [huevo, inca, cerveza]) await fijarMinimoOk(ctx, A().t.supervisor, id, null);

    await fijarMinimoOk(ctx, A().t.supervisor, huevo, 30);
    minutos(1);
    const t1 = ctx.reloj.ahora().toISOString();
    await mermarOk(ctx, A().t.supervisor, [{ productoId: huevo, cantidad: 1 }]);
    minutos(1);
    const t2 = ctx.reloj.ahora().toISOString();
    await fijarMinimoOk(ctx, A().t.supervisor, inca, 30);
    minutos(1);
    const t3 = ctx.reloj.ahora().toISOString();
    await fijarMinimoOk(ctx, A().t.supervisor, cerveza, 25);

    const res = await alertasCrudo(ctx, A().t.supervisor);
    exigirEstado(res, 200, 'GET /inventario/alertas');
    expect(res.body).toEqual({
      sucursalId: A().S1,
      alertas: [
        { productoId: huevo, nombre: 'Huevo frito', saldo: 29, stockMinimo: 30, desde: t1 },
        { productoId: inca, nombre: 'Inca Kola 500 ml', saldo: 24, stockMinimo: 30, desde: t2 },
        { productoId: cerveza, nombre: 'Cerveza Pilsen', saldo: 24, stockMinimo: 25, desde: t3 },
      ],
    });

    // Un ingreso que lo saca de bajo mínimo lo quita de la lista; si vuelve a bajar, su `desde` es el nuevo.
    minutos(1);
    await ingresar(huevo, 5, '5.00');
    const sinHuevo = await alertasCrudo(ctx, A().t.supervisor);
    expect((sinHuevo.body.alertas as Libre[]).map((a) => a.productoId)).toEqual([inca, cerveza]);
    minutos(1);
    const t4 = ctx.reloj.ahora().toISOString();
    await mermarOk(ctx, A().t.supervisor, [{ productoId: huevo, cantidad: 6 }]);
    const conHuevo = await alertasCrudo(ctx, A().t.supervisor);
    expect(conHuevo.body.alertas).toEqual([
      expect.objectContaining({ productoId: inca, desde: t2 }),
      expect.objectContaining({ productoId: cerveza, desde: t3 }),
      expect.objectContaining({ productoId: huevo, saldo: 28, desde: t4 }),
    ]);
    // Mientras sigue bajo mínimo, otra merma no cambia su `desde`.
    minutos(1);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: huevo, cantidad: 1 }]);
    const igual = await alertasCrudo(ctx, A().t.supervisor);
    expect((igual.body.alertas as Libre[]).find((a) => a.productoId === huevo)).toMatchObject({
      saldo: 27,
      desde: t4,
    });

    for (const id of [huevo, inca, cerveza]) await fijarMinimoOk(ctx, A().t.supervisor, id, null);
    expect((await alertasCrudo(ctx, A().t.supervisor)).body.alertas).toEqual([]);
  });

  it('el stock marca bajoMinimo con el mismo criterio que la lista de alertas', async () => {
    const cerveza = c().cervezaPilsen;
    await fijarSaldos(A(), { [cerveza]: 10 });
    await fijarMinimoOk(ctx, A().t.supervisor, cerveza, 10);
    expect((await filaDeStockHttp(ctx, A().t.supervisor, cerveza)).bajoMinimo).toBe(false);
    expect(
      ((await alertasCrudo(ctx, A().t.supervisor)).body.alertas as Libre[]).map(
        (a) => a.productoId,
      ),
    ).not.toContain(cerveza);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: cerveza, cantidad: 1 }]);
    expect((await filaDeStockHttp(ctx, A().t.supervisor, cerveza)).bajoMinimo).toBe(true);
    expect(
      ((await alertasCrudo(ctx, A().t.supervisor)).body.alertas as Libre[]).map(
        (a) => a.productoId,
      ),
    ).toContain(cerveza);
    await fijarMinimoOk(ctx, A().t.supervisor, cerveza, null);
  });
});

// ===================================================================================================
// Criterio 89 · el aviso
// ===================================================================================================

describe('criterio 89 · inventario.alerta al cruzar el mínimo', () => {
  it('una venta que baja del mínimo avisa una vez; las ventas siguientes mientras sigue bajo no; un ingreso que lo sube avisa que salió', async () => {
    const gaseosa = c().gaseosa;
    await fijarSaldos(A(), { [gaseosa]: 12 });
    await fijarMinimoOk(ctx, A().t.supervisor, gaseosa, 12);
    expect(await alertasPublicadas(() => enviarOk(A(), [lineas(A()).gaseosa(1)]))).toEqual([
      alerta(gaseosa, true),
    ]);
    expect(await alertasPublicadas(() => enviarOk(A(), [lineas(A()).gaseosa(2)]))).toEqual([]);
    expect(await alertasPublicadas(() => ingresar(gaseosa, 10, '25.00'))).toEqual([
      alerta(gaseosa, false),
    ]);
    // Ya por encima: otro ingreso y otra venta que no baja del mínimo no avisan.
    expect(await alertasPublicadas(() => ingresar(gaseosa, 5, '12.50'))).toEqual([]);
    expect(await alertasPublicadas(() => enviarOk(A(), [lineas(A()).gaseosa(1)]))).toEqual([]);
    await fijarMinimoOk(ctx, A().t.supervisor, gaseosa, null);
  });

  it('una merma y un ajuste que cruzan avisan; una merma rechazada no publica nada', async () => {
    const huevo = c().huevoFrito;
    await fijarSaldos(A(), { [huevo]: 30 });
    await fijarMinimoOk(ctx, A().t.supervisor, huevo, 30);
    expect(
      await alertasPublicadas(() =>
        mermarOk(ctx, A().t.supervisor, [{ productoId: huevo, cantidad: 1 }]),
      ),
    ).toEqual([alerta(huevo, true)]);
    expect(
      await alertasPublicadas(() =>
        ajustarOk(ctx, A().t.supervisor, [{ productoId: huevo, cantidadContada: 31 }]),
      ),
    ).toEqual([alerta(huevo, false)]);
    expect(
      await alertasPublicadas(() =>
        ajustarOk(ctx, A().t.supervisor, [{ productoId: huevo, cantidadContada: 5 }]),
      ),
    ).toEqual([alerta(huevo, true)]);
    // Rechazo (la merma no alcanza): ni evento de alerta ni de stock.
    const { resultado, eventos } = await conEventos(ctx, () =>
      mermarCrudo(ctx, A().t.supervisor, [{ productoId: huevo, cantidad: 500 }]),
    );
    esperarError(resultado, 422, 'STOCK_INSUFICIENTE');
    expect(eventos).toEqual([]);
    await fijarMinimoOk(ctx, A().t.supervisor, huevo, null);
  });

  it('una réplica (el mismo id de la operación) no publica nada', async () => {
    const huevo = c().huevoFrito;
    await fijarSaldos(A(), { [huevo]: 30 });
    await fijarMinimoOk(ctx, A().t.supervisor, huevo, 30);
    const id = randomUUID();
    const clave = randomUUID();
    expect(
      await alertasPublicadas(() =>
        ingresarCrudo(
          ctx,
          A().t.cajero,
          proveedorId,
          [{ productoId: huevo, cantidad: 1, costoTotal: '1.00' }],
          {
            id,
            clave,
            fechaDocumento: FECHA,
            documento: { tipo: 'SIN_DOCUMENTO' },
          },
        ),
      ),
    ).toEqual([]);
    const merma = randomUUID();
    expect(
      await alertasPublicadas(() =>
        mermarOk(ctx, A().t.supervisor, [{ productoId: huevo, cantidad: 3 }], 'Vencido', {
          id: merma,
        }),
      ),
    ).toEqual([alerta(huevo, true)]);
    // Réplicas: del ingreso (mismo id, otra clave) y de la merma (mismo id): nada.
    const { eventos } = await conEventos(ctx, async () => {
      await ingresarCrudo(
        ctx,
        A().t.cajero,
        proveedorId,
        [{ productoId: huevo, cantidad: 1, costoTotal: '1.00' }],
        {
          id,
          fechaDocumento: FECHA,
          documento: { tipo: 'SIN_DOCUMENTO' },
        },
      );
      await mermarOk(ctx, A().t.supervisor, [{ productoId: huevo, cantidad: 3 }], 'Vencido', {
        id: merma,
      });
    });
    expect(eventos).toEqual([]);
    await fijarMinimoOk(ctx, A().t.supervisor, huevo, null);
  });

  it('cambiar el mínimo avisa si cruza (subirlo por encima del saldo, bajarlo, quitarlo) y no avisa si no cambia el estado', async () => {
    const inca = c().incaKola500;
    await fijarSaldos(A(), { [inca]: 10 });
    await fijarMinimoOk(ctx, A().t.supervisor, inca, null);
    expect(await alertasPublicadas(() => fijarMinimoOk(ctx, A().t.supervisor, inca, 5))).toEqual(
      [],
    );
    expect(await alertasPublicadas(() => fijarMinimoOk(ctx, A().t.supervisor, inca, 20))).toEqual([
      alerta(inca, true),
    ]);
    // Cambiarlo estando bajo mínimo, o repetirlo, no avisa.
    expect(await alertasPublicadas(() => fijarMinimoOk(ctx, A().t.supervisor, inca, 40))).toEqual(
      [],
    );
    expect(await alertasPublicadas(() => fijarMinimoOk(ctx, A().t.supervisor, inca, 40))).toEqual(
      [],
    );
    expect(await alertasPublicadas(() => fijarMinimoOk(ctx, A().t.supervisor, inca, 8))).toEqual([
      alerta(inca, false),
    ]);
    expect(await alertasPublicadas(() => fijarMinimoOk(ctx, A().t.supervisor, inca, 11))).toEqual([
      alerta(inca, true),
    ]);
    expect(await alertasPublicadas(() => fijarMinimoOk(ctx, A().t.supervisor, inca, null))).toEqual(
      [alerta(inca, false)],
    );
    // Un rechazo (400) no publica.
    const { eventos } = await conEventos(ctx, () =>
      fijarMinimoCrudo(ctx, A().t.supervisor, inca, 0),
    );
    expect(eventos).toEqual([]);
  });

  it('el cierre del día de una porción que queda bajo mínimo avisa cuando el barrido lo registra', async () => {
    const hamburguesa = c().hamburguesa;
    await cargarOk(ctx, A().t.cocina, [{ productoId: hamburguesa, cantidad: 10 }]);
    await fijarMinimoOk(ctx, A().t.supervisor, hamburguesa, 3);
    const saldo = (await filaDeStockHttp(ctx, A().t.supervisor, hamburguesa)).saldo as number;
    expect(saldo).toBeGreaterThanOrEqual(10);
    // Pasa la hora de corte: el cierre manda los sobrantes a merma (el saldo vigente es 0, bajo mínimo).
    ctx.reloj.fijar('2026-05-05T05:10:00-05:00');
    await A().refrescarSesiones();
    expect((await filaDeStockHttp(ctx, A().t.supervisor, hamburguesa)).bajoMinimo).toBe(true);
    const alertas = await alertasCrudo(ctx, A().t.supervisor);
    expect(alertas.body.alertas).toEqual([
      expect.objectContaining({
        productoId: hamburguesa,
        saldo: 0,
        stockMinimo: 3,
        // El cierre que nadie registró todavía se muestra a la hora de corte.
        desde: new Date('2026-05-05T05:00:00-05:00').toISOString(),
      }),
    ]);
    const publicadas = await alertasPublicadas(async () => {
      await worker.cierrePorciones.barrer();
    });
    expect(publicadas).toEqual([alerta(hamburguesa, true)]);
    const fila = await stockConCostos(admin, A().S1, hamburguesa);
    expect(fila).toMatchObject({ saldo: 0 });
    expect(fila!.bajo_minimo_desde).not.toBeNull();
    // Una segunda vuelta no repite el aviso.
    expect(
      await alertasPublicadas(async () => {
        await worker.cierrePorciones.barrer();
      }),
    ).toEqual([]);
    await fijarMinimoOk(ctx, A().t.supervisor, hamburguesa, null);
  });
});
