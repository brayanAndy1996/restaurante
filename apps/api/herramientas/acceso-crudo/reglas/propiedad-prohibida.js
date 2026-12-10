// `acceso-crudo/propiedad-prohibida`: nombres de propiedad que dan acceso crudo, sea cual sea el objeto: `connectionManager`,
// `connection`, los ganchos de Sequelize (`addHook`, `afterCommit`…), `hooks`, las formas de cambiar prototipos (`defineProperty`,
// `getPrototypeOf`, `__proto__`…), las opciones de llamada (`logging`, `searchPath`…), `getBuiltinModule` y la interfaz de consultas.
// Se ve en `a.nombre`, `a['nombre']`, `a?.nombre` (también armado por concatenación) y en la desestructuración `{ nombre } = a`.

'use strict';

const { PROPIEDADES_PROHIBIDAS } = require('../datos');
const { nombreDeClave, nombreDeMiembro } = require('../ast');
const { definirRegla } = require('../regla');

module.exports = definirRegla(
  'Prohíbe nombrar las propiedades que dan acceso crudo a Sequelize y a pg.',
  (_context, reportar) => ({
    MemberExpression(nodo) {
      const nombre = nombreDeMiembro(nodo);
      const mensaje = nombre === undefined ? undefined : PROPIEDADES_PROHIBIDAS.get(nombre);
      if (mensaje) reportar(nodo, mensaje);
    },
    'ObjectPattern > Property'(nodo) {
      const nombre = nombreDeClave(nodo);
      const mensaje = nombre === undefined ? undefined : PROPIEDADES_PROHIBIDAS.get(nombre);
      if (mensaje) reportar(nodo, mensaje);
    },
  }),
);
