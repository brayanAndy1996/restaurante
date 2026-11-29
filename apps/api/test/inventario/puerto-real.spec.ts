// Historia 007, grupo C2 (criterios 9 a 29): pruebas del desarrollador (no protegidas) del puerto real.
// Las protegidas de `inventario-critica/` cargan el stock inicial por las rutas de cargas y ajustes (grupo C3); aquí el
// stock se siembra con `MovimientosDeStock` (el mismo componente que usarán las cargas) para probar el puerto sin
// depender de C3: el descuento de E1, el rechazo todo o nada con su cuerpo, las anulaciones "vuelve" y "merma", el
// cierre pendiente a nombre del sistema dentro de la transacción de otra persona, el agotado y la reactivación
// automáticos, la ausencia del módulo y el evento `inventario.stock`.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ContextoEmpresa } from '../../src/nucleo/contexto-empresa';
import { MovimientosDeStock } from '../../src/modulos/inventario/movimientos';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  anularItemOk,
  arrancarInventario,
  cambiarPlan,
  conEventos,
  crearMundo,
  disponibles,
  enviarCrudo,
  enviarOk,
  esperarError,
  fallasDelKardex,
  huella,
  kardexDe,
  lineas,
  lineasE1,
  lineasE2,
  saldoDe,
  TODOS_LOS_MODULOS,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from '../inventario-critica/fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

/** Siembra saldos como una carga de Cocina, con el mismo componente que usa el puerto (sin pasar por C3). */
async function sembrar(
  m: MundoEmpresa,
  saldos: { productoId: string; cantidad: number; tipo: 'PORCIONES' | 'UNIDADES' }[],
): Promise<void> {
  const contexto = ctx.app.get(ContextoEmpresa, { strict: false });
  const movimientos = ctx.app.get(MovimientosDeStock, { strict: false });
  await contexto.ejecutar(
    m.empresaId,
    async () => {
      const dia = await movimientos.diaDe(m.S1);
      const lote = await movimientos.abrir(
        m.S1,
        saldos.map((s) => ({ productoId: s.productoId, tipoControlStock: s.tipo })),
        dia,
      );
      const origenId = randomUUID();
      const nuevos = saldos.flatMap((s) => {
        const actual = lote.productos.get(s.productoId)?.vigente ?? 0;
        const delta = s.cantidad - actual;
        return delta === 0
          ? []
          : [
              {
                productoId: s.productoId,
                tipo: delta > 0 ? ('CARGA' as const) : ('MERMA' as const),
                cantidad: delta,
                origen: delta > 0 ? ('CARGA' as const) : ('MERMA' as const),
                origenId,
                motivo: delta > 0 ? null : 'Siembra',
              },
            ];
      });
      await movimientos.registrar(lote, nuevos);
    },
    { actor: { usuarioId: m.personas.cocina.id } },
  );
}

const inicial = (m: MundoEmpresa) => [
  { productoId: m.carta.hamburguesa, cantidad: 10, tipo: 'PORCIONES' as const },
  { productoId: m.carta.menu, cantidad: 20, tipo: 'PORCIONES' as const },
  { productoId: m.carta.refresco, cantidad: 20, tipo: 'PORCIONES' as const },
  { productoId: m.carta.sopaDeCasa, cantidad: 15, tipo: 'PORCIONES' as const },
  { productoId: m.carta.ajiDeGallina, cantidad: 8, tipo: 'PORCIONES' as const },
  { productoId: m.carta.incaKola500, cantidad: 24, tipo: 'UNIDADES' as const },
  { productoId: m.carta.cervezaPilsen, cantidad: 24, tipo: 'UNIDADES' as const },
  { productoId: m.carta.huevoFrito, cantidad: 30, tipo: 'UNIDADES' as const },
  { productoId: m.carta.gaseosa, cantidad: 12, tipo: 'UNIDADES' as const },
];

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real' });
  mundo = await crearMundo(ctx);
  await sembrar(A(), inicial(A()));
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

describe('el puerto real descuenta y devuelve (criterios 11, 24, 25 y 22)', () => {
  it('E1 descuenta cuatro productos con su autor y publica un solo inventario.stock', async () => {
    const { resultado: e1, eventos } = await conEventos(ctx, () => enviarOk(A(), lineasE1(A())));
    expect(
      await disponibles(A(), [c().hamburguesa, c().cervezaPilsen, c().huevoFrito, c().gaseosa]),
    ).toEqual({
      [c().hamburguesa]: 7,
      [c().cervezaPilsen]: 21,
      [c().huevoFrito]: 29,
      [c().gaseosa]: 10,
    });
    const venta = (await kardexDe(admin, A().S1, c().hamburguesa)).at(-1)!;
    expect(venta).toMatchObject({
      tipo: 'VENTA',
      cantidad: -3,
      saldo: 7,
      origen: 'ENVIO',
      origen_id: e1.envioId,
      creado_por_usuario_id: A().personas.mozo.id,
    });
    const stock = eventos.filter((ev) => ev.nombre === 'inventario.stock');
    expect(stock).toHaveLength(1);
    expect(stock[0]!.datos.productoIds).toEqual(
      [c().hamburguesa, c().cervezaPilsen, c().huevoFrito, c().gaseosa].sort(),
    );
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('anular con "vuelve" devuelve las partes y con "merma" deja el par DEVOLUCION y MERMA', async () => {
    const e = await enviarOk(A(), lineasE1(A()));
    const combo = e.items.find((i) => i.productoId === c().combo)!;
    const antes = await saldoDe(admin, A().S1, c().hamburguesa);
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, combo.id, 2, 'VUELVE');
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(antes + 2);
    const id = randomUUID();
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, combo.id, 1, 'MERMA', id);
    const filas = (await kardexDe(admin, A().S1, c().hamburguesa)).filter(
      (f) => f.origen_id === id,
    );
    expect(filas.map((f) => [f.tipo, f.cantidad])).toEqual([
      ['DEVOLUCION', 1],
      ['MERMA', -1],
    ]);
    expect(filas[1]!.motivo).toBe('Anulación');
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(antes + 2);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});

describe('el rechazo es todo o nada (criterios 12 y 14)', () => {
  it('con la Hamburguesa en 1, el combo responde 422 con el cuerpo de faltantes y nada cambia', async () => {
    await sembrar(A(), [{ productoId: c().hamburguesa, cantidad: 1, tipo: 'PORCIONES' }]);
    const antes = await huella(admin, A().empresaId);
    const res = await enviarCrudo(A(), lineasE1(A()));
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body.mensaje).toBe('No alcanza: Hamburguesa clásica (quedan 1)');
    expect(res.body.faltantes).toEqual([
      { productoId: c().hamburguesa, nombre: 'Hamburguesa clásica', disponible: 1, pedido: 3 },
    ]);
    // La orden nueva se abrió antes del envío: solo ella cambia.
    const despues = await huella(admin, A().empresaId);
    expect({ ...despues, orden: antes.orden, auditoria: antes.auditoria }).toEqual(antes);
  });
});

describe('agotado y reactivación automáticos (criterios 15 y 17)', () => {
  it('una porción que llega a 0 queda agotada por el sistema y una devolución la reactiva', async () => {
    await sembrar(A(), [{ productoId: c().hamburguesa, cantidad: 3, tipo: 'PORCIONES' }]);
    const e = await enviarOk(A(), [lineas(A()).combo(['Inca Kola', 'Papas'], 3)]);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(0);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 1, 'VUELVE');
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(1);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toBeNull();
  });
});

describe('sin el módulo INVENTARIO (criterio 10)', () => {
  it('no descuenta ni muestra cantidades y al volver rige con los saldos que había', async () => {
    const antes = await saldoDe(admin, A().S1, c().gaseosa);
    await cambiarPlan(
      mundo,
      'A',
      A().S1,
      TODOS_LOS_MODULOS.filter((x) => x !== 'INVENTARIO'),
    );
    await enviarOk(A(), [lineas(A()).gaseosa(2)]);
    expect(await disponibles(A(), [c().gaseosa])).toEqual({});
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(antes);
    await cambiarPlan(mundo, 'A', A().S1, TODOS_LOS_MODULOS);
    expect(await disponibles(A(), [c().gaseosa])).toEqual({ [c().gaseosa]: antes });
  });
});

describe('el cierre pendiente es del sistema, aunque lo registre otra persona (criterios 28 y 57)', () => {
  it('Sopa de casa con destino MERMA: anular a las 05:10 del día siguiente deja el cierre del sistema y la devolución del Supervisor', async () => {
    await sembrar(A(), [{ productoId: c().sopaDeCasa, cantidad: 15, tipo: 'PORCIONES' }]);
    ctx.reloj.fijar('2026-11-03T23:00:00-05:00');
    await A().refrescarSesiones();
    const e2 = await enviarOk(A(), lineasE2(A()));
    ctx.reloj.fijar('2026-11-04T05:10:00-05:00');
    await A().refrescarSesiones();
    const menu = e2.items.find((i) => i.productoId === c().menu)!;
    const antes = (await kardexDe(admin, A().S1, c().sopaDeCasa)).length;
    await anularItemOk(ctx, A().t.supervisor, e2.ordenId, menu.id, 1, 'VUELVE');
    const nuevos = (await kardexDe(admin, A().S1, c().sopaDeCasa)).slice(antes);
    expect(nuevos.map((f) => [f.tipo, f.origen, f.saldo])).toEqual([
      ['MERMA', 'CIERRE_DIA', 0],
      ['DEVOLUCION', 'ANULACION', 1],
    ]);
    expect(nuevos[0]).toMatchObject({
      creado_por_usuario_id: null,
      creado_por_equipo_id: null,
      creado_por_sistema: 'sistema:cierre-porciones',
      motivo: 'Sobrantes del día 2026-11-03',
      dia_cerrado: '2026-11-03',
    });
    expect(nuevos[0]!.fecha.toISOString()).toBe(
      new Date('2026-11-04T05:00:00-05:00').toISOString(),
    );
    expect(nuevos[1]!.creado_por_usuario_id).toBe(A().personas.supervisor.id);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
