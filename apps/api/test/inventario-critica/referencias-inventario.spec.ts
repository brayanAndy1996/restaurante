// spec: 007-inventario (pruebas protegidas)
//
// P3 (parte 2) · Referencias cruzadas de las tablas nuevas de 7a, por SQL (ruta crítica), criterio 60: con el contexto de A, una
// fila de A que apunte a una de B (stock con producto o sucursal de B, movimiento con producto, sucursal o stock de B,
// operación con sucursal de B, reglas con sucursal de B) falla por la llave foránea compuesta (23503), igual que con un id
// inexistente: mismo código y misma restricción, y nunca un error de unicidad (que revelaría que la fila de B existe).
// Las filas de partida salen de las rutas públicas de inventario; la copia con la referencia cambiada usa
// `jsonb_populate_record`, que sirve para cualquier tabla. Los destinos de B que se usan no chocan con filas de B por
// unicidad: la sucursal S2 de B no tiene filas de inventario y los movimientos copiados llevan un número que B no usó.
// Hoy falla: las tablas no existen y las rutas de inventario responden 500 ("No implementado").
import { randomUUID } from 'node:crypto';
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

const comoApi = <T>(empresaId: string, fn: () => Promise<T>) =>
  enTransaccion(apiCliente, empresaId, fn);

interface Referencia {
  /** La tabla de A cuya copia se inserta. */
  tabla: 'inventario_sucursal' | 'stock_sucursal' | 'movimiento_kardex' | 'operacion_stock';
  columna: 'producto_id' | 'sucursal_id';
  /** Qué hay en B a lo que apunta: un producto (con stock en B) o una sucursal de B. */
  objetivo: 'producto' | 'sucursal';
  /** Fila de A que se copia (condición sobre `x`). */
  donde: string;
  /** Cambios fijos de la copia para que no choque por unicidad con filas de B. */
  fijos?: Record<string, unknown>;
}

const REFERENCIAS: Referencia[] = [
  { tabla: 'inventario_sucursal', columna: 'sucursal_id', objetivo: 'sucursal', donde: 'true' },
  { tabla: 'stock_sucursal', columna: 'producto_id', objetivo: 'producto', donde: 'true' },
  { tabla: 'stock_sucursal', columna: 'sucursal_id', objetivo: 'sucursal', donde: 'true' },
  {
    tabla: 'movimiento_kardex',
    columna: 'producto_id',
    objetivo: 'producto',
    donde: 'true',
    fijos: { numero: 99999 },
  },
  {
    tabla: 'movimiento_kardex',
    columna: 'sucursal_id',
    objetivo: 'sucursal',
    donde: 'true',
    fijos: { numero: 99999 },
  },
  { tabla: 'operacion_stock', columna: 'sucursal_id', objetivo: 'sucursal', donde: 'true' },
];

const destinoDeB = (objetivo: Referencia['objetivo']): string =>
  // El producto de B con stock; la S2 de B (sin filas de inventario) para las sucursales.
  objetivo === 'producto' ? B().carta.hamburguesa : B().S2;

/** Inserta una copia de una fila de A con la columna apuntando a `valor` y devuelve el error de PostgreSQL. */
async function copiarCon(ref: Referencia, valor: string) {
  const cambios = {
    id: randomUUID(),
    [ref.columna]: valor,
    // Un origen distinto por intento: ningún índice único parcial puede responder antes que la llave foránea.
    ...(ref.tabla === 'movimiento_kardex' ? { origen_id: randomUUID() } : {}),
    ...(ref.fijos ?? {}),
  };
  return errorDe(
    comoApi(A().empresaId, () =>
      apiCliente.query(
        `INSERT INTO ${ref.tabla}
         SELECT (jsonb_populate_record(NULL::${ref.tabla}, to_jsonb(x) || $1::jsonb)).*
           FROM ${ref.tabla} x WHERE x.empresa_id = $2 AND ${ref.donde} LIMIT 1`,
        [JSON.stringify(cambios), A().empresaId],
      ),
    ),
  );
}

describe('criterio 60 · una fila de A que apunta a una de B falla por la llave foránea compuesta, igual que un id inexistente', () => {
  it.each(REFERENCIAS)(
    '$tabla.$columna → $objetivo de B: 23503 con la misma restricción que con un id inexistente',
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

  it('el movimiento de A con el producto Y la sucursal de B (la fila de stock de B completa) falla por la llave compuesta con stock', async () => {
    const ref: Referencia = {
      tabla: 'movimiento_kardex',
      columna: 'producto_id',
      objetivo: 'producto',
      donde: 'true',
      fijos: { numero: 99999, sucursal_id: B().S1 },
    };
    const deB = await copiarCon(ref, B().carta.hamburguesa);
    const inexistente = await copiarCon(
      { ...ref, fijos: { numero: 99999, sucursal_id: randomUUID() } },
      randomUUID(),
    );
    expect(deB.code, deB.message).toBe('23503');
    expect(inexistente.code, inexistente.message).toBe('23503');
    expect(deB.constraint).toBe(inexistente.constraint);
  });

  it('actualización: apuntar la regla de una sucursal de A a una de B falla por la llave foránea, igual que con un id inexistente', async () => {
    const actualizar = (destino: string) =>
      errorDe(
        comoApi(A().empresaId, () =>
          apiCliente.query(
            `UPDATE inventario_sucursal SET sucursal_id = $1 WHERE sucursal_id = $2`,
            [destino, A().S1],
          ),
        ),
      );
    const deB = await actualizar(B().S2);
    const inexistente = await actualizar(randomUUID());
    expect(deB.code, deB.message).toBe('23503');
    expect(inexistente.code, inexistente.message).toBe('23503');
    expect(deB.constraint).toBe(inexistente.constraint);
  });

  it('control: la misma copia de la regla con una sucursal de A sin regla sí se inserta (el rechazo viene de la referencia)', async () => {
    await comoApi(A().empresaId, async () => {
      const r = await apiCliente.query(
        `INSERT INTO inventario_sucursal
         SELECT (jsonb_populate_record(NULL::inventario_sucursal,
                  to_jsonb(x) || jsonb_build_object('id', gen_random_uuid()::text, 'sucursal_id', $1::text))).*
           FROM inventario_sucursal x WHERE x.empresa_id = $2 LIMIT 1`,
        [A().S2, A().empresaId],
      );
      expect(r.rowCount).toBe(1);
    });
  });
});
