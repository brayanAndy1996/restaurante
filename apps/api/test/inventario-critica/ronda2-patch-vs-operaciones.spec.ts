// spec: 007-inventario (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 7a (ruta crítica P2), falla 1 (criterios 15, 16, 17 y 36): la condición de carrera entre
// un `PATCH` de `tipoControlStock` y una operación de stock en curso (merma, ajuste o carga) sobre el mismo producto. Plan,
// "Decisiones tras la ronda 2": las operaciones toman el mismo candado `FOR KEY SHARE` sobre `producto` (ascendente por id) que
// el envío y la anulación, antes de leer el tipo de control vigente y antes de tomar la fila de `stock_sucursal`. Así el `PATCH`
// (que bloquea el producto `FOR UPDATE`) y la operación se turnan, y el resultado final es el mismo gane quien gane.
//
// Reproducción determinista (como la del hallazgo F1 de 003): un cliente aparte retiene la fila de `stock_sucursal` del
// producto, así que la operación, que ya leyó el tipo vigente, queda esperando esa fila. Entonces entra el `PATCH` que cambia
// el tipo a UNIDADES. Al soltar la fila, la operación sigue con el tipo que leyó. El estado final debe ser coherente con el tipo
// final del producto (UNIDADES): sin un agotado `SIN_STOCK` huérfano (las unidades no se agotan solas, criterio 16) y sin un
// `dia_saldo` (solo las porciones lo guardan). Las dos peticiones terminan bien (201 y 200).
// Hoy falla: la operación agota (o guarda el día de saldo) con el tipo viejo después de que el `PATCH` ya confirmó.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  ajustarCrudo,
  arrancarInventario,
  cargarCrudo,
  cargarOk,
  crearMundo,
  fallasDelKardex,
  filaDeStock,
  kardexDe,
  llamar,
  mermarCrudo,
  saldoDe,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
  type Res,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let externo: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

const dormir = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

beforeAll(async () => {
  admin = await abrirCliente('admin');
  externo = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 6 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await externo?.query('ROLLBACK').catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await externo?.end();
});

/** Una porción propia de la prueba con `cantidad` cargada. */
async function porcionConStock(cantidad: number): Promise<string> {
  const p = await crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(c(), {
      nombre: `Carrera ${randomUUID().slice(0, 8)}`,
      precio: '3.00',
      tipoControlStock: 'PORCIONES',
    }),
  );
  await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad }]);
  return p.id;
}

/**
 * Lanza `operacion` con la fila de stock del producto retenida por otro cliente, deja que llegue el `PATCH` a UNIDADES y
 * suelta la fila. Devuelve las dos respuestas.
 */
async function operacionContraPatch(
  productoId: string,
  operacion: () => Promise<Res>,
): Promise<{ operacion: Res; patch: Res }> {
  await externo.query('BEGIN');
  await externo.query(
    'SELECT producto_id FROM stock_sucursal WHERE sucursal_id = $1 AND producto_id = $2 FOR UPDATE',
    [A().S1, productoId],
  );
  try {
    // `.then` arranca la petición de inmediato (la de supertest es perezosa).
    const deLaOperacion = operacion().then((r) => r);
    await dormir(1500);
    const deElPatch = llamar(ctx, A().t.admin, {
      metodo: 'patch',
      ruta: `/carta/productos/${productoId}`,
      cuerpo: { tipoControlStock: 'UNIDADES' },
    }).then((r) => r);
    await dormir(1500);
    await externo.query('ROLLBACK');
    const [o, p] = await Promise.all([deLaOperacion, deElPatch]);
    return { operacion: o, patch: p };
  } finally {
    await externo.query('ROLLBACK').catch(() => undefined);
  }
}

describe('falla 1 · una operación de stock y el PATCH de tipoControlStock del mismo producto, a la vez', () => {
  it('una merma que deja la porción en 0 mientras el PATCH la pasa a UNIDADES no deja un agotado SIN_STOCK huérfano', async () => {
    const id = await porcionConStock(3);
    const { operacion, patch } = await operacionContraPatch(id, () =>
      mermarCrudo(ctx, A().t.supervisor, [{ productoId: id, cantidad: 3 }], 'Vencido'),
    );
    expect(operacion.status, `merma: ${operacion.text}`).toBe(201);
    expect(patch.status, `PATCH: ${patch.text}`).toBe(200);
    expect(await saldoDe(admin, A().S1, id)).toBe(0);
    // Al terminar es UNIDADES: las unidades no se agotan solas (criterio 16).
    expect(await agotadoDe(admin, A().S1, id)).toBeNull();
    expect((await filaDeStock(admin, A().S1, id))?.dia_saldo).toBeNull();
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('un ajuste por conteo a 0 mientras el PATCH la pasa a UNIDADES tampoco deja un agotado SIN_STOCK huérfano', async () => {
    const id = await porcionConStock(3);
    const { operacion, patch } = await operacionContraPatch(id, () =>
      ajustarCrudo(ctx, A().t.supervisor, [{ productoId: id, cantidadContada: 0 }], 'Conteo'),
    );
    expect(operacion.status, `ajuste: ${operacion.text}`).toBe(201);
    expect(patch.status, `PATCH: ${patch.text}`).toBe(200);
    expect(await saldoDe(admin, A().S1, id)).toBe(0);
    expect(await agotadoDe(admin, A().S1, id)).toBeNull();
    expect((await filaDeStock(admin, A().S1, id))?.dia_saldo).toBeNull();
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('una carga mientras el PATCH la pasa a UNIDADES deja el saldo sumado y ningún día de saldo (solo las porciones lo guardan), sin cierres', async () => {
    const id = await porcionConStock(4);
    const { operacion, patch } = await operacionContraPatch(id, () =>
      cargarCrudo(ctx, A().t.cocina, [{ productoId: id, cantidad: 2 }]),
    );
    expect(operacion.status, `carga: ${operacion.text}`).toBe(201);
    expect(patch.status, `PATCH: ${patch.text}`).toBe(200);
    expect(await saldoDe(admin, A().S1, id)).toBe(6);
    expect((await filaDeStock(admin, A().S1, id))?.dia_saldo).toBeNull();
    expect(await agotadoDe(admin, A().S1, id)).toBeNull();
    expect((await kardexDe(admin, A().S1, id)).filter((f) => f.origen === 'CIERRE_DIA')).toEqual(
      [],
    );
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
