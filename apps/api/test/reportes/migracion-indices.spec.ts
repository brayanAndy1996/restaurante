// Historia 009, entrega 9a (T6, no protegida) · prueba de la migración `202612070001-indices-reportes`: solo índices.
// Sube creando los tres, baja borrándolos y vuelve a subir, sin tocar ninguna fila.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  crearBaseNueva,
  migrarHasta,
  revertirHasta,
  type BaseNueva,
} from '../acceso/fabrica-plataforma';
import { abrirCliente } from '../utilidades';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const ANTERIOR = '202612060002';
const MIGRACION = '202612070001';

let base: BaseNueva;

beforeAll(async () => {
  base = await crearBaseNueva('m009a');
});
afterAll(async () => {
  await base?.eliminar();
});

const INDICES = `SELECT tablename || '.' || indexname AS indice, indexdef
                   FROM pg_indexes
                  WHERE schemaname = 'public'
                    AND indexname IN ('comprobante_sucursal_dia_idx', 'turno_sucursal_dia_idx',
                                      'auditoria_empresa_accion_ocurrido_idx')
                  ORDER BY 1`;

describe('migración de índices de reportes (9a)', () => {
  it('sube creando los tres índices, baja borrándolos y vuelve a subir', async () => {
    await migrarHasta(base.base, ANTERIOR);
    const admin = await abrirCliente('admin', base.base);
    try {
      expect((await admin.query(INDICES)).rows).toEqual([]);

      const aplicadas = await migrarHasta(base.base, MIGRACION);
      expect(aplicadas.map((n) => n.slice(0, 12))).toEqual([MIGRACION]);
      const creados = (await admin.query<{ indice: string; indexdef: string }>(INDICES)).rows;
      expect(creados.map((r) => r.indice)).toEqual([
        'auditoria.auditoria_empresa_accion_ocurrido_idx',
        'comprobante.comprobante_sucursal_dia_idx',
        'turno.turno_sucursal_dia_idx',
      ]);
      expect(creados[0]!.indexdef).toContain('(empresa_id, accion, ocurrido_en DESC, id DESC)');
      expect(creados[1]!.indexdef).toContain('(sucursal_id, dia_operativo)');
      expect(creados[2]!.indexdef).toContain('(sucursal_id, dia_operativo)');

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
