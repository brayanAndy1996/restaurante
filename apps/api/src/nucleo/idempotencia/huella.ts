import { createHmac } from 'node:crypto';
import { ErrorAplicacion } from '../errores/error-aplicacion';

/** Token de inyección de la clave con la que se calcula la huella de las entradas idempotentes. */
export const CLAVE_HUELLA = Symbol('CLAVE_HUELLA');

/**
 * Clave de la huella de entrada, derivada de `PIN_PEPPER` (`HMAC-SHA256(PIN_PEPPER, 'huella-idempotencia:v1')`):
 * es otra clave distinta de la de los PIN, pero igual de secreta. Sin ella, nadie con solo la base puede
 * recalcular una huella para probar valores de un cuerpo con datos sensibles (como el PIN de `/autorizaciones`).
 */
export function derivarClaveHuella(pinPepperBase64: string | undefined): Buffer {
  if (pinPepperBase64 === undefined) {
    throw new Error(
      'PIN_PEPPER es obligatoria: sin ella no se puede calcular la huella de idempotencia',
    );
  }
  return createHmac('sha256', Buffer.from(pinPepperBase64, 'base64'))
    .update('huella-idempotencia:v1')
    .digest();
}

/**
 * Anidación máxima (objetos y arreglos) que admite `jsonCanonico`. El interceptor de idempotencia calcula la huella
 * del cuerpo antes de que `PipeZod` lo valide, y un cuerpo de 10 KB con miles de `[` desbordaba la pila. Se limita la
 * profundidad en lugar de volver iterativo el recorrido porque el mismo cuerpo seguiría después hacia zod y
 * `JSON.stringify`, que también son recursivos. Los contratos reales anidan unos 6 niveles (orden, líneas,
 * modificadores, componentes): 64 es holgado y mantiene el recorrido muy lejos del límite de la pila. Los cuerpos
 * dentro del límite dan exactamente el mismo texto (y la misma huella) de siempre.
 */
export const PROFUNDIDAD_MAXIMA_JSON_CANONICO = 64;

/** JSON canónico: claves ordenadas, así el mismo cuerpo escrito en otro orden da la misma huella. */
export function jsonCanonico(valor: unknown): string {
  return canonico(valor, 0);
}

/** El recorrido, con la profundidad aparte: `jsonCanonico` no la expone (un `.map(jsonCanonico)` pasaría el índice). */
function canonico(valor: unknown, profundidad: number): string {
  if (valor === null || typeof valor !== 'object') return JSON.stringify(valor ?? null);
  if (profundidad >= PROFUNDIDAD_MAXIMA_JSON_CANONICO) {
    // 400 y no 500: es un cuerpo del cliente, y se rechaza antes de reservar la clave de idempotencia.
    throw new ErrorAplicacion(400, 'DATOS_INVALIDOS', 'Los datos enviados no son válidos', [
      { campo: '', mensaje: 'El cuerpo está demasiado anidado' },
    ]);
  }
  const siguiente = profundidad + 1;
  if (Array.isArray(valor)) return `[${valor.map((v) => canonico(v, siguiente)).join(',')}]`;
  const objeto = valor as Record<string, unknown>;
  const claves = Object.keys(objeto)
    .filter((clave) => objeto[clave] !== undefined)
    .sort();
  return `{${claves.map((clave) => `${JSON.stringify(clave)}:${canonico(objeto[clave], siguiente)}`).join(',')}}`;
}

/**
 * Huella de lo que identifica una petición idempotente: ruta, actor y cuerpo canónico (criterios 85 y 86),
 * con HMAC-SHA256 y la clave secreta del entorno (`CLAVE_HUELLA`). Sin esa clave no se puede recalcular.
 */
export function huellaDeEntrada(
  clave: Buffer,
  ruta: string,
  actor: string,
  cuerpo: unknown,
): string {
  return createHmac('sha256', clave)
    .update(`${ruta}\n${actor}\n${jsonCanonico(cuerpo)}`)
    .digest('hex');
}

/** Retención de las claves de idempotencia: 24 horas (criterio 85). */
export const RETENCION_IDEMPOTENCIA_MS = 24 * 60 * 60 * 1000;
