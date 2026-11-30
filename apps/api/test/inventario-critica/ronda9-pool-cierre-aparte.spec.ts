// spec: 007-inventario (pruebas protegidas)
//
// Ronda 9 de ataque adversarial contra 7a (ruta crítica P2), falla 1 (criterios 21, 35 y 36): resolver el cierre pendiente en una
// transacción aparte (ronda 8) no puede pedir una segunda conexión del pool principal mientras la petición ya retiene la suya:
// con N peticiones simultáneas y un pool de N conexiones, ninguna consigue la segunda, el pool se agota, PostgreSQL mata la
// transacción de afuera a los 30 s y la petición responde 500 sin haber registrado el cierre, y las demás empresas que comparten
// el pool esperan igual. Plan, "Decisiones tras la ronda 9": la resolución aparte usa un pool separado y pequeño con una espera
// corta (2 s); si no consigue conexión, la venta (o la anulación) resuelve el cierre ella misma en su propia transacción.
//
// Con la API en un pool de 2 conexiones, dos peticiones simultáneas con el cierre pendiente del mismo producto (dos envíos, o dos
// anulaciones "vuelve") y, a la vez, una petición de OTRA empresa sin cierre pendiente. Se exige: ninguna respuesta 500 ni cerca
// de 30 s (cada una bastante menos que eso), el cierre registrado una sola vez (por el pool separado o por la venta misma), el
// agotado o la reactivación que corresponde, el kardex cuadrado y la otra empresa respondiendo 200 sin esperar.
// Hoy falla: las peticiones esperan los ~30 s del pool y responden 500 (o la otra empresa espera con ellas).
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { anularItem } from '../salon-critica/fabrica-p3';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  crearMundo,
  enviarCrudo,
  enviarOk,
  fallasDelKardex,
  kardexDe,
  lineas,
  llamar,
  ordenNueva,
  saldoDe,
  stockInicial,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

/** Cota de cada respuesta: muy por debajo de los ~30 s en que el pool agotado mata la transacción. */
const COTA_MS = 12_000;

let admin: Client;
let ctx: AppInventario;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const B = (): MundoEmpresa => mundo.B!;
const c = () => A().carta;
const L = () => lineas(A());

beforeAll(async () => {
  admin = await abrirCliente('admin');
});
afterAll(async () => {
  await admin?.end();
});

// Una API nueva (y un pool de 2 conexiones) por caso: el cierre pendiente de cada uno es de su propia empresa.
beforeEach(async () => {
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 2 });
  mundo = await crearMundo(ctx, { conB: true });
  await stockInicial(A());
});
afterEach(async () => {
  await ctx?.cerrar();
});

interface Medida {
  status: number;
  codigo: string | undefined;
  ms: number;
}

async function medir(
  peticion: () => PromiseLike<{ status: number; body: unknown }>,
): Promise<Medida> {
  const inicio = Date.now();
  const r = await peticion();
  return {
    status: r.status,
    codigo: (r.body as { codigo?: string } | undefined)?.codigo,
    ms: Date.now() - inicio,
  };
}

/** La petición de la otra empresa: sin cierre pendiente (no tiene stock), arranca un instante después de las de A. */
async function deLaOtraEmpresa(): Promise<Medida> {
  await new Promise((resolver) => setTimeout(resolver, 50));
  return medir(() =>
    llamar(ctx, B().t.mozo, {
      metodo: 'get',
      ruta: `/salon/stock?productoIds=${B().carta.hamburguesa}`,
    }).then((r) => r),
  );
}

const sinAtascos = (medidas: Medida[], contexto: string) => {
  for (const m of medidas) {
    expect(m.status, `${contexto}: ${JSON.stringify(medidas)}`).not.toBe(500);
    expect(m.ms, `${contexto}: ${JSON.stringify(medidas)}`).toBeLessThan(COTA_MS);
  }
};

describe('falla 1 · el cierre pendiente aparte no agota el pool de conexiones', () => {
  it('dos envíos simultáneos con el cierre pendiente de la Hamburguesa, con un pool de 2: ningún 500 ni espera de ~30 s, un solo cierre y la otra empresa sin esperar', async () => {
    const ordenes = [await ordenNueva(A()), await ordenNueva(A())];
    // Pasa la hora de corte: el cierre de la Hamburguesa (10 del día 3) está pendiente y nadie lo registró.
    ctx.reloj.fijar('2026-11-04T05:10:00-05:00');
    await A().refrescarSesiones();
    await B().refrescarSesiones();

    const [envio1, envio2, otra] = await Promise.all([
      medir(() =>
        enviarCrudo(A(), [L().combo(['Cerveza', 'Ensalada'], 1)], { ordenId: ordenes[0]! }),
      ),
      medir(() =>
        enviarCrudo(A(), [L().combo(['Cerveza', 'Ensalada'], 1)], { ordenId: ordenes[1]! }),
      ),
      deLaOtraEmpresa(),
    ]);
    sinAtascos([envio1, envio2, otra], 'dos envíos con el cierre pendiente');
    // Con el cierre aplicado la Hamburguesa vigente es 0: cada envío se rechaza por stock (o entra, si ya hubiera carga).
    for (const m of [envio1, envio2]) expect([201, 422]).toContain(m.status);
    expect(otra.status).toBe(200);

    // El cierre quedó registrado una sola vez, por el pool aparte o por el primer envío.
    const cierres = (await kardexDe(admin, A().S1, c().hamburguesa)).filter(
      (f) => f.origen === 'CIERRE_DIA',
    );
    expect(cierres.map((f) => [f.tipo, f.cantidad, f.saldo])).toEqual([['MERMA', -10, 0]]);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('dos anulaciones "vuelve" simultáneas con el cierre pendiente, con un pool de 2: ningún 500 ni espera de ~30 s, el cierre antes de las devoluciones y la otra empresa sin esperar', async () => {
    // Dos órdenes con un combo cada una (la Hamburguesa baja de 10 a 8) y después pasa la hora de corte.
    const e1 = await enviarOk(A(), [L().combo(['Cerveza', 'Ensalada'], 1)]);
    const e2 = await enviarOk(A(), [L().combo(['Cerveza', 'Ensalada'], 1)]);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(8);
    ctx.reloj.fijar('2026-11-04T05:10:00-05:00');
    await A().refrescarSesiones();
    await B().refrescarSesiones();

    const anular = (e: typeof e1) =>
      medir(() =>
        anularItem(ctx, A().t.supervisor, e.ordenId, e.items[0]!.id, {
          id: randomUUID(),
          cantidad: 1,
          motivo: 'No lo quiso',
          destinoStock: 'VUELVE',
        }).then((r) => r),
      );
    const [anulacion1, anulacion2, otra] = await Promise.all([
      anular(e1),
      anular(e2),
      deLaOtraEmpresa(),
    ]);
    sinAtascos([anulacion1, anulacion2, otra], 'dos anulaciones con el cierre pendiente');
    expect(anulacion1.status).toBe(201);
    expect(anulacion2.status).toBe(201);
    expect(otra.status).toBe(200);

    // Primero el cierre del día 3 (la MERMA de lo que quedaba, 8) y después las dos devoluciones sobre el día nuevo.
    const kardex = await kardexDe(admin, A().S1, c().hamburguesa);
    const posterior = kardex.filter(
      (f) => f.numero > kardex.find((x) => x.tipo === 'VENTA' && x.saldo === 8)!.numero,
    );
    expect(posterior.map((f) => [f.tipo, f.cantidad, f.saldo])).toEqual([
      ['MERMA', -8, 0],
      ['DEVOLUCION', 1, 1],
      ['DEVOLUCION', 1, 2],
    ]);
    expect(posterior[0]!.origen).toBe('CIERRE_DIA');
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(2);
    // La devolución la dejó con saldo: ya no está agotada por el sistema.
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toBeNull();
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
