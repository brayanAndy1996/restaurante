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
 * La transacción quedó abortada (un módulo atrapó un error de la base y siguió) y el `COMMIT` terminó en `ROLLBACK`: PostgreSQL no
 * da ningún error en ese caso. Nada se confirmó. Es un error del código de la operación (no un fallo de la base): quien la escribió
 * debe dejar que el error de la base suba, o evitarlo (por ejemplo, con `ON CONFLICT`), porque dentro de `ContextoEmpresa.ejecutar`
 * no hay `SAVEPOINT` con el que seguir tras un error.
 */
export class TransaccionAbortadaError extends Error {
  constructor(
    mensaje = 'La transacción quedó abortada por un error de la base atrapado dentro de fn; no se confirmó nada',
  ) {
    super(mensaje);
    this.name = 'TransaccionAbortadaError';
  }
}
