// spec: 007-inventario (pruebas protegidas)
//
// Ronda 4 de ataque adversarial contra 7a (ruta crítica P2), falla 2 (criterio 21): el abrazo mortal real entre el envío y el
// `PATCH` de un combo. El segundo candado de pedidos (el que corría después del `INSERT INTO envio` y pedía en una llamada
// aparte los productos que la lectura de la carta había descubierto) podía pedir un id MENOR que uno que el envío ya tenía,
// rompiendo el orden ascendente global; con el `PATCH` de un combo (que bloquea sus productos `FOR UPDATE` en orden de id) forma
// un ciclo. Plan, "Decisiones tras la ronda 4": cada intento del envío toma sus candados en una sola pasada ascendente y el
// segundo candado de pedidos desaparece (si aparece un producto nuevo, el envío reintenta desde cero con el conjunto ampliado).
//
// Reproducción determinista: ids con L < N < X y N < K, el combo K con el componente X. Un cliente aparte retiene L y el envío
// `[K × 1, L × 1]` espera; mientras espera, un `PATCH` de K le agrega el componente N (200). Se suelta L y el envío toma lo
// suyo y lee la carta; otro cliente retiene la tabla `envio` (bloquea el `INSERT INTO envio`), de modo que el envío queda
// parado después de leer la carta y antes de cualquier candado posterior. Entonces entra un segundo `PATCH` de K (con los
// mismos componentes y otro precio), que pide N y X en su orden. Al soltar la tabla, el envío y el `PATCH` terminan los dos
// (201 y 200), sin ningún `40P01` (medido como en la ronda 1: se cuentan los `40P01` que reciben las conexiones de este
// proceso observando `Query.prototype.handleError` de `pg`).
// Hoy falla: el envío pide N (menor que lo que ya tiene) mientras el `PATCH` retiene N y espera X y K: abrazo mortal (40P01).
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearEnCarta } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  crearMundo,
  enviarCrudo,
  exigirEstado,
  fallasDelKardex,
  ordenNueva,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { dormir, patchProducto, retenerProducto, simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let retiene: Client;
let pausa: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

/** `Query` de `pg` (la misma clase que usan Sequelize y los clientes de la prueba: un solo `pg` en el árbol). */
const Query = createRequire(__filename)('pg/lib/query') as {
  prototype: { handleError: (error: { code?: string }, conexion: unknown) => void };
};
const SQLSTATE_ABRAZO_MORTAL = '40P01';
const espiaErrores = vi.spyOn(Query.prototype, 'handleError');
/** Cuántos `40P01` recibieron las conexiones de este proceso desde el último `mockClear`. */
const abrazosPropios = (): number =>
  espiaErrores.mock.calls.filter(([error]) => error?.code === SQLSTATE_ABRAZO_MORTAL).length;

beforeEach(() => {
  espiaErrores.mockClear();
});

beforeAll(async () => {
  admin = await abrirCliente('admin');
  retiene = await abrirCliente('admin');
  pausa = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 6 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await retiene?.query('ROLLBACK').catch(() => undefined);
  await pausa?.query('ROLLBACK').catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await retiene?.end();
  await pausa?.end();
});

/** Un combo K con el componente X y dos simples L < N con id menor que el de X y el de K. */
async function armarIds(): Promise<{ l: string; n: string; x: string; k: string }> {
  const x = await simpleDeRonda4(A(), { seVendeSolo: false });
  const k = (
    await crearEnCarta(ctx, A().t.admin, '/carta/productos', {
      tipo: 'COMBO',
      nombre: `Combo R4 ${randomUUID().slice(0, 8)}`,
      familiaId: A().carta.familiaId,
      precio: '20.00',
      tipoControlStock: 'SIN_CONTROL',
      componentes: [{ productoId: x, cantidad: 1 }],
    })
  ).id;
  const tope = x < k ? x : k;
  const menores: string[] = [];
  for (let intento = 0; intento < 120 && menores.length < 2; intento++) {
    const id = await simpleDeRonda4(A());
    if (id < tope) menores.push(id);
  }
  if (menores.length < 2) throw new Error('No se lograron dos productos con id menor que X y K');
  const [l, n] = menores.sort() as [string, string];
  return { l, n, x, k };
}

describe('falla 2 · el envío y el PATCH de un combo no se abrazan por un candado fuera de orden', () => {
  it('con L < N < X y N < K: el envío (201) y el PATCH del combo (200) terminan los dos, sin ningún 40P01', async () => {
    const { l, n, x, k } = await armarIds();
    const ordenId = await ordenNueva(A());

    await retenerProducto(retiene, l);
    try {
      const deElEnvio = enviarCrudo(
        A(),
        [
          { productoId: k, modificadorIds: [], cantidad: 1 },
          { productoId: l, modificadorIds: [], cantidad: 1 },
        ],
        { ordenId },
      );
      await dormir(1500);
      // El combo gana el componente N mientras el envío espera a L: no toma nada que el envío tenga.
      const primero = await patchProducto(A(), k, {
        componentes: [
          { productoId: x, cantidad: 1 },
          { productoId: n, cantidad: 1 },
        ],
      });
      exigirEstado(primero, 200, 'PATCH del combo que agrega el componente N');

      // Se retiene la tabla `envio`: después de leer la carta, el envío espera para insertar su fila.
      await pausa.query('BEGIN');
      await pausa.query('LOCK TABLE envio IN SHARE MODE');
      await retiene.query('COMMIT');
      await dormir(2000);

      // El segundo PATCH del combo (otro precio, los mismos componentes) pide N y X en su orden.
      const deElPatch = patchProducto(A(), k, {
        precio: '21.00',
        componentes: [
          { productoId: x, cantidad: 1 },
          { productoId: n, cantidad: 1 },
        ],
      });
      await dormir(2000);
      await pausa.query('COMMIT');

      const [envio, patch] = await Promise.all([deElEnvio, deElPatch]);
      expect(abrazosPropios(), 'abrazos mortales (40P01) de esta prueba').toBe(0);
      expect(envio.status, `envío: ${envio.text}`).toBe(201);
      expect(patch.status, `PATCH: ${patch.text}`).toBe(200);
      // El envío vio la carta con N: el combo guardó los dos componentes.
      const guardado = await admin.query(
        `SELECT linea->'componentes' AS c FROM item WHERE envio_id = $1 AND producto_id = $2`,
        [envio.envioId, k],
      );
      expect(guardado.rows).toHaveLength(1);
    } finally {
      await retiene.query('ROLLBACK').catch(() => undefined);
      await pausa.query('ROLLBACK').catch(() => undefined);
    }
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
