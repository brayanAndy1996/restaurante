import { AsyncLocalStorage } from 'node:async_hooks';
import type { Transaction } from 'sequelize';

/**
 * Estado de la operación en curso, guardado en el `AsyncLocalStorage` de Node. Lo fija
 * `ContextoEmpresa.ejecutar` (empresa y transacción de la API) o `ConexionPlataforma.ejecutarOperacion`
 * (`plataforma: true`). Nunca hay las dos cosas a la vez.
 *
 * Alcance (la guarda protege contra errores de un módulo y contra opciones ordinarias de Sequelize; el acceso crudo lo prohíbe la
 * regla de lint, ver spec 001): este archivo es del núcleo y no sale por el `index.ts` de la carpeta, así que un módulo no recibe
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
