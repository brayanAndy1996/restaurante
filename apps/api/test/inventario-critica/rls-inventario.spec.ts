// spec: 007-inventario (pruebas protegidas)
//
// P3 (parte 1) · Aislamiento entre empresas de las tablas nuevas de 7a, por SQL (ruta crítica), criterio 59 (y los
// privilegios del criterio 48 que lo acompañan):
// - para `inventario_sucursal`, `stock_sucursal`, `movimiento_kardex` y `operacion_stock`, con el contexto de A y un actor
//   de A fijado, no se leen, actualizan ni borran filas de B por sucursal ni sin `WHERE`, y no se insertan filas con el
//   `empresa_id` de B. El rechazo es el de la política RLS ("row-level security"), no el de "contexto de actor ausente",
//   que también es 42501. Donde `spec.md` no da un privilegio a `restaurante_api` (ninguna tabla tiene DELETE;
//   `movimiento_kardex` y `operacion_stock` tampoco UPDATE), la sentencia se rechaza por permisos.
// Las empresas se dan de alta por la API real, su carta se siembra por las rutas de 003 y las filas de las cuatro tablas
// salen de las rutas públicas de inventario (reglas, carga, ajuste y envío), nunca de SQL.
// Hoy falla: las tablas no existen y las rutas de inventario responden 500 ("No implementado").
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enTransaccion, errorDe } from '../aislamiento/fabrica';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  bloquearUnidades,
  crearMundo,
  enviarOk,
  lineasE1,
  stockInicial,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 600_000 });

const TABLAS = [
  'inventario_sucursal',
  'stock_sucursal',
  'movimiento_kardex',
  'operacion_stock',
] as const;
type Tabla = (typeof TABLAS)[number];
type Privilegio = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';

/** Privilegios de `restaurante_api` según "Cambios al modelo de datos" de `spec.md`. */
const PRIVILEGIOS: Record<Tabla, Privilegio[]> = {
  inventario_sucursal: ['SELECT', 'INSERT', 'UPDATE'],
  stock_sucursal: ['SELECT', 'INSERT', 'UPDATE'],
  movimiento_kardex: ['SELECT', 'INSERT'],
  operacion_stock: ['SELECT', 'INSERT'],
};

let ctx: AppInventario;
let admin: Client;
let apiCliente: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const B = (): MundoEmpresa => mundo.B!;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  apiCliente = await abrirCliente('api');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 3 });
  mundo = await crearMundo(ctx, { conB: true });
  // Las dos empresas dejan filas en las cuatro tablas por las rutas públicas.
  for (const empresa of [A(), B()]) {
    await bloquearUnidades(empresa, true);
    await stockInicial(empresa);
    await enviarOk(empresa, lineasE1(empresa));
  }
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
  await apiCliente?.end();
});

const cuenta = async (tabla: Tabla, empresaId: string): Promise<number> =>
  Number(
    (
      await admin.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${tabla} WHERE empresa_id = $1`,
        [empresaId],
      )
    ).rows[0]!.n,
  );

const fotoDe = async (tabla: Tabla, empresaId: string) =>
  (
    await admin.query(
      `SELECT to_jsonb(t) AS fila FROM ${tabla} t WHERE empresa_id = $1 ORDER BY to_jsonb(t)::text`,
      [empresaId],
    )
  ).rows.map((f) => f.fila);

const sucursalesDe = (m: MundoEmpresa): string[] => [m.S1, m.S2, ...(m.S3 ? [m.S3] : [])];

/** Transacción de `restaurante_api` con el actor `prueba` y el contexto de `empresaId`; siempre se revierte. */
const comoApi = <T>(empresaId: string, fn: () => Promise<T>) =>
  enTransaccion(apiCliente, empresaId, fn);

async function exigirSinPermiso(promesa: Promise<unknown>): Promise<void> {
  const error = await errorDe(promesa);
  expect(error.code, error.message).toBe('42501');
  expect(error.message).toMatch(/permission denied/);
}

describe('criterio 59 · las cuatro tablas de 7a existen y las rutas públicas dejaron filas en cada una', () => {
  it('inventario_sucursal, stock_sucursal, movimiento_kardex y operacion_stock tienen filas de A y de B', async () => {
    const faltan: string[] = [];
    for (const tabla of TABLAS) {
      const r = await admin.query<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, [
        `public.${tabla}`,
      ]);
      if (r.rows[0]!.t === null) faltan.push(tabla);
    }
    expect(faltan, `Faltan las tablas: ${faltan.join(', ')}`).toEqual([]);
    for (const tabla of TABLAS) {
      expect(await cuenta(tabla, A().empresaId), `${tabla} de A`).toBeGreaterThan(0);
      expect(await cuenta(tabla, B().empresaId), `${tabla} de B`).toBeGreaterThan(0);
    }
  });
});

describe.each(TABLAS)('criterio 59 · %s', (tabla) => {
  const puede = (privilegio: Privilegio) => PRIVILEGIOS[tabla].includes(privilegio);

  it('lectura: con el contexto de A no se leen filas de B por sucursal, por empresa ni sin WHERE, y sí las de A', async () => {
    const totalA = await cuenta(tabla, A().empresaId);
    const totalB = await cuenta(tabla, B().empresaId);
    await comoApi(A().empresaId, async () => {
      const todas = await apiCliente.query<{ empresa_id: string; n: string }>(
        `SELECT empresa_id, count(*)::text AS n FROM ${tabla} GROUP BY empresa_id`,
      );
      expect(todas.rows).toEqual([{ empresa_id: A().empresaId, n: String(totalA) }]);
      const porSucursal = await apiCliente.query(
        `SELECT 1 FROM ${tabla} WHERE sucursal_id = ANY($1::uuid[])`,
        [sucursalesDe(B())],
      );
      expect(porSucursal.rows).toEqual([]);
      const deB = await apiCliente.query(`SELECT 1 FROM ${tabla} WHERE empresa_id = $1`, [
        B().empresaId,
      ]);
      expect(deB.rows).toEqual([]);
    });
    // Control: con el contexto de B se ven sus propias filas.
    await comoApi(B().empresaId, async () => {
      const propias = await apiCliente.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${tabla}`,
      );
      expect(propias.rows[0]!.n).toBe(String(totalB));
    });
  });

  it('actualización: no toca filas de B (por sucursal ni sin WHERE) y cambiar el dueño a B falla por la política', async () => {
    const totalA = await cuenta(tabla, A().empresaId);
    const antesB = await fotoDe(tabla, B().empresaId);
    await comoApi(A().empresaId, async () => {
      if (!puede('UPDATE')) {
        await exigirSinPermiso(apiCliente.query(`UPDATE ${tabla} SET empresa_id = empresa_id`));
        return;
      }
      const porSucursal = await apiCliente.query(
        `UPDATE ${tabla} SET empresa_id = empresa_id WHERE sucursal_id = ANY($1::uuid[])`,
        [sucursalesDe(B())],
      );
      expect(porSucursal.rowCount).toBe(0);
      const sinWhere = await apiCliente.query<{ empresa_id: string }>(
        `UPDATE ${tabla} SET empresa_id = empresa_id RETURNING empresa_id`,
      );
      expect(sinWhere.rowCount).toBe(totalA);
      expect(sinWhere.rows.every((f) => f.empresa_id === A().empresaId)).toBe(true);
      await apiCliente.query('SAVEPOINT dueno');
      const cambio = await errorDe(
        apiCliente.query(`UPDATE ${tabla} SET empresa_id = $1 WHERE sucursal_id = $2`, [
          B().empresaId,
          A().S1,
        ]),
      );
      expect(cambio.code, cambio.message).toBe('42501');
      expect(cambio.message).toMatch(/row-level security/);
      await apiCliente.query('ROLLBACK TO SAVEPOINT dueno');
    });
    expect(await fotoDe(tabla, B().empresaId)).toEqual(antesB);
  });

  it('borrado: la API no tiene DELETE en la tabla y el intento se rechaza por permisos, sin tocar a B ni a A', async () => {
    const totalA = await cuenta(tabla, A().empresaId);
    const antesB = await fotoDe(tabla, B().empresaId);
    expect(
      puede('DELETE'),
      'la tabla "Cambios al modelo de datos" no da DELETE a restaurante_api',
    ).toBe(false);
    await comoApi(A().empresaId, async () => {
      await apiCliente.query('SAVEPOINT sin_where');
      await exigirSinPermiso(apiCliente.query(`DELETE FROM ${tabla}`));
      await apiCliente.query('ROLLBACK TO SAVEPOINT sin_where');
      await exigirSinPermiso(
        apiCliente.query(`DELETE FROM ${tabla} WHERE sucursal_id = ANY($1::uuid[])`, [
          sucursalesDe(B()),
        ]),
      );
    });
    expect(await fotoDe(tabla, B().empresaId)).toEqual(antesB);
    expect(await cuenta(tabla, A().empresaId), 'A conserva sus filas').toBe(totalA);
  });

  it('inserción: una fila con el empresa_id de B falla por la política RLS (con el actor fijado) y no se crea', async () => {
    const antesB = await fotoDe(tabla, B().empresaId);
    // Copia de una fila de A con otro id y empresa_id = B (jsonb_populate_record sirve para cualquier tabla).
    const copiar = `INSERT INTO ${tabla}
      SELECT (jsonb_populate_record(NULL::${tabla},
               to_jsonb(x) || jsonb_build_object('id', gen_random_uuid()::text, 'empresa_id', $1::text))).*
        FROM ${tabla} x WHERE x.empresa_id = $2 LIMIT 1`;
    await comoApi(A().empresaId, async () => {
      const error = await errorDe(apiCliente.query(copiar, [B().empresaId, A().empresaId]));
      expect(error.code, error.message).toBe('42501');
      expect(error.message).toMatch(/row-level security/);
      expect(error.message).not.toMatch(/contexto de actor ausente/);
    });
    expect(await fotoDe(tabla, B().empresaId)).toEqual(antesB);
  });
});

describe('criterio 59 · privilegios de restaurante_api', () => {
  it.each(TABLAS)(
    '%s tiene exactamente los privilegios de "Cambios al modelo de datos"',
    async (tabla) => {
      const privilegios: Privilegio[] = [];
      for (const privilegio of ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const) {
        const r = await admin.query<{ ok: boolean }>(
          `SELECT has_table_privilege('restaurante_api', $1, $2) AS ok`,
          [`public.${tabla}`, privilegio],
        );
        if (r.rows[0]!.ok) privilegios.push(privilegio);
      }
      expect(privilegios).toEqual(PRIVILEGIOS[tabla]);
    },
  );
});
