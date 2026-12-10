// `acceso-crudo/prototipo-prohibido`: los prototipos que dan los métodos originales, sin la guarda.
//   · `.prototype` de una clase de Sequelize o del núcleo (`Sequelize.prototype`, `Model['prototype']`, `ContextoEmpresa.prototype`…), de un
//     alias de la clase (`const { Sequelize: C } = sq; C.prototype`), de un objeto compartido (`this.conexion.prototype`) o de
//     `x.constructor` (`x.constructor.prototype`). El de una clase propia (`MiError.prototype`) o el de un parámetro cualquiera
//     (`clase.prototype`) se lee y se pasa sin problema. Desestructurarlo (`const { prototype } = Sequelize`) también falla.
//   · `setPrototypeOf` (`Object.setPrototypeOf`, `Reflect.setPrototypeOf`, desestructurado), salvo `Object.setPrototypeOf(this, MiClase.prototype)`
//     (o `new.target.prototype`): el patrón de una clase de error propia, necesario al compilar a ES5.
// Escribir en el `.prototype` de un tipo básico lo prohíbe `escritura-prohibida`.

'use strict';

const {
  CLASES_CON_PROTOTIPO_PROHIBIDO,
  MENSAJE_PROTOTIPO_DE_CLASE,
  MENSAJE_SET_PROTOTYPE_OF,
} = require('../datos');
const {
  esIdentificador,
  esMiembroLlamado,
  nombreDeClave,
  nombreDeMiembro,
  sinEnvoltorios,
} = require('../ast');
const { claseDeCompartido, esAliasDeLaClase } = require('../compartidos');
const { definirRegla } = require('../regla');

/** `Object.setPrototypeOf(this, MiClase.prototype)` o `…(this, new.target.prototype)`: el único `setPrototypeOf` que se deja pasar. */
function esSetPrototypeOfPermitido(miembro) {
  const llamada = miembro.parent;
  if (llamada?.type !== 'CallExpression' || llamada.callee !== miembro) return false;
  if (llamada.arguments.length !== 2) return false;
  const [primero, segundo] = llamada.arguments;
  return (
    primero.type === 'ThisExpression' &&
    segundo.type === 'MemberExpression' &&
    !segundo.computed &&
    segundo.property.type === 'Identifier' &&
    segundo.property.name === 'prototype' &&
    (segundo.object.type === 'Identifier' || segundo.object.type === 'MetaProperty')
  );
}

module.exports = definirRegla(
  'Prohíbe el .prototype de las clases de Sequelize y del núcleo, y setPrototypeOf.',
  (context, reportar) => {
    const { sourceCode } = context;

    const esObjetoConPrototipoProhibido = (objeto) =>
      esIdentificador(sinEnvoltorios(objeto), CLASES_CON_PROTOTIPO_PROHIBIDO) ||
      esMiembroLlamado(sinEnvoltorios(objeto), 'constructor') ||
      esAliasDeLaClase(objeto, sourceCode) ||
      claseDeCompartido(objeto, sourceCode) !== undefined;

    return {
      MemberExpression(nodo) {
        const nombre = nombreDeMiembro(nodo);
        if (nombre === 'prototype' && esObjetoConPrototipoProhibido(nodo.object)) {
          reportar(nodo, MENSAJE_PROTOTIPO_DE_CLASE);
        } else if (nombre === 'setPrototypeOf' && !esSetPrototypeOfPermitido(nodo)) {
          reportar(nodo, MENSAJE_SET_PROTOTYPE_OF);
        }
      },
      // `const { prototype } = Sequelize` y `const { setPrototypeOf } = Object`.
      'ObjectPattern > Property'(nodo) {
        const nombre = nombreDeClave(nodo);
        if (nombre === 'prototype') reportar(nodo, MENSAJE_PROTOTIPO_DE_CLASE);
        else if (nombre === 'setPrototypeOf') reportar(nodo, MENSAJE_SET_PROTOTYPE_OF);
      },
    };
  },
);
