// Utilidades sobre el árbol de typescript-eslint que comparten las reglas del plugin. Todas son iterativas: ninguna recorre el árbol
// con recursión propia ni limita la profundidad de una ruta `a.b.c.d…`.

'use strict';

const { textoEstatico, valorEstatico } = require('./texto-estatico');

/** Formas de envolver una expresión sin cambiar su valor: `(x as T)`, `x!`, `<T>x`, `x satisfies T`. */
const ENVOLTORIOS_DE_TIPO = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSSatisfiesExpression',
]);

/** Nodos cuya `.expression` es la misma ruta vista de otra forma: los envoltorios anteriores, `a?.b` y `a<T>`. */
const ENVOLTORIOS_DE_RUTA = new Set([
  ...ENVOLTORIOS_DE_TIPO,
  'ChainExpression',
  'TSInstantiationExpression',
]);

/** Quita `as T`, `x!`, `<T>x` y `satisfies T` de una expresión. */
function sinEnvoltorios(nodo) {
  let actual = nodo;
  while (actual && ENVOLTORIOS_DE_TIPO.has(actual.type)) actual = actual.expression;
  return actual;
}

/** `true` si `nodo` es un `Identifier` con alguno de los `nombres` (un `Set`). */
function esIdentificador(nodo, nombres) {
  return nodo?.type === 'Identifier' && nombres.has(nodo.name);
}

/** Nombre fijo de un acceso `a.b`, `a['b']` o ``a[`b`]`` (también armado por concatenación de literales), o `undefined`. */
function nombreDeMiembro(miembro) {
  if (!miembro.computed) {
    return miembro.property.type === 'Identifier' ? miembro.property.name : undefined;
  }
  const valor = valorEstatico(miembro.property);
  return valor === undefined ? undefined : String(valor);
}

/** Nombre fijo de la clave de una propiedad de objeto o de patrón (`{ a: 1 }`, `{ 'a': 1 }`, `{ ['a' + 'b']: 1 }`), o `undefined`. */
function nombreDeClave(propiedad) {
  const clave = propiedad.key;
  if (!clave) return undefined;
  if (!propiedad.computed) {
    if (clave.type === 'Identifier') return clave.name;
    if (clave.type === 'Literal' && clave.value !== null && typeof clave.value !== 'object') {
      return String(clave.value);
    }
    return undefined;
  }
  const valor = valorEstatico(clave);
  return valor === undefined ? undefined : String(valor);
}

/** `true` si `nodo` es el acceso `a.<nombre>` (con cualquier objeto). */
function esMiembroLlamado(nodo, nombre) {
  return nodo?.type === 'MemberExpression' && nombreDeMiembro(nodo) === nombre;
}

/**
 * `true` si `llamada` es `<objeto>.<método>(…)` con `<objeto>` uno de los identificadores `objetos` y `<método>` uno de los
 * `metodos` (ambos `Set`), con el método escrito como propiedad o como texto (`Object['assign'](…)`).
 */
function esLlamadaDe(llamada, objetos, metodos) {
  const callee = llamada.callee;
  if (callee?.type !== 'MemberExpression') return false;
  if (!esIdentificador(callee.object, objetos)) return false;
  const nombre = nombreDeMiembro(callee);
  return nombre !== undefined && metodos.has(nombre);
}

/** El nodo que sigue en la ruta `a.b.c` desde un acceso: el objeto de `a.b`, o lo que envuelve un `as`, un `!` o un `?.`. */
function siguienteDeRuta(nodo) {
  if (nodo.type === 'MemberExpression') return nodo.object;
  if (ENVOLTORIOS_DE_RUTA.has(nodo.type)) return nodo.expression;
  return undefined;
}

/** La ruta completa que cuelga de `nodo`, de la más externa a la más interna: `a.b.c` da `[a.b.c, a.b, a]`. Sin límite de profundidad. */
function rutaDe(nodo) {
  const ruta = [];
  for (let actual = nodo; actual; actual = siguienteDeRuta(actual)) ruta.push(actual);
  return ruta;
}

/**
 * Las expresiones que reciben un valor en el lado izquierdo de una asignación, de un `for … in/of` o de un patrón de desestructuración:
 * `[a.b, { c: d.e }, ...f.g] = …` da `a.b`, `d.e` y `f.g`. Las claves calculadas y los valores por defecto no son destinos.
 */
function destinosDe(nodo) {
  const destinos = [];
  const pendientes = [nodo];
  while (pendientes.length > 0) {
    const actual = pendientes.pop();
    if (!actual) continue;
    switch (actual.type) {
      case 'ArrayPattern':
        pendientes.push(...actual.elements);
        break;
      case 'ObjectPattern':
        for (const propiedad of actual.properties) {
          pendientes.push(propiedad.type === 'Property' ? propiedad.value : propiedad);
        }
        break;
      case 'RestElement':
        pendientes.push(actual.argument);
        break;
      case 'AssignmentPattern':
        pendientes.push(actual.left);
        break;
      case 'VariableDeclaration':
        // `for (const x of y)`: declara un nombre nuevo, no escribe en un objeto ajeno.
        break;
      default:
        destinos.push(actual);
    }
  }
  return destinos;
}

/** Textos con que un argumento puede nombrar algo: su valor si es fijo; si no, cada parte fija de una plantilla (`${x}connection`). */
function textosPosibles(nodo) {
  const interior = sinEnvoltorios(nodo);
  if (!interior) return [];
  const texto = textoEstatico(interior);
  if (texto !== undefined) return [texto];
  if (interior.type === 'TemplateLiteral') {
    return interior.quasis.map((parte) => parte.value.cooked).filter((t) => typeof t === 'string');
  }
  return [];
}

/** Nodos que pueden ser una parte de un texto armado: se mira si el nodo que los contiene sigue siendo un texto fijo. */
const COMPONEN_TEXTOS = new Set([
  'BinaryExpression',
  'TemplateLiteral',
  'CallExpression',
  ...ENVOLTORIOS_DE_TIPO,
]);

/** `true` si el texto fijo `nodo` es solo una parte de otro más grande (`'a'` en `'a' + 'b'`, en `'a'.concat('b')` o en `['a', 'b'].join()`). */
function esParteDeOtroTexto(nodo) {
  let hijo = nodo;
  for (let padre = hijo.parent; padre; hijo = padre, padre = padre.parent) {
    if (COMPONEN_TEXTOS.has(padre.type)) return textoEstatico(padre) !== undefined;
    const esObjetoDeLlamada = padre.type === 'MemberExpression' && padre.object === hijo;
    if (padre.type !== 'ArrayExpression' && !esObjetoDeLlamada) return false;
  }
  return false;
}

/** Descarte barato antes de calcular: el nodo es una de las formas con que se arma un texto. */
function puedeSerTexto(nodo) {
  switch (nodo.type) {
    case 'Literal':
      return typeof nodo.value === 'string';
    case 'TemplateLiteral':
      return true;
    case 'BinaryExpression':
      return nodo.operator === '+';
    case 'CallExpression':
      return nodo.callee.type === 'MemberExpression';
    default:
      // Un `as`, un `!` o un `satisfies` sobre una de las formas anteriores.
      return COMPONEN_TEXTOS.has(nodo.expression?.type) || nodo.expression?.type === 'Literal';
  }
}

/**
 * Visitante de los textos fijos de un archivo: cada literal de texto y cada texto armado solo con literales (`'a' + 'b'`, una plantilla
 * sin partes variables, `.concat()`, `.join()`) se entrega una vez, completo, como `alVer(nodo, texto, parcial)`. De una plantilla con
 * partes variables se entrega cada trozo fijo (`parcial = true`). Sustituye al parser que reescribía el árbol: las reglas ven el texto
 * completo sin que nadie lo modifique.
 */
function visitanteDeTextos(alVer) {
  const visitar = (nodo) => {
    if (!puedeSerTexto(nodo)) return;
    const texto = textoEstatico(nodo);
    if (texto !== undefined) {
      if (!esParteDeOtroTexto(nodo)) alVer(nodo, texto, false);
    } else if (nodo.type === 'TemplateLiteral') {
      for (const trozo of nodo.quasis) {
        if (typeof trozo.value.cooked === 'string') alVer(trozo, trozo.value.cooked, true);
      }
    }
  };
  const visitante = {};
  for (const tipo of ['Literal', 'TemplateLiteral', ...COMPONEN_TEXTOS]) visitante[tipo] = visitar;
  return visitante;
}

module.exports = {
  ENVOLTORIOS_DE_TIPO,
  destinosDe,
  esIdentificador,
  esLlamadaDe,
  esMiembroLlamado,
  nombreDeClave,
  nombreDeMiembro,
  rutaDe,
  sinEnvoltorios,
  textosPosibles,
  visitanteDeTextos,
};
