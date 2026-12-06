// Historia 007, entrega 7b, ronda 1 (falla F4, no protegida) · prueba de la migración `202612060002-inventario-costos-anchos`:
// ensancha las columnas de costo del stock y del kardex y, revertida, deja los anchos de 7a.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  crearBaseNueva,
  migrarHasta,
  revertirHasta,
  type BaseNueva,
} from '../acceso/fabrica-plataforma';
import { abrirCliente } from '../utilidades';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const ANTERIOR = '202612060001';
const MIGRACION = '202612060002';

let base: BaseNueva;

beforeAll(async () => {
  base = await crearBaseNueva('m007c');
});
afterAll(async () => {
  await base?.eliminar();
});

const COLUMNAS = `SELECT c.relname || '.' || a.attname AS columna, format_type(a.atttypid, a.atttypmod) AS tipo
                    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
                   WHERE c.relnamespace = 'public'::regnamespace AND NOT a.attisdropped
                     AND (c.relname, a.attname) IN (('stock_sucursal', 'costo_promedio'),
                          ('movimiento_kardex', 'costo_unitario'), ('movimiento_kardex', 'costo_total'),
                          ('movimiento_kardex', 'costo_promedio'))
                   ORDER BY 1`;

describe('migración de costos anchos de 7b', () => {
  it('sube ensanchando las cuatro columnas, baja a los anchos de 7a y vuelve a subir', async () => {
    await migrarHasta(base.base, ANTERIOR);
    const admin = await abrirCliente('admin', base.base);
    try {
      const antes = (await admin.query(COLUMNAS)).rows;
      expect(antes).toEqual([
        { columna: 'movimiento_kardex.costo_promedio', tipo: 'numeric(14,6)' },
        { columna: 'movimiento_kardex.costo_total', tipo: 'numeric(14,2)' },
        { columna: 'movimiento_kardex.costo_unitario', tipo: 'numeric(14,6)' },
        { columna: 'stock_sucursal.costo_promedio', tipo: 'numeric(14,6)' },
      ]);

      const aplicadas = await migrarHasta(base.base, MIGRACION);
      expect(aplicadas.map((n) => n.slice(0, 12))).toEqual([MIGRACION]);
      expect((await admin.query(COLUMNAS)).rows).toEqual([
        { columna: 'movimiento_kardex.costo_promedio', tipo: 'numeric(22,6)' },
        { columna: 'movimiento_kardex.costo_total', tipo: 'numeric(28,2)' },
        { columna: 'movimiento_kardex.costo_unitario', tipo: 'numeric(22,6)' },
        { columna: 'stock_sucursal.costo_promedio', tipo: 'numeric(22,6)' },
      ]);

      const revertidas = await revertirHasta(base.base, MIGRACION);
      expect(revertidas.map((n) => n.slice(0, 12))).toEqual([MIGRACION]);
      expect((await admin.query(COLUMNAS)).rows).toEqual(antes);

      await migrarHasta(base.base, MIGRACION);
      expect((await admin.query(COLUMNAS)).rows).not.toEqual(antes);
    } finally {
      await admin.end();
    }
  });
});
