// spec: 007-inventario (pruebas protegidas)
//
// Ronda 10 de ataque adversarial contra 7a (ruta crítica P2), falla 2 (criterios 21, 35 y 36): el pool separado de las
// transacciones independientes (`CONEXION_APARTE`, 2 conexiones para todo el proceso) es compartido por todas las empresas. Sin
// un límite de espera de candados, una transacción de la empresa A que espera un candado de fila (un `PATCH` de combo en curso)
// retiene una conexión del pool aparte indefinidamente, y la empresa B, con su propio cierre pendiente sin relación con A, se
// queda sin conexión aparte y cae al camino de antes de la ronda 8 por culpa de A. Plan, "Decisiones tras la ronda 10": la
// transacción independiente fija un `lock_timeout` corto (1 a 2 s): si no consigue el candado a tiempo, falla rápido, suelta su
// conexión y la operación resuelve el cierre ella misma.
//
// Escenario: A tiene el cierre pendiente de dos porciones (P1 y P2, con la carga del día anterior) y otro cliente retiene `FOR NO KEY
// UPDATE` esos dos productos (como un agotado manual en curso: no estorba al candado `FOR KEY SHARE` de la operación de afuera,
// pero sí al agotado del cierre aparte). Dos envíos de A (uno por cada porción) ocupan las dos conexiones del pool
// aparte esperando ese candado. Mientras tanto B, con su propio cierre pendiente, hace un envío que se rechaza (la Hamburguesa
// vigente es 0). Se exige:
// - B responde 422 `STOCK_INSUFICIENTE`, sin 500 y sin tardar de más (bastante menos que si dependiera de A);
// - el cierre de B quedó confirmado a pesar del rechazo (la `MERMA` de `CIERRE_DIA` y el agotado, criterio 36 de la ronda 8): se
//   resolvió en el pool aparte porque las conexiones de A se liberaron a tiempo, no por el camino de respaldo, que revierte el
//   cierre junto con la venta rechazada;
// - al soltar el candado, los envíos de A terminan sin 500.
// Hoy falla: las conexiones de A siguen retenidas, B no consigue conexión aparte y su cierre se revierte con el rechazo.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  crearMundo,
  enviarCrudo,
  esperarError,
  fallasDelKardex,
  kardexDe,
  lineas,
  ordenNueva,
  cargarOk,
  stockInicial,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { dormir, simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

/** Cota de la respuesta de B: muy por debajo de lo que tardaría si dependiera de las conexiones retenidas por A. */
const COTA_MS = 6_000;

let admin: Client;
let retiene: Client;
let ctx: AppInventario;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const B = (): MundoEmpresa => mundo.B!;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  retiene = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 8 });
  mundo = await crearMundo(ctx, { conB: true });
  await stockInicial(B());
});
afterAll(async () => {
  await retiene?.query('ROLLBACK').catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await retiene?.end();
});

describe('falla 2 · una empresa que espera un candado no deja sin pool aparte a otra', () => {
  it('con dos envíos de A esperando el candado de sus porciones, el envío rechazado de B deja su cierre confirmado y no tarda de más', async () => {
    // Dos porciones de A con la carga del día 3, cada una con su cierre pendiente (conjuntos de productos disjuntos).
    const p1 = await simpleDeRonda4(A(), { tipoControlStock: 'PORCIONES' });
    const p2 = await simpleDeRonda4(A(), { tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [
      { productoId: p1, cantidad: 5 },
      { productoId: p2, cantidad: 5 },
    ]);
    const ordenesA = [await ordenNueva(A()), await ordenNueva(A())];
    const ordenB = await ordenNueva(B());
    // Pasa la hora de corte: A y B tienen su cierre pendiente (la Hamburguesa de B, con 10 del día 3).
    ctx.reloj.fijar('2026-11-04T05:10:00-05:00');
    await A().refrescarSesiones();
    await B().refrescarSesiones();
    const antesB = (await kardexDe(admin, B().S1, B().carta.hamburguesa)).length;

    // Un agotado manual de A en curso: retiene (sin confirmar) las dos porciones de A.
    await retiene.query('BEGIN');
    await retiene.query(
      'SELECT id FROM producto WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE',
      [[p1, p2]],
    );
    try {
      const enviosDeA = [
        enviarCrudo(A(), [{ productoId: p1, modificadorIds: [], cantidad: 1 }], {
          ordenId: ordenesA[0]!,
        }),
        enviarCrudo(A(), [{ productoId: p2, modificadorIds: [], cantidad: 1 }], {
          ordenId: ordenesA[1]!,
        }),
      ];
      await dormir(500);

      const inicio = Date.now();
      const deB = await enviarCrudo(B(), [lineas(B()).combo(['Cerveza', 'Ensalada'], 1)], {
        ordenId: ordenB,
      });
      const tardoB = Date.now() - inicio;

      esperarError(deB, 422, 'STOCK_INSUFICIENTE');
      expect(tardoB, `B tardó ${tardoB} ms`).toBeLessThan(COTA_MS);
      // El cierre de B quedó confirmado a pesar del rechazo: lo resolvió el pool aparte.
      const nuevos = (await kardexDe(admin, B().S1, B().carta.hamburguesa)).slice(antesB);
      expect(nuevos.map((f) => [f.tipo, f.cantidad, f.saldo, f.origen])).toEqual([
        ['MERMA', -10, 0, 'CIERRE_DIA'],
      ]);
      expect(await agotadoDe(admin, B().S1, B().carta.hamburguesa)).toEqual({
        hasta: 'REACTIVAR',
        origen: 'SIN_STOCK',
      });

      // Se suelta el candado de A: sus envíos terminan sin 500.
      await retiene.query('ROLLBACK');
      for (const respuesta of await Promise.all(enviosDeA)) {
        expect(respuesta.status, respuesta.text).not.toBe(500);
        expect([201, 422]).toContain(respuesta.status);
      }
    } finally {
      await retiene.query('ROLLBACK').catch(() => undefined);
    }
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
    expect(await fallasDelKardex(admin, B().empresaId)).toEqual([]);
  });
});
