import type { LineaParaPartes } from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';

/**
 * Los ids (en minúsculas, sin repetir) de todos los productos que una operación de pedidos puede tocar: los de las líneas,
 * los componentes de combos y menús, los productos ligados por modificador y el propio combo o menú.
 */
export function productosDeLineas(lineas: readonly LineaParaPartes[]): string[] {
  const ids = new Set<string>();
  for (const linea of lineas) {
    ids.add(linea.productoId.toLowerCase());
    for (const c of linea.componentes) ids.add(c.productoId.toLowerCase());
    for (const m of linea.modificadores) {
      if (m.productoLigado !== null) ids.add(m.productoLigado.id.toLowerCase());
    }
  }
  return [...ids];
}

/**
 * Candado sobre todos los productos que una anulación puede tocar (historia 007, ronda 1 de ataque, falla 3), a partir de
 * las líneas guardadas del ítem. Se toma en una sola pasada `SELECT … ORDER BY id FOR KEY SHARE`, antes de agotar o
 * reactivar un producto (`FOR NO KEY UPDATE`). El orden ascendente por id es el mismo con el que el módulo de carta toma
 * los candados de sus `PATCH` (`bloquearEnOrden`): con un solo orden global entre pedidos y carta no hay ciclo posible.
 *
 * El envío no lo usa: sus líneas salen de leer la carta, así que toma el candado antes de leer
 * (`CartaVentaService.bloquearProductosDeLineas`, un punto fijo con reintento; ronda 4).
 */
export async function bloquearProductosDeLineas(
  conexion: Sequelize,
  lineas: readonly LineaParaPartes[],
): Promise<void> {
  const ids = productosDeLineas(lineas);
  if (ids.length === 0) return;
  await conexion.query(
    'SELECT id FROM producto WHERE id = ANY($1::uuid[]) ORDER BY id FOR KEY SHARE',
    {
      bind: [ids],
      type: QueryTypes.SELECT,
    },
  );
}
