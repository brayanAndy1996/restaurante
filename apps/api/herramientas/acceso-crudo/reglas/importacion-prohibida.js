// `acceso-crudo/importacion-prohibida`: módulos que un módulo de la API no carga: `async_hooks`, `pg` (y sus paquetes `pg-pool`,
// `pg-native`…), las rutas internas `sequelize/lib/**` y `node:module` (`createRequire`). Se ve en todas las formas de cargarlos:
// `import … from`, `import 'x'`, `export … from`, `export * from`, `import()`, `require()`, `import x = require()` y `import('x')` de tipos
// (también con la ruta armada por concatenación o plantilla de literales).
//
// Opción `pgEstatico` (excepción expresa de la carga del padrón de RUC, que abre su conexión propia con el rol `restaurante_referencia`):
// deja pasar el nombre exacto `pg` en un `import … from` o un `export … from`. Las demás rutas de `pg` y las formas dinámicas
// (`require('pg')`, `import('pg')`) siguen prohibidas.

'use strict';

const { RUTAS_PROHIBIDAS, mensaje } = require('../datos');
const { textosPosibles } = require('../ast');
const { definirRegla } = require('../regla');

const MENSAJE_FORMA_DESCONOCIDA = mensaje(
  'La regla acceso-crudo/importacion-prohibida no reconoce la forma de este import de tipos (¿cambió el árbol de typescript-eslint?): no puede comprobar qué módulo carga.',
);

module.exports = definirRegla(
  'Prohíbe cargar async_hooks, pg, sequelize/lib/** y node:module.',
  (context, reportar) => {
    const pgEstatico = context.options[0]?.pgEstatico === true;

    /** La ruta prohibida que corresponde a `texto`, o `undefined`. `estatica`: forma que `pgEstatico` exceptúa. */
    const prohibida = (texto, estatica) =>
      RUTAS_PROHIBIDAS.find(
        (ruta) => ruta.regex.test(texto) && !(estatica && pgEstatico && ruta.id === 'pg'),
      );

    /** Reporta si alguno de los textos con que `nodoRuta` puede nombrar un módulo es una ruta prohibida. */
    const comprobar = (nodo, nodoRuta, estatica) => {
      for (const texto of textosPosibles(nodoRuta)) {
        const ruta = prohibida(texto, estatica);
        if (ruta) {
          reportar(nodo, ruta.message);
          return;
        }
      }
    };

    const estatica = (nodo) => {
      if (nodo.source) comprobar(nodo, nodo.source, true);
    };

    return {
      ImportDeclaration: estatica,
      ExportNamedDeclaration: estatica,
      ExportAllDeclaration: estatica,
      ImportExpression(nodo) {
        if (!nodo.source) reportar(nodo, MENSAJE_FORMA_DESCONOCIDA);
        else comprobar(nodo, nodo.source, false);
      },
      CallExpression(nodo) {
        if (
          nodo.callee.type === 'Identifier' &&
          nodo.callee.name === 'require' &&
          nodo.arguments[0]
        ) {
          comprobar(nodo, nodo.arguments[0], false);
        }
      },
      TSExternalModuleReference(nodo) {
        comprobar(nodo, nodo.expression, false);
      },
      TSImportType(nodo) {
        // typescript-eslint 8: `source` es el literal. Antes (6 y 7): `argument` es un `TSLiteralType` que lo contiene.
        const origen = nodo.source ?? nodo.argument?.literal ?? nodo.argument;
        if (!origen || origen.type !== 'Literal') reportar(nodo, MENSAJE_FORMA_DESCONOCIDA);
        else comprobar(nodo, origen, false);
      },
    };
  },
  [
    {
      type: 'object',
      properties: { pgEstatico: { type: 'boolean' } },
      additionalProperties: false,
    },
  ],
);
