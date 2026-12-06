import type { MetadataRoute } from 'next';

// Lo que no se indexa: el modo mesa (criterio 80; el código del QR no debe aparecer en un buscador) y, en todas las
// sucursales, los datos del pedido y el estado de cada pedido (008, criterio 101). La regla `/*/*/pedido` cubre
// `/<empresa>/<sucursal>/pedido` y `/<empresa>/<sucursal>/pedido/<id>` (los buscadores comparan por prefijo); la
// versión con la barra final es la misma regla dicha de otra forma, para quien lea el archivo.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/m/', '/*/*/pedido', '/*/*/pedido/'] },
  };
}
