/**
 * Instantánea de una llamada a `sequelize.query` para las guardas (`guarda-api.ts`, `conexion-plataforma.ts`).
 *
 * Las guardas deciden sobre el texto y los parámetros de la consulta, pero la consulta sale a Sequelize más tarde (espera su
 * turno en la cola por transacción), que vuelve a leerla. Si la guarda le entregara el objeto del llamador, un getter o una
 * mutación mientras espera en la cola harían llegar a PostgreSQL algo distinto de lo revisado (ronda 2 de ataque de 9c).
 * Por eso la guarda toma esta instantánea al entrar, decide sobre ella y manda a Sequelize exactamente ella:
 *
 * - Cada propiedad del llamador se lee UNA sola vez: `query`, `values` y `bind` del objeto `sql`, y cada propiedad de las
 *   opciones (con un solo spread).
 * - `bind` y `replacements` (de las opciones) y `values`/`bind` (del objeto) se copian y se VALIDAN sobre la copia, antes de pedir
 *   conexión: solo se admiten primitivos (string, number, bigint, boolean, null, undefined), `Date`, `Buffer`, arreglos y objetos
 *   planos (prototipo `Object` o `null`), revisados en profundidad (hasta 64 niveles). Cualquier función (como valor o como
 *   propiedad), símbolo, clave símbolo o instancia de una clase se rechaza con `ConsultaProhibidaError`. Motivo: Sequelize 6
 *   (`sql-string.js`, `escape`) no escapa un valor con método `replace` (usa lo que este devuelva, entre comillas) y `pg` llama a
 *   `toPostgres` de los parámetros; sin esta regla un módulo colaría `set_config`, un `COMMIT; START TRANSACTION; SELECT
 *   fijar_contexto_empresa(…)` o ajustes de sesión que la guarda nunca vio. `Date` y `Buffer` salen como copias nuevas (reales, sin
 *   métodos propios ni subclases); los getters se leen una vez y la copia solo lleva datos. Un tipo de librería (por ejemplo
 *   `Decimal`, un `Moment`) se convierte en el llamador (`toString()`, `toISOString()`).
 * - TEXTO FINAL (ronda 3): la guarda decide sobre el texto que recibirá PostgreSQL, no sobre el que escribió el llamador. Sequelize
 *   6.37.8 lo transforma antes de enviarlo (`injectReplacements` para `replacements`/`values`; `formatBindParameters` para `bind`,
 *   que cambia `$$` por `$` en TODO el texto, literales incluidos, y renumera los `$nombre`), y su analizador discrepa del de
 *   PostgreSQL sobre qué es código y qué es comentario o literal (`--` sin espacio, comentarios de bloque anidados, etiquetas de
 *   dólar con acento, `E'…'` tras `||`). Por eso la instantánea hace ella la transformación, con las MISMAS funciones de Sequelize
 *   y el dialecto de la instancia, y entrega a Sequelize el texto ya transformado, que es el que analiza la guarda:
 *   · `replacements` (y `values` del objeto): se sustituyen aquí con `injectReplacements`; a Sequelize le llega el texto sustituido
 *     SIN `replacements`, así que no vuelve a tocarlo.
 *   · `bind` (de las opciones o del objeto): se calcula `formatBindParameters` aquí y a Sequelize le llega el texto resultante con
 *     los parámetros ya en forma de arreglo (`$1`, `$2`…). Se comprueba que una segunda pasada de Sequelize sea la identidad sobre
 *     ese texto; si no lo es (por ejemplo `$$` que, ya convertido en `$`, forma un marcador) se rechaza. Así lo que analiza la guarda
 *     es exactamente lo que sale, sin depender de que Sequelize repita el cálculo después (otro momento, otro prototipo).
 *   · `bind` nombrado: se rechaza todo `$nombre` que sea una propiedad heredada de `Object.prototype` (`$constructor`, `$toString`,
 *     o una propiedad sembrada allí): `formatBindParameters` de postgres guarda lo ya visto en un objeto común (`seen = {}`) y
 *     devolvería esa propiedad como texto SQL.
 *   · `bind` vacío (`[]` o `{}`): Sequelize igualmente transforma el texto (`$$` pasa a `$`) y `pg` usa el protocolo simple (varias
 *     sentencias). Se rechaza si el texto cambia con él; si no cambia (sin `$`), no hace nada y pasa como antes (Sequelize genera
 *     `{ query, bind: [] }` en algunos `INSERT`).
 *   Las consultas marcadas `sinEmpresa` se salen de esto: solo valen con su texto fijo exacto, así que no se transforman.
 * - OPCIONES (alcance: la guarda protege contra errores y opciones ordinarias; el acceso crudo lo prohíbe la regla de lint, ver
 *   spec 001): Sequelize usa las opciones de la llamada para algo más que ejecutar el texto revisado, y tres de ellas llevan a la base
 *   o a quien llama algo que la guarda no revisó. La instantánea las neutraliza ANTES de que la guarda decida, de modo que lo que se
 *   revisa es lo que sale y nada de lo que se entrega al llamador lleva la transacción ni su conexión:
 *   · `logging` (V1): Sequelize llama `options.logging(mensaje, opciones)` con LAS opciones, y `opciones.transaction.connection` es el
 *     `pg.Client` de la transacción (el mismo callback se llama como método de `opciones`, con `this` igual a ellas). Un `logging`
 *     del llamador (por ejemplo `console.log` para depurar una consulta, también con los métodos de modelo) se sustituye por un
 *     envoltorio que solo le entrega el mensaje (y el tiempo, con `benchmark`), sin `this` ni opciones; sin `logging` se queda el
 *     de la instancia (apagado). `benchmark` y `logQueryParameters` solo cambian lo que se registra y se dejan.
 *   · `searchPath` (V3): con `dialectOptions.prependSearchPath` Sequelize antepone `SET search_path to <searchPath>;` SIN escapar.
 *     Se quita `searchPath` y se manda `supportsSearchPath: false`, con lo que Sequelize no antepone nada aunque la instancia lo
 *     tenga activado.
 *   · `includeAliases` y `minifyAliases` (V3): con `minifyAliases` en la instancia, `Query.run` hace `replace` sobre el texto con
 *     `includeAliases`. Se quitan de las opciones de la llamada.
 *   · `completesTransaction` (V2f): es la opción con la que Sequelize permite una sentencia sobre una transacción ya terminada
 *     (`commit()` y `rollback()` la ponen ellos mismos). Se quita siempre; solo la guarda la devuelve en el `COMMIT`/`ROLLBACK`
 *     que ella misma dejó pasar (el cierre propio, o el de una transacción abierta que nadie autorizó).
 *   Además, si la propia instancia tiene activados `minifyAliases` o `dialectOptions.prependSearchPath` (opciones globales que
 *   reescriben el texto después de la guarda) se rechaza toda consulta con `ConsultaProhibidaError`: no se puede asegurar que lo
 *   revisado sea lo que sale, y fallar cerrado es mejor que una consulta silenciosamente distinta.
 * - El texto sale como `string` (ya transformado y recortado) o, si la entrada era un objeto sin texto analizable o la consulta es
 *   `sinEmpresa`, como un objeto nuevo y congelado `{ query, values?, bind? }`. Nunca el objeto del llamador.
 */
import { types } from 'node:util';
import type { Sequelize } from 'sequelize';
import { injectReplacements } from 'sequelize/lib/utils/sql';
import { ConsultaProhibidaError } from './errores';
import type { OpcionesSinEmpresa } from './consultas-sin-empresa';
import type { OpcionesConsultaInterna } from './transaccion-interna';

export type OpcionesInstantanea = OpcionesSinEmpresa & OpcionesConsultaInterna;

export interface InstantaneaConsulta {
  /** Lo que se entrega a Sequelize: un `string` o un objeto nuevo y congelado, nunca el objeto del llamador. */
  readonly sql: unknown;
  /**
   * Texto FINAL (el que recibirá PostgreSQL: recortado y con `replacements`/`values` ya sustituidos y `bind` ya reescrito) sobre
   * el que decide la guarda; `undefined` si no hay texto analizable. Es el mismo que lleva `sql`.
   */
  readonly texto: string | undefined;
  /**
   * Copia de las opciones con `bind` y `replacements` copiados; la guarda puede completarla (`transaction`). Si se sustituyeron
   * `replacements`/`values` ya no los lleva, y un `bind` aplicado lleva los parámetros como arreglo (`$1`, `$2`…).
   */
  readonly opciones: OpcionesInstantanea;
}

function esObjetoPlano(valor: object): boolean {
  const prototipo = Object.getPrototypeOf(valor) as unknown;
  return prototipo === Object.prototype || prototipo === null;
}

/** Profundidad máxima de un parámetro: más allá es un error del llamador (o un intento de desbordar la pila). */
const PROFUNDIDAD_MAXIMA = 64;

function rechazar(donde: string, motivo: string): never {
  throw new ConsultaProhibidaError(
    `Parámetro no permitido en ${donde}: ${motivo}. Los valores de replacements, values y bind solo pueden ser ` +
      'texto, número, bigint, booleano, null, undefined, Date, Buffer, arreglos u objetos planos de esos mismos tipos, ' +
      'sin funciones ni instancias de clases (conviértalos en el llamador, por ejemplo con String(valor) o valor.toISOString())',
  );
}

/**
 * Copia un parámetro y, sobre la copia, exige que sea solo datos: lee cada elemento o propiedad una sola vez y rechaza con
 * `ConsultaProhibidaError` todo lo que Sequelize o `pg` podrían interpretar como texto SQL o ejecutar (objetos con `replace`,
 * `toPostgres`, `toSQL`, `toJSON`, getters, funciones, símbolos y cualquier instancia de una clase).
 */
function copiar(
  valor: unknown,
  vistos: WeakMap<object, unknown>,
  donde: string,
  profundidad: number,
): unknown {
  switch (typeof valor) {
    case 'string':
    case 'number':
    case 'bigint':
    case 'boolean':
    case 'undefined':
      return valor;
    case 'function':
      return rechazar(donde, 'es una función');
    case 'symbol':
      return rechazar(donde, 'es un símbolo');
    default:
      break;
  }
  if (valor === null) return valor;
  const objeto = valor as object;
  const previo = vistos.get(objeto);
  if (previo !== undefined) return previo;
  if (profundidad > PROFUNDIDAD_MAXIMA) {
    return rechazar(donde, `está anidado a más de ${PROFUNDIDAD_MAXIMA} niveles`);
  }
  if (Array.isArray(objeto)) {
    const largo = objeto.length;
    const copia: unknown[] = [];
    vistos.set(objeto, copia);
    for (let i = 0; i < largo; i += 1) {
      copia.push(copiar(objeto[i], vistos, donde, profundidad + 1));
    }
    return copia;
  }
  if (types.isDate(objeto)) return new Date(Date.prototype.getTime.call(objeto));
  if (Buffer.isBuffer(objeto) && types.isUint8Array(objeto)) return Buffer.from(objeto);
  if (!esObjetoPlano(objeto)) {
    const clase = (Object.getPrototypeOf(objeto) as { constructor?: { name?: unknown } } | null)
      ?.constructor?.name;
    return rechazar(
      donde,
      `es una instancia de ${typeof clase === 'string' && clase !== '' ? clase : 'otra clase'}`,
    );
  }
  if (
    Object.getOwnPropertySymbols(objeto).some((s) =>
      Object.prototype.propertyIsEnumerable.call(objeto, s),
    )
  ) {
    return rechazar(donde, 'tiene una propiedad con clave símbolo');
  }
  const copia: Record<string, unknown> = {};
  vistos.set(objeto, copia);
  for (const clave of Object.keys(objeto)) {
    // `defineProperty` y no `copia[clave] = …`: una clave `__proto__` propia no debe cambiar el prototipo de la copia.
    Object.defineProperty(copia, clave, {
      value: copiar((objeto as Record<string, unknown>)[clave], vistos, donde, profundidad + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return copia;
}

/** Copia validada de `bind`, `replacements` o `values`; `undefined` se queda como `undefined`. */
function copiarParametros(valor: unknown, donde: string): unknown {
  return copiar(valor, new WeakMap(), donde, 0);
}

/** Lo que Sequelize 6 usa de la instancia para transformar el texto (el dialecto y su clase `Query`). */
interface MotorDeTexto {
  readonly dialect: {
    readonly Query: {
      formatBindParameters(sql: string, bind: unknown, dialect: string): [string, unknown[]];
    };
  };
  readonly options: { readonly dialect: string };
}

/** Marcador de `bind` tal como lo busca `formatBindParameters` de Sequelize (`$$`, `$1`, `$nombre`). */
const MARCADOR_DE_BIND = /\B\$(\$|\w+)/g;

function rechazarTexto(motivo: string): never {
  throw new ConsultaProhibidaError(
    `El texto de la consulta no se puede dejar pasar: ${motivo}. La guarda decide sobre el texto que recibe PostgreSQL, ` +
      'después de sustituir replacements/values y reescribir bind',
  );
}

/**
 * Aplica `bind` al texto como lo hace Sequelize y devuelve el texto final con los parámetros ya posicionales. Ver la nota del
 * archivo (`bind`): claves heredadas, `bind` vacío que cambia el texto y comprobación de que una segunda pasada es la identidad.
 */
function aplicarBind(
  sequelize: Sequelize,
  texto: string,
  bind: unknown,
): { texto: string; parametros: unknown[] } {
  const { dialect, options } = sequelize as unknown as MotorDeTexto;
  const lista = Array.isArray(bind);
  if (!lista) {
    // `seen = {}` de `formatBindParameters` (postgres) devuelve como texto SQL cualquier propiedad heredada de `Object.prototype`.
    const comunes: object = {};
    for (const encontrado of texto.matchAll(MARCADOR_DE_BIND)) {
      const clave = encontrado[1]!;
      if (clave === '$' || /^\d*$/.test(clave)) continue;
      if (clave in comunes) {
        rechazarTexto(
          `el parámetro $${clave} de bind coincide con una propiedad heredada de Object.prototype; use otro nombre`,
        );
      }
    }
  }
  const [final, parametros] = dialect.Query.formatBindParameters(texto, bind, options.dialect);
  const vacio = lista ? (bind as unknown[]).length === 0 : Object.keys(bind as object).length === 0;
  if (vacio && final !== texto) {
    rechazarTexto(
      'un bind vacío cambiaría el texto (Sequelize convierte $$ en $ aunque no haya parámetros)',
    );
  }
  // Sequelize volverá a pasar el texto por `formatBindParameters` al recibirlo: tiene que ser la identidad.
  let segunda: string;
  try {
    segunda = dialect.Query.formatBindParameters(final, parametros, options.dialect)[0];
  } catch {
    return rechazarTexto(
      'tras reescribir bind queda un marcador que no corresponde a ningún parámetro',
    );
  }
  if (segunda !== final) {
    rechazarTexto(
      'tras reescribir bind el texto todavía cambiaría al enviarse (¿$$ seguido de un marcador?)',
    );
  }
  return { texto: final, parametros };
}

/** Opciones de Sequelize que existen en tiempo de ejecución y que los tipos no conocen (las que esta instantánea neutraliza). */
interface OpcionesNeutralizables {
  logging?: unknown;
  searchPath?: unknown;
  supportsSearchPath?: boolean;
  includeAliases?: unknown;
  minifyAliases?: unknown;
  completesTransaction?: unknown;
}

/**
 * Opciones globales de la instancia que Sequelize aplica DESPUÉS de la guarda y que reescriben el texto (`prependSearchPath` antepone
 * `SET search_path…`; `minifyAliases` hace `replace` sobre él). Con una de ellas activa no se puede afirmar que lo revisado sea lo que
 * sale, así que se rechaza la consulta.
 */
function rechazarOpcionesGlobalesQueReescriben(sequelize: Sequelize): void {
  const { options } = sequelize as unknown as {
    options?: { minifyAliases?: unknown; dialectOptions?: { prependSearchPath?: unknown } | null };
  };
  if (options?.minifyAliases || options?.dialectOptions?.prependSearchPath) {
    throw new ConsultaProhibidaError(
      'La instancia de Sequelize tiene activada una opción global (minifyAliases o dialectOptions.prependSearchPath) que reescribe ' +
        'el texto de la consulta después de la guarda: se rechaza porque el texto revisado no sería el que recibe PostgreSQL',
    );
  }
}

/**
 * Envoltorio de `logging`: al callback del llamador solo le llegan el mensaje y, con `benchmark`, el tiempo; nunca las opciones
 * (`opciones.transaction.connection` es el `pg.Client`) ni `this` (Sequelize llama `options.logging(…)` como método de ellas).
 */
function envolverLogging(logging: unknown): unknown {
  const destino =
    logging === true
      ? console.log
      : typeof logging === 'function'
        ? (logging as (...a: unknown[]) => unknown)
        : undefined;
  if (destino === undefined) return logging === undefined ? undefined : false;
  return (...argumentos: unknown[]): void => {
    const visibles = argumentos.filter((a) => typeof a === 'string' || typeof a === 'number');
    Reflect.apply(destino, undefined, visibles);
  };
}

/** Quita o neutraliza de las opciones de la llamada lo que lleva a la base o al llamador algo que la guarda no revisó. */
function neutralizarOpciones(opciones: OpcionesNeutralizables): void {
  delete opciones.searchPath;
  delete opciones.includeAliases;
  delete opciones.minifyAliases;
  delete opciones.completesTransaction;
  opciones.supportsSearchPath = false;
  if (opciones.logging === undefined) delete opciones.logging;
  else opciones.logging = envolverLogging(opciones.logging);
}

/** Toma la instantánea de una llamada `query(sql, opciones)`; ver la nota del archivo. */
export function tomarInstantanea(
  sql: unknown,
  opciones: unknown,
  sequelize: Sequelize,
): InstantaneaConsulta {
  // Un solo spread: cada propiedad de las opciones (también las que sean getters) se lee una vez.
  const copiaOpciones = { ...((opciones ?? {}) as OpcionesInstantanea) };
  rechazarOpcionesGlobalesQueReescriben(sequelize);
  neutralizarOpciones(copiaOpciones as OpcionesNeutralizables);
  if (copiaOpciones.replacements !== undefined) {
    copiaOpciones.replacements = copiarParametros(
      copiaOpciones.replacements,
      'replacements',
    ) as never;
  }
  if (copiaOpciones.bind !== undefined) {
    copiaOpciones.bind = copiarParametros(copiaOpciones.bind, 'bind') as never;
  }

  let texto: string | undefined;
  let valuesObjeto: unknown;
  let bindObjeto: unknown;
  let esObjeto = false;
  let query: unknown;
  if (typeof sql === 'string') {
    texto = sql.trim();
  } else if (sql !== null && typeof sql === 'object') {
    // Una sola lectura de cada propiedad (la desestructuración lee cada una una vez).
    const {
      query: leida,
      values,
      bind,
    } = sql as { query?: unknown; values?: unknown; bind?: unknown };
    query = leida;
    texto = typeof query === 'string' ? query.trim() : undefined;
    esObjeto = true;
    if (values !== undefined) {
      valuesObjeto = copiarParametros(values, 'values del objeto de la consulta');
    }
    if (bind !== undefined) bindObjeto = copiarParametros(bind, 'bind del objeto de la consulta');
  } else {
    return { sql, texto: undefined, opciones: copiaOpciones };
  }

  // Sin texto analizable o con la marca `sinEmpresa` (solo valen con su texto fijo exacto) no se transforma nada: Sequelize
  // recibe, como antes, el texto recortado o un objeto nuevo y congelado con lo copiado.
  if (texto === undefined || copiaOpciones.sinEmpresa !== undefined) {
    if (!esObjeto) return { sql: texto, texto, opciones: copiaOpciones };
    const objeto: { query?: unknown; values?: unknown; bind?: unknown } = {};
    if (query !== undefined) objeto.query = texto ?? query;
    if (valuesObjeto !== undefined) objeto.values = valuesObjeto;
    if (bindObjeto !== undefined) objeto.bind = bindObjeto;
    return { sql: Object.freeze(objeto), texto, opciones: copiaOpciones };
  }

  // Lo mismo que hace `Sequelize.query` antes de transformar el texto: `values`/`bind` del objeto pasan a las opciones.
  let replacements: unknown = copiaOpciones.replacements;
  let bind: unknown = copiaOpciones.bind;
  if (valuesObjeto !== undefined) {
    if (replacements !== undefined) {
      rechazarTexto('values del objeto y replacements de las opciones a la vez');
    }
    replacements = valuesObjeto;
  }
  if (bindObjeto !== undefined) {
    if (bind !== undefined) rechazarTexto('bind del objeto y bind de las opciones a la vez');
    bind = bindObjeto;
  }
  if (replacements && bind) rechazarTexto('replacements y bind a la vez');

  // Ya sustituidos (o ignorados por falsos, como hace Sequelize), las opciones no los llevan: Sequelize no vuelve a tocar el texto.
  copiaOpciones.replacements = undefined;
  copiaOpciones.bind = undefined;
  let final = texto;
  if (replacements) {
    const { dialect } = sequelize as unknown as {
      dialect: Parameters<typeof injectReplacements>[1];
    };
    final = injectReplacements(
      final,
      dialect,
      replacements as Parameters<typeof injectReplacements>[2],
    );
  }
  if (bind) {
    const aplicado = aplicarBind(sequelize, final, bind);
    final = aplicado.texto;
    copiaOpciones.bind = aplicado.parametros as never;
  }
  return { sql: final, texto: final, opciones: copiaOpciones };
}
