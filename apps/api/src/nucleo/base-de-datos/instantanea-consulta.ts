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
 * - `bind` y `replacements` (de las opciones) y `values`/`bind` (del objeto) se copian: arreglos y objetos planos de forma
 *   recursiva, `Date` y `Buffer` por valor. Un valor de otra clase (un tipo de Sequelize o de una librería, no un contenedor que
 *   el llamador pueda reordenar) se conserva por referencia: copiarlo sin conocer su estructura interna la rompería.
 * - El texto sale como `string` recortado (Sequelize lo recorta igual) o, si la entrada era un objeto, como un objeto nuevo y
 *   congelado `{ query, values?, bind? }`. Nunca el objeto del llamador.
 */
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

/** Copia un parámetro: lee cada elemento o propiedad una sola vez. */
function copiar(valor: unknown, vistos: WeakMap<object, unknown>): unknown {
  if (valor === null || typeof valor !== 'object') return valor;
  const previo = vistos.get(valor);
  if (previo !== undefined) return previo;
  if (Array.isArray(valor)) {
    const largo = valor.length;
    const copia: unknown[] = [];
    vistos.set(valor, copia);
    for (let i = 0; i < largo; i += 1) copia.push(copiar(valor[i], vistos));
    return copia;
  }
  if (valor instanceof Date) return new Date(valor.getTime());
  if (Buffer.isBuffer(valor)) return Buffer.from(valor);
  if (esObjetoPlano(valor)) {
    const copia: Record<string, unknown> = {};
    vistos.set(valor, copia);
    for (const clave of Object.keys(valor)) {
      // `defineProperty` y no `copia[clave] = …`: una clave `__proto__` propia no debe cambiar el prototipo de la copia.
      Object.defineProperty(copia, clave, {
        value: copiar((valor as Record<string, unknown>)[clave], vistos),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return copia;
  }
  return valor;
}

/** Copia de `bind`, `replacements` o `values`; `undefined` se queda como `undefined`. */
function copiarParametros(valor: unknown): unknown {
  return copiar(valor, new WeakMap());
}

/** Toma la instantánea de una llamada `query(sql, opciones)`; ver la nota del archivo. */
export function tomarInstantanea(sql: unknown, opciones: unknown): InstantaneaConsulta {
  // Un solo spread: cada propiedad de las opciones (también las que sean getters) se lee una vez.
  const copiaOpciones = { ...((opciones ?? {}) as OpcionesInstantanea) };
  if (copiaOpciones.replacements !== undefined) {
    copiaOpciones.replacements = copiarParametros(copiaOpciones.replacements) as never;
  }
  if (copiaOpciones.bind !== undefined) {
    copiaOpciones.bind = copiarParametros(copiaOpciones.bind) as never;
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
    if (values !== undefined) objeto.values = copiarParametros(values);
    if (bind !== undefined) objeto.bind = copiarParametros(bind);
    return { sql: Object.freeze(objeto), texto, opciones: copiaOpciones };
  }
  return { sql, texto: undefined, opciones: copiaOpciones };
}
