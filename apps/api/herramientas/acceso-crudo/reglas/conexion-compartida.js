// `acceso-crudo/conexion-compartida`: leer la configuración de la conexión y cerrarla.
//   · `.config` (usuario, contraseña y base de la conexión) y `.close()` de una conexión: `this.conexion.config`, `sequelize.config` con
//     `sequelize: Sequelize`, `this.conexion.close()`, también con `bind`/`call` (`this.conexion.close.bind(this.conexion)()`).
//   · Los mismos nombres desestructurados (`const { config } = this.conexion`, `({ close } = this.conexion)`) o leídos por texto
//     (`Reflect.get(this.conexion, 'config')`, `Object.getOwnPropertyDescriptor(this.conexion, 'close')`).
// Una conexión es lo que se reconoce por su tipo, su decorador o su nombre (`compartidos.js`): `error.config?.url`, `app.close()` y el
// `close()` de un socket local no lo son. `ContextoEmpresa` tampoco: en `src/crear-worker.ts` el `contexto` es el de Nest, que sí se cierra.

'use strict';

const {
  MENSAJE_CIERRE_DE_CONEXION,
  MENSAJE_CONFIG,
  PROPIEDADES_DE_CONEXION_PROHIBIDAS,
} = require('../datos');
const { esLlamadaDe, nombreDeClave, nombreDeMiembro, textosPosibles } = require('../ast');
const { CONEXION, claseDeCompartido } = require('../compartidos');
const { definirRegla } = require('../regla');

const REFLECT_U_OBJECT = new Set(['Reflect', 'Object']);
const LECTURAS_POR_NOMBRE = new Set(['get', 'getOwnPropertyDescriptor']);

const mensajeDe = (nombre) => (nombre === 'config' ? MENSAJE_CONFIG : MENSAJE_CIERRE_DE_CONEXION);

module.exports = definirRegla(
  'Prohíbe leer la configuración de la conexión y cerrarla.',
  (context, reportar) => {
    const { sourceCode } = context;
    const esConexion = (nodo) => claseDeCompartido(nodo, sourceCode) === CONEXION;

    /** `const { config } = conexion` y `({ close } = conexion)`: los nombres prohibidos del patrón. */
    const comprobarPatron = (patron, origen) => {
      if (patron.type !== 'ObjectPattern' || !esConexion(origen)) return;
      for (const propiedad of patron.properties) {
        const nombre = propiedad.type === 'Property' ? nombreDeClave(propiedad) : undefined;
        if (nombre !== undefined && PROPIEDADES_DE_CONEXION_PROHIBIDAS.has(nombre)) {
          reportar(propiedad, mensajeDe(nombre));
        }
      }
    };

    return {
      MemberExpression(nodo) {
        const nombre = nombreDeMiembro(nodo);
        if (
          nombre !== undefined &&
          PROPIEDADES_DE_CONEXION_PROHIBIDAS.has(nombre) &&
          esConexion(nodo.object)
        ) {
          reportar(nodo, mensajeDe(nombre));
        }
      },
      VariableDeclarator(nodo) {
        if (nodo.init) comprobarPatron(nodo.id, nodo.init);
      },
      AssignmentExpression(nodo) {
        comprobarPatron(nodo.left, nodo.right);
      },
      CallExpression(llamada) {
        if (!esLlamadaDe(llamada, REFLECT_U_OBJECT, LECTURAS_POR_NOMBRE)) return;
        const [conexion, ...nombres] = llamada.arguments;
        if (!conexion || !esConexion(conexion)) return;
        for (const argumento of nombres) {
          for (const texto of textosPosibles(argumento)) {
            if (PROPIEDADES_DE_CONEXION_PROHIBIDAS.has(texto))
              reportar(argumento, mensajeDe(texto));
          }
        }
      },
    };
  },
);
