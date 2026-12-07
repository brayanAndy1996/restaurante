// Historia 009, entrega 9b (T28, no protegida) · prueba de la migración `202612070002-indices-reportes-comprobantes`: solo un
// índice. Sube creándolo, baja borrándolo y vuelve a subir, sin tocar ninguna fila.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  crearBaseNueva,
  migrarHasta,
  revertirHasta,
  type BaseNueva,
} from '../acceso/fabrica-plataforma';
import { abrirCliente } from '../utilidades';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const ANTERIOR = '202612070001';
const MIGRACION = '202612070002';

let base: BaseNueva;

beforeAll(async () => {
  base = await crearBaseNueva('m009b');
});
afterAll(async () => {
  await base?.eliminar();
});

const INDICES = `SELECT tablename || '.' || indexname AS indice, indexdef
                   FROM pg_indexes
                  WHERE schemaname = 'public' AND indexname = 'comprobante_sucursal_emision_idx'`;

describe('migración del índice de comprobantes por fecha de emisión (9b)', () => {
  it('sube creando el índice, baja borrándolo y vuelve a subir', async () => {
    await migrarHasta(base.base, ANTERIOR);
    const admin = await abrirCliente('admin', base.base);
    try {
      expect((await admin.query(INDICES)).rows).toEqual([]);

      const aplicadas = await migrarHasta(base.base, MIGRACION);
      expect(aplicadas.map((n) => n.slice(0, 12))).toEqual([MIGRACION]);
      const creados = (await admin.query<{ indice: string; indexdef: string }>(INDICES)).rows;
      expect(creados.map((r) => r.indice)).toEqual([
        'comprobante.comprobante_sucursal_emision_idx',
      ]);
      expect(creados[0]!.indexdef).toContain('(sucursal_id, fecha_emision)');

      const revertidas = await revertirHasta(base.base, MIGRACION);
      expect(revertidas.map((n) => n.slice(0, 12))).toEqual([MIGRACION]);
      expect((await admin.query(INDICES)).rows).toEqual([]);

      await migrarHasta(base.base, MIGRACION);
      expect((await admin.query(INDICES)).rows).toEqual(creados);
    } finally {
      await admin.end();
    }
  });
});
