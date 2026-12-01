// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 8a, falla F2 (criterios 36, 39 y 60; plan, "Orden de los cerrojos" y "Decisiones
// tras la ronda 1"): el abrazo mortal entre confirmar un delivery con costo de envío y reordenar la familia del producto
// de envío. Confirmar toma `FOR KEY SHARE` de los productos de las líneas en una pasada ascendente por id (el envío de
// 004, con las rondas 3 y 4 de 007) y **después** el del producto de envío (el cargo); `PUT /carta/familias/:id/
// productos/orden` bloquea `FOR UPDATE` todos los productos de la familia, también en orden ascendente. Si el producto de
// envío tiene un id menor que el de la línea, los dos toman los candados en direcciones opuestas.
//
// Reproducción determinista (como `ronda1-abrazo-pedidos-carta.spec.ts` de 007): un cliente aparte retiene `FOR KEY
// SHARE` el producto de la línea. El reordenamiento toma el producto de envío (id menor) y espera al de la línea; entonces
// entra la confirmación, que toma el de la línea (`KEY SHARE` es compatible con el del cliente aparte) y espera al de
// envío, que retiene el reordenamiento. Al soltar el cliente aparte ninguna operación debe haber terminado en abrazo
// mortal (`40P01`, traducido a 409 `CONFLICTO` o a 500): la confirmación responde 200 y el reordenamiento responde 200.
// Se prueba también el orden contrario de los ids (el producto de envío con id mayor), que hoy no se abraza y no debe
// empezar a hacerlo.
//
// Cómo se cuentan los abrazos: igual que en 003 y 007, se cuentan los `40P01` que reciben las conexiones de este proceso
// observando `Query.prototype.handleError` de `pg` (`pg_stat_database.deadlocks` cuenta los de toda la base).
// Hoy falla (con el producto de envío de id menor): una de las dos operaciones termina en un abrazo mortal.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  configDeEjemplo,
  confirmar,
  crearOk,
  cuentaDe,
  cuerpoW1,
  exigirEstado,
  guardarDelivery,
  llamar,
  lineasTalCual,
  prepararMundo,
  s1,
  ventanaNueva,
  type AppInventario,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let externo: Client;
let w: MundoDelivery;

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

beforeAll(async () => {
  admin = await abrirCliente('admin');
  externo = await abrirCliente('admin');
  // Varias conexiones: la confirmación y el reordenamiento deben estar a la vez dentro de sus transacciones.
  ctx = await arrancarDelivery({ poolMax: 6 });
  w = await prepararMundo(ctx);
});

afterAll(async () => {
  await externo?.query('ROLLBACK').catch(() => undefined);
  await w?.cierres.cerrarTodo().catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await externo?.end();
});

beforeEach(async () => {
  espiaErrores.mockClear();
  await ventanaNueva(w);
  await normalizar(w.A.base, admin);
});

interface Escena {
  familiaId: string;
  /** El producto de la línea del pedido (vendible, 40.00). */
  linea: string;
  /** El producto con el que se cobra el envío. */
  envio: string;
}

/**
 * Una familia nueva con varios productos de línea y varios candidatos a producto de envío, y de ellos el par pedido: con
 * `envioMenor`, el producto de envío con id MENOR que el de la línea; si no, MAYOR. No se depende del azar de los UUID:
 * se crean cinco de cada y se elige el par; si no existe, se crean más.
 */
async function armarEscena(envioMenor: boolean): Promise<Escena> {
  const e = w.A;
  const token = e.base.t.admin;
  const familia = await crearEnCarta(ctx, token, '/carta/familias', {
    nombre: `Familia del abrazo ${randomBytes(4).toString('hex')}`,
  });
  const lineas: string[] = [];
  const envios: string[] = [];
  for (let intento = 0; intento < 8; intento++) {
    for (let i = 0; i < 5; i++) {
      const linea = await crearEnCarta(
        ctx,
        token,
        '/carta/productos',
        simpleNuevo(e.base.carta, {
          nombre: `Plato del abrazo ${randomBytes(4).toString('hex')}`,
          familiaId: familia.id,
          precio: '40.00',
          tipoControlStock: 'SIN_CONTROL',
        }),
      );
      lineas.push(linea.id);
      const envio = await crearEnCarta(ctx, token, '/carta/productos', {
        tipo: 'SIMPLE',
        nombre: `Envío del abrazo ${randomBytes(4).toString('hex')}`,
        familiaId: familia.id,
        seVendeSolo: false,
        afectacionIgv: 'GRAVADO',
        estacionId: null,
        tipoControlStock: 'SIN_CONTROL',
      });
      envios.push(envio.id);
    }
    const menorEnvio = [...envios].sort()[0]!;
    const mayorEnvio = [...envios].sort().at(-1)!;
    const menorLinea = [...lineas].sort()[0]!;
    const mayorLinea = [...lineas].sort().at(-1)!;
    if (envioMenor && menorEnvio < mayorLinea) {
      return { familiaId: familia.id, linea: mayorLinea, envio: menorEnvio };
    }
    if (!envioMenor && mayorEnvio > menorLinea) {
      return { familiaId: familia.id, linea: menorLinea, envio: mayorEnvio };
    }
  }
  throw new Error('No se logró el par de ids pedido');
}

async function correrEscena(envioMenor: boolean): Promise<void> {
  const { familiaId, linea, envio } = await armarEscena(envioMenor);
  expect(envioMenor ? envio < linea : envio > linea, 'el orden de los ids de la escena').toBe(true);
  // Ese producto de envío es el de la sucursal (S1) desde ahora.
  const lugar = s1(w.A);
  await guardarDelivery(ctx, w.A.base.t.admin, lugar.sucursalId, configDeEjemplo(envio));

  const cuerpo = cuerpoW1(w.A, {
    lineas: [{ productoId: linea, modificadorIds: [], cantidad: 1 }],
  });
  const pedido = await crearOk(ctx, lugar, cuerpo);
  // Los productos de la familia, en el orden de hoy; el nuevo orden es el inverso (un cambio real).
  const ids = (
    await admin.query<{ id: string }>(
      'SELECT id FROM producto WHERE familia_id = $1 ORDER BY orden, id',
      [familiaId],
    )
  ).rows.map((f) => f.id);

  await externo.query('BEGIN');
  // Retiene el producto de la línea: el reordenamiento (`FOR UPDATE`) tomará el de envío (id menor) y esperará aquí,
  // mientras la confirmación (`FOR KEY SHARE`, compatible con el de este cliente) lo toma y pasa a pedir el de envío.
  await externo.query('SELECT id FROM producto WHERE id = $1 FOR KEY SHARE', [linea]);
  try {
    const reordenar = llamar(ctx, w.A.base.t.admin, {
      metodo: 'put',
      ruta: `/carta/familias/${familiaId}/productos/orden`,
      cuerpo: { ids: [...ids].reverse() },
    }).then((r) => r);
    await dormir(1500);
    const confirmacion = confirmar(ctx, w.A.base.t.cajero, pedido.id, {
      lineas: lineasTalCual(cuerpo),
    }).then((r) => r);
    // Tiempo de sobra para que la base detecte un abrazo (`deadlock_timeout`, 1 s por defecto).
    await dormir(3500);
    await externo.query('ROLLBACK');

    const [rc, rr] = await Promise.all([confirmacion, reordenar]);
    expect(rc.status, `confirmar: ${rc.text}`).toBe(200);
    expect(rr.status, `reordenar: ${rr.text}`).toBe(200);
  } finally {
    await externo.query('ROLLBACK').catch(() => undefined);
  }
  expect(abrazosPropios(), 'abrazos mortales (40P01) de esta prueba').toBe(0);

  // La confirmación hizo su trabajo completo: la orden abierta con la línea y el cargo de envío (40.00 + 5.00).
  const cuenta = await cuentaDe(ctx, w.A.base.t.cajero, pedido.id);
  exigirEstado(cuenta, 200, 'la cuenta del pedido confirmado');
  expect(cuenta.body.estado).toBe('ABIERTA');
  expect(cuenta.body.lineas).toHaveLength(2);
  expect(cuenta.body.totales.total).toBe('45.00');
  // El reordenamiento aplicó el orden pedido.
  const despues = (
    await admin.query<{ id: string }>(
      'SELECT id FROM producto WHERE familia_id = $1 ORDER BY orden, id',
      [familiaId],
    )
  ).rows.map((f) => f.id);
  expect(despues).toEqual([...ids].reverse());
}

describe('F2 · confirmar un delivery con costo y reordenar la familia del producto de envío no se abrazan', () => {
  it('con el producto de envío de id MENOR que el de la línea: la confirmación (200) y el reordenamiento (200) terminan, sin 409 ni 500 y sin ningún 40P01', async () => {
    await correrEscena(true);
  });

  it('con el producto de envío de id MAYOR que el de la línea: las dos terminan, sin ningún 40P01 (el orden ascendente ya era seguro y debe seguir siéndolo)', async () => {
    await correrEscena(false);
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
