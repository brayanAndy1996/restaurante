// spec: 007-inventario (pruebas protegidas)
//
// Ronda 8 de ataque adversarial contra 7a (ruta crítica P2), falla 1 (criterios 15, 28, 35 y 36): un envío rechazado revierte
// también el cierre pendiente que había registrado, así que el agotado de una porción vencida no se confirma mientras todo lo
// que la toque siga rechazándose. Plan, "Decisiones tras la ronda 8": el envío (y la anulación) resuelven el cierre pendiente en
// su propia transacción, confirmada de inmediato, antes de abrir la de la venta; las lecturas no escriben nada.
// Caso: una porción con la carga del día anterior, pasada la hora de corte, sin que nadie la haya tocado y sin barrido. Un envío
// que la pide se rechaza (422 `STOCK_INSUFICIENTE`: el saldo vigente es 0). Inmediatamente después, sin otra operación:
// - el kardex ya tiene confirmada la `MERMA` del cierre (`CIERRE_DIA`) y ya no la muestra como pendiente;
// - el producto está agotado por el sistema (`producto_agotado`, fila `marcar_agotado` y evento `carta.disponibilidad`);
// - `GET /carta/sucursal` lo muestra como no vendible.
// La venta rechazada, en cambio, no deja nada suyo (ni envío, ni ítems, ni un movimiento `VENTA`).
// Hoy falla: el cierre se revierte con el envío rechazado y la porción sigue sin agotarse hasta otra operación o el barrido.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  auditoriaDe,
  cargarOk,
  conEventos,
  crearMundo,
  enviarCrudo,
  esperarError,
  exigirEstado,
  fallasDelKardex,
  kardexDe,
  llamar,
  saldoDe,
  SISTEMA_CIERRE,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

describe('falla 1 · un envío rechazado deja confirmado el cierre pendiente y el agotado', () => {
  it('con el cierre vencido y sin barrido, el 422 STOCK_INSUFICIENTE deja la MERMA del cierre confirmada, la porción agotada y la carta mostrándola no vendible', async () => {
    ctx.reloj.fijar('2026-11-03T10:00:00-05:00');
    await A().refrescarSesiones();
    const p = await simpleDeRonda4(A(), { tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 4 }]);

    // Pasa la hora de corte: nadie toca la porción y el barrido no corre. Las lecturas ven el cierre sin escribirlo.
    ctx.reloj.fijar('2026-11-04T05:30:00-05:00');
    await A().refrescarSesiones();
    const antes = await llamar(ctx, A().t.supervisor, {
      metodo: 'get',
      ruta: `/inventario/productos/${p}/kardex`,
    });
    exigirEstado(antes, 200, 'el kardex con el cierre pendiente');
    expect(antes.body.movimientos[0]).toMatchObject({ pendiente: true, tipo: 'MERMA' });
    expect((await kardexDe(admin, A().S1, p)).map((f) => f.tipo)).toEqual(['CARGA']);
    expect(await agotadoDe(admin, A().S1, p)).toBeNull();

    const filasAntes = new Set(
      (await auditoriaDe(admin, A().empresaId, 'marcar_agotado')).map((f) => String(f.id)),
    );
    const { resultado: envio, eventos } = await conEventos(ctx, () =>
      enviarCrudo(A(), [{ productoId: p, modificadorIds: [], cantidad: 1 }]),
    );
    esperarError(envio, 422, 'STOCK_INSUFICIENTE');
    expect(envio.body.faltantes).toEqual([
      expect.objectContaining({ productoId: p, disponible: 0, pedido: 1 }),
    ]);

    // La venta no dejó nada suyo...
    expect(
      Number(
        (await admin.query('SELECT count(*) AS n FROM envio WHERE id = $1', [envio.envioId]))
          .rows[0].n,
      ),
    ).toBe(0);
    // ...pero el cierre ya está confirmado: la MERMA, a nombre del sistema y con la fecha de la hora de corte.
    const kardex = await kardexDe(admin, A().S1, p);
    expect(kardex.map((f) => [f.tipo, f.cantidad, f.saldo, f.origen])).toEqual([
      ['CARGA', 4, 4, 'CARGA'],
      ['MERMA', -4, 0, 'CIERRE_DIA'],
    ]);
    expect(kardex[1]).toMatchObject({
      dia_cerrado: '2026-11-03',
      creado_por_sistema: SISTEMA_CIERRE,
    });
    expect(kardex[1]!.fecha.toISOString()).toBe(
      new Date('2026-11-04T05:00:00-05:00').toISOString(),
    );
    expect(await saldoDe(admin, A().S1, p)).toBe(0);
    const despues = await llamar(ctx, A().t.supervisor, {
      metodo: 'get',
      ruta: `/inventario/productos/${p}/kardex`,
    });
    expect(despues.body.movimientos[0]).toMatchObject({ pendiente: false, tipo: 'MERMA' });
    expect(despues.body.movimientos.filter((m: { pendiente: boolean }) => m.pendiente)).toEqual([]);

    // El agotado del cierre, confirmado: fila, auditoría y evento.
    expect(await agotadoDe(admin, A().S1, p)).toEqual({ hasta: 'REACTIVAR', origen: 'SIN_STOCK' });
    const filas = (await auditoriaDe(admin, A().empresaId, 'marcar_agotado')).filter(
      (f) => !filasAntes.has(String(f.id)) && f.entidad_id === p,
    );
    expect(filas).toHaveLength(1);
    const disponibilidad = eventos.filter(
      (ev) => ev.nombre === 'carta.disponibilidad' && ev.datos.productoId === p,
    );
    expect(disponibilidad).toHaveLength(1);
    expect(disponibilidad[0]).toMatchObject({
      sala: { tipo: 'sucursal', sucursalId: A().S1 },
      datos: { sucursalId: A().S1, productoId: p, agotado: true, origen: 'SIN_STOCK' },
    });

    // La carta de la sucursal ya la muestra como no vendible, sin otra operación.
    const vista = await llamar(ctx, A().t.mozo, { metodo: 'get', ruta: '/carta/sucursal' });
    exigirEstado(vista, 200, 'la carta de la sucursal');
    const producto = (
      vista.body.familias as {
        productos: { id: string; vendible: boolean; agotado: { origen: string } | null }[];
      }[]
    )
      .flatMap((f) => f.productos)
      .find((x) => x.id === p);
    expect(producto).toMatchObject({ vendible: false, agotado: { origen: 'SIN_STOCK' } });
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
