// Historia 007, grupo C3 (criterios 35 a 38 y 62): pruebas del desarrollador (no protegidas) del cierre del día de las
// porciones: el cierre perezoso (a la vista sin escribir y registrado por la siguiente operación), el cierre que se
// revierte con la operación que lo disparó, el barrido (cuenta, no repite, el destino `DIA_SIGUIENTE`, las unidades, varios
// días sin movimientos, el reloj que retrocede), la empresa que falla sin detener a las demás y el `SKIP LOCKED` de una
// fila que otra transacción tiene bloqueada. Las protegidas de `inventario-critica/` cubren el barrido de dos empresas.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearWorker, type WorkerEnvios } from '../../src/crear-worker';
import { EmpresasConsulta, SucursalesConsultaService } from '../../src/modulos/plataforma';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  asentar,
  cargarOk,
  crearMundo,
  disponibles,
  esperarError,
  exigirEstado,
  fallasDelKardex,
  filaDeStock,
  huella,
  kardexDe,
  llamar,
  mermarCrudo,
  saldoDe,
  SISTEMA_CIERRE,
  stockInicial,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from '../inventario-critica/fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

let admin: Client;
beforeAll(async () => {
  admin = await abrirCliente('admin');
});
afterAll(async () => {
  await admin?.end();
});

const cierresDe = async (empresaId: string): Promise<number> =>
  (
    await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE empresa_id = $1 AND origen = 'CIERRE_DIA'`,
      [empresaId],
    )
  ).rows[0].n;

/** Mueve el reloj de la API y renueva las sesiones (las anteriores pueden haber expirado). */
async function irA(ctx: AppInventario, m: MundoEmpresa, instante: string): Promise<void> {
  ctx.reloj.fijar(instante);
  await m.refrescarSesiones();
}

describe('el cierre perezoso (criterios 35, 36 y 38)', () => {
  let ctx: AppInventario;
  let mundo: Mundo;
  let worker: WorkerEnvios;
  const A = (): MundoEmpresa => mundo.A;
  const c = () => A().carta;

  beforeAll(async () => {
    // Fechas lejanas: otros archivos comparten la base y su stock queda fuera del barrido (que solo mira la empresa dada).
    ctx = await arrancarInventario({
      puerto: 'real',
      poolMax: 6,
      inicio: '2026-04-10T10:00:00-05:00',
    });
    mundo = await crearMundo(ctx);
    await stockInicial(A());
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
  });

  it('a las 05:10 del día siguiente toda lectura muestra el cierre aplicado, sin escribir nada', async () => {
    await irA(ctx, A(), '2026-04-11T05:10:00-05:00');
    const antes = await huella(admin, A().empresaId);
    const porciones = await llamar(ctx, A().t.cocina, {
      metodo: 'get',
      ruta: '/inventario/porciones',
    });
    exigirEstado(porciones, 200, 'GET /inventario/porciones');
    const por = (id: string): Libre =>
      (porciones.body.productos as Libre[]).find((p) => p.productoId === id)!;
    expect(porciones.body.diaOperativo).toBe('2026-04-11');
    expect(por(c().sopaDeCasa)).toMatchObject({ disponible: 0, cargadasHoy: 0, vendidasHoy: 0 });
    expect(por(c().ajiDeGallina)).toMatchObject({
      disponible: 8,
      destinoSobrantes: 'DIA_SIGUIENTE',
    });
    expect(await disponibles(A(), [c().sopaDeCasa, c().ajiDeGallina, c().gaseosa])).toEqual({
      [c().sopaDeCasa]: 0,
      [c().ajiDeGallina]: 8,
      [c().gaseosa]: 12,
    });
    // El kardex lo muestra como el movimiento que será, arriba de todo; el stock guardado no cambia.
    const kardex = await llamar(ctx, A().t.supervisor, {
      metodo: 'get',
      ruta: `/inventario/productos/${c().sopaDeCasa}/kardex`,
    });
    exigirEstado(kardex, 200, 'kardex con cierre pendiente');
    expect(kardex.body.saldo).toBe(0);
    expect(kardex.body.movimientos[0]).toEqual({
      numero: null,
      pendiente: true,
      fecha: new Date('2026-04-11T05:00:00-05:00').toISOString(),
      diaOperativo: '2026-04-10',
      tipo: 'MERMA',
      origen: { tipo: 'CIERRE_DIA', id: null },
      cantidad: -15,
      saldo: 0,
      costoUnitario: null,
      costoTotal: null,
      costoPromedio: null,
      motivo: 'Sobrantes del día 2026-04-10',
      autor: { tipo: 'SISTEMA' },
    });
    expect(kardex.body.movimientos[1]).toMatchObject({
      numero: 1,
      pendiente: false,
      tipo: 'CARGA',
    });
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect(await saldoDe(admin, A().S1, c().sopaDeCasa)).toBe(15);
  });

  it('la siguiente escritura registra primero el cierre a nombre del sistema y después su propio movimiento', async () => {
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().sopaDeCasa, cantidad: 5 }]);
    const filas = await kardexDe(admin, A().S1, c().sopaDeCasa);
    expect(filas.map((f) => [f.tipo, f.origen, f.cantidad, f.saldo])).toEqual([
      ['CARGA', 'CARGA', 15, 15],
      ['MERMA', 'CIERRE_DIA', -15, 0],
      ['CARGA', 'CARGA', 5, 5],
    ]);
    expect(filas[1]).toMatchObject({
      dia_operativo: '2026-04-10',
      dia_cerrado: '2026-04-10',
      motivo: 'Sobrantes del día 2026-04-10',
      creado_por_usuario_id: null,
      creado_por_sistema: SISTEMA_CIERRE,
    });
    expect(filas[1]!.fecha.toISOString()).toBe(new Date('2026-04-11T05:00:00-05:00').toISOString());
    expect(filas[2]).toMatchObject({ creado_por_usuario_id: A().personas.cocina.id });
    expect(await agotadoDe(admin, A().S1, c().sopaDeCasa)).toBeNull();
    const porciones = await llamar(ctx, A().t.cocina, {
      metodo: 'get',
      ruta: '/inventario/porciones',
    });
    const sopa = (porciones.body.productos as Libre[]).find(
      (p) => p.productoId === c().sopaDeCasa,
    )!;
    expect(sopa).toMatchObject({ disponible: 5, cargadasHoy: 5, vendidasHoy: 0, agotado: false });
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('un rechazo revierte también el cierre que iba a registrar: lo registra la siguiente operación o el barrido', async () => {
    const antes = await cierresDe(A().empresaId);
    esperarError(
      await mermarCrudo(ctx, A().t.supervisor, [{ productoId: c().chichaMorada, cantidad: 1 }]),
      422,
      'STOCK_INSUFICIENTE',
    );
    expect(await cierresDe(A().empresaId)).toBe(antes);
    expect(await saldoDe(admin, A().S1, c().chichaMorada)).toBe(10);
    expect(await agotadoDe(admin, A().S1, c().chichaMorada)).toBeNull();
  });

  it('el barrido registra los cierres pendientes con su agotado, pasa el saldo de DIA_SIGUIENTE, no toca las unidades y no se repite', async () => {
    await asentar();
    ctx.publicador.limpiar();
    // Pendientes con merma: Hamburguesa 10, Chicha 10, Menú 20 y Refresco 20 (la Sopa ya se cerró).
    expect(await worker.cierrePorciones.barrer()).toEqual({ empresas: 1, cierres: 4 });
    await asentar();
    for (const [id, cantidad] of [
      [c().hamburguesa, 10],
      [c().chichaMorada, 10],
      [c().menu, 20],
      [c().refresco, 20],
    ] as const) {
      const cierre = (await kardexDe(admin, A().S1, id)).find((f) => f.origen === 'CIERRE_DIA')!;
      expect(cierre, id).toMatchObject({
        tipo: 'MERMA',
        cantidad: -cantidad,
        saldo: 0,
        creado_por_sistema: SISTEMA_CIERRE,
      });
      expect(await agotadoDe(admin, A().S1, id), id).toEqual({
        hasta: 'REACTIVAR',
        origen: 'SIN_STOCK',
      });
    }
    expect(
      ctx.publicador.eventos().filter((ev) => ev.nombre === 'carta.disponibilidad'),
    ).toHaveLength(4);
    // El Ají de gallina pasa al día nuevo sin movimiento y sigue vendible; las unidades no se cierran.
    expect(await filaDeStock(admin, A().S1, c().ajiDeGallina)).toMatchObject({
      saldo: 8,
      dia_saldo: '2026-04-11',
    });
    expect(await agotadoDe(admin, A().S1, c().ajiDeGallina)).toBeNull();
    expect((await kardexDe(admin, A().S1, c().ajiDeGallina)).map((f) => f.tipo)).toEqual(['CARGA']);
    expect(await filaDeStock(admin, A().S1, c().gaseosa)).toMatchObject({
      saldo: 12,
      dia_saldo: null,
    });
    // Un segundo barrido no repite nada.
    expect(await worker.cierrePorciones.barrer()).toEqual({ empresas: 1, cierres: 0 });
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('con varios días sin movimientos hay una sola MERMA, la del día del saldo (criterio 38)', async () => {
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().menu, cantidad: 6 }]);
    expect(await agotadoDe(admin, A().S1, c().menu)).toBeNull();
    await irA(ctx, A(), '2026-04-14T09:00:00-05:00');
    expect(await worker.cierrePorciones.barrer()).toEqual({ empresas: 1, cierres: 2 });
    const cierres = (await kardexDe(admin, A().S1, c().menu)).filter(
      (f) => f.origen === 'CIERRE_DIA',
    );
    expect(cierres.map((f) => [f.dia_cerrado, f.cantidad, f.motivo])).toEqual([
      ['2026-04-10', -20, 'Sobrantes del día 2026-04-10'],
      ['2026-04-11', -6, 'Sobrantes del día 2026-04-11'],
    ]);
    expect(cierres[1]!.fecha.toISOString()).toBe(
      new Date('2026-04-12T05:00:00-05:00').toISOString(),
    );
  });

  it('si el reloj de la API retrocede no se cierra nada (criterio 38)', async () => {
    const antes = await cierresDe(A().empresaId);
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().menu, cantidad: 3 }]);
    await irA(ctx, A(), '2026-04-12T09:00:00-05:00');
    expect(await worker.cierrePorciones.barrer()).toEqual({ empresas: 1, cierres: 0 });
    expect(await cierresDe(A().empresaId)).toBe(antes);
    expect(await saldoDe(admin, A().S1, c().menu)).toBe(3);
  });
});

describe('el barrido con varias empresas (criterios 37 y 62)', () => {
  let ctx: AppInventario;
  let mundo: Mundo;
  let worker: WorkerEnvios;
  const A = (): MundoEmpresa => mundo.A;
  const B = (): MundoEmpresa => mundo.B!;

  beforeAll(async () => {
    ctx = await arrancarInventario({
      puerto: 'real',
      poolMax: 6,
      inicio: '2026-05-10T10:00:00-05:00',
    });
    mundo = await crearMundo(ctx, { conB: true });
    await stockInicial(A());
    await stockInicial(B());
    worker = await crearWorker({
      reloj: ctx.reloj,
      publicadorEventos: ctx.publicador,
      inventario: 'real',
    });
    vi.spyOn(worker.contexto.get(EmpresasConsulta), 'ids').mockResolvedValue([
      A().empresaId,
      B().empresaId,
    ]);
    ctx.reloj.fijar('2026-05-11T05:10:00-05:00');
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await worker?.cerrar();
    await ctx?.cerrar();
  });

  it('una fila que otra transacción tiene bloqueada se salta (SKIP LOCKED) y la registra la siguiente vuelta', async () => {
    const bloqueador = await abrirCliente('admin');
    try {
      await bloqueador.query('BEGIN');
      await bloqueador.query(
        `SELECT 1 FROM stock_sucursal WHERE sucursal_id = $1 AND producto_id = $2 FOR UPDATE`,
        [A().S1, A().carta.hamburguesa],
      );
      const vuelta = await worker.cierrePorciones.barrer();
      // Las dos empresas tienen 5 porciones con merma; la Hamburguesa de A estaba bloqueada.
      expect(vuelta).toEqual({ empresas: 2, cierres: 9 });
      expect(await saldoDe(admin, A().S1, A().carta.hamburguesa)).toBe(10);
      await bloqueador.query('COMMIT');
    } finally {
      await bloqueador.end();
    }
    expect(await worker.cierrePorciones.barrer()).toEqual({ empresas: 2, cierres: 1 });
    expect(await cierresDe(A().empresaId)).toBe(5);
    expect(await cierresDe(B().empresaId)).toBe(5);
  });

  it('una empresa que falla no detiene a las demás', async () => {
    // Un día más: queda lo que se cargue ahora.
    ctx.reloj.fijar('2026-05-11T09:00:00-05:00');
    await A().refrescarSesiones();
    await B().refrescarSesiones();
    await cargarOk(ctx, A().t.cocina, [{ productoId: A().carta.sopaDeCasa, cantidad: 3 }]);
    await cargarOk(ctx, B().t.cocina, [{ productoId: B().carta.sopaDeCasa, cantidad: 4 }]);
    ctx.reloj.fijar('2026-05-12T06:00:00-05:00');
    const sucursales = worker.contexto.get(SucursalesConsultaService);
    const original = sucursales.listar.bind(sucursales);
    let llamadas = 0;
    vi.spyOn(sucursales, 'listar').mockImplementation((...args) => {
      llamadas += 1;
      if (llamadas === 1) return Promise.reject(new Error('falla simulada'));
      return original(...args);
    });
    expect(await worker.cierrePorciones.barrer()).toEqual({ empresas: 2, cierres: 1 });
    expect(await cierresDe(A().empresaId)).toBe(5);
    expect(await cierresDe(B().empresaId)).toBe(6);
    vi.restoreAllMocks();
    vi.spyOn(worker.contexto.get(EmpresasConsulta), 'ids').mockResolvedValue([
      A().empresaId,
      B().empresaId,
    ]);
    expect(await worker.cierrePorciones.barrer()).toEqual({ empresas: 2, cierres: 1 });
    expect(await cierresDe(A().empresaId)).toBe(6);
  });
});
