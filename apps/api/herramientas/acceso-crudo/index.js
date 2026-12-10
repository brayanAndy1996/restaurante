// Plugin local de ESLint `acceso-crudo` (historia 001, aislamiento entre empresas): prohíbe fuera de `src/nucleo/` el acceso crudo a
// Sequelize y a PostgreSQL que la guarda de consultas del núcleo no puede ver (`src/nucleo/base-de-datos/`). Cada mensaje remite a
// `spec 001`. `eslint.config.js` lo aplica a todo `src/` salvo `src/nucleo/`.
//
// Son reglas de visitante (sin selectores escritos como cadenas, sin parser propio ni marcas en el árbol): leen el árbol de
// typescript-eslint, `context.sourceCode.getScope` y la información de decoradores y anotaciones de tipo. Los textos armados con
// literales (`'conne' + 'ction'`) los calculan ellas mismas (`texto-estatico.js`). Las decisiones de qué se prohíbe están en `datos.js`;
// qué es un objeto compartido, en `compartidos.js`.
//
// Reglas (todas `acceso-crudo/<nombre>`):
//   propiedad-prohibida     connectionManager, connection, ganchos, hooks, defineProperty, getPrototypeOf, __proto__, logging, searchPath…
//   clave-prohibida         ganchos, opciones de llamada y __proto__ como clave de un objeto literal
//   nombre-en-texto         Reflect.get(x, 'connection'), Object.assign(tx, { options })
//   importacion-prohibida   async_hooks, pg, sequelize/lib/**, node:module (import, export from, import(), require, import = require)
//   almacen-asincrono       AsyncLocalStorage
//   escritura-prohibida     escribir en options, en el .prototype de un tipo básico y en los objetos compartidos
//   prototipo-prohibido     .prototype de clases de Sequelize y del núcleo, setPrototypeOf
//   instancia-propia        new Sequelize (con cualquier nombre), import { Sequelize as S }
//   conexion-compartida     .config y .close() de una conexión, también desestructurados o por texto
//   escape-unicode-sql      U&"…" en un texto

'use strict';

const { join } = require('node:path');
const { versionPorContenido } = require('../version-por-contenido');

const reglas = {
  'almacen-asincrono': require('./reglas/almacen-asincrono'),
  'clave-prohibida': require('./reglas/clave-prohibida'),
  'conexion-compartida': require('./reglas/conexion-compartida'),
  'escape-unicode-sql': require('./reglas/escape-unicode-sql'),
  'escritura-prohibida': require('./reglas/escritura-prohibida'),
  'importacion-prohibida': require('./reglas/importacion-prohibida'),
  'instancia-propia': require('./reglas/instancia-propia'),
  'nombre-en-texto': require('./reglas/nombre-en-texto'),
  'propiedad-prohibida': require('./reglas/propiedad-prohibida'),
  'prototipo-prohibido': require('./reglas/prototipo-prohibido'),
};

module.exports = {
  meta: {
    name: 'acceso-crudo',
    // El resumen del código del plugin: ESLint lo usa para invalidar `--cache` cuando una regla cambia.
    version: versionPorContenido([__dirname, join(__dirname, '..', 'version-por-contenido.js')]),
  },
  rules: reglas,
};
