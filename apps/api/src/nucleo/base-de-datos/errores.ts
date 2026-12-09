import { SQLSTATE, sqlstateDe } from './errores-pg';

/** La conexión usa un rol que puede saltarse la RLS o es dueño de tablas: la API se niega a arrancar. */
export class RolPrivilegiadoError extends Error {
  constructor(
    mensaje: string,
    readonly rol: string,
    readonly atributos: string[],
  ) {
    super(mensaje);
    this.name = 'RolPrivilegiadoError';
  }
}

/**
 * Una consulta intentó cambiar el contexto de empresa o la sesión, o nombrar un objeto prohibido, por
 * una vía no autorizada. La guarda la rechaza antes de llegar a la base, así que no es un error de
 * PostgreSQL (`DatabaseError`) y no lleva el `code` de uno: quien necesite distinguir una denegación
 * de la guarda de un permiso denegado de la base usa `instanceof ConsultaProhibidaError`.
 */
export class ConsultaProhibidaError extends Error {
  constructor(
    mensaje = 'Consulta no permitida: el contexto de empresa y la sesión solo los gestiona ContextoEmpresa',
  ) {
    super(mensaje);
    this.name = 'ConsultaProhibidaError';
  }
}

/**
 * La transacción quedó abortada (un módulo atrapó un error de la base y siguió). Dos formas de verlo: el `COMMIT` terminó en
 * `ROLLBACK` (PostgreSQL no da ningún error en ese caso) o una sentencia posterior a `fn` (la auditoría, la respuesta de
 * idempotencia…) topó con `25P02`; ver `comoTransaccionAbortada`. Nada se confirmó. Es un error del código de la operación (no un fallo de la base): quien la escribió
 * debe dejar que el error de la base suba, o evitarlo (por ejemplo, con `ON CONFLICT`), porque dentro de `ContextoEmpresa.ejecutar`
 * no hay `SAVEPOINT` con el que seguir tras un error.
 */
export class TransaccionAbortadaError extends Error {
  constructor(
    mensaje = 'La transacción quedó abortada por un error de la base atrapado dentro de fn; no se confirmó nada',
    opciones?: { cause?: unknown },
  ) {
    super(mensaje, opciones);
    this.name = 'TransaccionAbortadaError';
  }
}

/**
 * Si `error` es el `25P02` de la base (la transacción ya estaba abortada cuando se mandó una sentencia, porque `fn` atrapó un error
 * de la base y siguió), devuelve el `TransaccionAbortadaError` equivalente, con el error de la base como `cause`; si no, devuelve
 * `error` tal cual. Lo usan los dos núcleos (`ContextoEmpresa.ejecutar` y `ConexionPlataforma.ejecutarOperacion`) en el `catch` que
 * revierte, para que el mismo fallo salga igual lo detecte el `COMMIT` o una sentencia anterior a él.
 */
export function comoTransaccionAbortada(error: unknown): unknown {
  if (error instanceof TransaccionAbortadaError) return error;
  if (sqlstateDe(error) !== SQLSTATE.TRANSACCION_ABORTADA) return error;
  return new TransaccionAbortadaError(undefined, { cause: error });
}
