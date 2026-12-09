import { AsyncLocalStorage } from 'node:async_hooks';
import type { Transaction } from 'sequelize';

/**
 * Estado de la operación en curso, guardado en el `AsyncLocalStorage` de Node. Lo fija
 * `ContextoEmpresa.ejecutar` (empresa y transacción de la API) o `ConexionPlataforma.ejecutarOperacion`
 * (`plataforma: true`). Nunca hay las dos cosas a la vez.
 *
 * Alcance (la guarda protege en ejecución contra errores de un módulo y contra opciones ordinarias de Sequelize; la regla de lint
 * prohíbe el acceso crudo y los patrones nombrados de manipulación, ver spec 001; un módulo que manipula a propósito objetos compartidos de una forma que el lint no ve queda como riesgo residual, cubierto por la revisión de código): este archivo es del núcleo y no sale por el `index.ts` de la carpeta, así que un módulo no recibe
 * ni el estado ni la `Transaction` que guarda, ni puede crear, correr dentro de otro ni terminar un estado. Una regla de ESLint
 * prohíbe importarlo desde fuera de `src/nucleo/`. Aun así, la guarda no confía en lo que el estado diga de sí mismo: solo acepta
 * estados que `crearEstado` fabricó (un objeto armado a mano no corre en `ejecutarConEstado`), el estado es inmutable y la marca de
 * "terminado" es un registro del núcleo (`WeakSet`), no un campo que alguien pueda reescribir.
 *
 * Estar aquí no autoriza nada por sí solo: la guarda de la API solo acepta transacciones que
 * `ContextoEmpresa.ejecutar` registró para autorizar (ver `autorizacion-transaccion.ts`) y cuyo dueño registrado
 * (`transacciones-abiertas.ts`) es exactamente el estado vigente.
 *
 * El estado vive tanto como la operación que lo creó. Las continuaciones asíncronas que `fn` dejó
 * vivas (una promesa diferida, un temporizador, un efecto secundario posterior a la confirmación)
 * heredan el almacén aunque la operación ya terminó; por eso quien lo crea lo marca con `terminarEstado`
 * al cerrar, y `estadoActual()` trata un estado terminado como ausente (criterio 27b).
 *
 * Efectos posteriores a la confirmación (ronda 4, falla F8): `ContextoEmpresa.ejecutar` corre los efectos de `alConfirmar` dentro de
 * un estado de "efectos de la empresa A" (`ejecutarComoEfectos`). Ese estado cuenta como ausente para todo (`estadoActual()` no lo
 * ve: ni empresa, ni transacción, ni operación de plataforma), pero `ejecutar` lo reconoce con `empresaDeEfectosActual()` y solo
 * deja abrir A desde él: un efecto registrado por una operación de A no puede abrir el contexto de B.
 *
 * Efectos anidados (ronda 5, falla F8 anidado): la marca de empresa de los efectos la hereda todo estado que se crea dentro de un
 * estado de efectos (`ejecutarConEstado` la copia del estado vigente al entrar): una operación que un efecto de A abre
 * (`ejecutar(A)` normal o `independiente`, `operacion.consultar`/`ejecutarOperacion` de plataforma) corre en un estado con la marca de
 * A, y una continuación que sobrevive a su `fn` (el estado ya terminado, que `estadoActual()` trata como ausente) sigue limitada a A:
 * `empresaDeEfectosActual()` la ve y `ejecutar` no deja abrir B desde ahí.
 */
export interface EstadoOperacion {
  /** Empresa del contexto activo (UUID en minúsculas). */
  readonly empresaId?: string;
  /** Transacción de la API abierta por `ContextoEmpresa.ejecutar`. */
  readonly transaccion?: Transaction;
  /** Hay una operación de plataforma en curso. */
  readonly plataforma?: true;
  /**
   * Efectos secundarios registrados con `ContextoEmpresa.alConfirmar`. Viven en el estado de la operación
   * dueña de la transacción (no en la `Transaction` de Sequelize, cuyo `afterCommit` corre también cuando el
   * `COMMIT` falla) y solo corren cuando su `COMMIT` volvió sin error.
   */
  readonly efectos?: Array<() => void | Promise<void>>;
  /**
   * Valores que los servicios acumulan durante la operación (ver `ContextoEmpresa.acumularAlConfirmar`), por clave. Mueren con la
   * operación: así un servicio lleva "una sola vez por operación" sin guardar el estado ni la transacción.
   */
  readonly acumulados?: Map<string, unknown>;
}

type DatosDeEstado = Pick<
  EstadoOperacion,
  'empresaId' | 'transaccion' | 'plataforma' | 'efectos' | 'acumulados'
>;

const almacen = new AsyncLocalStorage<EstadoOperacion>();
/** Estados que fabricó `crearEstado`: el único origen aceptado por `ejecutarConEstado`. */
const fabricados = new WeakSet<EstadoOperacion>();
/** Estados que ya corrieron (o corren) una operación: cada estado se usa una sola vez, quien lo guardó no puede volver a entrar con él. */
const iniciados = new WeakSet<EstadoOperacion>();
/** Estados cuya operación ya cerró su transacción. */
const terminados = new WeakSet<EstadoOperacion>();

/** Empresa de cada estado de efectos (ver `ejecutarComoEfectos`). */
const empresaDeEfectos = new WeakMap<EstadoOperacion, string>();

/** Fabrica un estado inmutable (su `efectos` y `acumulados`, si los trae, sí cambian por dentro). */
export function crearEstado(datos: DatosDeEstado): EstadoOperacion {
  const estado = Object.freeze({ ...datos });
  fabricados.add(estado);
  return estado;
}

/**
 * Corre `fn` (y todo lo que esta lance de forma asíncrona) con `estado` como estado vigente. Solo acepta estados de `crearEstado`, y
 * cada uno una sola vez: volver a entrar con el estado de una operación en curso (por ejemplo, desde otra petición) se rechaza.
 */
export function ejecutarConEstado<T>(estado: EstadoOperacion, fn: () => Promise<T>): Promise<T> {
  if (!fabricados.has(estado)) {
    return Promise.reject(new Error('El estado de la operación solo lo fabrica el núcleo'));
  }
  if (iniciados.has(estado)) {
    return Promise.reject(
      new Error('El estado de la operación ya se usó: cada operación lo corre una sola vez'),
    );
  }
  iniciados.add(estado);
  // F8 anidado (ronda 5): un estado que nace dentro de un estado de efectos de la empresa A hereda la marca de A. Así una
  // continuación que sobrevive a la `fn` de una operación anidada en un efecto (`setTimeout`, `setImmediate`, una promesa sin
  // `await`), que corre en el estado ya terminado de esa operación, sigue limitada a A. La marca se lee del estado vigente en el
  // momento de entrar, que es el único padre real: no depende de lo que el llamador diga.
  const previo = almacen.getStore();
  const marca = previo === undefined ? undefined : empresaDeEfectos.get(previo);
  if (marca !== undefined && !empresaDeEfectos.has(estado)) empresaDeEfectos.set(estado, marca);
  return almacen.run(estado, fn);
}

/** Marca el estado como terminado: desde ahora nadie que lo herede tiene contexto ni operación. */
export function terminarEstado(estado: EstadoOperacion): void {
  terminados.add(estado);
}

/** Estado vigente, o `undefined` fuera de cualquier contexto u operación o si ya terminó. */
export function estadoActual(): EstadoOperacion | undefined {
  const estado = almacen.getStore();
  return estado !== undefined && terminados.has(estado) ? undefined : estado;
}

/**
 * Corre `fn` (un efecto posterior a la confirmación de una operación de `empresaId`) en un estado de efectos: sin contexto ni
 * transacción (`estadoActual()` lo trata como ausente, igual que antes de esta ronda), pero que `empresaDeEfectosActual()` reconoce
 * para que `ContextoEmpresa.ejecutar` solo deje abrir esa misma empresa desde ahí y desde lo que el efecto lance. El estado se
 * fabrica y se termina aquí: nadie más lo recibe.
 */
export function ejecutarComoEfectos<T>(empresaId: string, fn: () => Promise<T>): Promise<T> {
  const estado = crearEstado({});
  terminarEstado(estado);
  empresaDeEfectos.set(estado, empresaId);
  return ejecutarConEstado(estado, fn);
}

/**
 * Empresa de los efectos en curso (el código vigente corre dentro de un efecto de esa empresa, o dentro de una operación abierta
 * por uno, aunque ya haya terminado), o `undefined` si no es el caso.
 */
export function empresaDeEfectosActual(): string | undefined {
  const estado = almacen.getStore();
  return estado === undefined ? undefined : empresaDeEfectos.get(estado);
}
