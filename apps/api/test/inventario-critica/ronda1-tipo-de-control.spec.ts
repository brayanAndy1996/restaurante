// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7a (ruta crítica P2 y P4): lo que pasa con el cierre, el agotado y la lectura del
// kardex cuando el `tipoControlStock` de un producto cambia mientras tiene stock u operaciones en vuelo. La fuente de verdad
// es "Decisiones tras la ronda 1 de ataque adversarial" de `plan.md`:
// - Fallas 1a y 1b (criterios 16 y 35): el cierre pendiente de una fila de stock se decide siempre con el tipo ACTUAL del
//   producto y no con el que guardó una parte histórica. Un producto que se vendió como PORCIONES y hoy es UNIDADES no
//   se mermea ni se agota por el cierre cuando una anulación posterior lo toca (aunque la devolución siga la parte, 27).
// - Falla 1c (criterio 35): un producto UNIDADES con saldo que pasa a PORCIONES no se mermea retroactivamente; el día del
//   saldo se fija con el primer movimiento posterior al cambio, en el día de ESE movimiento.
// - Falla 2 (criterios 16 y 17): un producto PORCIONES agotado por el sistema (`SIN_STOCK`) que deja de ser PORCIONES se
//   reactiva en la misma transacción del `PATCH` (fila `reactivar_agotado` y evento `carta.disponibilidad`); un agotado
//   `MANUAL` no se toca nunca.
// - Falla 6 (criterios 46 y 47): un producto con historia que pasa a SIN_CONTROL conserva su kardex y sigue respondiendo 200;
//   si tiene saldo distinto de 0 también aparece en `GET /inventario/stock`.
// Hoy fallan: el cierre usa el tipo de la parte, el `PATCH` deja el `SIN_STOCK` huérfano y el kardex de un SIN_CONTROL
// responde 404.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { agotar, crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  anularItemOk,
  arrancarInventario,
  auditoriaDe,
  cargarOk,
  conEventos,
  crearMundo,
  disponibles,
  enviarOk,
  exigirEstado,
  fallasDelKardex,
  fijarSaldos,
  filaDeStock,
  kardexDe,
  kardexDesde,
  llamar,
  saldoDe,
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

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

const cuadra = async () => expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

/** Mueve el reloj de la API y vuelve a abrir las sesiones (las anteriores pueden haber expirado). */
async function irA(iso: string): Promise<void> {
  ctx.reloj.fijar(iso);
  await A().refrescarSesiones();
}

/** Un producto propio de la prueba, con el tipo de control dado (destino de sobrantes `MERMA` por defecto). */
async function productoNuevo(extra: Record<string, unknown>) {
  return crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(c(), { nombre: `Cambio ${randomUUID().slice(0, 8)}`, precio: '3.00', ...extra }),
  );
}

const cambiarTipo = (productoId: string, tipo: 'UNIDADES' | 'PORCIONES' | 'SIN_CONTROL') =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${productoId}`, {
    tipoControlStock: tipo,
  });

const forma = (f: FilaKardex) => [f.tipo, f.cantidad, f.saldo, f.origen, f.dia_operativo] as const;

/** Los ids de las filas de auditoría que ya hay de una acción. */
const idsDeAuditoria = async (accion: string) =>
  new Set((await auditoriaDe(admin, A().empresaId, accion)).map((f) => String(f.id)));
/** Las filas nuevas de una acción, reconocidas por su id y no por su posición (el reloj de prueba está congelado). */
const auditoriaNueva = async (accion: string, antes: Set<string>) =>
  (await auditoriaDe(admin, A().empresaId, accion)).filter((f) => !antes.has(String(f.id)));

// ===================================================================================================
// Fallas 1a y 1b · vendido como PORCIONES, hoy UNIDADES: el cierre no lo toca
// ===================================================================================================

describe('fallas 1a y 1b · el cierre usa el tipo actual del producto, no el de la parte histórica', () => {
  it('1a · vendido como PORCIONES y cambiado a UNIDADES, una anulación con "vuelve" al día siguiente no merma nada ni cierra: el saldo queda como si nunca hubiera habido cierre', async () => {
    await irA('2026-11-03T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 5 }]);
    const e = await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 2 }]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(3);
    await cambiarTipo(p.id, 'UNIDADES');

    // Pasa la hora de corte: una unidad no se cierra, así que la lectura sigue mostrando el saldo.
    await irA('2026-11-04T05:10:00-05:00');
    expect(await disponibles(A(), [p.id])).toEqual({ [p.id]: 3 });

    const antes = await ultimoNumero(admin, A().S1, p.id);
    const id = randomUUID();
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 1, 'VUELVE', id);

    // La devolución sí ocurre (manda el tipo de la parte, criterio 27) y es lo único que se registra.
    const nuevas = await kardexDesde(admin, A().S1, p.id, antes);
    expect(nuevas.map(forma)).toEqual([['DEVOLUCION', 1, 4, 'ANULACION', '2026-11-04']]);
    const todas = await kardexDe(admin, A().S1, p.id);
    expect(todas.filter((f) => f.origen === 'CIERRE_DIA')).toEqual([]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(4);
    expect(await agotadoDe(admin, A().S1, p.id)).toBeNull();
    // Deja de ser PORCIONES: su fila ya no guarda un día de saldo y no queda ningún cierre por hacer.
    expect((await filaDeStock(admin, A().S1, p.id))?.dia_saldo).toBeNull();
    expect(await disponibles(A(), [p.id])).toEqual({ [p.id]: 4 });
    await cuadra();
  });

  it('1b · con "merma" la anulación deja DEVOLUCION y MERMA sobre el saldo de siempre y el producto, hoy UNIDADES, no queda agotado por el sistema', async () => {
    await irA('2026-11-04T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 5 }]);
    const e = await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 2 }]);
    await cambiarTipo(p.id, 'UNIDADES');

    await irA('2026-11-05T05:10:00-05:00');
    const antes = await ultimoNumero(admin, A().S1, p.id);
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 1, 'MERMA');

    const nuevas = await kardexDesde(admin, A().S1, p.id, antes);
    expect(nuevas.map(forma)).toEqual([
      ['DEVOLUCION', 1, 4, 'ANULACION', '2026-11-05'],
      ['MERMA', -1, 3, 'ANULACION', '2026-11-05'],
    ]);
    expect((await kardexDe(admin, A().S1, p.id)).filter((f) => f.origen === 'CIERRE_DIA')).toEqual(
      [],
    );
    expect(await saldoDe(admin, A().S1, p.id)).toBe(3);
    // Las unidades nunca se agotan solas (criterio 16).
    expect(await agotadoDe(admin, A().S1, p.id)).toBeNull();
    await cuadra();
  });
});

// ===================================================================================================
// Falla 1c · UNIDADES con saldo que pasa a PORCIONES: sin merma retroactiva
// ===================================================================================================

describe('falla 1c · un producto UNIDADES con saldo que pasa a PORCIONES no se mermea retroactivamente', () => {
  it('el saldo existente se conserva, el día del saldo es el del primer movimiento posterior al cambio (una carga) y desde ahí cierra normal', async () => {
    await irA('2026-11-06T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p.id]: 10 });
    await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 2 }]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(8);

    // Al día siguiente pasa a PORCIONES: el saldo del día anterior no se cierra por el cambio.
    await irA('2026-11-07T10:00:00-05:00');
    await cambiarTipo(p.id, 'PORCIONES');
    expect(await disponibles(A(), [p.id])).toEqual({ [p.id]: 8 });

    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 5 }]);
    const kardex = await kardexDe(admin, A().S1, p.id);
    expect(kardex.map(forma)).toEqual([
      ['AJUSTE', 10, 10, 'AJUSTE', '2026-11-06'],
      ['VENTA', -2, 8, 'ENVIO', '2026-11-06'],
      ['CARGA', 5, 13, 'CARGA', '2026-11-07'],
    ]);
    expect(kardex.filter((f) => f.origen === 'CIERRE_DIA')).toEqual([]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(13);
    // El día del saldo es el del movimiento posterior al cambio, no el de la última venta como UNIDADES.
    expect((await filaDeStock(admin, A().S1, p.id))?.dia_saldo).toBe('2026-11-07');

    // Desde ahí el cierre aplica con su día: a la hora de corte del día 8 el saldo del día 7 se mermea.
    await irA('2026-11-08T05:10:00-05:00');
    expect(await disponibles(A(), [p.id])).toEqual({ [p.id]: 0 });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 1 }]);
    const despues = await kardexDesde(admin, A().S1, p.id, kardex.length);
    expect(despues.map(forma)).toEqual([
      ['MERMA', -13, 0, 'CIERRE_DIA', '2026-11-07'],
      ['CARGA', 1, 1, 'CARGA', '2026-11-08'],
    ]);
    expect(despues[0]).toMatchObject({ dia_cerrado: '2026-11-07' });
    await cuadra();
  });

  it('si el primer movimiento posterior al cambio es una venta, tampoco hay merma retroactiva y el día del saldo es el de esa venta', async () => {
    await irA('2026-11-09T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p.id]: 6 });

    await irA('2026-11-10T10:00:00-05:00');
    await cambiarTipo(p.id, 'PORCIONES');
    await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 1 }]);

    const kardex = await kardexDe(admin, A().S1, p.id);
    expect(kardex.map(forma)).toEqual([
      ['AJUSTE', 6, 6, 'AJUSTE', '2026-11-09'],
      ['VENTA', -1, 5, 'ENVIO', '2026-11-10'],
    ]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(5);
    expect(await agotadoDe(admin, A().S1, p.id)).toBeNull();
    expect((await filaDeStock(admin, A().S1, p.id))?.dia_saldo).toBe('2026-11-10');
    await cuadra();
  });
});

describe('falla 1c · la mecánica del cierre es del producto vigente aunque la parte que se mueve sea histórica', () => {
  it('si el primer movimiento tras el cambio a PORCIONES es la devolución de una parte vendida como UNIDADES, el día del saldo se fija igual y el cierre aplica al día siguiente', async () => {
    await irA('2026-11-15T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p.id]: 10 });
    const e = await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 2 }]);

    await irA('2026-11-16T10:00:00-05:00');
    await cambiarTipo(p.id, 'PORCIONES');
    await anularItemOk(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, 1, 'VUELVE');
    const kardex = await kardexDe(admin, A().S1, p.id);
    expect(kardex.map(forma)).toEqual([
      ['AJUSTE', 10, 10, 'AJUSTE', '2026-11-15'],
      ['VENTA', -2, 8, 'ENVIO', '2026-11-15'],
      ['DEVOLUCION', 1, 9, 'ANULACION', '2026-11-16'],
    ]);
    expect((await filaDeStock(admin, A().S1, p.id))?.dia_saldo).toBe('2026-11-16');

    await irA('2026-11-17T05:10:00-05:00');
    expect(await disponibles(A(), [p.id])).toEqual({ [p.id]: 0 });
    await cuadra();
  });

  it('un producto que va de PORCIONES a UNIDADES y vuelve a PORCIONES no arrastra el día de saldo viejo (al dejar de ser PORCIONES el día del saldo se borra): lo que se tuvo como unidades no se mermea', async () => {
    await irA('2026-11-18T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 6 }]);
    await cambiarTipo(p.id, 'UNIDADES');

    await irA('2026-11-20T10:00:00-05:00');
    await cambiarTipo(p.id, 'PORCIONES');
    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 1 }]);
    const kardex = await kardexDe(admin, A().S1, p.id);
    expect(kardex.map(forma)).toEqual([
      ['CARGA', 6, 6, 'CARGA', '2026-11-18'],
      ['CARGA', 1, 7, 'CARGA', '2026-11-20'],
    ]);
    expect((await filaDeStock(admin, A().S1, p.id))?.dia_saldo).toBe('2026-11-20');
    await cuadra();
  });
});

// ===================================================================================================
// Falla 2 · agotado SIN_STOCK huérfano
// ===================================================================================================

describe('falla 2 · un agotado SIN_STOCK deja de tener sentido cuando el producto deja de ser PORCIONES', () => {
  async function agotadoPorElSistema() {
    await irA('2026-11-11T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 2 }]);
    await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 2 }]);
    expect(await agotadoDe(admin, A().S1, p.id)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    return p;
  }

  it.each(['UNIDADES', 'SIN_CONTROL'] as const)(
    'pasar a %s reactiva el producto en la misma transacción del PATCH, con su fila reactivar_agotado y el evento carta.disponibilidad',
    async (tipo) => {
      const p = await agotadoPorElSistema();
      const filasAntes = await idsDeAuditoria('reactivar_agotado');
      const { eventos } = await conEventos(ctx, () => cambiarTipo(p.id, tipo));

      expect(await agotadoDe(admin, A().S1, p.id)).toBeNull();
      const filas = (await auditoriaNueva('reactivar_agotado', filasAntes)).filter(
        (f) => f.entidad_id === p.id,
      );
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({ entidad: 'producto', entidad_id: p.id });
      const disponibilidad = eventos.filter(
        (ev) => ev.nombre === 'carta.disponibilidad' && ev.datos.productoId === p.id,
      );
      expect(disponibilidad).toHaveLength(1);
      expect(disponibilidad[0]).toMatchObject({
        empresaId: A().empresaId,
        sala: { tipo: 'sucursal', sucursalId: A().S1 },
        datos: { sucursalId: A().S1, productoId: p.id, agotado: false, hasta: null, origen: null },
      });
    },
  );

  it('un agotado MANUAL no se toca: el producto sigue agotado por quien lo marcó aunque deje de ser PORCIONES', async () => {
    await irA('2026-11-12T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 4 }]);
    await agotar(ctx, A().t.cocina, p.id);
    const filasAntes = await idsDeAuditoria('reactivar_agotado');
    await cambiarTipo(p.id, 'UNIDADES');
    expect(await agotadoDe(admin, A().S1, p.id)).toEqual({
      hasta: 'FIN_DEL_DIA',
      origen: 'MANUAL',
    });
    expect(
      (await auditoriaNueva('reactivar_agotado', filasAntes)).filter((f) => f.entidad_id === p.id),
    ).toEqual([]);
  });
});

// ===================================================================================================
// Falla 6 · el kardex de un producto que pasó a SIN_CONTROL
// ===================================================================================================

describe('falla 6 · un producto con historia que pasa a SIN_CONTROL conserva su kardex y se puede consultar', () => {
  it('GET /inventario/productos/:id/kardex responde 200 con la historia completa, el saldo y el tipo actual', async () => {
    await irA('2026-11-13T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p.id]: 10 });
    await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 2 }]);
    await cambiarTipo(p.id, 'SIN_CONTROL');

    const res = await llamar(ctx, A().t.supervisor, {
      metodo: 'get',
      ruta: `/inventario/productos/${p.id}/kardex`,
    });
    exigirEstado(res, 200, 'el kardex de un producto que pasó a SIN_CONTROL (criterio 47)');
    expect(res.body.producto).toEqual({
      id: p.id,
      nombre: p.nombre,
      tipoControlStock: 'SIN_CONTROL',
    });
    expect(res.body.sucursalId).toBe(A().S1);
    expect(res.body.saldo).toBe(8);
    // Del más nuevo al más viejo.
    expect(
      (res.body.movimientos as { tipo: string; cantidad: number; saldo: number }[]).map((m) => [
        m.tipo,
        m.cantidad,
        m.saldo,
      ]),
    ).toEqual([
      ['VENTA', -2, 8],
      ['AJUSTE', 10, 10],
    ]);
    expect(res.body.siguiente).toBeNull();
  });

  it('con saldo distinto de 0 el producto aparece también en GET /inventario/stock, con su tipo actual', async () => {
    await irA('2026-11-14T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p.id]: 7 });
    await cambiarTipo(p.id, 'SIN_CONTROL');

    const res = await llamar(ctx, A().t.supervisor, { metodo: 'get', ruta: '/inventario/stock' });
    exigirEstado(res, 200, 'GET /inventario/stock con un producto que pasó a SIN_CONTROL');
    const fila = (res.body.productos as { productoId: string }[]).find(
      (x) => x.productoId === p.id,
    );
    expect(fila, 'el producto con saldo debe estar en la lista').toBeDefined();
    expect(fila).toMatchObject({
      productoId: p.id,
      nombre: p.nombre,
      tipoControlStock: 'SIN_CONTROL',
      activo: true,
      saldo: 7,
    });
  });

  it('el 404 sigue siendo solo para un producto inexistente (con SIN_CONTROL e historia es 200)', async () => {
    const res = await llamar(ctx, A().t.supervisor, {
      metodo: 'get',
      ruta: `/inventario/productos/${randomUUID()}/kardex`,
    });
    expect(res.status, res.text).toBe(404);
  });
});
