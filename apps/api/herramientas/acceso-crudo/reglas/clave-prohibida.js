// `acceso-crudo/clave-prohibida`: claves prohibidas en un objeto literal. Los ganchos de Sequelize (`{ hooks: { … } }` en `init`/`define`
// y `{ beforeCreate() {} }`), las opciones de llamada (`{ logging: … }`, `{ 'searchPath': … }`, `{ ['minifyAliases']: … }`) y
// `{ __proto__: x }`, que cambia el prototipo del objeto. `{ defineProperty }` no es un riesgo por sí solo.

'use strict';

const { CLAVES_PROHIBIDAS } = require('../datos');
const { nombreDeClave } = require('../ast');
const { definirRegla } = require('../regla');

module.exports = definirRegla(
  'Prohíbe ganchos, opciones de llamada y __proto__ como claves de un objeto literal.',
  (_context, reportar) => ({
    'ObjectExpression > Property'(nodo) {
      const nombre = nombreDeClave(nodo);
      const mensaje = nombre === undefined ? undefined : CLAVES_PROHIBIDAS.get(nombre);
      if (mensaje) reportar(nodo, mensaje);
    },
  }),
);
