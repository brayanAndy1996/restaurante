// Texto que se puede conocer sin ejecutar nada: un literal, una concatenación con `+`, una plantilla, `.concat()` o `.join()` formados
// solo por literales (criterios 22c y 37c de la historia 001). Lo usan las reglas del plugin `acceso-crudo` (para no dejarse esquivar con
// `'conne' + 'ction'`) y el parser de textos calculados de las reglas del contexto de empresa (`parser-textos-calculados.js`).
// Lo que depende de una variable o de una llamada distinta no se puede calcular: devuelve `undefined`.

'use strict';

const SIN_VALOR = Symbol('sin-valor');
const ENVOLTORIOS_DE_ARREGLO = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
]);

/** Memoria por nodo: una cadena `'a' + 'b' + …` se evalúa una sola vez por tramo (y no una vez por cada nivel que la pregunte). */
const memoria = new WeakMap();

/** Nombre del método de una llamada `objeto.metodo(...)` o `objeto['metodo'](...)`, o `undefined`. */
function nombreDeMetodo(llamada) {
  const callee = llamada.callee;
  if (!callee || callee.type !== 'MemberExpression' || callee.optional) return undefined;
  if (!callee.computed)
    return callee.property.type === 'Identifier' ? callee.property.name : undefined;
  const clave = valorEstatico(callee.property);
  return typeof clave === 'string' ? clave : undefined;
}

/** Valor de `'a'.concat('b', 'c')` o de `['a', 'b'].join('.')` formados solo por literales. */
function valorDeLlamada(llamada) {
  const metodo = nombreDeMetodo(llamada);
  const objeto = llamada.callee.object;
  const argumentos = llamada.arguments;
  if (metodo === 'concat') {
    const base = valorEstatico(objeto);
    if (typeof base !== 'string') return undefined;
    let texto = base;
    for (const argumento of argumentos) {
      const valor = valorEstatico(argumento);
      if (valor === undefined) return undefined;
      texto += String(valor);
    }
    return texto;
  }
  if (metodo === 'join') {
    const base = valorDeArreglo(objeto);
    if (base === undefined || argumentos.length > 1) return undefined;
    let separador = ',';
    if (argumentos.length === 1) {
      const valor = valorEstatico(argumentos[0]);
      if (valor === undefined) return undefined;
      separador = String(valor);
    }
    return base.map(String).join(separador);
  }
  return undefined;
}

/** Elementos de un arreglo formado solo por literales (sin huecos ni `...`), o `undefined`. */
function valorDeArreglo(nodo) {
  let actual = nodo;
  while (ENVOLTORIOS_DE_ARREGLO.has(actual.type)) actual = actual.expression;
  if (actual.type !== 'ArrayExpression') return undefined;
  const valores = [];
  for (const elemento of actual.elements) {
    if (elemento === null) return undefined;
    const valor = valorEstatico(elemento);
    if (valor === undefined) return undefined;
    valores.push(valor);
  }
  return valores;
}

function calcular(nodo) {
  switch (nodo.type) {
    case 'Literal':
      return typeof nodo.value === 'string' || typeof nodo.value === 'number'
        ? nodo.value
        : undefined;
    case 'TSAsExpression':
    case 'TSNonNullExpression':
    case 'TSSatisfiesExpression':
      return valorEstatico(nodo.expression);
    case 'TemplateLiteral': {
      let texto = nodo.quasis[0].value.cooked;
      if (typeof texto !== 'string') return undefined;
      for (let i = 0; i < nodo.expressions.length; i += 1) {
        const parte = valorEstatico(nodo.expressions[i]);
        const cola = nodo.quasis[i + 1].value.cooked;
        if (parte === undefined || typeof cola !== 'string') return undefined;
        texto += String(parte) + cola;
      }
      return texto;
    }
    case 'CallExpression':
      return nodo.optional ? undefined : valorDeLlamada(nodo);
    case 'BinaryExpression': {
      if (nodo.operator !== '+') return undefined;
      const izquierda = valorEstatico(nodo.left);
      const derecha = valorEstatico(nodo.right);
      if (izquierda === undefined || derecha === undefined) return undefined;
      // Dos números se suman; si alguno es texto, se concatenan.
      return typeof izquierda === 'number' && typeof derecha === 'number'
        ? izquierda + derecha
        : String(izquierda) + String(derecha);
    }
    default:
      return undefined;
  }
}

/** Valor `string | number` de una expresión formada solo por literales, o `undefined`. */
function valorEstatico(nodo) {
  if (!nodo) return undefined;
  const guardado = memoria.get(nodo);
  if (guardado !== undefined) return guardado === SIN_VALOR ? undefined : guardado;
  const valor = calcular(nodo);
  memoria.set(nodo, valor === undefined ? SIN_VALOR : valor);
  return valor;
}

/** El texto de una expresión formada solo por literales, o `undefined` si no es un texto fijo. */
function textoEstatico(nodo) {
  const valor = valorEstatico(nodo);
  return typeof valor === 'string' ? valor : undefined;
}

module.exports = { textoEstatico, valorEstatico };
