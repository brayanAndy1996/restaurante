/**
 * Teléfonos del cliente (historia 008, criterio 12; no crítico). **Firmas** de la fase A: la lógica se implementa en
 * la fase C (T5).
 */

export interface TelefonoNormalizado {
  /** `+51` y los 8 o 9 dígitos, sin ceros ni separadores. */
  e164: string;
  /** `true` para un celular (`9` y 8 dígitos); `false` para un fijo. */
  celular: boolean;
}

/**
 * Quita separadores y el prefijo `+51`, `0051` o `51`, y reconoce un celular o un fijo de Lima o de provincias; `null`
 * si no es un teléfono peruano (criterio 12).
 */
export function normalizarTelefono(texto: string): TelefonoNormalizado | null {
  void texto;
  throw new Error('No implementado');
}

/** El teléfono para leerlo: `'+51987111222'` → `'987 111 222'` (criterio 12). */
export function telefonoLegible(e164: string): string {
  void e164;
  throw new Error('No implementado');
}
