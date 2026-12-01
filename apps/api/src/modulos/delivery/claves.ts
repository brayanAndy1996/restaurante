import { normalizarDistrito } from '@restaurante/dominio';

/** Lo que admite `cliente_direccion.clave_normalizada` (`CHECK` de la migración de delivery). */
export const LIMITE_CLAVE_DIRECCION = 400;
/** Lo que admite `tarifa_envio.distrito_normalizado` (`CHECK` de la migración de delivery). */
export const LIMITE_CLAVE_DISTRITO = 60;

/**
 * Recorta una clave normalizada a los primeros `limite` caracteres (puntos de código, como cuenta `char_length` de
 * PostgreSQL, sin partir un par sustituto) antes de guardarla (historia 008, ronda 1 de ataque, falla F1). La forma NFD de
 * un texto puede crecer mucho (una sílaba hangul se descompone en 3 jamo): sin recorte, una entrada válida rebasaba el
 * `CHECK` de la columna y la base respondía con un 500. Solo cambia la clave interna de búsqueda y unicidad; el texto que ve
 * el cliente se guarda tal cual. Dos textos que solo difieren después del recorte comparten clave: un caso extremo aceptado.
 */
export function recortarClave(clave: string, limite: number): string {
  if (clave.length <= limite) return clave;
  return Array.from(clave).slice(0, limite).join('');
}

/** Dirección y distrito normalizados: con ella se reconoce una dirección que la ficha ya tenía (criterio 71). */
export function claveDeDireccion(direccion: string, distrito: string | null): string {
  return recortarClave(
    `${normalizarDistrito(direccion)}|${normalizarDistrito(distrito ?? '')}`,
    LIMITE_CLAVE_DIRECCION,
  );
}

/** El distrito normalizado de una tarifa (`tarifa_envio.distrito_normalizado`), recortado al límite de su columna. */
export function claveDeDistrito(nombre: string): string {
  return recortarClave(normalizarDistrito(nombre), LIMITE_CLAVE_DISTRITO);
}
