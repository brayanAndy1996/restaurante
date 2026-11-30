import type { LineaParaPartes } from '@restaurante/dominio';

/**
 * Los ids (en minúsculas, sin repetir) de todos los productos que una operación de pedidos puede tocar: los de las líneas,
 * los componentes de combos y menús, los productos ligados por modificador y el propio combo o menú. La anulación los toma
 * con `CartaVentaService.bloquearProductosEnOrden` (historia 007, ronda 1 de ataque, falla 3); el envío, con
 * `CartaVentaService.bloquearProductosDeLineas` antes de leer la carta (un punto fijo con reintento; ronda 4).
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
