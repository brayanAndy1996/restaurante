import { uuidSchema } from '@restaurante/contratos';
import type { Sequelize, Transaction } from 'sequelize';
import {
  ContextoEmpresaAusenteError,
  ContextoEmpresaConflictoError,
} from '../contexto-empresa/errores';
import {
  LIMITE_DURACION_MS,
  SQL_FIJAR_ACTOR,
  SQL_FIJAR_CONTEXTO,
  SQL_LIMITAR_DURACION,
} from '../fijar-contexto';
import { esConsultaSinEmpresaValida, esControlDeTransaccion } from './consultas-sin-empresa';
import { tomarInstantanea } from './instantanea-consulta';
import { esEnvioPropio, estaCerrandoPropio } from './cierre-propio';
import {
  consumirActorPendiente,
  consumirLimitePendiente,
  consumirPendienteDeAutorizar,
  desmarcarLimiteFijado,
  marcarLimiteFijado,
  tieneLimiteFijado,
} from './autorizacion-transaccion';
import {
  contieneControlDeTransaccion,
  contieneSentenciaNoPermitida,
  esTextoAnalizable,
  mencionaContextoDeEmpresa,
} from './control-transaccion';
import { ColaPorTransaccion } from './cola-por-transaccion';
import { ConsultaProhibidaError } from './errores';
import type { TransaccionInterna } from './transaccion-interna';
import { estadoActual } from './estado-operacion';
import {
  duenoDe,
  empresaDeTransaccion,
  estaTerminada,
  fueAbiertaPorElNucleo,
  instalarRegistroDeTransacciones,
  marcarTerminada,
} from './transacciones-abiertas';

const PROHIBIDO_CONTROLAR =
  'Dentro de ContextoEmpresa.ejecutar no se puede confirmar, revertir ni subdividir la transacción ' +
  '(COMMIT, ROLLBACK, END, ABORT, SAVEPOINT, RELEASE, BEGIN, START TRANSACTION, PREPARE…): ' +
  'lo hace ejecutar al terminar fn';

const PROHIBIDO_NOMBRE =
  'Dentro de ContextoEmpresa.ejecutar no se pueden nombrar funciones ni objetos que cambien el ' +
  'contexto o la sesión, ejecuten SQL armado como texto o muestren sesiones, consultas u objetos ' +
  'grandes ajenos, o el estado de las transacciones y la base entera (set_config, pg_settings, ' +
  'ts_rewrite, *_to_xml*, pg_stat_activity, pg_stat_ssl, pg_stat_progress_*, pg_cancel_backend, lo_*, ' +
  'pg_notify, pg_locks, txid_*, pg_current_xact_id*, pg_xact_status, pg_stat_database, ' +
  'los cerrojos de sesión pg_advisory_lock*, setseed, nextval/setval/currval/lastval, pg_logical_emit_message…)';

const PROHIBIDO_SENTENCIA =
  'Dentro de ContextoEmpresa.ejecutar solo se admiten sentencias que empiecen por SELECT, INSERT, ' +
  'UPDATE, DELETE, WITH, VALUES o TABLE';

/** `true` si el valor es el texto de un entero de `LIMITE_DURACION_MS.minimo` a `LIMITE_DURACION_MS.maximo` (sin signo ni ceros a la izquierda). */
function esDuracionValida(valor: unknown): boolean {
  if (typeof valor !== 'string' || !/^[1-9][0-9]{0,6}$/.test(valor)) return false;
  const ms = Number(valor);
  return ms >= LIMITE_DURACION_MS.minimo && ms <= LIMITE_DURACION_MS.maximo;
}

/**
 * Instala la guarda de la API en `sequelize.query`, por donde pasan todas las consultas de la
 * instancia (modelos, `queryInterface`, consultas crudas y las sentencias de transacción).
 *
 * Reglas:
 * 1. Una consulta marcada `sinEmpresa` solo pasa si es una de las tres consultas fijas de salud, de
 *    verificación de roles y de búsqueda de la empresa de un usuario (ver `consultas-sin-empresa.ts`).
 * 2. Toda otra consulta debe correr en una transacción abierta por `ContextoEmpresa.ejecutar`: la
 *    pasada en `options.transaction` o, si no hay, la del `AsyncLocalStorage`. Si no la hay, lanza
 *    `ContextoEmpresaAusenteError` antes de pedir una conexión al pool, y la consulta nunca sale.
 * 3. Una transacción queda autorizada cuando el SQL exacto de `ContextoEmpresa` (`SQL_FIJAR_CONTEXTO`,
 *    que llama a `fijar_contexto_empresa`, con un UUID) se ejecuta en ella con éxito Y `ContextoEmpresa.ejecutar` la había registrado como
 *    pendiente al abrirla (`autorizacion-transaccion.ts`, criterio 22c). El texto solo no autoriza:
 *    código que corre dentro de `fn` y abre otra transacción no puede autorizarla fijando una empresa
 *    (ni otra ni la propia). El registro es de un solo uso, así que una transacción no cambia de
 *    empresa.
 *    Con la empresa ya fijada, el actor (historia 002, criterio 117) se fija con el texto exacto de
 *    `SQL_FIJAR_ACTOR`, que solo pasa si `ContextoEmpresa` la registró como pendiente en el mismo
 *    instante (`autorizacion-transaccion.ts`); cualquier otra mención de la función se rechaza (punto 5).
 *    Lo mismo vale para el tope de duración de las sentencias (historia 009, criterio 91): el texto exacto de
 *    `SQL_LIMITAR_DURACION` pasa una sola vez por transacción, registrado por `ContextoEmpresa.limitarDuracionDeSentencias`,
 *    con un solo parámetro entero de 100 a 300 000 (es `set_config('statement_timeout', …, true)`, local a la transacción).
 *    La marca de "ya limitada" es de la transacción y la pone la guarda (`autorizacion-transaccion.ts`), no una instancia de
 *    `ContextoEmpresa`: un segundo envío lanza `ContextoEmpresaConflictoError` venga de donde venga; un bind inválido no la marca.
 * 4. Las sentencias de control de transacción (`START TRANSACTION`, `COMMIT`, `ROLLBACK`) pasan solo
 *    antes de la autorización, porque la transacción tiene que abrirse antes de poder fijar la
 *    empresa. Ya autorizada, solo pasan el `COMMIT` y el `ROLLBACK` de `ContextoEmpresa.ejecutar`
 *    (ver `cierre-propio.ts`); toda otra sentencia de control, sola, entre varias o tras comentarios,
 *    se rechaza antes de llegar a la base (criterio 22b, analizador de `control-transaccion.ts`).
 * 5. En una transacción autorizada también se rechazan `set_config`, `SET`/`RESET`/`DISCARD`/`DO` y
 *    los demás medios de cambiar el contexto o la sesión, y toda mención de los nombres y prefijos de
 *    `NOMBRES_PROHIBIDOS` y `PREFIJOS_PROHIBIDOS` (criterio 38e, incluida toda mención de la función
 *    que fija el contexto salvo la fijación propia, que sale antes por su origen). La decisión se toma
 *    sobre el texto sin literales ni comentarios (el mismo analizador), así que un valor como
 *    `'x; set y'` pasa.
 * 6. Lista blanca (criterio 22d): dentro de una transacción autorizada, la primera palabra de cada
 *    sentencia debe ser `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `WITH`, `VALUES` o `TABLE`; todo lo
 *    demás (`LISTEN`, `COPY`, `DECLARE`, `EXPLAIN`…) se rechaza antes de pedir la conexión. No depende
 *    de nombres de funciones: es la capa que no se puede esquivar con una función nueva.
 * 7. La decisión es sobre una instantánea de la llamada (`instantanea-consulta.ts`): cada propiedad del llamador se lee una sola
 *    vez y a Sequelize se le entrega exactamente esa instantánea, no el objeto original que podría cambiar en la cola (ronda 2 de 9c).
 *    Además, antes de pedir conexión, esa instantánea rechaza con `ConsultaProhibidaError` todo valor de `replacements`, `values` o
 *    `bind` (de las opciones y del objeto) que no sea primitivo, `Date`, `Buffer`, arreglo u objeto plano, revisado en profundidad y
 *    sin funciones: Sequelize no escapa un valor con método `replace` (usa lo que devuelve, entre comillas) y `pg` llama a
 *    `toPostgres`, de modo que sin esta regla un parámetro colaría texto SQL después de que la guarda revisó el texto.
 * 8. TEXTO FINAL (ronda 3): todas las reglas anteriores (control de transacción, nombres prohibidos, lista blanca, los textos fijos)
 *    deciden sobre el texto que recibirá PostgreSQL, no sobre el que escribió el llamador. Sequelize 6.37.8 lo transforma antes de
 *    enviarlo (sustituye `replacements`/`values`; reescribe `$$` y `$nombre` de `bind`) con un analizador que discrepa del de
 *    PostgreSQL, así que la instantánea hace esas transformaciones con las mismas funciones de Sequelize y entrega a Sequelize el
 *    texto ya transformado, sin `replacements` y con `bind` ya posicional. Se rechaza un `bind` vacío que cambie el texto, un
 *    `$nombre` que sea propiedad heredada de `Object.prototype` y un `bind` cuyo texto reescrito cambiaría otra vez al enviarse.
 * 9. Transacción (ronda 3, fallas F3 y F4): para cualquier sentencia la transacción debe ser una que abrió una instancia con guarda
 *    (`transacciones-abiertas.ts`): un objeto armado a mano con la `connection` de una real se rechaza. Y si `opciones.transaction`
 *    se pasa, su dueño registrado por el núcleo (`registrarDueno`) tiene que ser exactamente el estado vigente de la operación
 *    (`estado-operacion.ts`: solo lo fabrica el núcleo y un módulo no lo recibe ni lo puede crear) o un envío propio de `ContextoEmpresa`
 *    (`enviarComoPropio`: fijar la empresa y el actor al abrir, `COMMIT`/`ROLLBACK` al cerrar); con la transacción de otra petición u
 *    otra empresa se lanza `ContextoEmpresaAusenteError`. La única excepción son las sentencias de control sobre una transacción
 *    abierta por la instancia que todavía nadie autorizó (abrirla, o cerrar una que nadie autorizó): no leen ni escriben datos.
 *    La transacción del contexto (la implícita) también se acepta solo si ese registro la da por del estado vigente.
 *    Terminada (ronda 3, falla F4): una transacción cuyo `COMMIT`/`ROLLBACK` ya pasó por aquí (marca de `transacciones-abiertas.ts`,
 *    puesta por la guarda de forma síncrona al dejarlo pasar) rechaza toda sentencia posterior. No se mira `tx.finished`: es escribible
 *    y con `finished = undefined` una transacción terminada, cuya conexión ya es de otra petición, volvería a aceptar consultas.
 *    La empresa que fija `SQL_FIJAR_CONTEXTO` tiene que ser la que el núcleo registró para esa transacción.
 *
 * 10. Opciones ordinarias de Sequelize (alcance: la guarda protege contra errores y opciones ordinarias; el acceso crudo lo prohíbe la
 *    regla de lint, ver spec 001). Ninguna opción de la llamada puede llevar a la base ni al llamador algo que la guarda no revisó:
 *    · `logging`: el callback del llamador solo recibe el mensaje, nunca las opciones (con `transaction.connection`, el `pg.Client`)
 *      ni `this`; vale también para los métodos de modelo (`findAll`, `update`…), que llegan aquí con `logging`.
 *    · `searchPath`, `includeAliases` y `minifyAliases` se quitan de la llamada y se manda `supportsSearchPath: false`; si la propia
 *      instancia tiene activos `minifyAliases` o `dialectOptions.prependSearchPath`, toda consulta se rechaza (ver
 *      `instantanea-consulta.ts`): el texto que sale es el revisado.
 *    · `completesTransaction` del llamador se ignora: solo la guarda la pone, en el `COMMIT`/`ROLLBACK` que deja pasar (el cierre
 *      propio de `ContextoEmpresa.ejecutar` o el de una transacción abierta que nadie autorizó).
 *    · Transacción hija: `sequelize.transaction({ transaction: padre })` se rechaza al crearla (`transacciones-abiertas.ts`), de modo
 *      que no queda en `padre.savepoints`, y toda sentencia sobre una transacción con `parent` se rechaza aquí. Las sentencias de
 *      control solo pasan por una transacción con conexión propia: ni hija ni autorizada (salvo el cierre propio).
 *
 * 11. Transacción abortada (ronda 4, falla F7): un módulo que atrapa un error de la base y sigue deja la transacción abortada; la guarda no
 *    puede evitarlo (no hay `SAVEPOINT` con el que seguir), pero el cierre propio detecta que PostgreSQL contestó `ROLLBACK` al `COMMIT` y
 *    `ContextoEmpresa.ejecutar` lanza `TransaccionAbortadaError` sin correr los efectos (ver `cierre-propio.ts`).
 *
 * `hermanas` son las demás instancias de Sequelize de la API (el pool separado de las transacciones independientes): una
 * transacción abierta en ellas se usa con las sentencias de esta instancia, bajo las mismas reglas. Para que valgan por
 * cualquiera de las dos instancias, el registro de transacciones autorizadas (`autorizadas`) y la cola de sentencias por
 * transacción (`cola`) se crean una sola vez y se pasan a todas las instalaciones (ronda 10): una transacción autorizada por
 * una instancia lo está en las dos, y sus sentencias se encolan en un solo orden sin importar por cuál lleguen.
 *
 * Alcance de la guarda (modelo de amenaza decidido por el usuario): la guarda protege en ejecución contra errores de un módulo y contra
 * las opciones ordinarias de Sequelize; el acceso crudo (`.connection`, `connectionManager`, `AsyncLocalStorage`, ganchos,
 * `defineProperty`, escribir en `options`, `finished` o `connection`, en las propiedades de `this.conexion`, `this.contexto` y
 * `this.operacion`, `.prototype`, `new Sequelize`, `.config`, `.close()`, `getQueryInterface`, `U&"…"`…) y los patrones nombrados de
 * manipulación los prohíbe la regla de ESLint (`herramientas/regla-acceso-crudo.js`). Una falla cuenta si se logra con código de
 * `src/modulos/` que pasa el lint; un módulo que manipula a propósito objetos compartidos de una forma que el lint no ve queda como
 * riesgo residual, cubierto por la revisión de código. Lo que el núcleo exporta a los módulos (`index.ts`) no entrega la `Transaction` ni el estado de la operación.
 *
 * Esto sustituye al CLS de Sequelize (`useCLS` es global para toda la clase `Sequelize` y mezclaría
 * la API con la plataforma): la transacción de la petición se toma del `AsyncLocalStorage` aquí,
 * sin tocar la instancia de plataforma.
 */
export function instalarGuardaApi(
  sequelize: Sequelize,
  opciones: {
    hermanas?: readonly Sequelize[];
    /** Registro de transacciones autorizadas, compartido con las hermanas (ronda 10); sin él, la instancia crea el suyo. */
    autorizadas?: WeakSet<Transaction>;
    /** Cola de sentencias por transacción, compartida con las hermanas (ronda 10); sin ella, la instancia crea la suya. */
    cola?: ColaPorTransaccion;
  } = {},
): void {
  const hermanas = opciones.hermanas ?? [];
  const autorizadas = opciones.autorizadas ?? new WeakSet<Transaction>();
  const cola = opciones.cola ?? new ColaPorTransaccion();
  instalarRegistroDeTransacciones(sequelize);
  const consultar = sequelize.query.bind(sequelize) as (
    sql: unknown,
    opciones?: unknown,
  ) => Promise<unknown>;

  async function guardada(entrada: unknown, opcionesEntrada: unknown = {}): Promise<unknown> {
    // Instantánea (ronda 2 de ataque de 9c): se decide sobre ella y a Sequelize se le entrega exactamente ella (`sql`, `opts`),
    // nunca el objeto del llamador, que podría cambiar mientras la sentencia espera su turno en la cola.
    const { sql, texto, opciones: opts } = tomarInstantanea(entrada, opcionesEntrada, sequelize);

    if (opts.sinEmpresa !== undefined) {
      if (
        !esConsultaSinEmpresaValida(texto, opts, [
          'salud',
          'verificacion-roles',
          'autenticacion',
          'carta-publica',
          'codigo-mesa',
        ])
      ) {
        throw new ContextoEmpresaAusenteError(
          'La marca sinEmpresa solo vale para las consultas fijas de salud, de verificación de roles y de ' +
            'búsqueda de la empresa de un usuario, de una carta web o de una mesa',
        );
      }
      return consultar(sql, opts);
    }

    const estado = estadoActual();
    // La transacción del contexto solo vale si el núcleo la registró como de ese estado (no se confía en un campo del estado).
    const delContexto =
      estado?.transaccion !== undefined && duenoDe(estado.transaccion) === estado
        ? (estado.transaccion as TransaccionInterna)
        : undefined;
    const explicita = (opts.transaction ?? undefined) as TransaccionInterna | undefined;
    const transaccion = explicita ?? delContexto;
    // Una transacción abierta en el pool separado (`hermanas`, ronda 9) también es de esta guarda: sus sentencias pasan por aquí.
    if (
      !transaccion ||
      (transaccion.sequelize !== sequelize && !hermanas.includes(transaccion.sequelize))
    ) {
      throw new ContextoEmpresaAusenteError();
    }
    // F3: solo vale una transacción que abrió una instancia con guarda; un objeto con la `connection` de una real, no.
    if (!fueAbiertaPorElNucleo(transaccion)) {
      throw new ContextoEmpresaAusenteError(
        'La transacción no es una que haya abierto la conexión de la API: solo se aceptan las abiertas con sequelize.transaction()',
      );
    }
    // V2: una transacción hija (savepoint) comparte la conexión de su padre; ni existe (`transacciones-abiertas.ts` no la deja crear)
    // ni se acepta aquí: por ella pasarían `COMMIT`/`ROLLBACK` sobre la transacción del padre, que puede ser la de otra petición.
    if (transaccion.parent) {
      throw new ContextoEmpresaAusenteError(
        'Una transacción dentro de otra (savepoint) no está permitida: toda sentencia usa la transacción de su propia operación',
      );
    }
    // F4: una transacción terminada (el núcleo ya mandó su `COMMIT`/`ROLLBACK`) no admite nada más, diga lo que diga `tx.finished`.
    if (estaTerminada(transaccion)) throw new ContextoEmpresaAusenteError();
    // F4: una transacción explícita tiene que ser la del contexto actual o un envío propio de `ContextoEmpresa`; si no, solo
    // pasan las sentencias de control sobre una transacción abierta que nadie autorizó (no leen ni escriben datos).
    if (
      explicita !== undefined &&
      explicita !== delContexto &&
      !esEnvioPropio(explicita) &&
      !(esControlDeTransaccion(texto) && !autorizadas.has(explicita))
    ) {
      throw new ContextoEmpresaAusenteError(
        'La transacción indicada no es la del contexto de empresa actual: una consulta solo puede usar la transacción de su propia operación',
      );
    }
    opts.transaction = transaccion;

    if (esControlDeTransaccion(texto)) {
      // Solo pasan por una transacción con conexión propia (sin padre, ver arriba) y, ya autorizada, solo el cierre propio.
      // Abrir la transacción (`START TRANSACTION`) pasa antes de la autorización. Ya autorizada, solo
      // el cierre propio de `ContextoEmpresa.ejecutar` puede mandar `COMMIT` o `ROLLBACK` (22b).
      const cierra = /^(COMMIT|ROLLBACK);?$/i.test(texto ?? '');
      if (autorizadas.has(transaccion) && !(cierra && estaCerrandoPropio(transaccion))) {
        throw new ConsultaProhibidaError(PROHIBIDO_CONTROLAR);
      }
      // `completesTransaction` (la opción que deja a Sequelize mandar una sentencia sobre una transacción ya terminada) no la
      // pone el llamador: la instantánea la quitó y solo se devuelve a este cierre, que la guarda acaba de dejar pasar.
      if (cierra) {
        opts.completesTransaction = true;
        // De forma síncrona, antes de encolar: la sentencia que llegue después ya encuentra la transacción terminada.
        marcarTerminada(transaccion);
      }
      return cola.ejecutar(transaccion, () => consultar(sql, opts));
    }

    if (texto === SQL_FIJAR_CONTEXTO) {
      if (autorizadas.has(transaccion)) throw new ContextoEmpresaConflictoError();
      // Solo la transacción que `ContextoEmpresa.ejecutar` acaba de abrir (sin contexto vigente) y
      // registró como pendiente puede autorizarse; cualquier otra recibe el mismo rechazo que una
      // transacción sin contexto, antes de llegar a la base (criterio 22c).
      if (!consumirPendienteDeAutorizar(transaccion)) throw new ContextoEmpresaAusenteError();
      const bind = opts.bind;
      if (!Array.isArray(bind) || bind.length !== 1 || !uuidSchema.safeParse(bind[0]).success) {
        throw new ConsultaProhibidaError();
      }
      // La empresa que se fija es la que el núcleo registró para esta transacción al abrir su operación.
      if (empresaDeTransaccion(transaccion) !== String(bind[0]).toLowerCase()) {
        throw new ContextoEmpresaAusenteError();
      }
      const resultado = await cola.ejecutar(transaccion, () => consultar(sql, opts));
      autorizadas.add(transaccion);
      return resultado;
    }

    if (texto === SQL_FIJAR_ACTOR) {
      // El actor se fija después de la empresa y solo lo manda `ContextoEmpresa` (con `actor` al abrir el
      // contexto o con `fijarActor`), que registra el envío justo antes: el mismo texto escrito por el
      // código de `fn` recibe el rechazo de la guarda, como cualquier otra mención del nombre.
      if (!autorizadas.has(transaccion)) throw new ContextoEmpresaAusenteError();
      if (!consumirActorPendiente(transaccion)) {
        throw new ConsultaProhibidaError(PROHIBIDO_NOMBRE);
      }
      const bind = opts.bind;
      if (
        !Array.isArray(bind) ||
        bind.length !== 4 ||
        !bind.every((valor) => valor === null || typeof valor === 'string')
      ) {
        throw new ConsultaProhibidaError();
      }
      return cola.ejecutar(transaccion, () => consultar(sql, opts));
    }

    if (texto === SQL_LIMITAR_DURACION) {
      // El tope de duración se fija después de la empresa y solo lo manda `ContextoEmpresa`, que registra el envío justo
      // antes. El mismo texto escrito por el código de `fn` recibe el rechazo de la guarda, como cualquier `set_config`.
      if (!autorizadas.has(transaccion)) throw new ContextoEmpresaAusenteError();
      if (!consumirLimitePendiente(transaccion)) {
        throw new ConsultaProhibidaError(PROHIBIDO_NOMBRE);
      }
      const bind = opts.bind;
      if (!Array.isArray(bind) || bind.length !== 1 || !esDuracionValida(bind[0])) {
        throw new ConsultaProhibidaError();
      }
      // Una sola vez por transacción, venga de la instancia que venga (ronda 1 de 9c, F1): la marca es de la transacción y
      // se pone aquí, de forma síncrona (sin `await` entre la comprobación y la marca), así que dos envíos a la vez no pasan.
      if (tieneLimiteFijado(transaccion)) {
        throw new ContextoEmpresaConflictoError(
          'El tope de duración de las sentencias de la transacción ya está fijado',
        );
      }
      marcarLimiteFijado(transaccion);
      try {
        return await cola.ejecutar(transaccion, () => consultar(sql, opts));
      } catch (error) {
        // La sentencia no llegó a fijar el tope: la transacción sigue sin él.
        desmarcarLimiteFijado(transaccion);
        throw error;
      }
    }

    if (!autorizadas.has(transaccion)) throw new ContextoEmpresaAusenteError();
    // Un texto ausente o que no se puede analizar (literal o comentario sin cerrar) se rechaza con el
    // mensaje genérico: no se puede afirmar que nombre algo prohibido.
    if (texto === undefined || !esTextoAnalizable(texto)) throw new ConsultaProhibidaError();
    // Nombres de la lista del criterio 38e (y `set_config`, `pg_settings`, `ts_*`, `app.empresa_id`,
    // la función que fija el contexto, `U&"…"`).
    if (mencionaContextoDeEmpresa(texto)) throw new ConsultaProhibidaError(PROHIBIDO_NOMBRE);
    // Incluye `SET`/`RESET`/`DISCARD`/`DO` como sentencia, además del control de transacción.
    if (contieneControlDeTransaccion(texto)) throw new ConsultaProhibidaError(PROHIBIDO_CONTROLAR);
    // Lista blanca (22d): solo SELECT, INSERT, UPDATE, DELETE, WITH, VALUES y TABLE. Las sentencias
    // internas (abrir y cerrar la transacción, fijar el contexto) ya salieron más arriba por su origen.
    if (contieneSentenciaNoPermitida(texto)) {
      throw new ConsultaProhibidaError(PROHIBIDO_SENTENCIA);
    }
    return cola.ejecutar(transaccion, () => consultar(sql, opts));
  }

  sequelize.query = guardada as unknown as typeof sequelize.query;
}
