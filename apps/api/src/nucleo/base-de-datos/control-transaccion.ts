/**
 * Detección de sentencias que controlan la transacción o la sesión (criterios 32b y 22b). En la
 * conexión de plataforma el código de `fn` nunca puede confirmar, revertir ni reabrir la transacción:
 * eso lo hace solo `OperacionPlataforma`; en la de la API, solo `ContextoEmpresa.ejecutar`. Además de `COMMIT`/`ROLLBACK`/`END`/`ABORT` se rechazan
 * `SAVEPOINT`, `RELEASE`, `BEGIN`, `START`, `PREPARE`/`COMMIT PREPARED` y `SET`/`RESET`/`DISCARD`/
 * `DO` (los dos últimos cambian la sesión, por ejemplo la lectura de cadenas, y servirían para
 * esconder una de las anteriores).
 *
 * El texto se examina sin comentarios ni literales (cadenas, identificadores entre comillas y
 * cadenas con `$$`), y por sentencia: un valor como `'COMMIT'` no es una sentencia, pero
 * `UPDATE …; COMMIT` en un mismo texto sí. Si el texto tiene un literal o comentario sin cerrar, se
 * rechaza (no se puede saber dónde termina).
 */
import {
  NOMBRE_FUNCION_EMPRESA_DE_CARTA,
  NOMBRE_FUNCION_EMPRESA_DE_CODIGO_MESA,
  NOMBRE_FUNCION_EMPRESA_DE_USUARIO,
  NOMBRE_FUNCION_FIJAR_ACTOR,
  NOMBRE_FUNCION_FIJAR_CONTEXTO,
} from '../fijar-contexto';

const PALABRAS_DE_CONTROL = new Set([
  'COMMIT',
  'ROLLBACK',
  'END',
  'ABORT',
  'SAVEPOINT',
  'RELEASE',
  'BEGIN',
  'START',
  'PREPARE',
  'SET',
  'RESET',
  'DISCARD',
  'DO',
]);

/**
 * Mensaje de la guarda de la API y de la de plataforma cuando una sentencia nombra una función u objeto prohibido (criterio 38e):
 * las dos comparten la lista (`NOMBRES_PROHIBIDOS`, `PREFIJOS_PROHIBIDOS`), así que comparten el texto.
 */
export const PROHIBIDO_NOMBRE =
  'Dentro de una operación (ContextoEmpresa.ejecutar u OperacionPlataforma.ejecutar) no se pueden nombrar funciones ni objetos ' +
  'que cambien el contexto o la sesión, ejecuten SQL armado como texto o muestren sesiones, consultas u objetos grandes ajenos, ' +
  'o el estado de las transacciones y la base entera (set_config, pg_settings, ts_rewrite, *_to_xml*, pg_stat_activity, ' +
  'pg_stat_ssl, pg_stat_progress_*, pg_cancel_backend, lo_*, pg_notify, pg_locks, txid_*, pg_current_xact_id*, pg_xact_status, ' +
  'pg_stat_database, los cerrojos de sesión pg_advisory_lock*, setseed, nextval/setval/currval/lastval, pg_logical_emit_message…)';

/** Carácter que puede formar parte de un identificador de PostgreSQL (`ident_cont` y `$`). */
const CARACTER_DE_IDENTIFICADOR = /[A-Za-z0-9_\u0080-￿$]/;

/** Delimitador de dólar-comillas (`dolqdelim`): la etiqueta no empieza con dígito ni contiene `$`. */
const DELIMITADOR_DOLAR = /\$(?:[A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/y;

/** Resultado de `analizar`: el texto sin literales ni comentarios, y esa misma versión con nombres. */
interface Analisis {
  /** Comentarios, cadenas, identificadores entre comillas y cadenas `$$` reemplazados por un espacio. */
  limpio: string;
  /**
   * Igual que `limpio`, pero el contenido de un identificador entre comillas (`"set_config"`) se deja
   * en el texto, porque nombra un objeto y no es un valor: así no sirve para esconder una función.
   * `null` si hay un identificador con escapes Unicode (`U&"…"`), que no se puede leer sin
   * interpretarlo.
   */
  conNombres: string | null;
}

/**
 * Examina el texto igual que el escáner léxico de PostgreSQL 16 (`scan.l`) y devuelve `null` si algún
 * comentario o literal queda sin cerrar o si algo se leería distinto según un ajuste de la sesión.
 * Cualquier diferencia con PostgreSQL deja que la guarda vea algo distinto de lo que se ejecuta, así que
 * ante la duda se rechaza. Reglas que se siguen:
 *
 * - Un comentario `--` termina en `\n` **o** `\r` (`newline [\n\r]`). los de bloque se anidan, y `**` seguido
 *   de `/` también cierra. Ambos pueden empezar en medio de una secuencia de operadores (`+--x`).
 * - Cadenas `'…'`: `''` es una comilla. Solo `E'…'`/`e'…'` (la `E` no puede ser el final de otro
 *   identificador: `typeE'…'` no lleva escapes) interpreta `\` (`\\`, `\'`, …). `U&'…'`, `N'…'`, `B'…'` y
 *   `X'…'` se leen como una cadena normal; el `UESCAPE` de `U&'…'` se aplica después de leer y no cambia
 *   dónde termina el literal. `'a'` + salto de línea + `'b'` son dos literales para esta guarda
 *   (PostgreSQL los une): no cambia nada porque ambos se reemplazan por un espacio.
 * - SUPUESTO: `standard_conforming_strings = on` (el valor por defecto; la guarda impide cambiarlo con
 *   `SET`). Con `off`, `'\'` seguiría abierta. Para no depender de ello, una cadena que no es `E` y
 *   tiene `\` justo antes de una comilla (`'\'`, `'\''`) se rechaza: es el único caso en que ambos modos
 *   la leen distinto.
 * - Identificadores `"…"`: `""` es una comilla. Un `U&"…"` hace que `conNombres` sea `null`.
 * - Dólar-comillas `$etiqueta$…$etiqueta$`: la etiqueta no empieza con dígito (`$1` es un parámetro) y
 *   el `$` de apertura no sigue a un carácter de identificador (`a$$b$$` es un identificador). Se cierra
 *   con la primera aparición de la misma etiqueta: en PostgreSQL toda `$` empieza una lectura nueva,
 *   así que buscarla como subcadena es equivalente.
 * - El carácter anterior se mira en el texto ya limpio, no en el original: tras `$a$…$a$E'…'` o
 *   tras un comentario de bloque la `E` empieza una cadena nueva.
 */
function analizarSinCache(texto: string): Analisis | null {
  let limpio = '';
  let conNombres: string | null = '';
  const emitir = (plano: string, conNombre: string = plano): void => {
    limpio += plano;
    if (conNombres !== null) conNombres += conNombre;
  };
  let i = 0;
  const n = texto.length;
  while (i < n) {
    const c = texto[i]!;
    const siguiente = texto[i + 1];
    if (c === '-' && siguiente === '-') {
      // Termina en `\n` o `\r`; ese carácter queda en el texto y se emite como el espacio que es.
      let fin = i + 2;
      while (fin < n && texto[fin] !== '\n' && texto[fin] !== '\r') fin += 1;
      emitir(' ');
      i = fin;
    } else if (c === '/' && siguiente === '*') {
      let nivel = 1;
      i += 2;
      while (i < n && nivel > 0) {
        if (texto[i] === '/' && texto[i + 1] === '*') {
          nivel += 1;
          i += 2;
        } else if (texto[i] === '*' && texto[i + 1] === '/') {
          nivel -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      if (nivel > 0) return null;
      emitir(' ');
    } else if (c === "'") {
      const previo = limpio[limpio.length - 1];
      const antes = limpio[limpio.length - 2];
      const conEscapes =
        (previo === 'E' || previo === 'e') &&
        !(antes !== undefined && CARACTER_DE_IDENTIFICADOR.test(antes));
      let j = i + 1;
      let cerrada = false;
      while (j < n) {
        const actual = texto[j];
        if (actual === '\\') {
          // Un par de barras se lee igual con y sin standard_conforming_strings; una barra sola antes
          // de una comilla, no.
          if (conEscapes || texto[j + 1] === '\\') j += 2;
          else if (texto[j + 1] === "'") return null;
          else j += 1;
        } else if (actual === "'") {
          if (texto[j + 1] === "'") j += 2;
          else {
            cerrada = true;
            break;
          }
        } else {
          j += 1;
        }
      }
      if (!cerrada) return null;
      emitir(' ');
      i = j + 1;
    } else if (c === '"') {
      let j = i + 1;
      let cerrado = false;
      while (j < n) {
        if (texto[j] === '"') {
          if (texto[j + 1] === '"') j += 2;
          else {
            cerrado = true;
            break;
          }
        } else {
          j += 1;
        }
      }
      if (!cerrado) return null;
      if (/U&$/i.test(texto.slice(Math.max(0, i - 2), i))) {
        conNombres = null;
        limpio += ' ';
      } else {
        emitir(' ', ` ${texto.slice(i + 1, j)} `);
      }
      i = j + 1;
    } else if (c === '$') {
      const previo = limpio[limpio.length - 1];
      const dentroDeIdentificador = previo !== undefined && CARACTER_DE_IDENTIFICADOR.test(previo);
      DELIMITADOR_DOLAR.lastIndex = i;
      const etiqueta = dentroDeIdentificador ? null : DELIMITADOR_DOLAR.exec(texto);
      if (etiqueta) {
        const marca = etiqueta[0];
        const fin = texto.indexOf(marca, i + marca.length);
        if (fin === -1) return null;
        emitir(' ');
        i = fin + marca.length;
      } else {
        emitir(c);
        i += 1;
      }
    } else {
      emitir(c);
      i += 1;
    }
  }
  return { limpio, conNombres };
}

let ultimoTexto: string | undefined;
let ultimoAnalisis: Analisis | null = null;

/**
 * Como `analizarSinCache`, pero recuerda el último texto: la guarda de la API hace tres comprobaciones
 * seguidas sobre la misma consulta y así se examina una sola vez (la función es síncrona).
 */
function analizar(texto: string): Analisis | null {
  if (texto !== ultimoTexto) {
    ultimoAnalisis = analizarSinCache(texto);
    ultimoTexto = texto;
  }
  return ultimoAnalisis;
}

/**
 * `true` si el texto tiene alguna sentencia de control de transacción o de sesión, o si no se puede
 * analizar con certeza.
 */
export function contieneControlDeTransaccion(texto: string): boolean {
  const analisis = analizar(texto);
  if (analisis === null) return true;
  for (const sentencia of analisis.limpio.split(';')) {
    // Los paréntesis y espacios iniciales no cambian la sentencia que viene después. `\s` incluye todo
    // lo que PostgreSQL toma por espacio (`[ \t\n\r\f\v]`) y algo más (por ejemplo U+00A0): leer de más es
    // rechazar de más.
    const palabra = /^[\s(]*([A-Za-z]+)/.exec(sentencia)?.[1];
    if (palabra !== undefined && PALABRAS_DE_CONTROL.has(palabra.toUpperCase())) return true;
  }
  return false;
}

/**
 * Nombres completos que la guarda rechaza fuera de literales y comentarios (criterios 22b, 22d, 22e y
 * 38e), sin distinguir mayúsculas y con o sin esquema (`pg_catalog.lo_get`) o entre comillas dobles.
 * Se rechaza si el carácter anterior y el siguiente no son de identificador, así que `reset_config` o
 * `pg_stat_activity_x` son otros identificadores y pasan.
 *
 * - Cambiar el contexto o ejecutar SQL armado como texto: `set_config`, `pg_settings` (un `UPDATE`
 *   equivale a `set_config`), `ts_rewrite`, `ts_stat` y la fijación del contexto
 *   (`fijar_contexto_empresa` y `fijar_contexto_actor`, salvo la fijación propia de `ContextoEmpresa`,
 *   que la guarda reconoce por su origen antes de llegar aquí) y la búsqueda del usuario al ingresar
 *   (`empresa_de_usuario`, que solo corre fuera de todo contexto con su consulta fija), y las dos búsquedas
 *   públicas de la historia 005 (`empresa_de_carta` y `empresa_de_codigo_mesa`, con el mismo trato).
 * - Texto de consultas y sesiones ajenas (38b y 38c): `pg_stat_activity`, `pg_stat_get_activity`,
 *   `pg_cancel_backend`, `pg_terminate_backend` y `pg_signal_backend`.
 * - Objetos grandes (38d): `pg_largeobject`, `pg_largeobject_metadata`, `loread` y `lowrite`.
 * - Canal lateral entre empresas (historia 004, criterio 70): `pg_notify` (los canales y los avisos son globales a
 *   la base), `pg_listening_channels`, `pg_locks`, `pg_blocking_pids` y `pg_safe_snapshot_blocking_pids` (metadatos
 *   de la actividad de otras sesiones del mismo rol) y los cerrojos consultivos de sesión (`pg_advisory_lock`,
 *   `pg_advisory_lock_shared`, `pg_try_advisory_lock`, `pg_try_advisory_lock_shared`, `pg_advisory_unlock`,
 *   `pg_advisory_unlock_shared` y `pg_advisory_unlock_all`), que sobreviven a la transacción y se ven entre
 *   empresas. Los de transacción (`pg_advisory_xact_lock`, `pg_try_advisory_xact_lock`) siguen permitidos.
 * - Estado de sesión y efectos fuera de la transacción (ronda 5): `setseed`, las funciones de secuencias `nextval`, `setval`,
 *   `currval` y `lastval`, `pg_logical_emit_message` (escribe en el WAL aunque se revierta) y las de ranuras y orígenes de
 *   replicación (`pg_*_replication_slot`, `pg_logical_slot_*`, `pg_replication_origin_*`). Siguen permitidas `pg_sleep` (la acota
 *   `statement_timeout`), `random`, `gen_random_uuid` y `pg_export_snapshot` (vale solo mientras vive la transacción).
 *
 * Donde no hay superusuario (producción, criterio 38e) las revocaciones de `pg_catalog` no existen y
 * esta lista, aplicada en la guarda de la API y en la de plataforma, es la barrera de esos objetos.
 */
export const NOMBRES_PROHIBIDOS: readonly string[] = [
  'set_config',
  'pg_settings',
  'ts_rewrite',
  'ts_stat',
  NOMBRE_FUNCION_FIJAR_CONTEXTO,
  NOMBRE_FUNCION_FIJAR_ACTOR,
  NOMBRE_FUNCION_EMPRESA_DE_USUARIO,
  NOMBRE_FUNCION_EMPRESA_DE_CARTA,
  NOMBRE_FUNCION_EMPRESA_DE_CODIGO_MESA,
  'pg_stat_activity',
  'pg_stat_get_activity',
  'pg_cancel_backend',
  'pg_terminate_backend',
  'pg_signal_backend',
  'pg_largeobject',
  'pg_largeobject_metadata',
  'loread',
  'lowrite',
  // Canal lateral de PostgreSQL (historia 004, criterio 70): avisos y cerrojos de sesión que ven todas las
  // empresas por igual, y metadatos de bloqueos ajenos. `pg_advisory_xact_lock` NO está aquí: lo usan la carta
  // y el salón, y el cerrojo de transacción se suelta solo al terminar (no sobrevive a la petición).
  'pg_notify',
  'pg_listening_channels',
  'pg_locks',
  // La función que está detrás de la vista `pg_locks` (ronda 2 del ataque a 3a): leer `pg_lock_status()` da lo
  // mismo sin nombrar la vista. Las otras dos revelan si otra sesión espera un cerrojo y cuánto se llenó la cola
  // de avisos (`pg_notification_queue_usage`), y `pg_prepared_xacts` / `pg_prepared_xact` listan las
  // transacciones preparadas de todas las empresas con su dueño.
  'pg_lock_status',
  'pg_isolation_test_session_is_blocked',
  'pg_notification_queue_usage',
  'pg_prepared_xacts',
  'pg_prepared_xact',
  'pg_blocking_pids',
  'pg_safe_snapshot_blocking_pids',
  'pg_advisory_lock',
  'pg_advisory_lock_shared',
  'pg_try_advisory_lock',
  'pg_try_advisory_lock_shared',
  'pg_advisory_unlock',
  'pg_advisory_unlock_shared',
  'pg_advisory_unlock_all',
  // Ronda 3 del ataque a 3a, sesiones ajenas: `pg_stat_ssl`, `pg_stat_gssapi` y `pg_stat_replication` son vistas
  // que llaman a `pg_stat_get_activity` por dentro (pid, usuario y cliente de cada sesión de la base), y
  // `pg_stat_get_progress_info` es la función de las vistas `pg_stat_progress_*` (prefijo aparte).
  'pg_stat_ssl',
  'pg_stat_gssapi',
  'pg_stat_replication',
  'pg_stat_get_progress_info',
  // Ronda 3, estado de las transacciones de otras empresas: la instantánea (qué transacciones corren ahora),
  // el estado de una transacción por su número y el número de la transacción propia (que permite ubicar a las
  // vecinas). Las migraciones usan `pg_current_xact_id` en funciones SQL de la base, que no pasan por la guarda.
  'pg_current_snapshot',
  'txid_current_snapshot',
  'pg_xact_status',
  'txid_status',
  'pg_current_xact_id',
  'pg_current_xact_id_if_assigned',
  'txid_current',
  'txid_current_if_assigned',
  'pg_snapshot_xmin',
  'pg_snapshot_xmax',
  'pg_snapshot_xip',
  'pg_visible_in_snapshot',
  'txid_visible_in_snapshot',
  // Contadores de la base entera (transacciones confirmadas, deadlocks, tuplas) que suman a todas las empresas.
  'pg_stat_database',
  'pg_stat_database_conflicts',
  // Ronda 5, estado de la sesión que sobrevive a la transacción: `setseed` fija la semilla de `random()` en la conexión (que vuelve al
  // pool sin ella cambiada y la usa la empresa siguiente: su `random()` quedaría predecible), y las funciones de secuencias son
  // no transaccionales (`nextval` y `setval` no se deshacen con el `ROLLBACK`; `currval` y `lastval` leen el último valor que dio la
  // sesión, aunque lo haya pedido otra empresa con la misma conexión). Las columnas `bigserial` y las de identidad las usan por dentro,
  // sin nombrarlas en la sentencia, así que los `INSERT` ordinarios no cambian. Ningún módulo las usa.
  'setseed',
  'nextval',
  'setval',
  'currval',
  'lastval',
  // Efectos fuera de la transacción: `pg_logical_emit_message` con `transactional = false` escribe en el WAL aunque se revierta (y lo
  // lee quien decodifique el WAL). Las funciones de ranuras de replicación crean, mueven o consumen estado del clúster que ningún
  // `ROLLBACK` deshace; PostgreSQL las limita a roles con `REPLICATION`, pero en un servicio administrado ese rol es ajeno a esta lista.
  'pg_logical_emit_message',
  'pg_create_logical_replication_slot',
  'pg_create_physical_replication_slot',
  'pg_drop_replication_slot',
  'pg_replication_slot_advance',
  'pg_copy_logical_replication_slot',
  'pg_copy_physical_replication_slot',
];

/**
 * Prefijos prohibidos: se rechaza todo identificador que empiece así (cualquier continuación cuenta);
 * solo se mira el carácter anterior. Son las familias de funciones de `pg_catalog` de las que no se
 * quiere ni una firma: `pg_stat_get_backend_*` (enumeran sesiones), `pg_stat_progress_*` (progreso de
 * operaciones ajenas), `txid_snapshot_*` (instantáneas de transacciones), `pg_stat_get_db_*` (contadores de
 * la base entera), `lo_*` (objetos grandes), y las
 * funciones `*_to_xml*` que ejecutan SQL recibido como texto (`query_to_xml`, `cursor_to_xml`) o leen
 * una relación nombrada dentro de un literal (`table_to_xml`, `schema_to_xml`, `database_to_xml`, con
 * sus variantes `*schema` y `*_and_xmlschema`). Convención: ninguna tabla, columna ni alias de la
 * aplicación empieza con `lo_`.
 */
export const PREFIJOS_PROHIBIDOS: readonly string[] = [
  'pg_stat_get_backend_',
  'lo_',
  'query_to_xml',
  'cursor_to_xml',
  'table_to_xml',
  'schema_to_xml',
  'database_to_xml',
  // Ronda 3 del ataque a 3a: vistas de progreso de operaciones ajenas, instantáneas de transacciones
  // (`txid_snapshot_xmin`, `txid_snapshot_xmax`, `txid_snapshot_xip`) y contadores por base
  // (`pg_stat_get_db_*`: `xact_commit`, `deadlocks`, `tuples_*`…).
  'pg_stat_progress_',
  'txid_snapshot_',
  'pg_stat_get_db_',
  // Ronda 5: lectura y consumo de los cambios de una ranura lógica (`pg_logical_slot_get_changes`, `…peek…`, `…binary…`) y las
  // funciones de orígenes de replicación (`pg_replication_origin_session_setup`, `…advance`, `…create`…): estado del clúster y de la
  // sesión que no se deshace con la transacción.
  'pg_logical_slot_',
  'pg_replication_origin_',
];

const NO_IDENTIFICADOR_ANTES = '(?<![A-Za-z0-9_\\u0080-\\uffff$])';
const NO_IDENTIFICADOR_DESPUES = '(?![A-Za-z0-9_\\u0080-\\uffff$])';

/**
 * Mención de un nombre o prefijo prohibido, o del propio nombre del parámetro (`app.empresa_id`, con
 * espacios alrededor del punto, que PostgreSQL admite), en el texto ya limpio.
 */
const MENCION_DE_CONTEXTO = new RegExp(
  `${NO_IDENTIFICADOR_ANTES}(?:` +
    `(?:${NOMBRES_PROHIBIDOS.join('|')})${NO_IDENTIFICADOR_DESPUES}|` +
    `${PREFIJOS_PROHIBIDOS.join('|')}|` +
    'app\\s*\\.\\s*empresa_id)',
  'i',
);

/** `false` si el texto tiene un literal o comentario sin cerrar o algo que no se puede leer con certeza. */
export function esTextoAnalizable(texto: string): boolean {
  return analizar(texto) !== null;
}

/**
 * `true` si el texto, sin literales ni comentarios, nombra una función o un objeto de la lista de
 * `NOMBRES_PROHIBIDOS` y `PREFIJOS_PROHIBIDOS` (o el parámetro `app.empresa_id`), si tiene un
 * identificador con escapes Unicode (`U&"…"`) o si no se puede analizar con certeza. Un valor que contiene `set_config` (por ejemplo `'x; set y'` o un nombre de sucursal)
 * no cuenta: se decide sobre el texto limpio (criterio 22b).
 */
export function mencionaContextoDeEmpresa(texto: string): boolean {
  const analisis = analizar(texto);
  return (
    analisis === null ||
    analisis.conNombres === null ||
    MENCION_DE_CONTEXTO.test(analisis.conNombres)
  );
}

/**
 * Primeras palabras de sentencia que la guarda de la API deja pasar dentro de una transacción
 * autorizada (criterio 22d, lista blanca). Todo lo demás (`SET`, `RESET`, `ALTER`, `COPY`,
 * `PREPARE`, `EXECUTE`, `DECLARE`, `FETCH`, `LISTEN`, `NOTIFY`, `CALL`, `DO`, `LOCK`, `ANALYZE`,
 * `EXPLAIN`, `VACUUM`, `CREATE`, `GRANT`, `SHOW`…) se rechaza antes de llegar a la base.
 */
const PALABRAS_PERMITIDAS = new Set([
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'WITH',
  'VALUES',
  'TABLE',
]);

/**
 * `true` si el texto tiene alguna sentencia cuya primera palabra no está en la lista blanca, o si no
 * se puede analizar con certeza. Se examina sin comentarios ni literales y por sentencia (separadas
 * por `;`), de modo que `SELECT 1; LISTEN x` y un `SET` tras un comentario se rechazan y un valor como
 * `'SET x'` no cuenta. Los paréntesis de apertura iniciales (`(SELECT …)`) no cambian la sentencia.
 * Las sentencias vacías (un `;` final) se ignoran. Un texto sin ninguna sentencia se rechaza.
 */
export function contieneSentenciaNoPermitida(texto: string): boolean {
  const analisis = analizar(texto);
  if (analisis === null) return true;
  let hubo = false;
  for (const sentencia of analisis.limpio.split(';')) {
    if (sentencia.trim() === '') continue;
    hubo = true;
    const palabra = /^[\s(]*([A-Za-z]+)(?![A-Za-z0-9_$\u0080-\uffff])/.exec(sentencia)?.[1];
    if (palabra === undefined || !PALABRAS_PERMITIDAS.has(palabra.toUpperCase())) return true;
  }
  return !hubo;
}
