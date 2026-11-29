// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7a (ruta crítica P2), falla 3 (criterio 21): el abrazo mortal entre pedidos y carta.
// Un envío que agota por stock un producto SIN estación (un componente de un combo) y, a la vez, el `PATCH` de ese combo con
// sus componentes (que bloquea `FOR UPDATE` los productos en orden de id) tomaban los candados de `producto` en otro
// orden: el `PATCH` retiene el componente y espera al combo que el envío ya tenía por su ítem, y el envío, que retiene el
// combo, espera al componente para agotarlo. Plan, "Decisiones tras la ronda 1": el envío toma un solo orden de candados
// (ascendente por id) sobre todos los productos que la comanda puede tocar, antes de insertar y de agotar.
//
// Reproducción determinista (como la del hallazgo F1 de 003, `test/carta/abrazo-patch-producto.spec.ts`): un cliente aparte
// retiene el candado de la fila de stock del componente, así que el envío, que ya insertó su ítem (y retiene el combo),
// queda esperando antes de agotar. Entonces entra el `PATCH` del combo, que toma el componente (el de id menor) y espera
// al combo. Al soltar el candado del cliente aparte no debe haber ningún abrazo mortal: el envío responde 201, el `PATCH`
// responde 200, ninguna conexión de esta prueba recibe un `40P01` y nadie recibe 409 ni 500.
//
// Cómo se cuentan los abrazos: igual que en 003, se cuentan los `40P01` que reciben las conexiones de este proceso
// observando `Query.prototype.handleError` de `pg` (`pg_stat_database.deadlocks` cuenta los de toda la base y los archivos
// de prueba corren en paralelo).
// Hoy falla: el envío o el `PATCH` terminan en un abrazo mortal (`40P01`, traducido a 409).
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  cargarOk,
  crearMundo,
  enviarCrudo,
  exigirEstado,
  fallasDelKardex,
  llamar,
  saldoDe,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let externo: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

/** `Query` de `pg` (la misma clase que usan Sequelize y los clientes de la prueba: un solo `pg` en el árbol). */
const Query = createRequire(__filename)('pg/lib/query') as {
  prototype: { handleError: (error: { code?: string }, conexion: unknown) => void };
};
const SQLSTATE_ABRAZO_MORTAL = '40P01';
const espiaErrores = vi.spyOn(Query.prototype, 'handleError');
/** Cuántos `40P01` recibieron las conexiones de este proceso desde el último `mockClear`. */
const abrazosPropios = (): number =>
  espiaErrores.mock.calls.filter(([error]) => error?.code === SQLSTATE_ABRAZO_MORTAL).length;

const dormir = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

beforeEach(() => {
  espiaErrores.mockClear();
});

beforeAll(async () => {
  admin = await abrirCliente('admin');
  externo = await abrirCliente('admin');
  // Varias conexiones: el envío y el PATCH deben estar a la vez dentro de sus transacciones.
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 6 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await externo?.query('ROLLBACK').catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await externo?.end();
});

/**
 * Un combo cuyo único componente es una porción SIN estación, con el componente de id menor que el combo (el orden de
 * bloqueo del `PATCH` es por id). Para no depender del azar de los UUID se crean tres candidatos y se queda el menor, y se
 * crean combos hasta que el combo tenga un id mayor que el del componente.
 */
async function armarCombo(): Promise<{ componente: string; combo: string }> {
  const candidatos: string[] = [];
  for (let i = 0; i < 3; i++) {
    const p = await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(c(), {
        nombre: `Porción sin estación ${randomBytes(4).toString('hex')}`,
        seVendeSolo: false,
        precio: undefined,
        estacionId: null,
        tipoControlStock: 'PORCIONES',
      }),
    );
    candidatos.push(p.id);
  }
  const componente = [...candidatos].sort()[0]!;
  for (let intento = 0; intento < 30; intento++) {
    const combo = await crearEnCarta(ctx, A().t.admin, '/carta/productos', {
      tipo: 'COMBO',
      nombre: `Combo del abrazo ${randomBytes(4).toString('hex')}`,
      familiaId: c().familiaId,
      precio: '20.00',
      tipoControlStock: 'SIN_CONTROL',
      componentes: [{ productoId: componente, cantidad: 1 }],
    });
    if (combo.id > componente) return { componente, combo: combo.id };
  }
  throw new Error('No se logró un combo con id mayor que el de su componente');
}

describe('falla 3 · un envío que agota un componente sin estación y el PATCH de su combo no se abrazan', () => {
  it('el envío (201) y el PATCH del combo con componentes (200) terminan los dos, sin 409 ni 500 y sin ningún 40P01', async () => {
    const { componente, combo } = await armarCombo();
    await cargarOk(ctx, A().t.cocina, [{ productoId: componente, cantidad: 3 }]);

    await externo.query('BEGIN');
    // Retiene la fila de stock del componente: el envío insertará su ítem (y retendrá el combo) y se parará aquí, antes
    // de descontar y agotar el componente.
    await externo.query(
      'SELECT producto_id FROM stock_sucursal WHERE sucursal_id = $1 AND producto_id = $2 FOR UPDATE',
      [A().S1, componente],
    );
    try {
      const envio = enviarCrudo(A(), [{ productoId: combo, modificadorIds: [], cantidad: 3 }]);
      await dormir(1500);
      // El PATCH del combo: toma el componente (id menor) y espera al combo, que retiene el envío por su ítem.
      const patch = llamar(ctx, A().t.admin, {
        metodo: 'patch',
        ruta: `/carta/productos/${combo}`,
        cuerpo: { componentes: [{ productoId: componente, cantidad: 2 }] },
      }).then((r) => r);
      await dormir(1500);
      await externo.query('ROLLBACK');

      const [re, rp] = await Promise.all([envio, patch]);
      expect(re.status, `envío: ${re.text}`).toBe(201);
      expect(rp.status, `PATCH: ${rp.text}`).toBe(200);
    } finally {
      await externo.query('ROLLBACK').catch(() => undefined);
    }
    expect(abrazosPropios(), 'abrazos mortales (40P01) de esta prueba').toBe(0);

    // El envío descontó lo suyo y agotó el componente; el kardex cuadra.
    expect(await saldoDe(admin, A().S1, componente)).toBe(0);
    expect(await agotadoDe(admin, A().S1, componente)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    const combos = await llamar(ctx, A().t.admin, {
      metodo: 'get',
      ruta: `/carta/productos/${combo}`,
    });
    exigirEstado(combos, 200, 'el combo después del PATCH');
    expect(combos.body.componentes).toEqual([
      expect.objectContaining({ productoId: componente, cantidad: 2 }),
    ]);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});

describe('el medidor de abrazos propios', () => {
  it('ve un 40P01 provocado por dos conexiones de esta prueba (si no, el cero de arriba no probaría nada)', async () => {
    const clave1 = randomBytes(4).readInt32BE();
    const clave2 = randomBytes(4).readInt32BE();
    const a = await abrirCliente('admin');
    const b = await abrirCliente('admin');
    try {
      await a.query('BEGIN');
      await b.query('BEGIN');
      await a.query('SELECT pg_advisory_xact_lock($1)', [clave1]);
      await b.query('SELECT pg_advisory_xact_lock($1)', [clave2]);
      const deA = a.query('SELECT pg_advisory_xact_lock($1)', [clave2]);
      await dormir(200);
      const deB = b.query('SELECT pg_advisory_xact_lock($1)', [clave1]);
      const resultados = await Promise.allSettled([deA, deB]);
      const rechazados = resultados.filter((r) => r.status === 'rejected');
      expect(rechazados).toHaveLength(1);
      expect((rechazados[0] as PromiseRejectedResult).reason).toMatchObject({
        code: SQLSTATE_ABRAZO_MORTAL,
      });
    } finally {
      await a.query('ROLLBACK').catch(() => undefined);
      await b.query('ROLLBACK').catch(() => undefined);
      await a.end();
      await b.end();
    }
    expect(abrazosPropios()).toBe(1);
  });
});
