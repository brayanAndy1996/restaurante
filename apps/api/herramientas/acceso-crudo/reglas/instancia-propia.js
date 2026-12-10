// `acceso-crudo/instancia-propia`: abrir una conexión propia, con otras credenciales y sin la guarda.
//   · `new Sequelize(…)`, también `new sq.Sequelize(…)`, `new (Sequelize as any)(…)`.
//   · `new Clase(…)` con `Clase` un alias de la clase (`const { Sequelize: Clase } = sq`, `const Clase = sq.Sequelize`,
//     `import SequelizeBase from 'sequelize'`).
//   · `new x.constructor(…)`, `new (this.conexion.constructor as any)(…)`.
//   · `import { Sequelize as S } from 'sequelize'`: los usos de `S` ya no se verían.
// Las consultas van por la conexión inyectada y `ContextoEmpresa`.

'use strict';

const { MENSAJE_ALIAS_DE_SEQUELIZE, MENSAJE_NUEVA_INSTANCIA } = require('../datos');
const { esMiembroLlamado, nombreDeMiembro, sinEnvoltorios } = require('../ast');
const { esAliasDeLaClase } = require('../compartidos');
const { definirRegla } = require('../regla');

module.exports = definirRegla(
  'Prohíbe new Sequelize (también con otro nombre) y el import de Sequelize con otro nombre.',
  (context, reportar) => {
    const { sourceCode } = context;
    return {
      NewExpression(nodo) {
        const clase = sinEnvoltorios(nodo.callee);
        const esSequelize =
          (clase.type === 'Identifier' && clase.name === 'Sequelize') ||
          (clase.type === 'MemberExpression' && nombreDeMiembro(clase) === 'Sequelize');
        if (
          esSequelize ||
          esAliasDeLaClase(clase, sourceCode) ||
          esMiembroLlamado(clase, 'constructor')
        ) {
          reportar(nodo, MENSAJE_NUEVA_INSTANCIA);
        }
      },
      ImportSpecifier(nodo) {
        const importado = nodo.imported.name ?? nodo.imported.value;
        if (importado === 'Sequelize' && nodo.local.name !== 'Sequelize') {
          reportar(nodo, MENSAJE_ALIAS_DE_SEQUELIZE);
        }
      },
    };
  },
);
