// `acceso-crudo/escritura-prohibida`: escribir donde no se debe. Cada escritura tiene un destino (el lado izquierdo de una asignación,
// también compuesta o por desestructuración; el operando de `++`/`--` y de `delete`; el `for (x.y of …)`; el primer argumento de
// `Object.assign` y de `Reflect.set`/`deleteProperty`…) y se mira la ruta completa del destino, `a.b.c.d…`, sin límite de profundidad.
// Se prohíbe cuando algún tramo de la ruta es:
//   · `.options` de una instancia de Sequelize (`s.options.query = {}`, `Object.assign(s.options, …)`). Única excepción: `this.options = x`,
//     un servicio que guarda sus propias opciones; `this.options.x = 1` sí falla.
//   · el `.prototype` de un tipo básico de JavaScript (`WeakMap.prototype.get = …`, `(Object as any).prototype = {}`,
//     `Reflect.set(Map.prototype, 'get', f)`). Leerlo (`Array.prototype.slice.call`) se permite.
//   · un objeto compartido de la aplicación (`this.conexion.query = f`, `this.bd.interno.query = f` con `bd: Sequelize`,
//     `Object.assign(this.contexto, …)`, `Reflect.set(this.operacion, …)`: ver `compartidos.js`). Escribir el propio campo
//     (`this.contexto = contexto`, en un constructor) no cuenta: el objeto compartido tiene que estar por debajo del destino.

'use strict';

const {
  MENSAJE_COMPARTIDOS,
  MENSAJE_OPTIONS,
  MENSAJE_PROTOTIPO_GLOBAL,
  TIPOS_BASICOS,
} = require('../datos');
const {
  destinosDe,
  esIdentificador,
  esLlamadaDe,
  esMiembroLlamado,
  rutaDe,
  sinEnvoltorios,
} = require('../ast');
const { claseDeCompartido } = require('../compartidos');
const { definirRegla } = require('../regla');

const OBJECT = new Set(['Object']);
const REFLECT = new Set(['Reflect']);
const ASSIGN = new Set(['assign']);
/** Funciones de `Reflect` que escriben (la primera lista sirve para `options` y los prototipos; la segunda, para los objetos compartidos). */
const REFLECT_DE_ESCRITURA = new Set(['set', 'deleteProperty']);
const REFLECT_DE_ESCRITURA_AMPLIADA = new Set([
  ...REFLECT_DE_ESCRITURA,
  'defineProperty',
  'setPrototypeOf',
]);

/** `Object.prototype`, `(Object as any).prototype`, `Map['prototype']`…: el `.prototype` de un tipo básico. */
function esPrototipoBasico(nodo) {
  if (!esMiembroLlamado(nodo, 'prototype')) return false;
  return esIdentificador(sinEnvoltorios(nodo.object), TIPOS_BASICOS);
}

module.exports = definirRegla(
  'Prohíbe escribir en options, en el prototipo de un tipo básico y en los objetos compartidos de la aplicación.',
  (context, reportar) => {
    const { sourceCode } = context;

    /**
     * @param {object} destino El nodo que se escribe.
     * @param {'asignacion' | 'otra' | 'funcion'} forma `asignacion`: el destino es el lado izquierdo de una asignación;
     *   `funcion`: es el primer argumento de `Object.assign`/`Reflect.set`…; `otra`: `++`, `delete`, `for … of` o un patrón.
     * @param {boolean} ampliada La función es `Reflect.defineProperty` o `setPrototypeOf`: cuentan solo para los objetos compartidos.
     */
    const comprobarDestino = (destino, forma, ampliada) => {
      const ruta = rutaDe(destino);

      // `.options` y `.prototype` de un tipo básico: cualquier tramo de la ruta, también el destino mismo.
      for (const tramo of ruta) {
        if (!ampliada && esMiembroLlamado(tramo, 'options')) {
          const esPropio =
            forma === 'asignacion' && tramo === destino && tramo.object.type === 'ThisExpression';
          if (!esPropio) {
            reportar(tramo, MENSAJE_OPTIONS);
            break;
          }
        }
      }
      for (const tramo of ruta) {
        if (!ampliada && esPrototipoBasico(tramo)) {
          reportar(tramo, MENSAJE_PROTOTIPO_GLOBAL);
          break;
        }
      }

      // Un objeto compartido en la ruta: por debajo del destino, o el destino mismo si es el primer argumento de una función.
      const desde = forma === 'funcion' ? 0 : 1;
      for (let i = desde; i < ruta.length; i += 1) {
        if (claseDeCompartido(ruta[i], sourceCode) !== undefined) {
          reportar(destino, MENSAJE_COMPARTIDOS);
          break;
        }
      }
    };

    const destinosDeAsignacion = (nodo, forma) => {
      for (const destino of destinosDe(nodo)) {
        comprobarDestino(destino, destino === nodo ? forma : 'otra', false);
      }
    };

    return {
      AssignmentExpression(nodo) {
        destinosDeAsignacion(nodo.left, 'asignacion');
      },
      UpdateExpression(nodo) {
        destinosDeAsignacion(nodo.argument, 'otra');
      },
      UnaryExpression(nodo) {
        if (nodo.operator === 'delete') destinosDeAsignacion(nodo.argument, 'otra');
      },
      ForInStatement(nodo) {
        destinosDeAsignacion(nodo.left, 'otra');
      },
      ForOfStatement(nodo) {
        destinosDeAsignacion(nodo.left, 'otra');
      },
      CallExpression(llamada) {
        const primero = llamada.arguments[0];
        if (!primero) return;
        const esAssign = esLlamadaDe(llamada, OBJECT, ASSIGN);
        const esReflect = esLlamadaDe(llamada, REFLECT, REFLECT_DE_ESCRITURA_AMPLIADA);
        if (!esAssign && !esReflect) return;
        const sirveParaOptions = esAssign || esLlamadaDe(llamada, REFLECT, REFLECT_DE_ESCRITURA);
        comprobarDestino(primero, 'funcion', !sirveParaOptions);
      },
    };
  },
);
