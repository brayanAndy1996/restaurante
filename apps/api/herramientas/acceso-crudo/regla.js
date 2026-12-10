// Armazón común de las reglas del plugin: un solo mensaje por regla (`prohibido`), cuyo texto lo pone quien reporta y siempre remite a la
// historia 001 (ver `mensaje` en `datos.js`).

'use strict';

/**
 * @param {string} descripcion Qué prohíbe la regla.
 * @param {(context: import('eslint').Rule.RuleContext, reportar: (nodo: object, mensaje: string) => void) => object} crear
 *   Devuelve el visitante de la regla.
 * @param {object} [esquema] Esquema de las opciones de la regla (ninguna, por omisión).
 */
function definirRegla(descripcion, crear, esquema = []) {
  return {
    meta: {
      type: 'problem',
      docs: { description: descripcion },
      schema: esquema,
      messages: { prohibido: '{{mensaje}}' },
    },
    create(context) {
      const reportar = (node, mensaje) =>
        context.report({ node, messageId: 'prohibido', data: { mensaje } });
      return crear(context, reportar);
    },
  };
}

module.exports = { definirRegla };
