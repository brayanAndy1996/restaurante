// spec: 007-inventario (pruebas protegidas)
//
// P2 · Criterio 19 (ruta crítica): las réplicas de un envío no descuentan dos veces.
// - la misma `Idempotency-Key`, o el mismo `id` de envío con otra clave u otra sesión, devuelve el mismo envío sin crear
//   movimientos ni cambiar saldos: el saldo se descuenta una vez;
// - diez envíos concurrentes con el mismo `id` dejan exactamente un movimiento VENTA por producto;
// - la base lo garantiza además con un índice único por (origen ENVIO, id del envío, producto, tipo): un segundo intento
//   de registrar la misma venta falla y revierte su transacción.
// Hoy falla: el puerto real lanza "No implementado" y las tablas de inventario no existen.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { enTransaccion, errorDe } from '../aislamiento/fabrica';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  conEventos,
  crearMundo,
  enviarCrudo,
  enviarOk,
  esperarError,
  fallasDelKardex,
  fijarSaldos,
  kardexDe,
  lineasE1,
  normalizar,
  ordenNueva,
  saldoDe,
  stockInicial,
  ultimoNumero,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
  type Res,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let apiCliente: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  apiCliente = await abrirCliente('api');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  await stockInicial(A());
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
  await apiCliente?.end();
});

beforeEach(async () => normalizar(A(), admin));

const PRODUCTOS_E1 = () => [c().hamburguesa, c().cervezaPilsen, c().huevoFrito, c().gaseosa];
const SALDOS_TRAS_E1 = () => [7, 21, 29, 10];

/** Cuántos movimientos VENTA tiene un envío y los saldos finales de sus cuatro productos. */
async function estadoDelEnvio(envioId: string) {
  const ventas = await admin.query(
    `SELECT producto_id, count(*)::int AS n FROM movimiento_kardex
      WHERE origen = 'ENVIO' AND origen_id = $1 AND tipo = 'VENTA' GROUP BY producto_id`,
    [envioId],
  );
  const porProducto = Object.fromEntries(
    ventas.rows.map((r: { producto_id: string; n: number }) => [r.producto_id, r.n]),
  );
  const saldos = await Promise.all(PRODUCTOS_E1().map((p) => saldoDe(admin, A().S1, p)));
  return { porProducto, saldos };
}

describe('criterio 19 · réplicas de un envío', () => {
  it('la misma Idempotency-Key y el mismo cuerpo devuelven el mismo envío y el saldo se descuenta una vez', async () => {
    const ordenId = await ordenNueva(A());
    const claveDelEnvio = randomUUID();
    const primera = await enviarCrudo(A(), lineasE1(A()), { ordenId, clave: claveDelEnvio });
    expect(primera.status, primera.text).toBe(201);
    const numeros = await Promise.all(PRODUCTOS_E1().map((p) => ultimoNumero(admin, A().S1, p)));
    const { resultado: replica, eventos } = await conEventos(ctx, () =>
      enviarCrudo(A(), lineasE1(A()), {
        ordenId,
        id: primera.envioId,
        clave: claveDelEnvio,
      }),
    );
    expect(replica.status, replica.text).toBe(201);
    expect(replica.body).toEqual(primera.body);
    expect(eventos).toEqual([]);
    expect(await Promise.all(PRODUCTOS_E1().map((p) => ultimoNumero(admin, A().S1, p)))).toEqual(
      numeros,
    );
    const estado = await estadoDelEnvio(primera.envioId);
    expect(estado.saldos).toEqual(SALDOS_TRAS_E1());
    expect(Object.values(estado.porProducto)).toEqual([1, 1, 1, 1]);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('el mismo id de envío con otra clave devuelve el envío guardado sin descontar de nuevo', async () => {
    const ordenId = await ordenNueva(A());
    const primera = await enviarCrudo(A(), lineasE1(A()), { ordenId });
    expect(primera.status, primera.text).toBe(201);
    const replica = await enviarCrudo(A(), lineasE1(A()), {
      ordenId,
      id: primera.envioId,
      clave: randomUUID(),
    });
    expect(replica.status, replica.text).toBe(201);
    expect(replica.body).toEqual(primera.body);
    const estado = await estadoDelEnvio(primera.envioId);
    expect(estado.saldos).toEqual(SALDOS_TRAS_E1());
    expect(Object.values(estado.porProducto)).toEqual([1, 1, 1, 1]);
  });

  it('el mismo id con otra clave y otra sesión (otro Mozo) tampoco descuenta de nuevo', async () => {
    const ordenId = await ordenNueva(A());
    const primera = await enviarCrudo(A(), lineasE1(A()), { ordenId, token: A().t.mozo });
    expect(primera.status, primera.text).toBe(201);
    const replica = await enviarCrudo(A(), lineasE1(A()), {
      ordenId,
      id: primera.envioId,
      clave: randomUUID(),
      token: A().t.mozo2,
    });
    expect(replica.status, replica.text).toBe(201);
    expect(replica.body).toEqual(primera.body);
    const estado = await estadoDelEnvio(primera.envioId);
    expect(estado.saldos).toEqual(SALDOS_TRAS_E1());
    expect(Object.values(estado.porProducto)).toEqual([1, 1, 1, 1]);
    // El autor sigue siendo quien envió primero.
    const kardex = await kardexDe(admin, A().S1, c().hamburguesa);
    expect(kardex.at(-1)).toMatchObject({
      tipo: 'VENTA',
      origen_id: primera.envioId,
      creado_por_usuario_id: A().personas.mozo.id,
    });
  });

  it('un envío rechazado por stock y repetido con la misma clave sigue rechazado y no deja movimientos', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 2 });
    const ordenId = await ordenNueva(A());
    const id = randomUUID();
    const clave = randomUUID();
    const antes = await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE empresa_id = $1`,
      [A().empresaId],
    );
    for (let i = 0; i < 2; i++) {
      const res = await enviarCrudo(A(), lineasE1(A()), { ordenId, id, clave });
      esperarError(res, 422, 'STOCK_INSUFICIENTE');
    }
    const despues = await admin.query(
      `SELECT count(*)::int AS n FROM movimiento_kardex WHERE empresa_id = $1`,
      [A().empresaId],
    );
    expect(despues.rows[0].n).toBe(antes.rows[0].n);
  });
});

describe('criterio 19 · diez envíos concurrentes con el mismo id', () => {
  it('dejan exactamente un movimiento VENTA por producto y los saldos de un solo envío', async () => {
    const ordenId = await ordenNueva(A());
    const envioId = randomUUID();
    const lineas = lineasE1(A());
    const respuestas: Res[] = await Promise.all(
      Array.from({ length: 10 }, (_v, i) =>
        enviarCrudo(A(), lineas, {
          ordenId,
          id: envioId,
          clave: randomUUID(),
          token: i % 2 === 0 ? A().t.mozo : A().t.mozo2,
        }),
      ),
    );
    const cuerpos: unknown[] = [];
    let conflictos = 0;
    for (const r of respuestas) {
      if (r.status === 201) cuerpos.push(r.body);
      else {
        // Un bloqueo traducido a CONFLICTO se puede repetir y entonces responde con el mismo envío.
        esperarError(r, 409, 'CONFLICTO');
        conflictos += 1;
      }
    }
    for (let i = 0; i < conflictos; i++) {
      const repetida = await enviarCrudo(A(), lineas, {
        ordenId,
        id: envioId,
        clave: randomUUID(),
      });
      expect(repetida.status, repetida.text).toBe(201);
      cuerpos.push(repetida.body);
    }
    expect(cuerpos.length).toBeGreaterThanOrEqual(1);
    for (const cuerpo of cuerpos) expect(cuerpo).toEqual(cuerpos[0]);

    const estado = await estadoDelEnvio(envioId);
    expect(estado.saldos).toEqual(SALDOS_TRAS_E1());
    expect(estado.porProducto).toEqual({
      [c().hamburguesa]: 1,
      [c().cervezaPilsen]: 1,
      [c().huevoFrito]: 1,
      [c().gaseosa]: 1,
    });
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});

describe('criterio 19 · la base garantiza un solo VENTA por (envío, producto)', () => {
  it('copiar un movimiento VENTA de un envío con otro número falla por unicidad y revierte la transacción', async () => {
    const e = await enviarOk(A(), lineasE1(A()));
    const antes = await kardexDe(admin, A().S1, c().hamburguesa);
    const error = await errorDe(
      enTransaccion(apiCliente, A().empresaId, async () => {
        await apiCliente.query(
          `INSERT INTO movimiento_kardex
           SELECT (jsonb_populate_record(NULL::movimiento_kardex,
                     to_jsonb(k) || jsonb_build_object('id', gen_random_uuid(), 'numero', k.numero + 1))).*
             FROM movimiento_kardex k
            WHERE k.origen = 'ENVIO' AND k.origen_id = $1 AND k.producto_id = $2 AND k.tipo = 'VENTA'`,
          [e.envioId, c().hamburguesa],
        );
      }),
    );
    expect(error.code).toBe('23505');
    expect(await kardexDe(admin, A().S1, c().hamburguesa)).toEqual(antes);
  });
});
