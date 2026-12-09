/**
 * Conexión de plataforma (`restaurante_plataforma`, `DATABASE_PLATAFORMA_URL`).
 *
 * Solo `PlataformaModule` (src/modulos/plataforma/) puede importar este archivo: una regla de ESLint
 * (`no-restricted-imports`) lo exige (criterio 37), y por eso `index.ts` de esta carpeta no lo
 * re-exporta. La API nunca usa esta conexión ni la de plataforma atiende consultas de la API.
 *
 * Cierre de la transacción (criterio 32b): solo `confirmar()` y `revertir()` pueden mandar `COMMIT` o
 * `ROLLBACK` sobre una transacción abierta con `abrirTransaccion()`. Si el código de `fn` intenta
 * cerrarla (con `commit()`, `rollback()` o SQL), la guarda rechaza la sentencia y Sequelize destruye
 * la conexión, así que PostgreSQL revierte lo hecho; tampoco puede mandar `SAVEPOINT`, `RELEASE`,
 * `BEGIN`, `SET` ni otras sentencias de control (ver `control-transaccion.ts`).
 *
 * Parámetros: la instantánea de la consulta (`instantanea-consulta.ts`, la misma de la guarda de la API) rechaza con
 * `ConsultaProhibidaError`, antes de pedir conexión, todo valor de `replacements`, `values` o `bind` que no sea primitivo, `Date`,
 * `Buffer`, arreglo u objeto plano (en profundidad y sin funciones): Sequelize no escapa un valor con método `replace` y `pg` llama
 * a `toPostgres`, así que de otro modo un parámetro colaría SQL (`set_config`, `COMMIT`…) que la guarda no vio.
 *
 * Texto final (ronda 3): las decisiones de esta guarda (control de transacción, nombres prohibidos) se toman sobre el texto que
 * recibirá PostgreSQL. La instantánea sustituye `replacements`/`values` y reescribe `bind` con las funciones de Sequelize antes de
 * que la guarda decida, y entrega a Sequelize el texto ya transformado (ver `instantanea-consulta.ts`): el analizador de
 * Sequelize no coincide con el de PostgreSQL sobre qué es comentario o literal, y un texto revisado antes de transformarlo no es
 * el que llega a la base.
 *
 * Transacción (ronda 3, fallas F3 y F4): solo vale una transacción que abrió esta instancia con `sequelize.transaction()`
 * (`transacciones-abiertas.ts`): un objeto armado a mano con la `connection` de una real no es ninguna transacción para la
 * guarda. Y toda sentencia que no sea de control debe usar la transacción de la operación en curso (la dueña de su estado), no la
 * de otra operación de plataforma que corra a la vez. Las sentencias de control solo pasan para una transacción abierta por esta
 * instancia y todavía sin autorizar (abrirla) o, una vez autorizada, para el cierre propio (`confirmar`/`revertir`).
 *
 * Opciones ordinarias de Sequelize (alcance: la guarda protege en ejecución contra errores y opciones ordinarias; la regla de lint
 * prohíbe el acceso crudo y los patrones nombrados de manipulación, ver spec 001; un módulo que manipula a propósito objetos
 * compartidos de una forma que el lint no ve queda como riesgo residual, cubierto por la revisión de código): la instantánea (`instantanea-consulta.ts`) neutraliza `logging` (el callback solo recibe el mensaje,
 * nunca la transacción ni su conexión), `searchPath`, `includeAliases`, `minifyAliases` y `completesTransaction`, y rechaza toda
 * consulta si la instancia tiene activos `minifyAliases` o `dialectOptions.prependSearchPath`. `completesTransaction` solo la
 * devuelve esta guarda al `COMMIT`/`ROLLBACK` que deja pasar (`confirmar`/`revertir`, o el rollback de una apertura fallida). Una
 * transacción hija (`sequelize.transaction({ transaction: padre })`) no se puede crear ni se acepta aquí.
 *
 * Estado propio y cierre (ronda 3, fallas F1 a F4; mismo alcance: la guarda protege contra errores y opciones ordinarias, el acceso
 * crudo lo prohíbe la regla de lint, ver spec 001): la operación de plataforma entera (el estado, abrir la transacción, fijar el
 * actor, correr la función del llamador, confirmar o revertir) la lleva `ejecutarOperacion` de esta clase, dentro del núcleo. El
 * módulo de plataforma no recibe el estado ni puede crear, correr dentro de otro ni terminar un estado (`estado-operacion.ts` no
 * sale por el `index.ts`), solo la `Transaction` que la función de la operación recibe. Que una transacción terminó lo dice el
 * registro del núcleo (`transacciones-abiertas.ts`, lo marca la guarda al dejar pasar el `COMMIT`/`ROLLBACK`), no `tx.finished`, y a
 * qué operación pertenece lo dice `duenas` (esta clase), no un campo del objeto. El `COMMIT`/`ROLLBACK` propio se manda por la guarda
 * sin `tx.commit()`/`tx.rollback()` (ver `cierre-propio.ts`): ningún código del módulo corre dentro de la ventana de cierre, aunque
 * haya reemplazado `tx.options` por un objeto con un getter.
 *
 * Lista blanca (ronda 4, fallas F5 y F6): como la guarda de la API, solo deja pasar sentencias cuya primera palabra sea `SELECT`,
 * `INSERT`, `UPDATE`, `DELETE`, `WITH`, `VALUES` o `TABLE`, además de las propias del núcleo (abrir la transacción, `SET TRANSACTION
 * READ ONLY`, `COMMIT`/`ROLLBACK` propios y el actor, que salen antes por su origen). `ALTER ROLE`, `CREATE`, `GRANT`, `COPY`, `DO`,
 * `LISTEN` y `NOTIFY` cambian el clúster, la base o lo que oyen otras conexiones más allá de la transacción, y un `ROLLBACK` no los
 * deshace. Las migraciones no pasan por esta guarda: corren con su propio rol y su propia instancia (`restaurante_migrador`).
 *
 * `COMMIT` que termina en `ROLLBACK` (ronda 4, falla F7): si `fn` atrapa un error de la base y sigue, la transacción quedó abortada y
 * PostgreSQL contesta `ROLLBACK` al `COMMIT`; `cerrarTransaccionPropia` lo detecta y lanza `TransaccionAbortadaError`, de modo que
 * `ejecutarOperacion` no devuelve el resultado como si se hubiera confirmado (ver `cierre-propio.ts`).
 *
 * Aislamiento de la API: es otra instancia de Sequelize con su propio pool y sin CLS. Toda consulta
 * debe llevar una transacción abierta con `abrirTransaccion()` (que usa `OperacionPlataforma`) y
 * correr dentro de una operación de plataforma; no se toma ninguna transacción "implícita".
 */
import type { Sequelize, Transaction } from 'sequelize';
import { ColaPorTransaccion } from './cola-por-transaccion';
import { esConsultaSinEmpresaValida, esControlDeTransaccion } from './consultas-sin-empresa';
import { tomarInstantanea } from './instantanea-consulta';
import {
  contieneControlDeTransaccion,
  contieneSentenciaNoPermitida,
  mencionaContextoDeEmpresa,
  PROHIBIDO_NOMBRE,
} from './control-transaccion';
import { argumentosDeActor, type ActorTransaccion } from '../contexto-empresa/actor';
import { SQL_FIJAR_ACTOR } from '../fijar-contexto';
import { crearSequelize } from './crear-sequelize';
import { ConsultaProhibidaError, comoTransaccionAbortada } from './errores';
import { cerrarTransaccionPropia } from './cierre-propio';
import {
  crearEstado,
  ejecutarConEstado,
  estadoActual,
  terminarEstado,
  type EstadoOperacion,
} from './estado-operacion';
import type { TransaccionInterna } from './transaccion-interna';
import {
  estaTerminada,
  fueAbiertaPorElNucleo,
  abrirTransaccionDelNucleo,
  instalarRegistroDeTransacciones,
  marcarTerminada,
} from './transacciones-abiertas';

export const CONEXION_PLATAFORMA = Symbol('CONEXION_PLATAFORMA');

/** Se intentó usar la conexión de plataforma fuera de una operación de plataforma. */
export class OperacionPlataformaAusenteError extends Error {
  constructor(
    mensaje = 'La conexión de plataforma solo se puede usar dentro de OperacionPlataforma.ejecutar',
  ) {
    super(mensaje);
    this.name = 'OperacionPlataformaAusenteError';
  }
}

const SQL_SOLO_LECTURA = 'SET TRANSACTION READ ONLY';

const PROHIBIDO_CERRAR =
  'Una operación de plataforma no puede confirmar, revertir ni reabrir su transacción, ni cambiar ' +
  'la sesión: lo hace OperacionPlataforma (COMMIT, ROLLBACK, END, ABORT, SAVEPOINT, RELEASE, BEGIN, SET…)';

const PROHIBIDO_SENTENCIA =
  'Una operación de plataforma solo admite sentencias que empiecen por SELECT, INSERT, UPDATE, DELETE, WITH, VALUES o TABLE: ' +
  'las que cambian el clúster, la base o la sesión (ALTER, CREATE, DROP, GRANT, COPY, LISTEN, NOTIFY, DO…) no pasan por aquí';

/** Pool pequeño: las operaciones de plataforma son raras y manuales. */
const POOL_PLATAFORMA = 2;

export class ConexionPlataforma {
  readonly sequelize: Sequelize;
  private readonly autorizadas = new WeakSet<Transaction>();
  private readonly cerrando = new WeakSet<Transaction>();
  private readonly conActor = new WeakSet<Transaction>();
  private readonly cola = new ColaPorTransaccion();
  /** Operación (su estado de `AsyncLocalStorage`) dentro de la cual se abrió cada transacción autorizada. */
  private readonly duenas = new WeakMap<Transaction, EstadoOperacion>();
  /** `sequelize.query` original, sin la guarda: solo lo usa `fijarActor` con el texto exacto del actor. */
  private readonly consultarDirecto: (sql: unknown, opciones?: unknown) => Promise<unknown>;

  constructor(url: string) {
    this.sequelize = crearSequelize({
      url,
      poolMax: POOL_PLATAFORMA,
      aplicacion: 'restaurante-plataforma',
    });
    this.consultarDirecto = this.sequelize.query.bind(this.sequelize) as (
      sql: unknown,
      opciones?: unknown,
    ) => Promise<unknown>;
    this.instalarGuarda();
  }

  /** `true` si hay un estado de operación vigente (de plataforma o de una empresa): no se puede abrir otra operación encima. */
  hayOperacionEnCurso(): boolean {
    return estadoActual() !== undefined;
  }

  /** `true` si el núcleo ya mandó el `COMMIT`/`ROLLBACK` de la transacción (el registro del núcleo, no `tx.finished`). */
  estaTerminada(transaccion: Transaction): boolean {
    return estaTerminada(transaccion);
  }

  /**
   * Corre una operación de plataforma completa: crea su estado, abre una transacción (de solo lectura si `confirmar` es `false`),
   * fija el actor si lo hay, corre `fn` con la transacción y la confirma o la revierte (siempre se revierte con `confirmar: false`
   * y si `fn` lanza). Es la única vía para abrir una transacción de plataforma: el módulo no maneja el estado ni la apertura ni el
   * cierre. `fn` no puede confirmar ni revertir por su cuenta (la guarda lo rechaza).
   */
  ejecutarOperacion<T>(
    opciones: { confirmar: boolean; actor?: ActorTransaccion },
    fn: (transaccion: Transaction) => Promise<T>,
  ): Promise<T> {
    const estado = crearEstado({ plataforma: true });
    return ejecutarConEstado(estado, async () => {
      try {
        const transaccion = await this.abrirTransaccion(estado, !opciones.confirmar);
        try {
          // El actor se fija antes que nada: toda escritura de la operación (y su auditoría) lo lleva.
          if (opciones.actor !== undefined)
            await this.fijarActor(estado, transaccion, opciones.actor);
          let resultado: T;
          try {
            resultado = await fn(transaccion);
          } finally {
            // `fn` terminó (bien o mal): el código que siga vivo con este almacén ya no está dentro de una operación de
            // plataforma ni de ningún contexto (criterio 27b).
            terminarEstado(estado);
          }
          // La operación ya lo comprueba con su propio error; aquí se asegura que nada cerró la transacción antes de tiempo.
          if (estaTerminada(transaccion)) {
            throw new OperacionPlataformaAusenteError(
              'La transacción de plataforma terminó antes de que la operación la cerrara',
            );
          }
          if (opciones.confirmar) await this.cierre(transaccion, 'commit');
          else await this.cierre(transaccion, 'rollback');
          return resultado;
        } catch (error) {
          if (!estaTerminada(transaccion)) {
            try {
              await this.cierre(transaccion, 'rollback');
            } catch {
              // Sequelize destruye la conexión si el rollback falla; importa el error original.
            }
          }
          // F7: si `fn` atrapó un error de la base y siguió, toda sentencia posterior (la auditoría de la operación, por ejemplo)
          // topa con `25P02`; sale igual que el `COMMIT` que termina en `ROLLBACK`: `TransaccionAbortadaError`, sin nada guardado.
          throw comoTransaccionAbortada(error);
        }
      } finally {
        // También si abrir la transacción o fijar el actor lanzan: el estado de una operación que no llegó a `fn` no queda vivo.
        terminarEstado(estado);
      }
    });
  }

  /**
   * Fija el actor de la transacción de la operación en curso (historia 002, criterio 117), una sola vez:
   * la base rechaza una segunda fijación. Es la única vía: la guarda rechaza toda mención de la función
   * que fija el actor dentro de `fn` (como las de la empresa, criterio 38e), y este método manda la
   * sentencia fija por la instancia sin guarda. Se llama al empezar la operación.
   */
  private async fijarActor(
    estado: EstadoOperacion,
    transaccion: Transaction,
    actor: ActorTransaccion,
  ): Promise<void> {
    if (
      estadoActual() !== estado ||
      !this.autorizadas.has(transaccion) ||
      this.duenas.get(transaccion) !== estado ||
      estaTerminada(transaccion)
    ) {
      throw new OperacionPlataformaAusenteError();
    }
    if (this.conActor.has(transaccion)) {
      throw new Error('El actor de la transacción de plataforma ya está fijado');
    }
    const argumentos = argumentosDeActor(actor);
    this.conActor.add(transaccion);
    await this.cola.ejecutar(transaccion, () =>
      this.consultarDirecto(SQL_FIJAR_ACTOR, {
        bind: argumentos,
        transaction: transaccion,
        raw: true,
      }),
    );
  }

  /** Abre una transacción explícita (no gestionada) y la autoriza para la operación `estado`; quien la abre la cierra. */
  private async abrirTransaccion(
    estado: EstadoOperacion,
    soloLectura: boolean,
  ): Promise<Transaction> {
    if (estadoActual() !== estado || !estado.plataforma)
      throw new OperacionPlataformaAusenteError();
    const transaccion = await abrirTransaccionDelNucleo(() => this.sequelize.transaction());
    try {
      if (soloLectura) {
        // Antes de autorizarla: así `fn` no puede escribir ni confirmar nada en esta transacción.
        await this.sequelize.query(SQL_SOLO_LECTURA, { transaction: transaccion, raw: true });
      }
    } catch (error) {
      await this.cierre(transaccion, 'rollback').catch(() => undefined);
      throw error;
    }
    this.duenas.set(transaccion, estado);
    this.autorizadas.add(transaccion);
    return transaccion;
  }

  /**
   * Cierra la transacción por la guarda, sin `commit()`/`rollback()` de Sequelize (ver `cierre-propio.ts`). La marca de cierre propio
   * solo vale mientras se llama a `query`, de forma síncrona, y la guarda la mira ahí mismo.
   */
  private cierre(transaccion: Transaction, como: 'commit' | 'rollback'): Promise<void> {
    return cerrarTransaccionPropia(transaccion, como, (enviar) => {
      this.cerrando.add(transaccion);
      try {
        return enviar();
      } finally {
        this.cerrando.delete(transaccion);
      }
    });
  }

  cerrar(): Promise<void> {
    return this.sequelize.close();
  }

  private instalarGuarda(): void {
    const sequelize = this.sequelize;
    instalarRegistroDeTransacciones(sequelize);
    const consultar = sequelize.query.bind(sequelize) as (
      sql: unknown,
      opciones?: unknown,
    ) => Promise<unknown>;

    const guardada = async (entrada: unknown, opcionesEntrada: unknown = {}): Promise<unknown> => {
      // Instantánea (ronda 2 de ataque de 9c): se decide sobre ella y a Sequelize se le entrega exactamente ella (`sql`, `opts`),
      // nunca el objeto del llamador, que podría cambiar mientras la sentencia espera su turno en la cola.
      const { sql, texto, opciones: opts } = tomarInstantanea(entrada, opcionesEntrada, sequelize);

      if (opts.sinEmpresa !== undefined) {
        if (!esConsultaSinEmpresaValida(texto, opts, ['verificacion-roles'])) {
          throw new OperacionPlataformaAusenteError(
            'La marca sinEmpresa solo vale para la verificación de roles en la conexión de plataforma',
          );
        }
        return consultar(sql, opts);
      }

      // Sin transacción implícita: nada de CLS ni del almacén de la API.
      const transaccion = opts.transaction as TransaccionInterna | null | undefined;
      if (!transaccion || transaccion.sequelize !== sequelize) {
        throw new OperacionPlataformaAusenteError();
      }
      // F3: solo vale una transacción que abrió esta instancia; un objeto con la `connection` de una real, no.
      if (!fueAbiertaPorElNucleo(transaccion)) {
        throw new OperacionPlataformaAusenteError(
          'La transacción no es una que haya abierto la conexión de plataforma: solo se aceptan las abiertas con sequelize.transaction()',
        );
      }
      // V2: una transacción hija (savepoint) comparte la conexión de su padre; no se puede crear (`transacciones-abiertas.ts`) y,
      // si aun así llegara una, no pasa ninguna sentencia: por ella saldrían `COMMIT`/`ROLLBACK` sobre la transacción del padre.
      if (transaccion.parent) {
        throw new OperacionPlataformaAusenteError(
          'Una transacción dentro de otra (savepoint) no está permitida en la conexión de plataforma (causa típica: findOrCreate, que abre una transacción hija)',
        );
      }
      // F4: una transacción cuyo `COMMIT`/`ROLLBACK` ya pasó (registro del núcleo, no `tx.finished`) no admite nada más.
      if (estaTerminada(transaccion)) throw new OperacionPlataformaAusenteError();
      const autorizada = this.autorizadas.has(transaccion);
      if (esControlDeTransaccion(texto) || texto === SQL_SOLO_LECTURA) {
        // `START TRANSACTION` y `SET TRANSACTION …` solo abren la transacción; `COMMIT` y
        // `ROLLBACK` solo los manda `confirmar()`/`revertir()`, o el rollback de una apertura fallida.
        const cierra = /^(COMMIT|ROLLBACK);?$/i.test(texto ?? '');
        if (autorizada && !(cierra && this.cerrando.has(transaccion))) {
          throw new ConsultaProhibidaError(PROHIBIDO_CERRAR);
        }
        // `completesTransaction` no la pone el llamador (la instantánea la quitó): solo se devuelve al cierre que se deja pasar.
        if (cierra) {
          opts.completesTransaction = true;
          // De forma síncrona, antes de encolar: la sentencia que llegue después ya encuentra la transacción terminada.
          marcarTerminada(transaccion);
        }
        return this.cola.ejecutar(transaccion, () => consultar(sql, opts));
      }
      if (texto === undefined || contieneControlDeTransaccion(texto)) {
        throw new ConsultaProhibidaError(PROHIBIDO_CERRAR);
      }
      // F4: la transacción tiene que ser la de la operación en curso, no la de otra que corra a la vez.
      const estado = estadoActual();
      if (
        !this.autorizadas.has(transaccion) ||
        !estado?.plataforma ||
        this.duenas.get(transaccion) !== estado
      ) {
        throw new OperacionPlataformaAusenteError();
      }
      // Criterio 38e: la misma lista de nombres que la guarda de la API (set_config, pg_settings,
      // ts_*, *_to_xml*, app.empresa_id, fijar_contexto_empresa y fijar_contexto_actor sin excepción
      // (el actor lo fija `fijarActor`, que no pasa por aquí), empresa_de_usuario, empresa_de_carta,
      // empresa_de_codigo_mesa, pg_stat_activity, señales, objetos grandes…) y el rechazo de `U&"…"`. `DO`, `PREPARE` y `SET`
      // (las vías para ejecutar SQL dinámico sin nombrarlo) ya se rechazaron arriba. Es un `ConsultaProhibidaError`, no un error de la base.
      if (mencionaContextoDeEmpresa(texto)) throw new ConsultaProhibidaError(PROHIBIDO_NOMBRE);
      // Lista blanca (criterio 22d, ronda 4 F5 y F6), la misma de la guarda de la API: la primera palabra de cada sentencia debe ser
      // SELECT, INSERT, UPDATE, DELETE, WITH, VALUES o TABLE. Lo demás (`ALTER ROLE`, `CREATE`, `GRANT`, `COPY`, `LISTEN`, `NOTIFY`…)
      // cambia el clúster, la base o lo que oyen otras conexiones más allá de la transacción, y no se revierte con ella. Las
      // sentencias propias del núcleo (abrir y cerrar la transacción, solo lectura, el actor) salen antes por su origen.
      if (contieneSentenciaNoPermitida(texto))
        throw new ConsultaProhibidaError(PROHIBIDO_SENTENCIA);
      return this.cola.ejecutar(transaccion, () => consultar(sql, opts));
    };
    sequelize.query = guardada as unknown as typeof sequelize.query;
  }
}

/** Crea la conexión de plataforma (la usa solo `PlataformaModule`). */
export function crearConexionPlataforma(url: string): ConexionPlataforma {
  return new ConexionPlataforma(url);
}
