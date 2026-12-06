// spec: 007-inventario (pruebas protegidas)
//
// P5 (parte 1) · Aislamiento entre empresas de las tablas nuevas de 7b, por SQL (ruta crítica), criterios 96 y 97
// (con los privilegios de "Cambios al modelo de datos" que los acompañan):
// - 96: para `proveedor`, `ingreso_mercaderia` e `ingreso_mercaderia_linea`, lo mismo que el criterio 59: con el contexto
//   de A y un actor de A fijado, no se leen, actualizan ni borran filas de B por id, por empresa ni sin `WHERE`, y no se
//   insertan filas con el `empresa_id` de B. El rechazo es el de la política RLS ("row-level security"), no el de
//   "contexto de actor ausente", que también es 42501. Donde `spec.md` no da un privilegio a `restaurante_api`
//   (ninguna tabla tiene DELETE; `ingreso_mercaderia_linea` tampoco UPDATE), la sentencia se rechaza por permisos;
// - 97: con el contexto de A, un ingreso de A con proveedor o sucursal de B y una línea con ingreso o producto de B
//   fallan por la llave foránea compuesta (23503), igual que con un id inexistente: mismo código y misma restricción,
//   y nunca un error de unicidad (que revelaría que la fila de B existe).
// Las empresas se dan de alta por la API real, su carta se siembra por las rutas de 003 y las filas de las tres tablas
// salen de las rutas públicas de 7b (proveedores e ingresos), nunca de SQL. La copia con la referencia cambiada usa
// `jsonb_populate_record`, que sirve para cualquier tabla.
// Hoy falla: las tablas no existen y las rutas de 7b responden 500 ("No implementado").
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { enTransaccion, errorDe } from '../aislamiento/fabrica';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  crearMundo,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  ingresarOk,
  numeroUnico,
  proveedorOk,
  rucAleatorio,
  TABLAS_COMPRAS,
  type TablaCompras,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 600_000 });

type Privilegio = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';

/** Privilegios de `restaurante_api` según "Cambios al modelo de datos" de `spec.md` (7b). */
const PRIVILEGIOS: Record<TablaCompras, Privilegio[]> = {
  proveedor: ['SELECT', 'INSERT', 'UPDATE'],
  ingreso_mercaderia: ['SELECT', 'INSERT', 'UPDATE'],
  ingreso_mercaderia_linea: ['SELECT', 'INSERT'],
};

/** La columna con la que cada tabla se busca "por id" (el id propio, o el del ingreso en las líneas). */
const COLUMNA_ID: Record<TablaCompras, string> = {
  proveedor: 'id',
  ingreso_mercaderia: 'id',
  ingreso_mercaderia_linea: 'ingreso_id',
};

interface Semilla {
  /** Proveedor con RUC y teléfono. */
  proveedorConRuc: string;
  /** Proveedor sin RUC ni teléfono. */
  proveedorSinRuc: string;
  /** Factura con dos líneas (Gaseosa 1 L y Inca Kola 500 ml). */
  ingresoFactura: string;
  /** Ingreso sin documento con una línea (Cerveza Pilsen). */
  ingresoSinDocumento: string;
}

let ctx: AppInventario;
let admin: Client;
let apiCliente: Client;
let mundo: Mundo;
let semilla: { A: Semilla; B: Semilla };
const A = (): MundoEmpresa => mundo.A;
const B = (): MundoEmpresa => mundo.B!;

/** Deja filas en las tres tablas de 7b de una empresa, por las rutas públicas (criterios 63 y 71). */
async function sembrar(m: MundoEmpresa): Promise<Semilla> {
  const cajero = m.t.cajero;
  const conRuc = await proveedorOk(m.ctx, cajero, { ruc: rucAleatorio(), telefono: '987654321' });
  const sinRuc = await proveedorOk(m.ctx, cajero);
  const factura = await ingresarOk(
    m.ctx,
    cajero,
    conRuc.id as string,
    [
      { productoId: m.carta.gaseosa, cantidad: 24, costoTotal: '60.00' },
      { productoId: m.carta.incaKola500, cantidad: 12, costoTotal: '30.00' },
    ],
    { documento: { tipo: 'FACTURA', numero: numeroUnico() } },
  );
  const sinDocumento = await ingresarOk(
    m.ctx,
    cajero,
    sinRuc.id as string,
    [{ productoId: m.carta.cervezaPilsen, cantidad: 6, costoTotal: '18.00' }],
    { documento: { tipo: 'SIN_DOCUMENTO' } },
  );
  return {
    proveedorConRuc: conRuc.id as string,
    proveedorSinRuc: sinRuc.id as string,
    ingresoFactura: factura.id as string,
    ingresoSinDocumento: sinDocumento.id as string,
  };
}

beforeAll(async () => {
  admin = await abrirCliente('admin');
  apiCliente = await abrirCliente('api');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 3 });
  mundo = await crearMundo(ctx, { conB: true });
});
/** Siembra una sola vez; si falla, cada prueba falla con la misma causa (no quedan "omitidas"). */
let sembrado: Promise<void> | undefined;
const listo = () =>
  (sembrado ??= (async () => {
    semilla = { A: await sembrar(A()), B: await sembrar(B()) };
  })());
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
  await apiCliente?.end();
});

const cuenta = async (tabla: TablaCompras, empresaId: string): Promise<number> =>
  Number(
    (
      await admin.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${tabla} WHERE empresa_id = $1`,
        [empresaId],
      )
    ).rows[0]!.n,
  );

const fotoDe = async (tabla: TablaCompras, empresaId: string) =>
  (
    await admin.query(
      `SELECT to_jsonb(t) AS fila FROM ${tabla} t WHERE empresa_id = $1 ORDER BY to_jsonb(t)::text`,
      [empresaId],
    )
  ).rows.map((f) => f.fila);

/** Los ids (por la columna de búsqueda de la tabla) de las filas de una empresa. */
const idsDe = async (tabla: TablaCompras, empresaId: string): Promise<string[]> =>
  (
    await admin.query<{ id: string }>(
      `SELECT DISTINCT ${COLUMNA_ID[tabla]}::text AS id FROM ${tabla} WHERE empresa_id = $1`,
      [empresaId],
    )
  ).rows.map((f) => f.id);

const sucursalesDe = (m: MundoEmpresa): string[] => [m.S1, m.S2, ...(m.S3 ? [m.S3] : [])];

/** Transacción de `restaurante_api` con el actor `prueba` y el contexto de `empresaId`; siempre se revierte. */
const comoApi = <T>(empresaId: string, fn: () => Promise<T>) =>
  enTransaccion(apiCliente, empresaId, fn);

async function exigirSinPermiso(promesa: Promise<unknown>): Promise<void> {
  const error = await errorDe(promesa);
  expect(error.code, error.message).toBe('42501');
  expect(error.message).toMatch(/permission denied/);
}

// ===================================================================================================
// Criterio 96 · por tabla
// ===================================================================================================

describe('criterio 96 · las tres tablas de 7b existen y las rutas públicas dejaron filas en cada una', () => {
  beforeEach(listo);
  it('proveedor, ingreso_mercaderia e ingreso_mercaderia_linea tienen filas de A y de B', async () => {
    const faltan: string[] = [];
    for (const tabla of TABLAS_COMPRAS) {
      const r = await admin.query<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, [
        `public.${tabla}`,
      ]);
      if (r.rows[0]!.t === null) faltan.push(tabla);
    }
    expect(faltan, `Faltan las tablas: ${faltan.join(', ')}`).toEqual([]);
    for (const tabla of TABLAS_COMPRAS) {
      expect(await cuenta(tabla, A().empresaId), `${tabla} de A`).toBeGreaterThan(0);
      expect(await cuenta(tabla, B().empresaId), `${tabla} de B`).toBeGreaterThan(0);
    }
    // Dos proveedores, dos ingresos y tres líneas por empresa (lo que dejaron las rutas públicas).
    for (const empresa of [A(), B()]) {
      expect(await cuenta('proveedor', empresa.empresaId)).toBe(2);
      expect(await cuenta('ingreso_mercaderia', empresa.empresaId)).toBe(2);
      expect(await cuenta('ingreso_mercaderia_linea', empresa.empresaId)).toBe(3);
    }
  });
});

describe.each(TABLAS_COMPRAS)('criterio 96 · %s', (tabla) => {
  beforeEach(listo);
  const puede = (privilegio: Privilegio) => PRIVILEGIOS[tabla].includes(privilegio);
  const columna = COLUMNA_ID[tabla];

  it('lectura: con el contexto de A no se leen filas de B por id, por empresa ni sin WHERE, y sí las de A', async () => {
    const totalA = await cuenta(tabla, A().empresaId);
    const totalB = await cuenta(tabla, B().empresaId);
    const idsB = await idsDe(tabla, B().empresaId);
    expect(idsB.length).toBeGreaterThan(0);
    await comoApi(A().empresaId, async () => {
      const todas = await apiCliente.query<{ empresa_id: string; n: string }>(
        `SELECT empresa_id, count(*)::text AS n FROM ${tabla} GROUP BY empresa_id`,
      );
      expect(todas.rows).toEqual([{ empresa_id: A().empresaId, n: String(totalA) }]);
      const porId = await apiCliente.query(
        `SELECT 1 FROM ${tabla} WHERE ${columna} = ANY($1::uuid[])`,
        [idsB],
      );
      expect(porId.rows).toEqual([]);
      const deB = await apiCliente.query(`SELECT 1 FROM ${tabla} WHERE empresa_id = $1`, [
        B().empresaId,
      ]);
      expect(deB.rows).toEqual([]);
      if (tabla === 'ingreso_mercaderia') {
        const porSucursal = await apiCliente.query(
          `SELECT 1 FROM ${tabla} WHERE sucursal_id = ANY($1::uuid[])`,
          [sucursalesDe(B())],
        );
        expect(porSucursal.rows).toEqual([]);
      }
    });
    // Control: con el contexto de B se ven sus propias filas.
    await comoApi(B().empresaId, async () => {
      const propias = await apiCliente.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${tabla}`,
      );
      expect(propias.rows[0]!.n).toBe(String(totalB));
    });
  });

  it('actualización: no toca filas de B (por id ni sin WHERE) y cambiar el dueño a B falla por la política', async () => {
    const totalA = await cuenta(tabla, A().empresaId);
    const antesB = await fotoDe(tabla, B().empresaId);
    const idsB = await idsDe(tabla, B().empresaId);
    const idsA = await idsDe(tabla, A().empresaId);
    await comoApi(A().empresaId, async () => {
      if (!puede('UPDATE')) {
        await exigirSinPermiso(apiCliente.query(`UPDATE ${tabla} SET empresa_id = empresa_id`));
        return;
      }
      const porId = await apiCliente.query(
        `UPDATE ${tabla} SET empresa_id = empresa_id WHERE ${columna} = ANY($1::uuid[])`,
        [idsB],
      );
      expect(porId.rowCount).toBe(0);
      const sinWhere = await apiCliente.query<{ empresa_id: string }>(
        `UPDATE ${tabla} SET empresa_id = empresa_id RETURNING empresa_id`,
      );
      expect(sinWhere.rowCount).toBe(totalA);
      expect(sinWhere.rows.every((f) => f.empresa_id === A().empresaId)).toBe(true);
      await apiCliente.query('SAVEPOINT dueno');
      const cambio = await errorDe(
        apiCliente.query(`UPDATE ${tabla} SET empresa_id = $1 WHERE ${columna} = $2`, [
          B().empresaId,
          idsA[0],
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
    const idsB = await idsDe(tabla, B().empresaId);
    expect(
      puede('DELETE'),
      'la tabla "Cambios al modelo de datos" no da DELETE a restaurante_api',
    ).toBe(false);
    await comoApi(A().empresaId, async () => {
      await apiCliente.query('SAVEPOINT sin_where');
      await exigirSinPermiso(apiCliente.query(`DELETE FROM ${tabla}`));
      await apiCliente.query('ROLLBACK TO SAVEPOINT sin_where');
      await exigirSinPermiso(
        apiCliente.query(`DELETE FROM ${tabla} WHERE ${columna} = ANY($1::uuid[])`, [idsB]),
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
        FROM ${tabla} x WHERE x.empresa_id = $2 ORDER BY x.id LIMIT 1`;
    await comoApi(A().empresaId, async () => {
      const error = await errorDe(apiCliente.query(copiar, [B().empresaId, A().empresaId]));
      expect(error.code, error.message).toBe('42501');
      expect(error.message).toMatch(/row-level security/);
      expect(error.message).not.toMatch(/contexto de actor ausente/);
    });
    expect(await fotoDe(tabla, B().empresaId)).toEqual(antesB);
  });
});

describe('criterio 96 · privilegios de restaurante_api', () => {
  it.each(TABLAS_COMPRAS)(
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

// ===================================================================================================
// Criterio 97 · referencias cruzadas
// ===================================================================================================

interface Referencia {
  /** La tabla de A cuya copia se inserta. */
  tabla: 'ingreso_mercaderia' | 'ingreso_mercaderia_linea';
  columna: 'proveedor_id' | 'sucursal_id' | 'ingreso_id' | 'producto_id';
  /** Qué hay en B a lo que apunta. */
  objetivo: 'proveedor' | 'sucursal' | 'ingreso' | 'producto';
}

const REFERENCIAS: Referencia[] = [
  { tabla: 'ingreso_mercaderia', columna: 'proveedor_id', objetivo: 'proveedor' },
  { tabla: 'ingreso_mercaderia', columna: 'sucursal_id', objetivo: 'sucursal' },
  { tabla: 'ingreso_mercaderia_linea', columna: 'ingreso_id', objetivo: 'ingreso' },
  { tabla: 'ingreso_mercaderia_linea', columna: 'producto_id', objetivo: 'producto' },
];

const destinoDeB = (objetivo: Referencia['objetivo']): string => {
  switch (objetivo) {
    case 'proveedor':
      return semilla.B.proveedorConRuc;
    case 'sucursal':
      // La S2 de B (sin filas de inventario): ninguna unicidad puede responder antes que la llave foránea.
      return B().S2;
    case 'ingreso':
      return semilla.B.ingresoFactura;
    case 'producto':
      return B().carta.gaseosa;
  }
};

/**
 * La fila de A que se copia en cada caso, elegida de forma determinista (nunca "la primera que salga") y sin nada que
 * choque con otra restricción legítima: solo la referencia cruzada puede hacer fallar la copia.
 * - `ingreso_mercaderia`: el ingreso SIN_DOCUMENTO. Una factura repetiría empresa, proveedor, tipo y número y chocaría
 *   con el único parcial del criterio 72 (`ingreso_mercaderia_documento_unico`, 23505) antes de evaluarse la llave
 *   foránea de la sucursal; con `SIN_DOCUMENTO` ese índice no aplica ("`SIN_DOCUMENTO` no se compara").
 * - `ingreso_mercaderia_linea`: la primera línea (por `posicion`) de la factura de A. Cambiar el ingreso o el producto
 *   no choca con `(empresa_id, ingreso_id, producto_id)`, porque ese trío no existe en A.
 * En las dos, el `id` nuevo evita la clave primaria.
 */
function origenDe(tabla: Referencia['tabla']): { filtro: string; valor: string } {
  return tabla === 'ingreso_mercaderia'
    ? { filtro: 'x.id = $3 ORDER BY x.id', valor: semilla.A.ingresoSinDocumento }
    : { filtro: 'x.ingreso_id = $3 ORDER BY x.posicion, x.id', valor: semilla.A.ingresoFactura };
}

/** Inserta una copia de la fila de A de `origenDe(tabla)` con los `cambios` y devuelve el error de PostgreSQL. */
async function copiarFila(tabla: Referencia['tabla'], cambios: Record<string, string>) {
  const { filtro, valor } = origenDe(tabla);
  return errorDe(
    comoApi(A().empresaId, () =>
      apiCliente.query(
        `INSERT INTO ${tabla}
         SELECT (jsonb_populate_record(NULL::${tabla}, to_jsonb(x) || $1::jsonb)).*
           FROM ${tabla} x WHERE x.empresa_id = $2 AND ${filtro} LIMIT 1`,
        [JSON.stringify({ id: randomUUID(), ...cambios }), A().empresaId, valor],
      ),
    ),
  );
}

/** Inserta una copia de una fila de A con la columna apuntando a `valor` y devuelve el error de PostgreSQL. */
const copiarCon = (ref: Referencia, valor: string) =>
  copiarFila(ref.tabla, { [ref.columna]: valor });

describe('criterio 97 · una fila de A que apunta a una de B falla por la llave foránea compuesta, igual que un id inexistente', () => {
  beforeEach(listo);
  it.each(REFERENCIAS.map((r) => ({ ...r, nombre: `${r.tabla}.${r.columna}` })))(
    '$nombre → $objetivo de B: 23503 con la misma restricción que con un id inexistente',
    async (ref) => {
      const deB = await copiarCon(ref, destinoDeB(ref.objetivo));
      const inexistente = await copiarCon(ref, randomUUID());
      expect(inexistente.code, inexistente.message).toBe('23503');
      expect(deB.code, deB.message).toBe('23503');
      expect(deB.constraint).toBeTruthy();
      expect(deB.constraint).toBe(inexistente.constraint);
      expect(deB.table).toBe(inexistente.table);
      // Nunca un error de unicidad ni un mensaje que nombre la fila de B.
      expect(deB.message).not.toMatch(/duplicate key|unique/i);
      expect(deB.message).not.toContain(B().empresaId);
    },
  );

  it('un ingreso de A con el proveedor Y la sucursal de B falla por la llave foránea, igual que con ids inexistentes', async () => {
    const copiar = (proveedorId: string, sucursalId: string) =>
      copiarFila('ingreso_mercaderia', { proveedor_id: proveedorId, sucursal_id: sucursalId });
    const deB = await copiar(semilla.B.proveedorConRuc, B().S1);
    const inexistente = await copiar(randomUUID(), randomUUID());
    expect(deB.code, deB.message).toBe('23503');
    expect(inexistente.code, inexistente.message).toBe('23503');
    expect(deB.message).not.toContain(B().empresaId);
  });

  it('una línea de A con el ingreso Y el producto de B falla por la llave foránea, igual que con ids inexistentes', async () => {
    const copiar = (ingresoId: string, productoId: string) =>
      copiarFila('ingreso_mercaderia_linea', { ingreso_id: ingresoId, producto_id: productoId });
    const deB = await copiar(semilla.B.ingresoFactura, B().carta.gaseosa);
    const inexistente = await copiar(randomUUID(), randomUUID());
    expect(deB.code, deB.message).toBe('23503');
    expect(inexistente.code, inexistente.message).toBe('23503');
    expect(deB.message).not.toContain(B().empresaId);
  });

  it('control: la misma copia del ingreso con otro proveedor de A y la de la línea con otro producto de A sí se insertan (el rechazo viene de la referencia)', async () => {
    await comoApi(A().empresaId, async () => {
      const ingreso = await apiCliente.query(
        `INSERT INTO ingreso_mercaderia
         SELECT (jsonb_populate_record(NULL::ingreso_mercaderia,
                  to_jsonb(x) || jsonb_build_object('id', gen_random_uuid()::text, 'proveedor_id', $1::text))).*
           FROM ingreso_mercaderia x WHERE x.empresa_id = $2 AND x.id = $3`,
        [semilla.A.proveedorSinRuc, A().empresaId, semilla.A.ingresoFactura],
      );
      expect(ingreso.rowCount).toBe(1);
      const linea = await apiCliente.query(
        `INSERT INTO ingreso_mercaderia_linea
         SELECT (jsonb_populate_record(NULL::ingreso_mercaderia_linea,
                  to_jsonb(x) || jsonb_build_object('id', gen_random_uuid()::text, 'producto_id', $1::text))).*
           FROM ingreso_mercaderia_linea x WHERE x.empresa_id = $2 AND x.ingreso_id = $3 ORDER BY x.posicion LIMIT 1`,
        [A().carta.huevoFrito, A().empresaId, semilla.A.ingresoFactura],
      );
      expect(linea.rowCount).toBe(1);
    });
  });
});
