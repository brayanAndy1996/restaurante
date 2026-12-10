// `acceso-crudo/escape-unicode-sql`: `U&"…"` o `U&'…'` dentro de un texto. PostgreSQL escribe así un nombre con escapes Unicode
// (`U&"fijar\005Fcontexto_empresa"`), con el que el nombre prohibido no aparece escrito y la guarda no lo ve. También cuando el texto se
// arma por concatenación o plantilla. No distingue mayúsculas.

'use strict';

const { MENSAJE_ESCAPE_UNICODE } = require('../datos');
const { visitanteDeTextos } = require('../ast');
const { definirRegla } = require('../regla');

const ESCAPE_UNICODE = /u&["']/i;

module.exports = definirRegla(
  'Prohíbe los escapes Unicode U&"…" en un texto de SQL.',
  (_context, reportar) =>
    visitanteDeTextos((nodo, texto) => {
      if (ESCAPE_UNICODE.test(texto)) reportar(nodo, MENSAJE_ESCAPE_UNICODE);
    }),
);
