// Parser de ESLint para el código de `src/`: el de typescript-eslint, más un paso que calcula los
// textos que se pueden conocer sin ejecutar nada, antes de que corran las reglas.
//
// Motivo (criterio 22c): las reglas `no-restricted-syntax` miran literales sueltos. Quien escribiera
// `'app.' + 'empresa_id'` o `` `app.${'empresa_id'}` `` esquivaría la regla del texto `app.empresa_id`
// (o la de la ruta de la conexión de plataforma, en `import('../conexion-' + 'plataforma')`). Aquí cada
// concatenación con `+` y cada plantilla cuyos componentes son todos literales se reemplaza, en el
// árbol, por un único literal con el texto resultante; así las mismas reglas lo ven completo. Lo mismo
// pasa con `.concat()` sobre un literal de texto (uno o varios argumentos, también en cadena) y con
// `.join()` sobre un arreglo de literales (separador literal o, sin argumento, la coma), criterio 37c.
// Lo que depende de una variable o de una llamada distinta no se puede calcular y se deja como está.
const { parser: parserTypescript } = require('typescript-eslint');
const { valorEstatico } = require('./acceso-crudo/texto-estatico');
const { versionPorContenido } = require('./version-por-contenido');

/** Si la expresión es una concatenación, plantilla, `concat` o `join` de literales, la vuelve un solo `Literal`. */
function plegar(nodo) {
  const esConcatenacion = nodo.type === 'BinaryExpression';
  const esLlamada = nodo.type === 'CallExpression';
  const esPlantillaConPartes = nodo.type === 'TemplateLiteral' && nodo.expressions.length > 0;
  if (!esConcatenacion && !esLlamada && !esPlantillaConPartes) return;
  const valor = valorEstatico(nodo);
  if (typeof valor !== 'string') return;
  const { range, loc } = nodo;
  const parent = nodo.parent;
  for (const clave of Object.keys(nodo)) delete nodo[clave];
  Object.assign(nodo, { type: 'Literal', value: valor, raw: JSON.stringify(valor), range, loc });
  if (parent) nodo.parent = parent;
}

/** Hijos de un nodo según las claves de visita del parser. */
function hijosDe(nodo, clavesDeVisita) {
  const hijos = [];
  for (const clave of clavesDeVisita[nodo.type] ?? []) {
    const hijo = nodo[clave];
    if (Array.isArray(hijo)) {
      for (const elemento of hijo)
        if (elemento && typeof elemento.type === 'string') hijos.push(elemento);
    } else if (hijo && typeof hijo.type === 'string') {
      hijos.push(hijo);
    }
  }
  return hijos;
}

/** Recorre el árbol (hijos antes que padres) con una pila propia, sin recursión: un texto muy largo no agota la pila de llamadas. */
function recorrer(raiz, clavesDeVisita) {
  const pila = [{ nodo: raiz, hijosVistos: false }];
  while (pila.length > 0) {
    const marco = pila.pop();
    if (marco.hijosVistos) {
      plegar(marco.nodo);
      continue;
    }
    pila.push({ nodo: marco.nodo, hijosVistos: true });
    for (const hijo of hijosDe(marco.nodo, clavesDeVisita))
      pila.push({ nodo: hijo, hijosVistos: false });
  }
}

function parseForESLint(codigo, opciones) {
  const resultado = parserTypescript.parseForESLint(codigo, opciones);
  recorrer(resultado.ast, resultado.visitorKeys ?? {});
  return resultado;
}

module.exports = {
  // La versión sale del código del parser y de lo que calcula: ESLint la usa para invalidar `--cache` cuando cambia.
  meta: {
    name: 'parser-textos-calculados',
    version: versionPorContenido([
      __filename,
      require.resolve('./acceso-crudo/texto-estatico'),
      require.resolve('./version-por-contenido'),
    ]),
  },
  parseForESLint,
  parse: (codigo, opciones) => parseForESLint(codigo, opciones).ast,
};
