// Parser de ESLint para el código de `src/`: el de `parser-textos-calculados` (que calcula los textos formados solo por literales) y,
// encima, las marcas de objetos compartidos de `marcar-compartidos.js` que usa la regla de acceso crudo (historia 001, ronda 5).
// Lo único que agrega al árbol son los atributos `marcaCompartido`, `marcaConexion` y `marcaClase` de algunos nodos.
const parserTextosCalculados = require('./parser-textos-calculados');
const { marcarCompartidos } = require('./marcar-compartidos');

function parseForESLint(codigo, opciones) {
  const resultado = parserTextosCalculados.parseForESLint(codigo, opciones);
  marcarCompartidos(resultado);
  return resultado;
}

module.exports = {
  meta: { name: 'parser-acceso-crudo', version: '1.0.0' },
  parseForESLint,
  parse: (codigo, opciones) => parseForESLint(codigo, opciones).ast,
};
