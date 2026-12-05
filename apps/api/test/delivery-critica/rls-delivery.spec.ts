// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P1 (parte 1) · Aislamiento entre empresas de las tablas nuevas de 008, por SQL (ruta crítica), criterios 81 y 82:
// - 81: `delivery_sucursal`, `tarifa_envio`, `plantilla_mensaje`, `cliente`, `cliente_direccion`, `entrega`, `pedido_web` y
//   `contador_pedido` existen, con `empresa_id`, RLS forzada, la política `aislamiento_empresa`, la trazabilidad de
//   002 y sin privilegios para `restaurante_plataforma`; la API tiene exactamente los privilegios de la tabla "Cambios
//   al modelo de datos" de `spec.md`;
// - 82: con el contexto de A y un actor de A fijado, no se leen, actualizan ni borran filas de B por id ni sin `WHERE`,
//   y no se insertan filas con el `empresa_id` de B. El rechazo es el de la política RLS ("row-level security"), no el
//   de "contexto de actor ausente", que también es 42501; lo que la API no puede hacer (sin `DELETE`) se rechaza por
//   permisos, sin tocar a B.
// Las filas se siembran por las rutas de la historia (la configuración, los mensajes, los pedidos web y por teléfono, la
// confirmación y el rechazo), nunca por SQL. Hoy las tablas no existen: las pruebas fallan por eso.
import { randomBytes, randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enTransaccion, errorDe } from '../aislamiento/fabrica';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  prepararMundo,
  sembrarDelivery,
  type AppInventario,
  type MundoDelivery,
  type Sembrado,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let apiCliente: Client;

beforeAll(async () => {
  ctx = await arrancarDelivery({ poolMax: 2 });
  admin = await abrirCliente('admin');
  apiCliente = await abrirCliente('api');
});

afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
  await apiCliente?.end();
});

const TABLAS = [
  'delivery_sucursal',
  'tarifa_envio',
  'plantilla_mensaje',
  'cliente',
  'cliente_direccion',
  'entrega',
  'pedido_web',
  'contador_pedido',
] as const;
type Tabla = (typeof TABLAS)[number];

/** Privilegios de `restaurante_api` según "Cambios al modelo de datos" de `spec.md`. */
const PRIVILEGIOS: Record<Tabla, string[]> = {
  delivery_sucursal: ['SELECT', 'INSERT', 'UPDATE'],
  tarifa_envio: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  plantilla_mensaje: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  cliente: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  cliente_direccion: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  entrega: ['SELECT', 'INSERT', 'UPDATE'],
  pedido_web: ['SELECT', 'INSERT', 'UPDATE'],
  contador_pedido: ['SELECT', 'INSERT', 'UPDATE'],
};

/** Columnas únicas que hay que cambiar en una copia para que no choque con la fila de la que sale. */
const SIN_CHOCAR: Record<Tabla, () => Record<string, unknown>> = {
  delivery_sucursal: () => ({}),
  tarifa_envio: () => ({
    distrito: 'Copia',
    distrito_normalizado: `copia-${randomBytes(3).toString('hex')}`,
  }),
  plantilla_mensaje: () => ({}),
  cliente: () => ({ telefono: `+519${Math.floor(10_000_000 + Math.random() * 89_999_999)}` }),
  cliente_direccion: () => ({ clave_normalizada: `copia-${randomBytes(4).toString('hex')}` }),
  entrega: () => ({}),
  pedido_web: () => ({}),
  contador_pedido: () => ({}),
};

/** La copia se inserta con el actor `prueba`: los demás actores de la fila de origen no cuentan. */
const ACTOR_DE_LA_COPIA = {
  creado_por_usuario_id: null,
  creado_por_equipo_id: null,
  creado_por_superadministrador_id: null,
  creado_por_sistema: 'prueba',
  actualizado_por_usuario_id: null,
  actualizado_por_equipo_id: null,
  actualizado_por_superadministrador_id: null,
  actualizado_por_sistema: 'prueba',
};

let sembradoPendiente: Promise<{ w: MundoDelivery; A: Sembrado; B: Sembrado }> | undefined;
function sembrado() {
  sembradoPendiente ??= (async () => {
    const w = await prepararMundo(ctx);
    const A = await sembrarDelivery(w, w.A, admin);
    const B = await sembrarDelivery(w, w.B, admin);
    return { w, A, B };
  })();
  return sembradoPendiente;
}

const idsDe = async (tabla: string, empresaId: string): Promise<string[]> =>
  (
    await admin.query<{ id: string }>(`SELECT id FROM ${tabla} WHERE empresa_id = $1 ORDER BY id`, [
      empresaId,
    ])
  ).rows.map((f) => f.id);

const fotoDe = async (tabla: string, empresaId: string) =>
  (
    await admin.query(
      `SELECT to_jsonb(t) AS fila FROM ${tabla} t WHERE empresa_id = $1 ORDER BY id::text`,
      [empresaId],
    )
  ).rows.map((f) => f.fila);

/** Transacción de `restaurante_api` con el actor `prueba` y el contexto de `empresaId`; siempre se revierte. */
const comoApi = <T>(empresaId: string, fn: () => Promise<T>) =>
  enTransaccion(apiCliente, empresaId, fn);

// ------------------------------------------------------------------------------------------------
// 81 · El catálogo
// ------------------------------------------------------------------------------------------------
describe('criterio 81 · las ocho tablas nuevas de 008 existen y son de empresa', () => {
  it('las tablas existen', async () => {
    const faltan: string[] = [];
    for (const tabla of TABLAS) {
      const r = await admin.query<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, [
        `public.${tabla}`,
      ]);
      if (r.rows[0]!.t === null) faltan.push(tabla);
    }
    expect(faltan, `faltan estas tablas de 008: ${faltan.join(', ')}`).toEqual([]);
  });

  it.each(TABLAS.map((t) => ({ tabla: t })))(
    '$tabla: empresa_id obligatorio, RLS forzada, política aislamiento_empresa y trazabilidad de 002',
    async ({ tabla }) => {
      const rls = await admin.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = to_regclass($1)`,
        [`public.${tabla}`],
      );
      expect(rls.rows[0], `${tabla} no existe`).toEqual({
        relrowsecurity: true,
        relforcerowsecurity: true,
      });
      const politica = await admin.query(
        `SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 AND policyname = 'aislamiento_empresa'`,
        [tabla],
      );
      expect(politica.rows).toHaveLength(1);
      const columnas = await admin.query<{ column_name: string; is_nullable: string }>(
        `SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [tabla],
      );
      const por = new Map(columnas.rows.map((c) => [c.column_name, c.is_nullable]));
      expect(por.get('empresa_id')).toBe('NO');
      for (const c of [
        'creado_por_usuario_id',
        'creado_por_equipo_id',
        'creado_por_superadministrador_id',
        'creado_por_sistema',
        'actualizado_por_usuario_id',
        'actualizado_por_equipo_id',
        'actualizado_por_superadministrador_id',
        'actualizado_por_sistema',
      ]) {
        expect(por.has(c), `${tabla}.${c}`).toBe(true);
      }
    },
  );

  it.each(TABLAS.map((t) => ({ tabla: t })))(
    '$tabla: restaurante_api tiene solo los privilegios de la especificación y restaurante_plataforma, ninguno',
    async ({ tabla }) => {
      const todos = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
      const api: string[] = [];
      for (const privilegio of todos) {
        const r = await admin.query<{ ok: boolean }>(
          `SELECT has_table_privilege('restaurante_api', $1, $2) AS ok`,
          [`public.${tabla}`, privilegio],
        );
        if (r.rows[0]!.ok) api.push(privilegio);
        const p = await admin.query<{ ok: boolean }>(
          `SELECT has_table_privilege('restaurante_plataforma', $1, $2) AS ok`,
          [`public.${tabla}`, privilegio],
        );
        expect(p.rows[0]!.ok, `plataforma ${privilegio} en ${tabla}`).toBe(false);
      }
      expect(api.sort()).toEqual([...PRIVILEGIOS[tabla]].sort());
    },
  );
});

// ------------------------------------------------------------------------------------------------
// 82 · Por tabla
// ------------------------------------------------------------------------------------------------
describe.each(TABLAS.map((tabla) => ({ tabla, api: PRIVILEGIOS[tabla] })))(
  'criterio 82 · $tabla',
  ({ tabla, api }) => {
    const puede = (privilegio: string) => api.includes(privilegio);

    /** Si la API no tiene el privilegio, la sentencia se rechaza por permisos (42501), no por RLS. */
    async function exigirSinPermiso(sentencia: Promise<unknown>): Promise<void> {
      const error = await errorDe(sentencia);
      expect(error.code, error.message).toBe('42501');
      expect(error.message).toMatch(/permission denied/i);
    }

    it('la siembra dejó filas de A y de B en la tabla (la prueba no es vacía)', async () => {
      const { A, B } = await sembrado();
      expect((await idsDe(tabla, A.empresaId)).length, `filas de A en ${tabla}`).toBeGreaterThan(0);
      expect((await idsDe(tabla, B.empresaId)).length, `filas de B en ${tabla}`).toBeGreaterThan(0);
    });

    it('lectura: con el contexto de A no se leen filas de B por id ni sin WHERE, y sí las de A', async () => {
      const { A, B } = await sembrado();
      const idsB = await idsDe(tabla, B.empresaId);
      const idsA = await idsDe(tabla, A.empresaId);
      await comoApi(A.empresaId, async () => {
        const todas = await apiCliente.query<{ id: string; empresa_id: string }>(
          `SELECT id, empresa_id FROM ${tabla}`,
        );
        expect(todas.rows.map((f) => f.id).sort()).toEqual(idsA);
        expect(todas.rows.every((f) => f.empresa_id === A.empresaId)).toBe(true);
        const porId = await apiCliente.query(`SELECT id FROM ${tabla} WHERE id = ANY($1::uuid[])`, [
          idsB,
        ]);
        expect(porId.rows).toEqual([]);
        const deB = await apiCliente.query(`SELECT id FROM ${tabla} WHERE empresa_id = $1`, [
          B.empresaId,
        ]);
        expect(deB.rows).toEqual([]);
      });
      // Control: con el contexto de B se ven sus propias filas.
      await comoApi(B.empresaId, async () => {
        const propias = await apiCliente.query<{ id: string }>(`SELECT id FROM ${tabla}`);
        expect(propias.rows.map((f) => f.id).sort()).toEqual(idsB);
      });
    });

    it('actualización: el UPDATE por id y sin WHERE no toca filas de B, y cambiar el dueño a B falla por la política', async () => {
      const { A, B } = await sembrado();
      const idsB = await idsDe(tabla, B.empresaId);
      const idsA = await idsDe(tabla, A.empresaId);
      const antesB = await fotoDe(tabla, B.empresaId);
      await comoApi(A.empresaId, async () => {
        const porId = await apiCliente.query(
          `UPDATE ${tabla} SET empresa_id = empresa_id WHERE id = ANY($1::uuid[]) RETURNING id`,
          [idsB],
        );
        expect(porId.rowCount).toBe(0);
        const sinWhere = await apiCliente.query<{ id: string; empresa_id: string }>(
          `UPDATE ${tabla} SET empresa_id = empresa_id RETURNING id, empresa_id`,
        );
        expect(sinWhere.rows.map((f) => f.id).sort()).toEqual(idsA);
        expect(sinWhere.rows.every((f) => f.empresa_id === A.empresaId)).toBe(true);
        await apiCliente.query('SAVEPOINT dueno');
        const cambio = await errorDe(
          apiCliente.query(`UPDATE ${tabla} SET empresa_id = $1 WHERE id = $2`, [
            B.empresaId,
            idsA[0],
          ]),
        );
        expect(cambio.code, cambio.message).toBe('42501');
        expect(cambio.message).toMatch(/row-level security/);
        await apiCliente.query('ROLLBACK TO SAVEPOINT dueno');
      });
      expect(await fotoDe(tabla, B.empresaId)).toEqual(antesB);
    });

    it(
      puede('DELETE')
        ? 'borrado: el DELETE por id y sin WHERE no toca filas de B (la política las oculta)'
        : 'borrado: la API no tiene DELETE en la tabla y el intento se rechaza por permisos, sin tocar a B',
      async () => {
        const { A, B } = await sembrado();
        const idsB = await idsDe(tabla, B.empresaId);
        const antesB = await fotoDe(tabla, B.empresaId);
        const idsA = await idsDe(tabla, A.empresaId);
        await comoApi(A.empresaId, async () => {
          if (!puede('DELETE')) {
            await apiCliente.query('SAVEPOINT sin_where');
            await exigirSinPermiso(apiCliente.query(`DELETE FROM ${tabla}`));
            await apiCliente.query('ROLLBACK TO SAVEPOINT sin_where');
            await exigirSinPermiso(
              apiCliente.query(`DELETE FROM ${tabla} WHERE id = ANY($1::uuid[])`, [idsB]),
            );
            return;
          }
          const porId = await apiCliente.query(
            `DELETE FROM ${tabla} WHERE id = ANY($1::uuid[]) RETURNING id`,
            [idsB],
          );
          expect(porId.rowCount).toBe(0);
          const sinWhere = await apiCliente.query<{ id: string }>(
            `DELETE FROM ${tabla} RETURNING id`,
          );
          expect(sinWhere.rows.map((f) => f.id).sort()).toEqual(idsA);
        });
        expect(await fotoDe(tabla, B.empresaId)).toEqual(antesB);
        expect(await idsDe(tabla, B.empresaId)).toEqual(idsB);
        expect(await idsDe(tabla, A.empresaId), 'el borrado de prueba se revirtió').toEqual(idsA);
      },
    );

    it('inserción: una fila con el empresa_id de B falla por la política RLS (con el actor fijado) y no se crea', async () => {
      const { A, B } = await sembrado();
      const antesB = await fotoDe(tabla, B.empresaId);
      const idsAntes = await idsDe(tabla, B.empresaId);
      // Copia de una fila de A con otro id y empresa_id = B (jsonb_populate_record sirve para cualquier tabla).
      const cambios = {
        id: randomUUID(),
        empresa_id: B.empresaId,
        ...SIN_CHOCAR[tabla](),
        ...ACTOR_DE_LA_COPIA,
      };
      const copiar = `INSERT INTO ${tabla}
        SELECT (jsonb_populate_record(NULL::${tabla}, to_jsonb(x) || $1::jsonb)).*
          FROM ${tabla} x WHERE x.empresa_id = $2 LIMIT 1`;
      await comoApi(A.empresaId, async () => {
        const error = await errorDe(
          apiCliente.query(copiar, [JSON.stringify(cambios), A.empresaId]),
        );
        expect(error.code, error.message).toBe('42501');
        expect(error.message).toMatch(/row-level security/);
        expect(error.message).not.toMatch(/contexto de actor ausente/);
      });
      expect(await idsDe(tabla, B.empresaId)).toEqual(idsAntes);
      expect(await fotoDe(tabla, B.empresaId)).toEqual(antesB);
    });
  },
);
