// Historia 007, entrega 7b (T28) · prueba del desarrollador (no protegida) de la migración
// `202612060001-inventario-compras`: aplicada sobre una base nueva crea las tres tablas con RLS forzada, su política y
// los privilegios de "Cambios al modelo de datos"; revertida deja el esquema idéntico al de antes y vuelta a aplicar,
// idéntico al de después. Los datos y las restricciones de filas están en `proveedores.spec.ts`.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  crearBaseNueva,
  migrarHasta,
  revertirHasta,
  type BaseNueva,
} from '../acceso/fabrica-plataforma';
import { abrirCliente } from '../utilidades';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const ULTIMA_ANTERIOR = '202612010003';
const MIGRACION = '202612060001';
const TABLAS = ['proveedor', 'ingreso_mercaderia', 'ingreso_mercaderia_linea'] as const;

let base: BaseNueva;

beforeAll(async () => {
  base = await crearBaseNueva('m007b');
});
afterAll(async () => {
  await base?.eliminar();
});

/** Todo el esquema `public` que importa (columnas, restricciones, índices, políticas, privilegios, triggers y funciones). */
async function esquema(cliente: Client): Promise<string> {
  const consultas = {
    columnas: `SELECT c.relname AS tabla, a.attname AS columna, format_type(a.atttypid, a.atttypmod) AS tipo,
                      a.attnotnull AS no_nula, pg_get_expr(d.adbin, d.adrelid) AS defecto
                 FROM pg_attribute a
                 JOIN pg_class c ON c.oid = a.attrelid
                 LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
                WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
                ORDER BY 1, 2`,
    restricciones: `SELECT conrelid::regclass::text AS tabla, conname, pg_get_constraintdef(oid) AS definicion
                      FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`,
    indices: `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`,
    politicas: `SELECT tablename, policyname, roles::text, cmd, qual, with_check
                  FROM pg_policies WHERE schemaname = 'public' ORDER BY 1, 2`,
    rls: `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
           WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1`,
    privilegios: `SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
                   WHERE table_schema = 'public' AND grantee LIKE 'restaurante_%' ORDER BY 1, 2, 3`,
    triggers: `SELECT tgrelid::regclass::text AS tabla, tgname FROM pg_trigger
                WHERE NOT tgisinternal AND tgrelid::regclass::text IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public')
                ORDER BY 1, 2`,
    funciones: `SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1`,
  };
  const resultado: Record<string, unknown[]> = {};
  for (const [nombre, sql] of Object.entries(consultas)) {
    resultado[nombre] = (await cliente.query(sql)).rows;
  }
  return JSON.stringify(resultado);
}

async function existentes(cliente: Client): Promise<string[]> {
  const r = await cliente.query<{ tabla: string }>(
    `SELECT tablename AS tabla FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1::text[])
      ORDER BY 1`,
    [[...TABLAS]],
  );
  return r.rows.map((f) => f.tabla);
}

describe('migración de compras de 7b', () => {
  it('sube, baja sin dejar rastro y vuelve a subir idéntica', async () => {
    await migrarHasta(base.base, ULTIMA_ANTERIOR);
    const admin = await abrirCliente('admin', base.base);
    try {
      expect(await existentes(admin)).toEqual([]);
      const antes = await esquema(admin);

      const aplicadas = await migrarHasta(base.base, MIGRACION);
      expect(aplicadas.map((n) => n.slice(0, 12))).toEqual([MIGRACION]);
      expect(await existentes(admin)).toEqual([...TABLAS].sort());
      const despues = await esquema(admin);

      const revertidas = await revertirHasta(base.base, MIGRACION);
      expect(revertidas.map((n) => n.slice(0, 12))).toEqual([MIGRACION]);
      expect(await existentes(admin)).toEqual([]);
      expect(await esquema(admin), 'revertida, el esquema es el de antes').toEqual(antes);

      await migrarHasta(base.base, MIGRACION);
      expect(await esquema(admin), 'vuelta a subir, el esquema es el de después').toEqual(despues);
    } finally {
      await admin.end();
    }
  });

  it('cada tabla tiene RLS forzada, sus dos políticas (empresa y plataforma, esta sin privilegios) y los privilegios de "Cambios al modelo de datos"', async () => {
    const admin = await abrirCliente('admin', base.base);
    try {
      const rls = await admin.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class
          WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`,
        [[...TABLAS]],
      );
      expect(rls.rows).toHaveLength(TABLAS.length);
      expect(rls.rows.every((f) => f.relrowsecurity && f.relforcerowsecurity)).toBe(true);
      const politicas = await admin.query<{ tablename: string; policyname: string }>(
        `SELECT tablename, policyname FROM pg_policies
          WHERE schemaname = 'public' AND tablename = ANY($1::text[]) ORDER BY 1, 2`,
        [[...TABLAS]],
      );
      expect(politicas.rows.map((f) => `${f.tablename}.${f.policyname}`)).toEqual([
        'ingreso_mercaderia.acceso_plataforma',
        'ingreso_mercaderia.aislamiento_empresa',
        'ingreso_mercaderia_linea.acceso_plataforma',
        'ingreso_mercaderia_linea.aislamiento_empresa',
        'proveedor.acceso_plataforma',
        'proveedor.aislamiento_empresa',
      ]);
      const privilegios = await admin.query<{
        table_name: string;
        grantee: string;
        privilege_type: string;
      }>(
        `SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
          WHERE table_schema = 'public' AND grantee LIKE 'restaurante_%' AND table_name = ANY($1::text[])
          ORDER BY 1, 2, 3`,
        [[...TABLAS]],
      );
      const deApi = (tabla: string) =>
        privilegios.rows
          .filter((f) => f.table_name === tabla && f.grantee === 'restaurante_api')
          .map((f) => f.privilege_type);
      expect(deApi('proveedor')).toEqual(['INSERT', 'SELECT', 'UPDATE']);
      expect(deApi('ingreso_mercaderia')).toEqual(['INSERT', 'SELECT', 'UPDATE']);
      expect(deApi('ingreso_mercaderia_linea')).toEqual(['INSERT', 'SELECT']);
      expect(privilegios.rows.filter((f) => f.grantee === 'restaurante_plataforma')).toEqual([]);
    } finally {
      await admin.end();
    }
  });
});
