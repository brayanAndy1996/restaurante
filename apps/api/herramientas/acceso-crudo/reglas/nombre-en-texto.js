// `acceso-crudo/nombre-en-texto`: una propiedad de acceso crudo nombrada con un texto en vez de con un acceso.
//   · `Reflect.get(x, 'connection')`, `Object.getOwnPropertyDescriptor(s, 'connectionManager')`, `Reflect.set(tx, 'options', o)`: las
//     funciones de `Reflect` y de `Object` que leen o escriben por nombre, con un texto fijo (comillas, concatenación o plantilla).
//   · `Object.assign(tx, { options: o })`: las claves `options`, `finished` y `connection` de un objeto que se vuelca sobre una transacción.
// Un nombre que viene de una variable no se puede calcular y queda fuera del alcance de una regla estática.

'use strict';

const {
  CLAVES_DE_TRANSACCION,
  FUNCIONES_POR_NOMBRE,
  MENSAJE_ASSIGN_DE_TRANSACCION,
  MENSAJE_NOMBRE_EN_TEXTO,
  NOMBRES_EN_TEXTO,
} = require('../datos');
const { esLlamadaDe, nombreDeClave, textosPosibles } = require('../ast');
const { definirRegla } = require('../regla');

const REFLECT_U_OBJECT = new Set(['Reflect', 'Object']);
const SOLO_OBJECT = new Set(['Object']);
const SOLO_ASSIGN = new Set(['assign']);

module.exports = definirRegla(
  'Prohíbe nombrar por texto las propiedades de acceso crudo (Reflect.get, Object.assign sobre una transacción…).',
  (_context, reportar) => ({
    CallExpression(llamada) {
      if (esLlamadaDe(llamada, REFLECT_U_OBJECT, FUNCIONES_POR_NOMBRE)) {
        for (const argumento of llamada.arguments) {
          if (textosPosibles(argumento).some((texto) => NOMBRES_EN_TEXTO.has(texto))) {
            reportar(argumento, MENSAJE_NOMBRE_EN_TEXTO);
          }
        }
      }
      if (esLlamadaDe(llamada, SOLO_OBJECT, SOLO_ASSIGN)) {
        for (const argumento of llamada.arguments) {
          if (argumento.type !== 'ObjectExpression') continue;
          for (const propiedad of argumento.properties) {
            if (propiedad.type !== 'Property') continue;
            const nombre = nombreDeClave(propiedad);
            if (nombre !== undefined && CLAVES_DE_TRANSACCION.has(nombre)) {
              reportar(propiedad, MENSAJE_ASSIGN_DE_TRANSACCION);
            }
          }
        }
      }
    },
  }),
);
