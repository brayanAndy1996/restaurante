// spec: 007-inventario (pruebas protegidas)
//
// Ronda 11 de ataque adversarial contra 7a (ruta crítica P2), falla 1 (criterios 21, 35 y 36): `cerrarPendientesAparte` no
// acotaba cuánto trabajo hacía con su conexión del pool aparte: un envío con muchos productos distintos con cierre pendiente (un
// combo tiene hasta 20 componentes y un envío hasta 50 líneas) retiene esa conexión varios segundos, y con dos así la otra
// empresa pierde las dos del pool. Plan, "Decisiones tras la ronda 11": un tope de 50 productos por llamada; por encima, la función
// no intenta nada aparte y la venta (o la anulación) resuelve los cierres ella misma, dentro de su propia transacción, como
// antes de la ronda 8; por debajo (el caso normal) sigue resolviéndolos aparte.
//
// Se observa por lo que deja un envío RECHAZADO (422 `STOCK_INSUFICIENTE`: con el cierre aplicado todo vale 0):
// - con más de 50 productos distintos con cierre pendiente (60, en tres combos de 20 componentes) el cierre se resolvió dentro de la
//   venta y se revirtió con ella: ni una `MERMA` de `CIERRE_DIA` ni un agotado confirmados; la primera operación que toca un
//   producto lo resuelve igual (criterio 36);
// - con unos pocos menos del tope (48) el cierre se resolvió aparte y quedó confirmado a pesar del rechazo (una `MERMA` y un
//   agotado por producto).
// Hoy falla el primer caso: el camino aparte no tiene tope y confirma los 60 cierres.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  cargarOk,
  crearMundo,
  enviarCrudo,
  esperarError,
  fallasDelKardex,
  kardexDe,
  type AppInventario,
  type LineaCuerpo,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let admin: Client;
let ctx: AppInventario;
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

async function irA(iso: string): Promise<void> {
  ctx.reloj.fijar(iso);
  await A().refrescarSesiones();
}

/**
 * `cuantos` porciones con 3 cargadas el día `dia` y combos que las agrupan (hasta 20 componentes cada uno); devuelve los ids de
 * las porciones y las líneas de un envío de un combo de cada uno.
 */
async function porcionesEnCombos(
  cuantos: number,
  dia: string,
): Promise<{ porciones: string[]; lineas: LineaCuerpo[] }> {
  await irA(`${dia}T10:00:00-05:00`);
  const porciones: string[] = [];
  for (let i = 0; i < cuantos; i++) {
    porciones.push(
      await simpleDeRonda4(A(), { seVendeSolo: false, tipoControlStock: 'PORCIONES' }),
    );
  }
  for (let desde = 0; desde < cuantos; desde += 50) {
    await cargarOk(
      ctx,
      A().t.cocina,
      porciones.slice(desde, desde + 50).map((productoId) => ({ productoId, cantidad: 3 })),
    );
  }
  const lineas: LineaCuerpo[] = [];
  for (let desde = 0; desde < cuantos; desde += 20) {
    const combo = await crearEnCarta(ctx, A().t.admin, '/carta/productos', {
      tipo: 'COMBO',
      nombre: `Combo tope R11 ${desde}-${Math.random().toString(36).slice(2, 8)}`,
      familiaId: A().carta.familiaId,
      precio: '30.00',
      tipoControlStock: 'SIN_CONTROL',
      componentes: porciones
        .slice(desde, desde + 20)
        .map((productoId) => ({ productoId, cantidad: 1 })),
    });
    lineas.push({ productoId: combo.id, modificadorIds: [], cantidad: 1 });
  }
  return { porciones, lineas };
}

const cierresConfirmados = async (porciones: string[]): Promise<number> =>
  Number(
    (
      await admin.query(
        `SELECT count(*) AS n FROM movimiento_kardex
          WHERE producto_id = ANY($1::uuid[]) AND origen = 'CIERRE_DIA'`,
        [porciones],
      )
    ).rows[0].n,
  );
const agotadosConfirmados = async (porciones: string[]): Promise<number> =>
  Number(
    (
      await admin.query(
        'SELECT count(*) AS n FROM producto_agotado WHERE producto_id = ANY($1::uuid[])',
        [porciones],
      )
    ).rows[0].n,
  );

describe('falla 1 · cerrarPendientesAparte tiene un tope de 50 productos por llamada', () => {
  it('con 60 productos distintos con cierre pendiente el camino aparte no se usa: el cierre se resuelve dentro de la venta y se revierte con su rechazo', async () => {
    const { porciones, lineas } = await porcionesEnCombos(60, '2026-11-03');
    await irA('2026-11-04T05:10:00-05:00');

    const envio = await enviarCrudo(A(), lineas);
    esperarError(envio, 422, 'STOCK_INSUFICIENTE');
    expect(envio.body.faltantes).toHaveLength(60);
    // La venta rechazada se llevó el cierre que resolvió ella misma: nada confirmado.
    expect(await cierresConfirmados(porciones)).toBe(0);
    expect(await agotadosConfirmados(porciones)).toBe(0);

    // El cierre sigue siendo el mismo para quien lo lea o lo registre después (criterio 36): una carga lo registra antes.
    await cargarOk(ctx, A().t.cocina, [{ productoId: porciones[0]!, cantidad: 2 }]);
    expect(
      (await kardexDe(admin, A().S1, porciones[0]!)).map((f) => [
        f.tipo,
        f.cantidad,
        f.saldo,
        f.origen,
      ]),
    ).toEqual([
      ['CARGA', 3, 3, 'CARGA'],
      ['MERMA', -3, 0, 'CIERRE_DIA'],
      ['CARGA', 2, 2, 'CARGA'],
    ]);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('guarda: con 48 productos (por debajo del tope) el cierre se resuelve aparte y queda confirmado aunque la venta se rechace', async () => {
    const { porciones, lineas } = await porcionesEnCombos(48, '2026-11-05');
    await irA('2026-11-06T05:10:00-05:00');

    const envio = await enviarCrudo(A(), lineas);
    esperarError(envio, 422, 'STOCK_INSUFICIENTE');
    expect(envio.body.faltantes).toHaveLength(48);
    expect(await cierresConfirmados(porciones)).toBe(48);
    expect(await agotadosConfirmados(porciones)).toBe(48);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
