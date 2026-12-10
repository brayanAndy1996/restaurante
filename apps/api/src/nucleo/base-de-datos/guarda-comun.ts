/**
 * Comprobaciones que comparten la guarda de la API (`guarda-api.ts`) y la de plataforma (`conexion-plataforma.ts`).
 *
 * Son las mismas reglas con el mismo orden interno; lo que cada guarda decide por su cuenta se le pasa por parámetro (el error y
 * los mensajes) o se queda en la guarda (qué transacciones acepta, cuándo está autorizada, la lista de consultas sin empresa, el
 * orden entre estas comprobaciones). Nada de aquí lee el estado de la operación ni envía algo a la base: toda función decide
 * de forma síncrona, antes de que la sentencia llegue a la cola y a `sequelize.query`, y quien llama es quien la envía.
 *
 * Qué queda en cada guarda y por qué:
 * · API: la procedencia de la transacción (`opciones.transaction` explícita frente a la del contexto, el pool aparte de las
 *   `hermanas`, el envío propio de `ContextoEmpresa`), la autorización de `SQL_FIJAR_CONTEXTO` y la fijación del actor y del tope
 *   de duración, y el orden "nombres, control, lista blanca".
 * · Plataforma: que la transacción sea la de la operación en curso (`duenas`), `SET TRANSACTION READ ONLY` como sentencia de apertura
 *   y el orden "control, dueña, nombres, lista blanca".
 *
 * Este archivo no sale por el `index.ts` de la carpeta (el estado del núcleo no se exporta a los módulos).
 */
import type { Transaction } from 'sequelize';
import { estaCerrandoPropio, type ViaDeCierre } from './cierre-propio';
import {
  contieneControlDeTransaccion,
  contieneSentenciaNoPermitida,
  esTextoAnalizable,
  mencionaContextoDeEmpresa,
  PROHIBIDO_NOMBRE,
} from './control-transaccion';
import { ConsultaProhibidaError } from './errores';
import type { TransaccionInterna } from './transaccion-interna';
import { estaTerminada, fueAbiertaPorElNucleo, marcarTerminada } from './transacciones-abiertas';

/** Cómo rechaza una guarda una transacción que no puede usar: el error de su conexión y los dos mensajes propios de ella. */
export interface RechazosDeTransaccion {
  /** Error de "no hay operación válida" de la guarda (`ContextoEmpresaAusenteError` en la API, `OperacionPlataformaAusenteError` en plataforma). */
  readonly crearError: (mensaje?: string) => Error;
  /** Mensaje cuando la transacción no la abrió una instancia con guarda. */
  readonly noEsDelNucleo: string;
  /** Mensaje cuando la transacción tiene `parent` (savepoint). */
  readonly conPadre: string;
}

/**
 * Valida que la transacción sea una que abrió una instancia con guarda (F3), sin padre (V2) y no terminada (F4), en ese orden. No
 * mira qué operación es su dueña ni si está autorizada: eso lo decide cada guarda después.
 */
export function validarTransaccionDelNucleo(
  transaccion: TransaccionInterna,
  rechazos: RechazosDeTransaccion,
): void {
  // F3: solo vale una transacción que abrió una instancia con guarda; un objeto con la `connection` de una real, no.
  if (!fueAbiertaPorElNucleo(transaccion)) throw rechazos.crearError(rechazos.noEsDelNucleo);
  // V2: una transacción hija (savepoint) comparte la conexión de su padre; ni existe (`transacciones-abiertas.ts` no la deja crear)
  // ni se acepta: por ella pasarían `COMMIT`/`ROLLBACK` sobre la transacción del padre, que puede ser la de otra petición.
  if (transaccion.parent) throw rechazos.crearError(rechazos.conPadre);
  // F4: una transacción terminada (el núcleo ya mandó su `COMMIT`/`ROLLBACK`) no admite nada más, diga lo que diga `tx.finished`.
  if (estaTerminada(transaccion)) throw rechazos.crearError();
}

/** `true` si el texto es exactamente un `COMMIT` o un `ROLLBACK` (con `;` final opcional). */
function esCierre(texto: string | undefined): boolean {
  return /^(COMMIT|ROLLBACK);?$/i.test(texto ?? '');
}

/**
 * Decide sobre una sentencia de control que la guarda ya reconoció como tal (`esControlDeTransaccion`, más lo que sume cada
 * guarda: plataforma suma `SET TRANSACTION READ ONLY`). Pasan solo antes de la autorización (abrir la transacción) y, ya autorizada,
 * el `COMMIT`/`ROLLBACK` que manda el cierre propio de la vía de esta guarda (`cierre-propio.ts`; el de la otra vía no pasa); toda otra lanza `ConsultaProhibidaError` con
 * `mensajeProhibido`. Si es un cierre que pasa, devuelve `completesTransaction` a las opciones (el llamador no la pone: la
 * instantánea la quitó) y marca la transacción como terminada de forma síncrona, antes de que la guarda encole la sentencia: la que
 * llegue después ya encuentra la transacción terminada. La guarda envía la sentencia (por la cola) cuando esta función vuelve.
 */
export function dejarPasarControlDeTransaccion(entrada: {
  readonly texto: string | undefined;
  readonly transaccion: Transaction;
  readonly opciones: { completesTransaction?: boolean };
  /** `true` si la guarda ya autorizó la transacción (fijó la empresa en la API; se abrió con `abrirTransaccion` en plataforma). */
  readonly autorizada: boolean;
  /** Vía de cierre propio de esta guarda: solo la marca de esa vía deja pasar el `COMMIT`/`ROLLBACK`. */
  readonly via: ViaDeCierre;
  readonly mensajeProhibido: string;
}): void {
  const { texto, transaccion, opciones, autorizada, via, mensajeProhibido } = entrada;
  const cierra = esCierre(texto);
  if (autorizada && !(cierra && estaCerrandoPropio(transaccion, via))) {
    throw new ConsultaProhibidaError(mensajeProhibido);
  }
  if (cierra) {
    opciones.completesTransaction = true;
    marcarTerminada(transaccion);
  }
}

/** Un texto ausente o que no se puede analizar (literal o comentario sin cerrar) se rechaza con el mensaje genérico. */
export function rechazarTextoNoAnalizable(texto: string | undefined): asserts texto is string {
  if (texto === undefined || !esTextoAnalizable(texto)) throw new ConsultaProhibidaError();
}

/**
 * Rechaza un texto ausente o con alguna sentencia de control de transacción o de sesión (`COMMIT`, `SET`, `DO`…), o que no se puede
 * analizar con certeza, con `mensaje`.
 */
export function rechazarControlDeTransaccionEnTexto(
  texto: string | undefined,
  mensaje: string,
): asserts texto is string {
  if (texto === undefined || contieneControlDeTransaccion(texto)) {
    throw new ConsultaProhibidaError(mensaje);
  }
}

/** Rechaza toda mención de los nombres y prefijos prohibidos (criterio 38e), fuera de literales y comentarios. */
export function rechazarNombresProhibidos(texto: string): void {
  if (mencionaContextoDeEmpresa(texto)) throw new ConsultaProhibidaError(PROHIBIDO_NOMBRE);
}

/** Lista blanca (criterio 22d): la primera palabra de cada sentencia debe ser `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `WITH`, `VALUES` o `TABLE`. */
export function rechazarFueraDeListaBlanca(texto: string, mensaje: string): void {
  if (contieneSentenciaNoPermitida(texto)) throw new ConsultaProhibidaError(mensaje);
}
