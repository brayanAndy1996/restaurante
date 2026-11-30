import type { LineaParaPartes } from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';

/**
 * Candado sobre todos los productos que una operación de pedidos puede tocar (historia 007, ronda 1 de ataque, falla 3):
 * los de las líneas, los componentes de combos y menús y los productos ligados por modificador, y el propio combo o menú.
 * Se toma en una sola pasada `SELECT … ORDER BY id FOR KEY SHARE`, antes de insertar las líneas de comanda (la llave
 * foránea de `comanda_linea` toma el mismo candado producto por producto) y antes de agotar o reactivar un producto
 * (`FOR NO KEY UPDATE`). El orden ascendente por id es el mismo con el que el módulo de carta toma los candados de sus
 * `PATCH` (`bloquearEnOrden`): con un solo orden global entre pedidos y carta no hay ciclo posible.
 */
export async function bloquearProductosDeLineas(
  conexion: Sequelize,
  lineas: readonly LineaParaPartes[],
): Promise<void> {
  const ids = new Set<string>();
  for (const linea of lineas) {
    ids.add(linea.productoId.toLowerCase());
    for (const c of linea.componentes) ids.add(c.productoId.toLowerCase());
    for (const m of linea.modificadores) {
      if (m.productoLigado !== null) ids.add(m.productoLigado.id.toLowerCase());
    }
  }
  if (ids.size === 0) return;
  await conexion.query(
    'SELECT id FROM producto WHERE id = ANY($1::uuid[]) ORDER BY id FOR KEY SHARE',
    {
      bind: [[...ids]],
      type: QueryTypes.SELECT,
    },
  );
}
