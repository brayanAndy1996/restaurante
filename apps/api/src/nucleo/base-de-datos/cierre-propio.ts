/**
 * Envíos propios de `ContextoEmpresa` sobre su transacción (criterios 22b y 22c).
 *
 * Alcance (la guarda protege en ejecución contra errores de un módulo y contra opciones ordinarias de Sequelize; la regla de lint
 * prohíbe el acceso crudo y los patrones nombrados de manipulación, ver spec 001; un módulo que manipula a propósito objetos compartidos de una forma que el lint no ve queda como riesgo residual, cubierto por la revisión de código).
 *
 * Cierre (22b): una vez autorizada la transacción (fijada la empresa), el código de `fn` no puede confirmarla ni
 * revertirla por SQL: solo `ContextoEmpresa.ejecutar` lo hace, por `confirmarPropia` y `revertirPropia`. La marca solo
 * vale mientras se manda la sentencia: `query` la recibe de forma síncrona, antes del primer `await`, y la guarda (la de la API,
 * `guarda-api.ts`, o la de plataforma, `conexion-plataforma.ts`, por `guarda-comun.ts`) la mira en ese mismo instante. Es un solo
 * mecanismo para las dos guardas, pero la marca dice de qué vía es el cierre (`ViaDeCierre`: `'api'` para `confirmarPropia` y
 * `revertirPropia`, `'plataforma'` para el cierre de `ConexionPlataforma`) y cada guarda solo acepta la de su propia vía
 * (`estaCerrandoPropio(transaccion, via)`): la vía de cierre de una guarda no puede cerrar la transacción de la otra, aunque un
 * módulo se la pase (la guarda dueña la rechaza con su `ConsultaProhibidaError`, sin que nada llegue a la base). Al volver la
 * llamada la marca se retira, así que un `COMMIT` que `fn` mande después no pasa.
 *
 * Cierre sin `tx.commit()` ni `tx.rollback()` (ronda 3, fallas F2 y F3): esas dos funciones de Sequelize leen `tx.options`
 * (`commitTransaction(this, this.options)` hace un spread de él) y `tx.finished` dentro de la ventana de cierre, y `Object.assign(tx,
 * { options: … })` deja a un módulo poner ahí un objeto con un getter que corre su código justo cuando la marca está puesta, para
 * mandar su propio `COMMIT`. Por eso aquí la sentencia (`COMMIT;` o `ROLLBACK;`, el mismo texto que genera Sequelize) se manda
 * directamente por la guarda con las opciones que arma este archivo, y el resto lo hace como Sequelize: libera la conexión al
 * pool (o la destruye si la sentencia falló, porque queda en un estado indeterminado) con la conexión que la transacción tenía al
 * abrirse (`transacciones-abiertas.ts`), no con la que el objeto diga ahora. Lo que se lee de la transacción dentro de la ventana:
 * este archivo no lee ninguna de sus propiedades (usa el registro del núcleo y solo escribe `finished` al terminar), y la guarda
 * (`guarda-api.ts`, `conexion-plataforma.ts`) lee `transaccion.sequelize` y `transaccion.parent`, dos propiedades de datos que
 * Sequelize pone al crearla y que el núcleo no reescribe. Son propiedades reescribibles como las demás: que un módulo las
 * redefina con un getter queda dentro del riesgo residual del alcance de arriba. Se eligió esta
 * vía y no restaurar las `options` ni acotar la ventana porque no depende de qué más lea Sequelize 6 de la transacción en
 * `commit()`/`rollback()` (ni de lo que lea una versión futura): la lista de lo que se lee es la de este párrafo.
 *
 * `COMMIT` que termina en `ROLLBACK` (ronda 4, falla F7): si un módulo atrapa un error de la base y sigue, la transacción queda
 * abortada y PostgreSQL contesta `ROLLBACK` al `COMMIT`, sin ningún error. Sequelize no lo ve, y `ejecutar` daría la operación por
 * confirmada (y correría sus efectos). Por eso `confirmarPropia` mira el comando con que PostgreSQL cerró la transacción
 * (`command` del resultado de `pg`, que Sequelize deja en el segundo elemento de una consulta cruda) y, si no es `COMMIT`, lanza
 * `TransaccionAbortadaError` una vez liberada la conexión: nada se confirmó y los efectos de `alConfirmar` no corren. No hace falta
 * llevar la cuenta de las sentencias que fallaron: una transacción abortada no admite más que cerrarse, así que el `COMMIT` es
 * siempre el que lo revela. La comprobación es de falla cerrada: un resultado cuyo comando no se puede leer tampoco cuenta como
 * confirmado. Se eligió esta falla cerrada y no comparar con `ROLLBACK`: un `COMMIT` real que se dé por fallido cuesta un reintento
 * (con su clave de idempotencia) y la prueba canario (`nucleo-pool-y-confirmacion.spec.ts`) vigila la forma del resultado, mientras
 * que un `ROLLBACK` con una forma nueva que se diera por confirmado correría los efectos y respondería éxito sin haber guardado nada.
 * El error de un comando ilegible lo dice con su mensaje (no se pudo confirmar el resultado del `COMMIT`) y no afirma que no se
 * confirmó nada. Si liberar la conexión falla después de un `COMMIT` confirmado, se registra y no se lanza: el cambio ya es de la base.
 * Las `options` que un módulo ponga en el objeto no se usan nunca, y `tx.afterCommit` no corre (los efectos del núcleo viven en el
 * estado de la operación, `ContextoEmpresa.alConfirmar`).
 *
 * Envío propio (ronda 3, falla F4): la guarda de la API solo acepta una `opciones.transaction` explícita si su dueño registrado es
 * el estado vigente (`transacciones-abiertas.ts`). Las sentencias que `ContextoEmpresa` manda al abrir y al cerrar su transacción (fijar la
 * empresa y el actor, `COMMIT`, `ROLLBACK`) salen antes de que exista ese estado o después de que terminó, así que se mandan con
 * `enviarComoPropio`: la transacción queda marcada solo mientras dura la llamada síncrona a `query`, que es cuando la guarda la
 * mira. Ningún otro código puede correr entre la marca y la guarda, de modo que un módulo no puede aprovechar la marca para usar
 * la transacción de otra petición.
 */
import { Logger } from '@nestjs/common';
import type { Transaction } from 'sequelize';
import { TransaccionAbortadaError } from './errores';
import type { TransaccionInterna } from './transaccion-interna';
import {
  estaTerminada,
  fueAbiertaPorElNucleo,
  marcarTerminada,
  origenDeTransaccion,
} from './transacciones-abiertas';

const logger = new Logger('CierrePropio');

/** Qué vía de cierre manda el `COMMIT`/`ROLLBACK`: la de `ContextoEmpresa` (guarda de la API) o la de `ConexionPlataforma`. */
export type ViaDeCierre = 'api' | 'plataforma';

const cerrando = new WeakMap<Transaction, ViaDeCierre>();
let enEnvio: Transaction | undefined;

/**
 * `true` si la transacción está mandando en este instante su propio `COMMIT` o `ROLLBACK` por la vía `via`. Cada guarda pregunta
 * por la suya: la marca de otra vía no cuenta.
 */
export function estaCerrandoPropio(transaccion: Transaction, via: ViaDeCierre): boolean {
  return cerrando.get(transaccion) === via;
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

/** Texto de cada cierre: el mismo que genera Sequelize para PostgreSQL (`commitTransactionQuery`, `rollbackTransactionQuery`). */
const SQL_CIERRE = { commit: 'COMMIT;', rollback: 'ROLLBACK;' } as const;

/** Lo mínimo de la conexión de `pg` que usa el cierre (Sequelize la deja con `uuid` mientras la transacción la retiene). */
interface ConexionDeTransaccion {
  uuid?: string;
}

/** Cómo manda el cierre su sentencia por la guarda. */
export interface OpcionesDeCierrePropio {
  /**
   * Vía que cierra: la marca de cierre propio lleva esta vía y solo la guarda de esa vía la acepta. La vía `'api'` marca además la
   * transacción como envío propio (`enviarComoPropio`) mientras dura la llamada síncrona a `query`: la guarda de la API acepta una
   * `opciones.transaction` explícita únicamente si es la del contexto o un envío propio (`ContextoEmpresa`); la de plataforma no
   * mira esa marca.
   */
  readonly via: ViaDeCierre;
}

/**
 * Corre `enviar` (que debe llamar a `query` de forma síncrona, antes de su primer `await`) con la marca de cierre propio de la
 * transacción puesta para la vía `via`; la marca se retira al volver, aunque `enviar` lance. Es el único mecanismo de marca de
 * cierre propio del núcleo.
 */
function conMarcaDeCierre(
  transaccion: Transaction,
  via: ViaDeCierre,
  enviar: () => Promise<unknown>,
): Promise<unknown> {
  cerrando.set(transaccion, via);
  try {
    return via === 'api' ? enviarComoPropio(transaccion, enviar) : enviar();
  } finally {
    cerrando.delete(transaccion);
  }
}

/**
 * Cierra una transacción de la guarda sin llamar a `commit()`/`rollback()` de Sequelize. Es el cierre de `ContextoEmpresa`
 * (`confirmarPropia`, `revertirPropia`) y el de `ConexionPlataforma`; el mecanismo es el mismo, la marca lleva la vía.
 */
export async function cerrarTransaccionPropia(
  transaccion: Transaction,
  como: 'commit' | 'rollback',
  { via }: OpcionesDeCierrePropio,
): Promise<void> {
  const origen = origenDeTransaccion(transaccion);
  if (!fueAbiertaPorElNucleo(transaccion) || origen === undefined) {
    throw new Error('La transacción no es una que haya abierto el núcleo');
  }
  if (estaTerminada(transaccion)) {
    throw new Error(
      `La transacción ya terminó: no se puede ${como === 'commit' ? 'confirmar' : 'revertir'}`,
    );
  }
  const { sequelize, conexion } = origen;
  let resultado: unknown;
  const consultar = sequelize.query.bind(sequelize) as (
    sql: string,
    opciones: object,
  ) => Promise<unknown>;
  try {
    // La guarda marca la transacción como terminada al dejar pasar la sentencia (de forma síncrona, en esta misma llamada).
    resultado = await conMarcaDeCierre(transaccion, via, () =>
      consultar(SQL_CIERRE[como], {
        transaction: transaccion,
        raw: true,
        supportsSearchPath: false,
      }),
    );
  } catch (error) {
    // La guarda marca la transacción como terminada solo al dejar pasar el cierre. Si no lo hizo, rechazó la sentencia antes de que
    // saliera (por ejemplo, el cierre de la vía de la otra guarda): no llegó nada a la base, la conexión está sana y la transacción
    // sigue abierta para su dueño, así que no se destruye ni se da por terminada.
    if (!estaTerminada(transaccion)) throw error;
    // Como Sequelize: tras un fallo la conexión está en un estado indeterminado y se destruye (PostgreSQL revierte lo pendiente).
    marcarTerminada(transaccion);
    try {
      await soltarConexion(sequelize, conexion, 'destruir');
    } catch {
      // El error de la sentencia es el que importa.
    }
    throw error;
  } finally {
    // Igual que Sequelize deja `finished` (el cierre de los demás lo lee); la guarda no confía en él. Si el cierre se rechazó antes
    // de salir, la transacción sigue abierta y `finished` no cambia.
    if (estaTerminada(transaccion)) (transaccion as TransaccionInterna).finished = como;
  }
  // La conexión está sana (PostgreSQL contestó el cierre): vuelve al pool antes de decidir si el `COMMIT` valió. Si liberarla falla,
  // el cierre ya ocurrió (un `COMMIT` confirmado no se da por fallido): se registra y se sigue.
  try {
    await soltarConexion(sequelize, conexion, 'liberar');
  } catch (error) {
    logger.error(
      `No se pudo devolver la conexión al pool tras el ${como === 'commit' ? 'COMMIT' : 'ROLLBACK'}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (como === 'commit') {
    const comando = comandoDe(resultado);
    if (comando === undefined) {
      throw new TransaccionAbortadaError(
        'No se pudo confirmar el resultado del COMMIT (la respuesta de la base no trae el comando con que cerró): no se da por confirmado',
      );
    }
    if (comando !== 'COMMIT') throw new TransaccionAbortadaError();
  }
}

/**
 * Comando con que PostgreSQL contestó la sentencia (`COMMIT`, `ROLLBACK`…): `pg` lo deja en `command` del resultado, que una
 * consulta cruda de Sequelize devuelve como segundo elemento de `[filas, resultado]`. `undefined` si la forma no es esa.
 */
function comandoDe(resultado: unknown): string | undefined {
  const crudo = Array.isArray(resultado) ? (resultado[1] as unknown) : resultado;
  const objeto = Array.isArray(crudo) ? (crudo[crudo.length - 1] as unknown) : crudo;
  if (typeof objeto !== 'object' || objeto === null) return undefined;
  const comando = (objeto as { command?: unknown }).command;
  return typeof comando === 'string' ? comando.toUpperCase() : undefined;
}

/** Devuelve la conexión al pool (`liberar`) o la destruye (`destruir`), una sola vez, como `Transaction#cleanup`/`forceCleanup`. */
async function soltarConexion(
  sequelize: TransaccionInterna['sequelize'],
  conexion: unknown,
  accion: 'liberar' | 'destruir',
): Promise<void> {
  const cliente = conexion as ConexionDeTransaccion;
  if (cliente.uuid === undefined) return;
  const gestor = sequelize.connectionManager as unknown as {
    releaseConnection(c: unknown): void;
    destroyConnection(c: unknown): Promise<void>;
  };
  if (accion === 'liberar') gestor.releaseConnection(cliente);
  else await gestor.destroyConnection(cliente);
  cliente.uuid = undefined;
}

/** Confirma la transacción (única vía autorizada para el `COMMIT` dentro de un contexto). */
export function confirmarPropia(transaccion: Transaction): Promise<void> {
  return cerrarTransaccionPropia(transaccion, 'commit', { via: 'api' });
}

/** Revierte la transacción (única vía autorizada para el `ROLLBACK` dentro de un contexto). */
export function revertirPropia(transaccion: Transaction): Promise<void> {
  return cerrarTransaccionPropia(transaccion, 'rollback', { via: 'api' });
}
