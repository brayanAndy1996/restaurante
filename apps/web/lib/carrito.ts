import { agregarLinea } from './reglas';
import type { LineaPedido } from './pedido';

/**
 * El carrito del pedido web de la carta de la sucursal (historia 008, entrega 8b, criterios 95 y 96): a diferencia
 * del pedido del modo mesa (`lib/pedido.ts`, `sessionStorage` por código de mesa), este vive en `localStorage` por
 * sucursal y sobrevive a cerrar la pestaña; se descarta (se trata como vacío) 24 horas después de su último
 * cambio. Reusa el tipo `LineaPedido` del modo mesa (no es nada específico de la mesa) y `agregarLinea` de
 * `lib/reglas.ts` para sumar cantidades cuando se repite el mismo plato con las mismas opciones. Sin `nota` ni
 * `rechazos`: aquí no hay mozo que revise nada ni un envío que pueda rechazar una línea.
 */

export type { LineaPedido };

export interface CarritoGuardado {
  lineas: LineaPedido[];
}

export const CARRITO_VACIO: CarritoGuardado = { lineas: [] };

/** Pasadas estas horas desde el último cambio, el carrito se trata como vacío (criterio 96, decisión 19 de 008). */
export const HORAS_VIGENCIA_CARRITO = 24;
const VIGENCIA_MS = HORAS_VIGENCIA_CARRITO * 60 * 60 * 1000;

const claveDeCarrito = (empresa: string, sucursal: string): string => `pedido:${empresa}/${sucursal}`;

const esObjeto = (dato: unknown): dato is Record<string, unknown> =>
  typeof dato === 'object' && dato !== null;

function esLinea(dato: unknown): dato is LineaPedido {
  return (
    esObjeto(dato) &&
    typeof dato.clave === 'string' &&
    typeof dato.productoId === 'string' &&
    Array.isArray(dato.modificadorIds) &&
    dato.modificadorIds.every((id) => typeof id === 'string') &&
    typeof dato.cantidad === 'number' &&
    typeof dato.observacion === 'string'
  );
}

/** Lee el carrito guardado de esa sucursal; vacío si no hay nada, si está corrupto o si ya pasaron 24 horas. */
export function leerCarrito(
  empresa: string,
  sucursal: string,
  ahora: number = Date.now(),
): CarritoGuardado {
  try {
    const texto = localStorage.getItem(claveDeCarrito(empresa, sucursal));
    if (texto === null) return CARRITO_VACIO;
    const dato: unknown = JSON.parse(texto);
    if (!esObjeto(dato) || !Array.isArray(dato.lineas)) return CARRITO_VACIO;
    const actualizadoEn = typeof dato.actualizadoEn === 'number' ? dato.actualizadoEn : 0;
    if (ahora - actualizadoEn > VIGENCIA_MS) return CARRITO_VACIO;
    return { lineas: dato.lineas.filter(esLinea) };
  } catch {
    return CARRITO_VACIO;
  }
}

/** Guarda el carrito con su `actualizadoEn` de ahora; lo borra si queda vacío. */
export function guardarCarrito(
  empresa: string,
  sucursal: string,
  carrito: CarritoGuardado,
  ahora: number = Date.now(),
): void {
  const clave = claveDeCarrito(empresa, sucursal);
  try {
    if (carrito.lineas.length === 0) {
      localStorage.removeItem(clave);
      return;
    }
    localStorage.setItem(clave, JSON.stringify({ lineas: carrito.lineas, actualizadoEn: ahora }));
  } catch {
    // Sin almacenamiento (navegación privada, cuota agotada): el carrito sigue en pantalla, pero no sobrevive.
  }
}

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
