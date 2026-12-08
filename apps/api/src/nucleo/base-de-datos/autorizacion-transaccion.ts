/**
 * Quién puede autorizar una transacción de la API (criterio 22c).
 *
 * Una transacción de la API solo puede enviar consultas a la base después de fijar la empresa, y esa
 * fijación solo vale si la hace `ContextoEmpresa.ejecutar` al abrir un contexto nuevo (cuando no hay
 * contexto vigente). El texto de la sentencia no prueba nada: `fn` puede abrir otra transacción con
 * `sequelize.transaction()` y mandar el mismo texto con otra empresa. Por eso `ejecutar` registra aquí
 * su propia transacción, antes de mandar la sentencia, como "pendiente de autorizar", y la guarda
 * (`guarda-api.ts`) solo acepta la fijación de una transacción pendiente. El registro es de un solo
 * uso: la guarda lo consume al recibir la sentencia, así que no se puede fijar dos veces.
 *
 * Este archivo solo lo importan `ContextoEmpresa` y la guarda; una regla de ESLint prohíbe
 * importarlo fuera de `src/nucleo/`, y no sale por el `index.ts` de la carpeta.
 */
import type { Transaction } from 'sequelize';

const pendientes = new WeakSet<Transaction>();

/** `ContextoEmpresa.ejecutar` declara que va a fijar la empresa en esta transacción recién abierta. */
export function registrarPendienteDeAutorizar(transaccion: Transaction): void {
  pendientes.add(transaccion);
}

/** La guarda consume el registro: `true` solo la primera vez y solo si `ejecutar` lo registró. */
export function consumirPendienteDeAutorizar(transaccion: Transaction): boolean {
  return pendientes.delete(transaccion);
}

/**
 * Lo mismo para el actor de la transacción (historia 002): `ContextoEmpresa` declara que va a mandar
 * `fijar_contexto_actor` por esta transacción justo antes de mandarlo, y la guarda solo deja pasar esa
 * sentencia si está registrada. Código de `fn` que escriba el mismo texto no la encuentra registrada y
 * recibe el rechazo de la guarda: el actor solo lo fija `ContextoEmpresa` (con `actor` al abrir el
 * contexto o con `fijarActor` después de verificar las credenciales).
 */
const actoresPendientes = new WeakSet<Transaction>();

/** `ContextoEmpresa` declara que va a fijar el actor en esta transacción (se manda en el mismo instante). */
export function registrarActorPendiente(transaccion: Transaction): void {
  actoresPendientes.add(transaccion);
}

/** La guarda consume el registro: `true` solo la primera vez y solo si `ContextoEmpresa` lo registró. */
export function consumirActorPendiente(transaccion: Transaction): boolean {
  return actoresPendientes.delete(transaccion);
}

/**
 * Lo mismo para el tope de duración de las sentencias (historia 009, entrega 9c, criterio 91): `ContextoEmpresa` declara
 * que va a mandar `SQL_LIMITAR_DURACION` por esta transacción en el mismo instante en que lo manda, y la guarda solo deja
 * pasar ese texto si está registrado. Código de un módulo que escriba el mismo texto no lo encuentra registrado y recibe
 * el rechazo de la guarda.
 */
const limitesPendientes = new WeakSet<Transaction>();

/** `ContextoEmpresa` declara que va a fijar el tope de duración en esta transacción (se manda en el mismo instante). */
export function registrarLimitePendiente(transaccion: Transaction): void {
  limitesPendientes.add(transaccion);
}

/** La guarda consume el registro: `true` solo la primera vez y solo si `ContextoEmpresa` lo registró. */
export function consumirLimitePendiente(transaccion: Transaction): boolean {
  return limitesPendientes.delete(transaccion);
}
