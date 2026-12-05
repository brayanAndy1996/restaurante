// Historia 008 · para llevar y delivery, grupo C1 (T6) · prueba del desarrollador (no protegida) de las migraciones
// `202612010001-orden-pedidos`, `202612010002-delivery` y `202612010003-impresion-pedido`: aplicadas sobre una base nueva
// crean lo que dice "Cambios al modelo de datos"; revertidas dejan el esquema idéntico al de antes y vueltas a aplicar,
// idéntico al de después; y los `down` se niegan si hay datos que no podrían volver atrás.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  crearBaseNueva,
  migracionesEjecutadas,
  migrarHasta,
  revertirHasta,
  type BaseNueva,
} from '../acceso/fabrica-plataforma';
import { abrirCliente } from '../utilidades';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const ULTIMA_ANTERIOR = '202611300004';
const PRIMERA_008 = '202612010001';
const ULTIMA_008 = '202612010003';
const TABLAS = [
  'contador_pedido',
  'delivery_sucursal',
  'tarifa_envio',
  'plantilla_mensaje',
  'cliente',
  'cliente_direccion',
  'entrega',
  'pedido_web',
] as const;

let base: BaseNueva;

beforeAll(async () => {
  base = await crearBaseNueva('m008');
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

/** Corre `fn` con los disparadores y las llaves foráneas apagados (solo el administrador de la base puede), para sembrar. */
async function sinDisparadores(cliente: Client, fn: () => Promise<void>): Promise<void> {
  await cliente.query('BEGIN');
  try {
    await cliente.query('SET LOCAL session_replication_role = replica');
    await fn();
    await cliente.query('COMMIT');
  } catch (error) {
    await cliente.query('ROLLBACK');
    throw error;
  }
}

describe('migraciones de 008 (8a, grupo C1)', () => {
  it('suben, bajan sin dejar rastro y vuelven a subir idénticas', async () => {
    await migrarHasta(base.base, ULTIMA_ANTERIOR);
    const admin = await abrirCliente('admin', base.base);
    try {
      expect(await existentes(admin)).toEqual([]);
      const antes = await esquema(admin);

      const aplicadas = await migrarHasta(base.base, ULTIMA_008);
      expect(aplicadas.map((n) => n.slice(0, 12))).toEqual([
        '202612010001',
        '202612010002',
        '202612010003',
      ]);
      expect(await existentes(admin)).toEqual([...TABLAS].sort());
      const despues = await esquema(admin);

      const revertidas = await revertirHasta(base.base, PRIMERA_008);
      expect(revertidas.map((n) => n.slice(0, 12))).toEqual([
        '202612010003',
        '202612010002',
        '202612010001',
      ]);
      expect(await existentes(admin)).toEqual([]);
      expect(await esquema(admin), 'revertidas, el esquema es el de antes').toEqual(antes);

      await migrarHasta(base.base, ULTIMA_008);
      expect(await esquema(admin), 'vueltas a subir, el esquema es el de después').toEqual(despues);
    } finally {
      await admin.end();
    }
  });

  it('cada tabla nueva tiene RLS forzada, su política y los privilegios de "Cambios al modelo de datos"', async () => {
    const admin = await abrirCliente('admin', base.base);
    try {
      const rls = await admin.query<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(
        `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
          WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`,
        [[...TABLAS]],
      );
      expect(rls.rows).toHaveLength(TABLAS.length);
      expect(rls.rows.every((f) => f.relrowsecurity && f.relforcerowsecurity)).toBe(true);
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
      for (const tabla of ['contador_pedido', 'delivery_sucursal', 'entrega', 'pedido_web']) {
        expect(deApi(tabla), tabla).toEqual(['INSERT', 'SELECT', 'UPDATE']);
      }
      for (const tabla of ['tarifa_envio', 'plantilla_mensaje', 'cliente', 'cliente_direccion']) {
        expect(deApi(tabla), tabla).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
      }
      expect(privilegios.rows.filter((f) => f.grantee === 'restaurante_plataforma')).toEqual([]);
    } finally {
      await admin.end();
    }
  });

  it('el `down` de la orden se niega si hay pedidos con número o en un estado nuevo, y no deja nada a medias', async () => {
    const admin = await abrirCliente('admin', base.base);
    const ordenId = randomUUID();
    try {
      await sinDisparadores(admin, async () => {
        await admin.query(
          `INSERT INTO orden (id, empresa_id, sucursal_id, tipo, canal, estado, comensales, abierta_en,
                              numero_pedido, dia_operativo_pedido, creado_por_sistema, actualizado_por_sistema)
           VALUES ($1, $2, $3, 'PARA_LLEVAR', 'TELEFONO', 'ABIERTA', 1, now(), 1, '2026-12-01', 'prueba', 'prueba')`,
          [ordenId, randomUUID(), randomUUID()],
        );
      });
      await expect(revertirHasta(base.base, PRIMERA_008)).rejects.toThrow(/No se puede revertir/);
      // Las dos posteriores ya se revirtieron (cada migración tiene su transacción); la de la orden sigue aplicada entera.
      const ejecutadas = (await migracionesEjecutadas(base.base)).map((n) => n.slice(0, 12));
      expect(ejecutadas).toContain('202612010001');
      expect(ejecutadas).not.toContain('202612010002');
      expect(
        (
          await admin.query(
            `SELECT 1 FROM pg_attribute WHERE attrelid = 'orden'::regclass AND attname = 'numero_pedido' AND NOT attisdropped`,
          )
        ).rowCount,
      ).toBe(1);
      expect(
        (
          await admin.query(
            `SELECT relforcerowsecurity FROM pg_class WHERE oid = 'orden'::regclass`,
          )
        ).rows[0].relforcerowsecurity,
      ).toBe(true);

      // Sin el pedido, se puede revertir y volver a subir.
      await admin.query('DELETE FROM orden WHERE id = $1', [ordenId]);
      await revertirHasta(base.base, PRIMERA_008);
      await migrarHasta(base.base);
    } finally {
      await admin.end();
    }
  });

  it('el `down` de la impresión se niega si hay trabajos PEDIDO', async () => {
    const admin = await abrirCliente('admin', base.base);
    const trabajoId = randomUUID();
    try {
      await sinDisparadores(admin, async () => {
        await admin.query(
          `INSERT INTO trabajo_impresion (id, empresa_id, sucursal_id, impresora_id, tipo, documento, orden_id,
                                          mesa, dia_operativo, creado_por_sistema, actualizado_por_sistema)
           VALUES ($1, $2, $3, $4, 'PEDIDO', '{}'::jsonb, $5, 'Delivery 1', '2026-12-01', 'prueba', 'prueba')`,
          [trabajoId, randomUUID(), randomUUID(), randomUUID(), randomUUID()],
        );
      });
      await expect(revertirHasta(base.base, ULTIMA_008)).rejects.toThrow(/No se puede revertir/);
      expect((await migracionesEjecutadas(base.base)).map((n) => n.slice(0, 12))).toContain(
        ULTIMA_008,
      );
      await admin.query('DELETE FROM trabajo_impresion WHERE id = $1', [trabajoId]);
      await revertirHasta(base.base, ULTIMA_008);
      await migrarHasta(base.base);
    } finally {
      await admin.end();
    }
  });

  it('un trabajo PEDIDO sin orden, o un tipo desconocido, no pasan el CHECK', async () => {
    const admin = await abrirCliente('admin', base.base);
    try {
      const intentar = async (
        tipo: string,
        ordenId: string | null,
      ): Promise<string | undefined> => {
        await admin.query('BEGIN');
        try {
          await admin.query('SET LOCAL session_replication_role = replica');
          await admin.query(
            `INSERT INTO trabajo_impresion (empresa_id, sucursal_id, impresora_id, tipo, documento, orden_id,
                                            dia_operativo, creado_por_sistema, actualizado_por_sistema)
             VALUES ($1, $2, $3, $4, '{}'::jsonb, $5, '2026-12-01', 'prueba', 'prueba')`,
            [randomUUID(), randomUUID(), randomUUID(), tipo, ordenId],
          );
          return undefined;
        } catch (error) {
          return (error as { code?: string }).code;
        } finally {
          await admin.query('ROLLBACK');
        }
      };
      expect(await intentar('PEDIDO', randomUUID())).toBeUndefined();
      expect(await intentar('PEDIDO', null)).toBe('23514');
      expect(await intentar('INVENTADO', randomUUID())).toBe('23514');
    } finally {
      await admin.end();
    }
  });
});
