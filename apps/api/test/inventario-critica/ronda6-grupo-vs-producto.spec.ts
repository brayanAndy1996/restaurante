// spec: 007-inventario (pruebas protegidas)
//
// Ronda 6 de ataque adversarial contra 7a (ruta crítica P2), falla 1 (criterio 21): renombrar una opción de modificador sin
// cambiar su producto ligado abre un abrazo mortal. Plan, "Decisiones tras la ronda 6": el `PATCH` de un grupo bloquea los
// productos ligados de TODOS los modificadores que va a reescribir (no solo los que cambian de `productoId`), antes del grupo.
// Una opción que solo cambia de nombre o de precio se reescribe igual y esa escritura vuelve a comprobar la llave foránea del
// producto ligado, que se bloquea en ese momento: si el producto no se tomó antes, queda después del grupo y se cierra un ciclo
// con el `PATCH` del producto, que toma el producto y después pide el grupo.
//
// Reproducción determinista: un producto L por porciones y un grupo G con la opción "Doble carne" ligada a L y la opción "Sin
// cebolla" sin ligar. Una transacción aparte deja sin confirmar un grupo con el nombre que el `PATCH` de G va a usar, así que el
// `PATCH` de G (que solo renombra "Doble carne", con el mismo `productoId`, y renombra el grupo) queda esperando en su escritura
// del grupo, con el grupo y sus modificadores ya tomados. Entra el `PATCH` de L con `{ gruposModificadores: [G] }`, que toma L y
// espera el grupo. Se descarta la transacción aparte: los dos deben terminar bien (200 y 200) y ninguna conexión de esta
// prueba debe recibir un `40P01` (medido como en las rondas 1, 4 y 5, observando `Query.prototype.handleError` de `pg`).
// Hoy falla: el `PATCH` del grupo pide L cuando ya lo tiene el `PATCH` de L: abrazo mortal (`40P01`, que sale como 409).
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearEnCarta } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  crearMundo,
  llamar,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { dormir, patchProducto, simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let ajeno: Client;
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
  ajeno = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 6 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await ajeno?.query('ROLLBACK').catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await ajeno?.end();
});

describe('ronda 6 · renombrar una opción ligada y editar el producto ligado no se abrazan', () => {
  it('el PATCH del grupo que solo renombra "Doble carne" (mismo productoId) y el PATCH de L con { gruposModificadores: [G] } terminan los dos (200 y 200), sin ningún 40P01', async () => {
    const l = await simpleDeRonda4(A(), { seVendeSolo: false, tipoControlStock: 'PORCIONES' });
    const grupo = await crearEnCarta(ctx, A().t.admin, '/carta/grupos-modificadores', {
      nombre: `Extras R6 ${randomUUID().slice(0, 8)}`,
      seleccion: 'UNICA',
      obligatorio: false,
      modificadores: [
        { nombre: 'Doble carne', precioExtra: '5.00', productoId: l },
        { nombre: 'Sin cebolla', precioExtra: '0.00' },
      ],
    });
    const opcion1 = grupo.modificadores!.find((o) => o.nombre === 'Doble carne')!.id;
    const opcion2 = grupo.modificadores!.find((o) => o.nombre === 'Sin cebolla')!.id;
    const nombreNuevo = `Extras ${randomUUID().slice(0, 8)}`;

    // Un grupo sin confirmar con el nombre nuevo: el PATCH del grupo espera al escribir el suyo.
    await ajeno.query('BEGIN');
    try {
      await ajeno.query('SELECT fijar_contexto_empresa($1)', [A().empresaId]);
      await ajeno.query(`SELECT fijar_contexto_actor(NULL, NULL, NULL, 'prueba-ronda6')`);
      await ajeno.query(
        `INSERT INTO grupo_modificadores (empresa_id, nombre, seleccion, minimo, maximo, activo, creado_en, actualizado_en)
         VALUES ($1, $2, 'UNICA', 0, 1, true, now(), now())`,
        [A().empresaId, nombreNuevo],
      );

      const deElGrupo = llamar(ctx, A().t.admin, {
        metodo: 'patch',
        ruta: `/carta/grupos-modificadores/${grupo.id}`,
        cuerpo: {
          nombre: nombreNuevo,
          modificadores: [
            { id: opcion1, nombre: 'Doble carne XL', precioExtra: '5.00', productoId: l },
            { id: opcion2, nombre: 'Sin cebolla', precioExtra: '0.00', productoId: null },
          ],
        },
      }).then((r) => r);
      await dormir(1500);
      const deElProducto = patchProducto(A(), l, { gruposModificadores: [grupo.id] });
      await dormir(1500);
      await ajeno.query('ROLLBACK');

      const [rGrupo, rProducto] = await Promise.all([deElGrupo, deElProducto]);
      expect(abrazosPropios(), 'abrazos mortales (40P01) de esta prueba').toBe(0);
      expect(rGrupo.status, `PATCH del grupo: ${rGrupo.text}`).toBe(200);
      expect(rProducto.status, `PATCH del producto: ${rProducto.text}`).toBe(200);
    } finally {
      await ajeno.query('ROLLBACK').catch(() => undefined);
    }
  });
});
