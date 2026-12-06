import { agregarLinea } from './reglas';
import type { CarritoGuardado, LineaPedido } from './carrito-guardado';

/**
 * Lo que el carrito de la carta hace con sus líneas (historia 008, 8b, criterio 95): quitar, reemplazar y agregar
 * sumando cantidades. Lo guardado en `localStorage` (leer, guardar, vigencia de 24 horas) vive en
 * `lib/carrito-guardado.ts`, sin las reglas de montos: `/pedido` solo lo lee y no necesita bajar `decimal.js` para eso.
 * Se vuelve a exportar todo desde aquí, así que quien importaba de `lib/carrito` sigue igual.
 */
export * from './carrito-guardado';

export function quitarLineaCarrito(carrito: CarritoGuardado, clave: string): CarritoGuardado {
  return { lineas: carrito.lineas.filter((l) => l.clave !== clave) };
}

export function reemplazarLineaCarrito(
  carrito: CarritoGuardado,
  clave: string,
  linea: Omit<LineaPedido, 'clave'>,
): CarritoGuardado {
  return { lineas: carrito.lineas.map((l) => (l.clave === clave ? { ...linea, clave } : l)) };
}

export type ResultadoAgregarCarrito = { carrito: CarritoGuardado } | { error: 'LLENO' };

/** Agrega una línea, sumando cantidades si ya hay una igual (mismo plato, mismas opciones e indicaciones). */
export function agregarLineaCarrito(
  carrito: CarritoGuardado,
  linea: Omit<LineaPedido, 'clave'>,
): ResultadoAgregarCarrito {
  const resultado = agregarLinea({ lineas: carrito.lineas, nota: '', rechazos: {} }, linea);
  if ('error' in resultado) return resultado;
  return { carrito: { lineas: resultado.pedido.lineas } };
}
