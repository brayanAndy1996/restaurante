// `acceso-crudo/almacen-asincrono`: el nombre `AsyncLocalStorage` (importado de donde sea, escrito como identificador o como texto, también
// armado por concatenación). Con él se puede leer y falsear el estado de la operación en curso: la empresa y la transacción autorizada.
// La carga de `async_hooks` la prohíbe `importacion-prohibida`.

'use strict';

const { MENSAJE_ALMACEN } = require('../datos');
const { visitanteDeTextos } = require('../ast');
const { definirRegla } = require('../regla');

const NOMBRE = 'AsyncLocalStorage';

module.exports = definirRegla('Prohíbe AsyncLocalStorage.', (_context, reportar) => ({
  Identifier(nodo) {
    if (nodo.name === NOMBRE) reportar(nodo, MENSAJE_ALMACEN);
  },
  ...visitanteDeTextos((nodo, texto, parcial) => {
    if (!parcial && texto === NOMBRE) reportar(nodo, MENSAJE_ALMACEN);
  }),
}));
