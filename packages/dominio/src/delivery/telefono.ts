/**
 * Teléfonos del cliente (historia 008, criterio 12; no crítico). Sin `decimal.js`: lo carga la carta web.
 */

export interface TelefonoNormalizado {
  /** `+51` y los 8 o 9 dígitos, sin ceros ni separadores. */
  e164: string;
  /** `true` para un celular (`9` y 8 dígitos); `false` para un fijo. */
  celular: boolean;
}

/**
 * Quita separadores y el prefijo `+51`, `0051` o `51`, y reconoce un celular o un fijo de Lima o de provincias; `null`
 * si no es un teléfono peruano (criterio 12). Un `51` inicial sin `+` solo se quita si después quedan 9 dígitos que
 * empiezan con 9 (si no, podría ser el código de una provincia o un número mal escrito).
 */
export function normalizarTelefono(texto: string): TelefonoNormalizado | null {
  if (typeof texto !== 'string') throw new RangeError('El teléfono debe ser un texto');
  let digitos = texto.replace(/[\s\-.()]/g, '');
  if (digitos.startsWith('+51')) {
    digitos = digitos.slice(3);
  } else if (digitos.startsWith('0051')) {
    digitos = digitos.slice(4);
  } else if (/^519\d{8}$/.test(digitos)) {
    digitos = digitos.slice(2);
  }
  if (/^9\d{8}$/.test(digitos)) return { e164: `+51${digitos}`, celular: true };
  // Fijo: Lima (`1` y 7 dígitos) o provincias (`4` a `8` y 7 dígitos), con un `0` de marcado opcional.
  const fijo = /^0?([14-8]\d{7})$/.exec(digitos);
  if (fijo) return { e164: `+51${fijo[1]}`, celular: false };
  return null;
}

/**
 * El teléfono para leerlo: `'+51987111222'` → `'987 111 222'`; un fijo de Lima, `'(01) 444 5555'`; uno de provincias,
 * `'(054) 123 456'` (criterio 12). Si no es un número de `normalizarTelefono`, es un `RangeError`.
 */
export function telefonoLegible(e164: string): string {
  const celular = typeof e164 === 'string' ? /^\+51(9\d{2})(\d{3})(\d{3})$/.exec(e164) : null;
  if (celular) return `${celular[1]} ${celular[2]} ${celular[3]}`;
  const lima = typeof e164 === 'string' ? /^\+51(1)(\d{3})(\d{4})$/.exec(e164) : null;
  if (lima) return `(0${lima[1]}) ${lima[2]} ${lima[3]}`;
  const provincia = typeof e164 === 'string' ? /^\+51([4-8]\d)(\d{3})(\d{3})$/.exec(e164) : null;
  if (provincia) return `(0${provincia[1]}) ${provincia[2]} ${provincia[3]}`;
  throw new RangeError('No es un teléfono en formato +51…');
}
