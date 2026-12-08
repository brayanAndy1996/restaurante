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
 *   `toPostgres` de los parámetros; la guarda decide sobre el texto ANTES de esa sustitución y, sin esta regla, un módulo colaría
 *   `set_config`, un `COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa(…)` o ajustes de sesión que la guarda nunca vio.
 *   `Date` y `Buffer` salen como copias nuevas (reales, sin métodos propios ni subclases); los getters se leen una vez y la copia
 *   solo lleva datos. Un tipo de librería (por ejemplo `Decimal`, un `Moment`) se convierte en el llamador (`toString()`, `toISOString()`).
 * - El texto sale como `string` recortado (Sequelize lo recorta igual) o, si la entrada era un objeto, como un objeto nuevo y
 *   congelado `{ query, values?, bind? }`. Nunca el objeto del llamador.
 */
import { types } from 'node:util';
import { ConsultaProhibidaError } from './errores';
import type { OpcionesSinEmpresa } from './consultas-sin-empresa';
import type { OpcionesConsultaInterna } from './transaccion-interna';

export type OpcionesInstantanea = OpcionesSinEmpresa & OpcionesConsultaInterna;

export interface InstantaneaConsulta {
  /** Lo que se entrega a Sequelize: un `string` o un objeto nuevo y congelado, nunca el objeto del llamador. */
  readonly sql: unknown;
  /** Texto recortado sobre el que decide la guarda; `undefined` si no hay texto analizable. */
  readonly texto: string | undefined;
  /** Copia de las opciones con `bind` y `replacements` copiados; la guarda puede completarla (`transaction`). */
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

/** Toma la instantánea de una llamada `query(sql, opciones)`; ver la nota del archivo. */
export function tomarInstantanea(sql: unknown, opciones: unknown): InstantaneaConsulta {
  // Un solo spread: cada propiedad de las opciones (también las que sean getters) se lee una vez.
  const copiaOpciones = { ...((opciones ?? {}) as OpcionesInstantanea) };
  if (copiaOpciones.replacements !== undefined) {
    copiaOpciones.replacements = copiarParametros(
      copiaOpciones.replacements,
      'replacements',
    ) as never;
  }
  if (copiaOpciones.bind !== undefined) {
    copiaOpciones.bind = copiarParametros(copiaOpciones.bind, 'bind') as never;
  }

  if (typeof sql === 'string') {
    const texto = sql.trim();
    return { sql: texto, texto, opciones: copiaOpciones };
  }
  if (sql !== null && typeof sql === 'object') {
    // Una sola lectura de cada propiedad (la desestructuración lee cada una una vez).
    const { query, values, bind } = sql as { query?: unknown; values?: unknown; bind?: unknown };
    const texto = typeof query === 'string' ? query.trim() : undefined;
    const objeto: { query?: unknown; values?: unknown; bind?: unknown } = {};
    if (query !== undefined) objeto.query = texto ?? query;
    if (values !== undefined)
      objeto.values = copiarParametros(values, 'values del objeto de la consulta');
    if (bind !== undefined) objeto.bind = copiarParametros(bind, 'bind del objeto de la consulta');
    return { sql: Object.freeze(objeto), texto, opciones: copiaOpciones };
  }
  return { sql, texto: undefined, opciones: copiaOpciones };
}
