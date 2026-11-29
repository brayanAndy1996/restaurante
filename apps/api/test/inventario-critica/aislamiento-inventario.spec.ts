// spec: 007-inventario (pruebas protegidas)
//
// P3 (parte 3) · Aislamiento entre empresas de la entrega 7a por HTTP y por procesos (ruta crítica), criterios 61 y 62:
// - 61: en toda ruta de esta entrega, un id de B en la ruta responde 404 y en el cuerpo 422 `REFERENCIA_INVALIDA`, con el
//   mismo cuerpo que un id inexistente y sin cambios en B; los ids de cliente de las operaciones son únicos por empresa
//   (el mismo id usado en B crea su propia operación); un envío de A nunca descuenta stock de B aunque los productos se
//   llamen igual;
// - 62: con un pool de 2 conexiones, 100 envíos concurrentes alternando A y B (cada una con su Hamburguesa en 50) dejan
//   cada stock con sus 50 movimientos consecutivos y cada evento `inventario.stock` y `carta.disponibilidad` solo en su
//   empresa; el barrido del cierre con dos empresas registra cada cierre con el contexto de su empresa.
// Hoy falla: las tablas no existen y las rutas de inventario responden 500 ("No implementado").
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearWorker, type WorkerEnvios } from '../../src/crear-worker';
import { EmpresasConsulta } from '../../src/modulos/plataforma';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  ajustarCrudo,
  arrancarInventario,
  asentar,
  cargarCrudo,
  conEventos,
  crearMundo,
  disponibles,
  enviarCrudo,
  enviarOk,
  esperarError,
  exigirEstado,
  fallasDelKardex,
  fijarSaldos,
  huella,
  kardexDe,
  kardexDesde,
  lineas,
  lineasE1,
  lineasE2,
  llamar,
  mermarCrudo,
  ordenNueva,
  saldoDe,
  SISTEMA_CIERRE,
  stockInicial,
  ultimoNumero,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
  type Res,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const B = (): MundoEmpresa => mundo.B!;

/** Los ids de los productos de una empresa (la carta de ejemplo). */
const productosDe = (m: MundoEmpresa): string[] => {
  const c = m.carta;
  return [
    c.lomo,
    c.combo,
    c.menu,
    c.gaseosa,
    c.hamburguesa,
    c.refresco,
    c.huevoFrito,
    c.platanoFrito,
    c.chichaMorada,
    c.incaKola500,
    c.cervezaPilsen,
    c.papasFritas,
    c.sopaDeCasa,
    c.ajiDeGallina,
  ];
};

/** El cuerpo de la respuesta con los ids dados reemplazados, para comparar "el mismo cuerpo" con un id inexistente. */
const cuerpoSinIds = (res: Res, ids: string[]): string => {
  let texto = JSON.stringify(res.body);
  for (const id of ids) texto = texto.split(id).join('<id>');
  return texto;
};

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 2 });
  mundo = await crearMundo(ctx, { conB: true });
  await stockInicial(A());
  await stockInicial(B());
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

// ===================================================================================================
// Criterio 61 · por HTTP
// ===================================================================================================

describe('criterio 61 · ids de B en las rutas de inventario de A', () => {
  it('GET y PATCH /sucursales/:sucursalId/inventario con una sucursal de B responden 404, igual que con un id inexistente, y no cambian a B', async () => {
    const inexistente = randomUUID();
    const antesB = await huella(admin, B().empresaId);
    const leerB = await llamar(ctx, A().t.admin, {
      metodo: 'get',
      ruta: `/sucursales/${B().S1}/inventario`,
    });
    const leerNada = await llamar(ctx, A().t.admin, {
      metodo: 'get',
      ruta: `/sucursales/${inexistente}/inventario`,
    });
    expect(leerB.status).toBe(404);
    expect(leerNada.status).toBe(404);
    expect(cuerpoSinIds(leerB, [B().S1])).toBe(cuerpoSinIds(leerNada, [inexistente]));

    const cambiarB = await llamar(ctx, A().t.admin, {
      metodo: 'patch',
      ruta: `/sucursales/${B().S1}/inventario`,
      cuerpo: { bloquearUnidadesSinStock: true },
    });
    const cambiarNada = await llamar(ctx, A().t.admin, {
      metodo: 'patch',
      ruta: `/sucursales/${inexistente}/inventario`,
      cuerpo: { bloquearUnidadesSinStock: true },
    });
    expect(cambiarB.status).toBe(404);
    expect(cambiarNada.status).toBe(404);
    expect(cuerpoSinIds(cambiarB, [B().S1])).toBe(cuerpoSinIds(cambiarNada, [inexistente]));
    expect(await huella(admin, B().empresaId)).toEqual(antesB);
    // B sigue con su regla por defecto.
    const reglaB = await llamar(ctx, B().t.admin, {
      metodo: 'get',
      ruta: `/sucursales/${B().S1}/inventario`,
    });
    exigirEstado(reglaB, 200, 'la regla de B');
    expect(reglaB.body).toEqual({ sucursalId: B().S1, bloquearUnidadesSinStock: false });
  });

  it('el kardex de un producto de B responde 404 con el mismo cuerpo que un producto inexistente', async () => {
    const inexistente = randomUUID();
    const deB = await llamar(ctx, A().t.supervisor, {
      metodo: 'get',
      ruta: `/inventario/productos/${B().carta.hamburguesa}/kardex`,
    });
    const nada = await llamar(ctx, A().t.supervisor, {
      metodo: 'get',
      ruta: `/inventario/productos/${inexistente}/kardex`,
    });
    expect(deB.status, deB.text).toBe(404);
    expect(nada.status, nada.text).toBe(404);
    expect(cuerpoSinIds(deB, [B().carta.hamburguesa])).toBe(cuerpoSinIds(nada, [inexistente]));
  });

  const OPERACIONES = [
    {
      nombre: 'carga',
      enviar: (m: MundoEmpresa, token: string, productoId: string, lineasExtra: object[] = []) =>
        cargarCrudo(m.ctx, token, [
          ...(lineasExtra as { productoId: string; cantidad: number }[]),
          { productoId, cantidad: 3 },
        ]),
      token: (m: MundoEmpresa) => m.t.cocina,
      valida: (m: MundoEmpresa) => [{ productoId: m.carta.hamburguesa, cantidad: 3 }],
    },
    {
      nombre: 'ajuste',
      enviar: (m: MundoEmpresa, token: string, productoId: string, lineasExtra: object[] = []) =>
        ajustarCrudo(m.ctx, token, [
          ...(lineasExtra as { productoId: string; cantidadContada: number }[]),
          { productoId, cantidadContada: 5 },
        ]),
      token: (m: MundoEmpresa) => m.t.supervisor,
      valida: (m: MundoEmpresa) => [{ productoId: m.carta.hamburguesa, cantidadContada: 5 }],
    },
    {
      nombre: 'merma',
      enviar: (m: MundoEmpresa, token: string, productoId: string, lineasExtra: object[] = []) =>
        mermarCrudo(m.ctx, token, [
          ...(lineasExtra as { productoId: string; cantidad: number }[]),
          { productoId, cantidad: 1 },
        ]),
      token: (m: MundoEmpresa) => m.t.supervisor,
      valida: (m: MundoEmpresa) => [{ productoId: m.carta.hamburguesa, cantidad: 1 }],
    },
  ];

  it.each(OPERACIONES)(
    '$nombre con un producto de B: 422 REFERENCIA_INVALIDA en lineas.0.productoId, el mismo cuerpo que un inexistente, y no cambia a B',
    async (operacion) => {
      const inexistente = randomUUID();
      const antesB = await huella(admin, B().empresaId);
      const antesA = await huella(admin, A().empresaId);
      const deB = await operacion.enviar(A(), operacion.token(A()), B().carta.hamburguesa);
      const nada = await operacion.enviar(A(), operacion.token(A()), inexistente);
      esperarError(deB, 422, 'REFERENCIA_INVALIDA');
      esperarError(nada, 422, 'REFERENCIA_INVALIDA');
      expect(deB.body.campos).toEqual([
        { campo: 'lineas.0.productoId', mensaje: expect.any(String) },
      ]);
      expect(cuerpoSinIds(deB, [B().carta.hamburguesa])).toBe(cuerpoSinIds(nada, [inexistente]));
      expect(await huella(admin, B().empresaId)).toEqual(antesB);
      expect(await huella(admin, A().empresaId)).toEqual(antesA);
    },
  );

  it.each(OPERACIONES)(
    '$nombre con una línea válida de A y otra de B: 422 en la línea de B y no se guarda ni la válida (todo o nada)',
    async (operacion) => {
      const antesB = await huella(admin, B().empresaId);
      const antesA = await huella(admin, A().empresaId);
      const res = await operacion.enviar(
        A(),
        operacion.token(A()),
        B().carta.hamburguesa,
        operacion.valida(A()),
      );
      esperarError(res, 422, 'REFERENCIA_INVALIDA');
      expect(res.body.campos).toEqual([
        { campo: 'lineas.1.productoId', mensaje: expect.any(String) },
      ]);
      expect(await huella(admin, B().empresaId)).toEqual(antesB);
      expect(await huella(admin, A().empresaId)).toEqual(antesA);
    },
  );

  it('GET /salon/stock con productos de B (y de A) solo devuelve los de A, y al revés', async () => {
    const deA = [A().carta.hamburguesa, A().carta.gaseosa];
    const deB = [B().carta.hamburguesa, B().carta.gaseosa];
    expect(await disponibles(A(), [...deB, ...deA])).toEqual({
      [A().carta.hamburguesa]: 10,
      [A().carta.gaseosa]: 12,
    });
    expect(await disponibles(B(), [...deB, ...deA], B().t.mozo)).toEqual({
      [B().carta.hamburguesa]: 10,
      [B().carta.gaseosa]: 12,
    });
    expect(await disponibles(A(), deB)).toEqual({});
  });

  it('GET /inventario/stock y /inventario/porciones de A solo listan productos de A, aunque B tenga los mismos nombres', async () => {
    const stock = await llamar(ctx, A().t.supervisor, { metodo: 'get', ruta: '/inventario/stock' });
    exigirEstado(stock, 200, 'GET /inventario/stock');
    const idsStock = (stock.body.productos as { productoId: string }[]).map((p) => p.productoId);
    expect(idsStock.length).toBeGreaterThan(0);
    for (const id of idsStock) expect(productosDe(A()), id).toContain(id);
    const porciones = await llamar(ctx, A().t.cocina, {
      metodo: 'get',
      ruta: '/inventario/porciones',
    });
    exigirEstado(porciones, 200, 'GET /inventario/porciones');
    const idsPorciones = (porciones.body.productos as { productoId: string }[]).map(
      (p) => p.productoId,
    );
    expect(idsPorciones.length).toBeGreaterThan(0);
    for (const id of idsPorciones) expect(productosDe(A()), id).toContain(id);
    const reglas = await llamar(ctx, A().t.mozo, { metodo: 'get', ruta: '/inventario/reglas' });
    expect(reglas.body.sucursalId).toBe(A().S1);
  });
});

describe('criterio 61 · ids de cliente repetidos entre empresas', () => {
  it('el mismo id (y la misma Idempotency-Key) de carga, ajuste y merma usados en A y en B crean cada uno su propia operación', async () => {
    const claves = { carga: randomUUID(), ajuste: randomUUID(), merma: randomUUID() };
    const ids = { carga: randomUUID(), ajuste: randomUUID(), merma: randomUUID() };
    for (const empresa of [A(), B()]) {
      const c = empresa.carta;
      const carga = await cargarCrudo(
        empresa.ctx,
        empresa.t.cocina,
        [{ productoId: c.chichaMorada, cantidad: 2 }],
        {
          id: ids.carga,
          clave: claves.carga,
        },
      );
      exigirEstado(carga, 201, 'carga con el mismo id en las dos empresas');
      const ajuste = await ajustarCrudo(
        empresa.ctx,
        empresa.t.supervisor,
        [{ productoId: c.incaKola500, cantidadContada: 20 }],
        'Conteo',
        { id: ids.ajuste, clave: claves.ajuste },
      );
      exigirEstado(ajuste, 201, 'ajuste con el mismo id en las dos empresas');
      const merma = await mermarCrudo(
        empresa.ctx,
        empresa.t.supervisor,
        [{ productoId: c.cervezaPilsen, cantidad: 1 }],
        'Vencido',
        { id: ids.merma, clave: claves.merma },
      );
      exigirEstado(merma, 201, 'merma con el mismo id en las dos empresas');
    }
    const filas = await admin.query<{ id: string; n: string }>(
      `SELECT id::text, count(DISTINCT empresa_id)::text AS n FROM operacion_stock
        WHERE id = ANY($1::uuid[]) GROUP BY id ORDER BY id`,
      [Object.values(ids)],
    );
    expect(filas.rows.map((f) => f.n)).toEqual(['2', '2', '2']);
  });

  it('el mismo id de envío usado en A y en B crea su propio envío y sus propios movimientos en cada una', async () => {
    const envioId = randomUUID();
    const ea = await enviarOk(A(), lineasE1(A()), { id: envioId });
    const eb = await enviarOk(B(), lineasE1(B()), { id: envioId });
    expect(ea.envioId).toBe(eb.envioId);
    const porEmpresa = await admin.query<{ empresa_id: string; n: string }>(
      `SELECT empresa_id, count(*)::text AS n FROM movimiento_kardex
        WHERE origen = 'ENVIO' AND origen_id = $1 GROUP BY empresa_id ORDER BY empresa_id`,
      [envioId],
    );
    expect(porEmpresa.rows).toHaveLength(2);
    expect(porEmpresa.rows.map((r) => r.n)).toEqual(['4', '4']);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
    expect(await fallasDelKardex(admin, B().empresaId)).toEqual([]);
  });
});

describe('criterio 61 · un envío de A nunca descuenta stock de B aunque los productos se llamen igual', () => {
  it('A vende E1 y E2: el stock, el kardex y las auditorías de B no cambian; y B vende sin tocar a A', async () => {
    const antesB = await huella(admin, B().empresaId);
    const saldosB = await Promise.all(productosDe(B()).map((p) => saldoDe(admin, B().S1, p)));
    const { eventos } = await conEventos(ctx, async () => {
      await enviarOk(A(), lineasE1(A()));
      await enviarOk(A(), lineasE2(A()));
    });
    expect(await huella(admin, B().empresaId)).toEqual(antesB);
    expect(await Promise.all(productosDe(B()).map((p) => saldoDe(admin, B().S1, p)))).toEqual(
      saldosB,
    );
    // Los eventos de A solo llevan datos de A.
    for (const evento of eventos) {
      expect(evento.empresaId, evento.nombre).toBe(A().empresaId);
    }

    const antesA = await huella(admin, A().empresaId);
    await enviarOk(B(), lineasE1(B()));
    const despuesA = await huella(admin, A().empresaId);
    expect(despuesA).toEqual(antesA);
  });
});

// ===================================================================================================
// Criterio 62 · concurrencia entre empresas
// ===================================================================================================

describe('criterio 62 · 100 envíos concurrentes alternando A y B con un pool de 2 conexiones', () => {
  it('cada Hamburguesa queda con sus 50 movimientos consecutivos y cada evento sale solo en su empresa', async () => {
    for (const m of [A(), B()]) {
      await fijarSaldos(m, { [m.carta.hamburguesa]: 50, [m.carta.incaKola500]: 100 });
    }
    const numeros = {
      A: await ultimoNumero(admin, A().S1, A().carta.hamburguesa),
      B: await ultimoNumero(admin, B().S1, B().carta.hamburguesa),
    };
    const ordenesA: string[] = [];
    const ordenesB: string[] = [];
    for (let i = 0; i < 50; i++) {
      ordenesA.push(await ordenNueva(A()));
      ordenesB.push(await ordenNueva(B()));
    }
    await asentar();
    ctx.publicador.limpiar();
    const peticiones: Promise<Res>[] = [];
    for (let i = 0; i < 100; i++) {
      const m = i % 2 === 0 ? A() : B();
      const ordenId = (i % 2 === 0 ? ordenesA : ordenesB)[Math.floor(i / 2)]!;
      peticiones.push(
        enviarCrudo(m, [lineas(m).combo(['Inca Kola', 'Papas'], 1)], { ordenId, token: m.t.mozo }),
      );
    }
    const respuestas = await Promise.all(peticiones);
    const resumen = respuestas.map((r) => `${r.status} ${r.body?.codigo ?? ''}`).join(', ');
    expect(respuestas.filter((r) => r.status === 201).length, resumen).toBe(100);

    for (const [clave, m] of [
      ['A', A()],
      ['B', B()],
    ] as const) {
      const c = m.carta;
      const ventas = await kardexDesde(admin, m.S1, c.hamburguesa, numeros[clave]);
      expect(ventas.map((f) => [f.numero, f.tipo, f.cantidad, f.saldo])).toEqual(
        Array.from({ length: 50 }, (_v, i) => [numeros[clave] + i + 1, 'VENTA', -1, 49 - i]),
      );
      expect(await saldoDe(admin, m.S1, c.hamburguesa)).toBe(0);
      expect(await saldoDe(admin, m.S1, c.incaKola500)).toBe(50);
      expect(await agotadoDe(admin, m.S1, c.hamburguesa)).toEqual({
        hasta: 'REACTIVAR',
        origen: 'SIN_STOCK',
      });
      expect(await fallasDelKardex(admin, m.empresaId)).toEqual([]);
    }

    // Eventos: cada uno en la sala de su empresa y con datos de su empresa.
    await asentar();
    const eventos = ctx.publicador.eventos();
    const de = (m: MundoEmpresa) => eventos.filter((ev) => ev.empresaId === m.empresaId);
    expect(de(A()).length + de(B()).length, 'ningún evento de una tercera empresa').toBe(
      eventos.length,
    );
    for (const m of [A(), B()]) {
      const propios = productosDe(m);
      const mios = de(m);
      const stock = mios.filter((ev) => ev.nombre === 'inventario.stock');
      expect(stock.length, `eventos inventario.stock de ${m.empresaId}`).toBeGreaterThan(0);
      for (const ev of stock) {
        expect(ev.sala).toEqual({ tipo: 'sucursal', sucursalId: m.S1 });
        expect(ev.datos.sucursalId).toBe(m.S1);
        for (const id of (ev.datos.productoIds as string[] | null) ?? [])
          expect(propios).toContain(id);
      }
      const disponibilidad = mios.filter((ev) => ev.nombre === 'carta.disponibilidad');
      expect(disponibilidad).toHaveLength(1);
      expect(disponibilidad[0]).toMatchObject({
        sala: { tipo: 'sucursal', sucursalId: m.S1 },
        datos: {
          sucursalId: m.S1,
          productoId: m.carta.hamburguesa,
          agotado: true,
          origen: 'SIN_STOCK',
        },
      });
    }
  });
});

describe('criterio 62 · el barrido del cierre con dos empresas', () => {
  let ctxBarrido: AppInventario;
  let m: Mundo;
  let worker: WorkerEnvios;

  beforeAll(async () => {
    // Una fecha lejana: otros archivos comparten la base y su stock (días de noviembre) queda fuera del barrido.
    ctxBarrido = await arrancarInventario({
      puerto: 'real',
      poolMax: 4,
      inicio: '2026-03-10T10:00:00-05:00',
    });
    m = await crearMundo(ctxBarrido, { conB: true });
    await stockInicial(m.A);
    await stockInicial(m.B!);
    worker = await crearWorker({
      reloj: ctxBarrido.reloj,
      publicadorEventos: ctxBarrido.publicador,
      inventario: 'real',
    });
    vi.spyOn(worker.contexto.get(EmpresasConsulta), 'ids').mockResolvedValue([
      m.A.empresaId,
      m.B!.empresaId,
    ]);
  });
  afterAll(async () => {
    await worker?.cerrar();
    await ctxBarrido?.cerrar();
  });

  it('registra los cierres de cada empresa con el actor del sistema, solo sobre su propio stock, y no repite lo ya cerrado', async () => {
    await asentar();
    ctxBarrido.publicador.limpiar();
    ctxBarrido.reloj.fijar('2026-03-11T05:10:00-05:00');
    const resultado = (await worker.cierrePorciones.barrer()) as unknown as {
      empresas: number;
      cierres: number;
    };
    expect(resultado.empresas).toBeGreaterThanOrEqual(2);
    expect(resultado.cierres).toBeGreaterThanOrEqual(10);
    await asentar();

    const mermados: [string, number][] = [
      ['hamburguesa', 10],
      ['chichaMorada', 10],
      ['menu', 20],
      ['refresco', 20],
      ['sopaDeCasa', 15],
    ];
    for (const empresa of [m.A, m.B!]) {
      const otra = empresa === m.A ? m.B! : m.A;
      const cierres = await admin.query(
        `SELECT producto_id, tipo, cantidad, saldo, origen, origen_id, motivo, dia_operativo::text AS dia_operativo,
                dia_cerrado::text AS dia_cerrado, fecha, creado_por_usuario_id, creado_por_sistema, sucursal_id
           FROM movimiento_kardex WHERE empresa_id = $1 AND origen = 'CIERRE_DIA'`,
        [empresa.empresaId],
      );
      const c = empresa.carta as unknown as Record<string, string>;
      expect(cierres.rows).toHaveLength(5);
      for (const [campo, cantidad] of mermados) {
        const fila = cierres.rows.find((f) => f.producto_id === c[campo]);
        expect(fila, campo).toBeDefined();
        expect(fila).toMatchObject({
          tipo: 'MERMA',
          cantidad: -cantidad,
          saldo: 0,
          origen_id: null,
          motivo: 'Sobrantes del día 2026-03-10',
          dia_operativo: '2026-03-10',
          dia_cerrado: '2026-03-10',
          creado_por_usuario_id: null,
          creado_por_sistema: SISTEMA_CIERRE,
          sucursal_id: empresa.S1,
        });
        expect(fila.fecha.toISOString()).toBe(new Date('2026-03-11T05:00:00-05:00').toISOString());
        expect(await agotadoDe(admin, empresa.S1, c[campo]!), campo).toEqual({
          hasta: 'REACTIVAR',
          origen: 'SIN_STOCK',
        });
      }
      // Con el contexto de una empresa no se ve ni se escribe el stock de la otra.
      const ajenos = await admin.query(
        `SELECT count(*)::int AS n FROM movimiento_kardex WHERE empresa_id = $1 AND producto_id = ANY($2::uuid[])`,
        [empresa.empresaId, productosDe(otra)],
      );
      expect(ajenos.rows[0].n).toBe(0);
      // El Ají de gallina (DIA_SIGUIENTE) pasa al día nuevo sin movimiento y sigue vendible; las unidades no se cierran.
      expect(await saldoDe(admin, empresa.S1, empresa.carta.ajiDeGallina)).toBe(8);
      expect(await agotadoDe(admin, empresa.S1, empresa.carta.ajiDeGallina)).toBeNull();
      expect(
        cierres.rows.some((f) =>
          [empresa.carta.ajiDeGallina, empresa.carta.gaseosa, empresa.carta.incaKola500].includes(
            f.producto_id,
          ),
        ),
      ).toBe(false);
      expect(await fallasDelKardex(admin, empresa.empresaId)).toEqual([]);
    }

    // Los eventos de cada cierre salen solo en su empresa.
    const disponibilidad = ctxBarrido.publicador
      .eventos()
      .filter((ev) => ev.nombre === 'carta.disponibilidad');
    for (const empresa of [m.A, m.B!]) {
      const propios = productosDe(empresa);
      const suyos = disponibilidad.filter((ev) => ev.empresaId === empresa.empresaId);
      expect(suyos).toHaveLength(5);
      for (const ev of suyos) {
        expect(propios).toContain(ev.datos.productoId);
        expect(ev.datos).toMatchObject({
          sucursalId: empresa.S1,
          agotado: true,
          origen: 'SIN_STOCK',
        });
      }
    }

    // Un segundo barrido no repite ningún cierre.
    const antes = await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE empresa_id = ANY($1::uuid[]) AND origen = 'CIERRE_DIA'`,
      [[m.A.empresaId, m.B!.empresaId]],
    );
    await worker.cierrePorciones.barrer();
    const despues = await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE empresa_id = ANY($1::uuid[]) AND origen = 'CIERRE_DIA'`,
      [[m.A.empresaId, m.B!.empresaId]],
    );
    expect(despues.rows[0].n).toBe(antes.rows[0].n);
    expect(despues.rows[0].n).toBe(10);
  });

  it('el kardex del Ají de gallina de cada empresa no tiene ningún cierre (solo la carga del día)', async () => {
    for (const empresa of [m.A, m.B!]) {
      const filas = await kardexDe(admin, empresa.S1, empresa.carta.ajiDeGallina);
      expect(filas.map((f) => f.tipo)).toEqual(['CARGA']);
    }
  });
});
