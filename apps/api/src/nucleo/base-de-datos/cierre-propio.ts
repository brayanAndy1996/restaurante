/**
 * Envíos propios de `ContextoEmpresa` sobre su transacción (criterios 22b y 22c).
 *
 * Cierre (22b): una vez autorizada la transacción (fijada la empresa), el código de `fn` no puede confirmarla ni
 * revertirla por SQL: solo `ContextoEmpresa.ejecutar` lo hace, por `confirmarPropia` y `revertirPropia`. La marca solo
 * vale mientras se llama a `commit()`/`rollback()`: ambas mandan la sentencia de forma síncrona, antes
 * del primer `await`, y la guarda de la API (`guarda-api.ts`) la mira en ese mismo instante. Al volver
 * la llamada la marca se retira, así que un `COMMIT` que `fn` mande después no pasa.
 *
 * Envío propio (ronda 3, falla F4): la guarda de la API solo acepta una `opciones.transaction` explícita si es la del contexto
 * actual (`estadoActual().transaccion`). Las sentencias que `ContextoEmpresa` manda al abrir y al cerrar su transacción (fijar la
 * empresa y el actor, `COMMIT`, `ROLLBACK`) salen antes de que exista ese estado o después de que terminó, así que se mandan con
 * `enviarComoPropio`: la transacción queda marcada solo mientras dura la llamada síncrona a `query`, que es cuando la guarda la
 * mira. Ningún otro código puede correr entre la marca y la guarda, de modo que un módulo no puede aprovechar la marca para usar
 * la transacción de otra petición.
 */
import type { Transaction } from 'sequelize';

const cerrando = new WeakSet<Transaction>();
let enEnvio: Transaction | undefined;

/** `true` si la transacción está mandando en este instante su propio `COMMIT` o `ROLLBACK`. */
export function estaCerrandoPropio(transaccion: Transaction): boolean {
  return cerrando.has(transaccion);
}

/** `true` si `ContextoEmpresa` está mandando en este instante una sentencia suya por esta transacción. */
export function esEnvioPropio(transaccion: Transaction): boolean {
  return enEnvio === transaccion;
}

/**
 * Corre `enviar` (que debe llamar a `query` de forma síncrona, antes de su primer `await`) con la transacción marcada como
 * envío propio; la marca se retira al volver, aunque `enviar` lance.
 */
export function enviarComoPropio<T>(transaccion: Transaction, enviar: () => T): T {
  const previa = enEnvio;
  enEnvio = transaccion;
  try {
    return enviar();
  } finally {
    enEnvio = previa;
  }
}

function cerrar(transaccion: Transaction, como: 'commit' | 'rollback'): Promise<void> {
  cerrando.add(transaccion);
  try {
    return enviarComoPropio(transaccion, () =>
      como === 'commit' ? transaccion.commit() : transaccion.rollback(),
    );
  } finally {
    cerrando.delete(transaccion);
  }
}

/** Confirma la transacción (única vía autorizada para el `COMMIT` dentro de un contexto). */
export function confirmarPropia(transaccion: Transaction): Promise<void> {
  return cerrar(transaccion, 'commit');
}

/** Revierte la transacción (única vía autorizada para el `ROLLBACK` dentro de un contexto). */
export function revertirPropia(transaccion: Transaction): Promise<void> {
  return cerrar(transaccion, 'rollback');
}
