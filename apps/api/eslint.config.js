// Configuración de ESLint de la API: extiende la base compartida y agrega las reglas de los criterios
// 37, 37b y 22c de la historia 001, que protegen el aislamiento entre empresas:
//
// 1. La conexión de plataforma (`nucleo/base-de-datos/conexion-plataforma`) solo se importa dentro
//    de `src/modulos/plataforma/`. Se detecta el `import` estático, el `import()` dinámico,
//    `require(...)`, `import x = require(...)`, el `import('…')` de tipos y los reexportes
//    (`export … from`). Un `import()` o `require()` con un argumento que no es un texto fijo también
//    falla, porque no se puede saber qué carga.
// 2. El texto del parámetro de contexto de empresa (`app.empresa_id`) y el de la función que lo fija
//    (`fijar_contexto_empresa`, criterio 22e) solo los escribe el servicio de contexto
//    (`src/nucleo/contexto-empresa/contexto-empresa.ts`) y `src/nucleo/fijar-contexto.ts` (que define
//    el nombre de la función y `SQL_FIJAR_CONTEXTO`, sin dependencias de Nest), también si se arma por concatenación de
//    literales o con una plantilla de literales (criterio 22c: el parser de `herramientas/` calcula
//    esos textos antes de aplicar la regla).
// 3. El texto SQL con el que `ContextoEmpresa` fija la empresa (`SQL_FIJAR_CONTEXTO`, definido en
//    `nucleo/fijar-contexto`, y su antigua ruta `contexto-empresa/contexto-empresa`) y el registro
//    de transacciones por autorizar (`nucleo/base-de-datos/autorizacion-transaccion`) solo se usan
//    dentro de `src/nucleo/` (criterio 22c), con las mismas formas de importación de la regla 1.
//
// 4. (Historias 002 y 005) Los nombres de la función que fija el actor de la transacción (`fijar_contexto_actor`),
//    de la que busca la empresa de un usuario al ingresar (`empresa_de_usuario`) y de las que buscan la empresa
//    de una carta web o de una mesa (`empresa_de_carta`, `empresa_de_codigo_mesa`) reciben el mismo trato que
//    `fijar_contexto_empresa`: solo los escribe `src/nucleo/fijar-contexto.ts` (que define `SQL_FIJAR_ACTOR`),
//    `src/nucleo/base-de-datos/consultas-sin-empresa.ts` (la consulta fija de ingreso) y las migraciones;
//    y la constante `SQL_FIJAR_ACTOR` solo se usa dentro de `src/nucleo/`.
//
// 5. (Historia 001, regla de acceso crudo) Fuera de `src/nucleo/` se prohíbe lo que la guarda de consultas del
//    núcleo no puede ver: `connectionManager`, `.connection`, `AsyncLocalStorage`/`async_hooks`, los ganchos
//    (hooks) de Sequelize, `defineProperty`/`setPrototypeOf`/`__proto__`, escribir en `Object.prototype`,
//    `Array.prototype` (y los demás tipos básicos) o `*.options`, importar `pg` o `sequelize/lib/**`, y las opciones `logging`, `searchPath`,
//    `minifyAliases`, `includeAliases` y `completesTransaction`; (ronda 4) escribir, borrar o desestructurar como destino
//    cualquier propiedad de `this.conexion`, `this.contexto`, `this.operacion` o `x.sequelize` y pasarlos a `Object.assign` o
//    `Reflect.set`, el `.prototype` de las clases de Sequelize y del núcleo, de un alias de ellas o de `x.constructor`, `getPrototypeOf`, `new Sequelize`,
//    `.config`, `.close()` de una conexión, `getQueryInterface` y `U&"…"` dentro de un texto. La guarda protege en ejecución
//    contra errores de un módulo y opciones ordinarias; esta regla prohíbe el acceso crudo y los patrones nombrados; un módulo que
//    manipula a propósito objetos compartidos de una forma que el lint no ve queda como riesgo residual, cubierto por la
//    revisión de código. Los datos viven en `herramientas/regla-acceso-crudo.js`. (Ronda 5) Los objetos compartidos se reconocen por
//    su tipo o su decorador (`bd: Sequelize`, `@Inject(CONEXION_API)`, `ctx: ContextoEmpresa`, también en parámetros de función) o por
//    `this.<nombre>`, no por un identificador suelto: un paso del parser (`herramientas/marcar-compartidos.js`, que envuelve al de
//    textos calculados en `herramientas/parser-acceso-crudo.js`) deja marcas en el árbol que leen los selectores. También: escribir en
//    el `.prototype` de cualquier tipo básico (`WeakMap`, `Map`, `Promise`, `Function`, `String`…), los alias de la clase `Sequelize`
//    (`const { Sequelize: C } = sq`, `import S from 'sequelize'`), `new x.constructor(…)`, `Reflect.get(conexion, 'config' | 'close')`,
//    `close` desestructurado o con `bind`/`call` y `setPrototypeOf` (salvo `Object.setPrototypeOf(this, MiClase.prototype)` en una
//    clase propia). Única excepción: la carga del padrón de RUC
//    (`modulos/facturacion/padron/`) importa `pg` para su conexión propia con el rol `restaurante_referencia`.
//
// 6. (Historia 001, estado del núcleo) Fuera de `src/nucleo/` solo se importa el índice de `nucleo/base-de-datos`
//    (`import … from '…/nucleo/base-de-datos'`), no sus archivos internos (`estado-operacion`, `cierre-propio`,
//    `transacciones-abiertas`, `guarda-api`…): ahí viven el estado de la operación y la `Transaction` de la API, que un módulo no
//    debe recibir. La única excepción es `conexion-plataforma` dentro de `src/modulos/plataforma/` (regla 1). Con las mismas formas
//    de importación de la regla 1 (`import()`, `require()`, reexportes…).
//
// Todas aplican a todo archivo `.ts`, `.tsx`, `.mts` y `.cts` de `src/`. Las migraciones quedan fuera
// de la regla 2 porque su SQL tiene que nombrar el parámetro y la función; las pruebas
// y los scripts quedan fuera de todas porque no son código de la API.
const base = require('@restaurante/config/eslint');
// El parser de textos calculados, más las marcas de objetos compartidos de la regla de acceso crudo (ronda 5).
const parserAccesoCrudo = require('./herramientas/parser-acceso-crudo');
const {
  PROPIEDADES_ACCESO_CRUDO,
  SELECTORES_ACCESO_CRUDO,
  importacionesProhibidas,
} = require('./herramientas/regla-acceso-crudo');

const EXTENSIONES = '{ts,tsx,mts,cts}';
const SRC = `src/**/*.${EXTENSIONES}`;
const PLATAFORMA = `src/modulos/plataforma/**/*.${EXTENSIONES}`;
const NUCLEO = `src/nucleo/**/*.${EXTENSIONES}`;
const SERVICIO_DE_CONTEXTO = 'src/nucleo/contexto-empresa/contexto-empresa.ts';
const TEXTO_DE_FIJACION = 'src/nucleo/fijar-contexto.ts';
const CONSULTAS_SIN_EMPRESA = 'src/nucleo/base-de-datos/consultas-sin-empresa.ts';
const MIGRACIONES = `src/migraciones/**/*.${EXTENSIONES}`;
// Excepción expresa de la regla de acceso crudo: la carga del padrón de RUC abre su propia conexión `pg`
// (rol `restaurante_referencia`, esquema `referencia`, sin datos de clientes).
const PADRON_CON_PG = [
  'src/modulos/facturacion/padron/carga-padron.ts',
  'src/modulos/facturacion/padron/catalogo-ubigeo.ts',
];

// Fragmentos de ruta. Sin `/` en los selectores (esquery no admite la barra dentro de una expresión
// regular): `\x2f` es la barra. Las mismas rutas para `no-restricted-imports` van como `regex` normal.
const RUTA_CONEXION = '(^|\\x2f)conexion-plataforma(\\.[cm]?[jt]sx?)?$';
const RUTA_SQL_CONTEXTO =
  '(^|\\x2f)(contexto-empresa\\x2fcontexto-empresa|fijar-contexto)(\\.[cm]?[jt]sx?)?$';
const RUTA_AUTORIZACION = '(^|\\x2f)autorizacion-transaccion(\\.[cm]?[jt]sx?)?$';
// Archivos internos de `nucleo/base-de-datos` (todo salvo el índice; en plataforma, también salvo `conexion-plataforma`).
const RUTA_INTERNOS_BD =
  '(^|\\x2f)nucleo\\x2fbase-de-datos\\x2f(?!index(\\.[cm]?[jt]sx?)?$)[^\\x2f]+(\\x2f.*)?$';
const RUTA_INTERNOS_BD_PLATAFORMA =
  '(^|\\x2f)nucleo\\x2fbase-de-datos\\x2f(?!(index|conexion-plataforma)(\\.[cm]?[jt]sx?)?$)[^\\x2f]+(\\x2f.*)?$';

const MENSAJE_CONEXION =
  'La conexión de plataforma solo puede importarse dentro de src/modulos/plataforma/. ' +
  'La API usa la conexión CONEXION_API con ContextoEmpresa.';
const MENSAJE_SQL_CONTEXTO =
  'El texto SQL que fija la empresa (SQL_FIJAR_CONTEXTO) solo se usa dentro de src/nucleo/: ' +
  'usa ContextoEmpresa.ejecutar.';
const MENSAJE_AUTORIZACION =
  'El registro de transacciones por autorizar solo se usa dentro de src/nucleo/: ' +
  'solo ContextoEmpresa.ejecutar autoriza una transacción de la API.';
const MENSAJE_INTERNOS_BD =
  'Fuera de src/nucleo/ solo se importa el índice de nucleo/base-de-datos: sus archivos internos guardan el estado de la ' +
  'operación y la transacción de la API, que un módulo no debe recibir. Usa ContextoEmpresa (alConfirmar, ' +
  'alConfirmarUnaVez, acumularAlConfirmar); ver spec 001.';
const MENSAJE_DINAMICO =
  'Fuera de src/modulos/plataforma/ no se permite import() ni require() con una ruta que no sea un ' +
  'texto fijo: no se puede comprobar que no cargue la conexión de plataforma.';
const MENSAJE_PARAMETRO =
  'Solo ContextoEmpresa (src/nucleo/contexto-empresa/contexto-empresa.ts) puede escribir el ' +
  'parámetro de contexto de empresa ni la función que lo fija. Usa ContextoEmpresa.ejecutar.';
const MENSAJE_FUNCIONES_DE_ACCESO =
  'Solo src/nucleo/fijar-contexto.ts (SQL_FIJAR_ACTOR) y la consulta fija de ' +
  'src/nucleo/base-de-datos/consultas-sin-empresa.ts pueden escribir el nombre de la función que fija el ' +
  'actor (fijar_contexto_actor), el de la que busca la empresa de un usuario (empresa_de_usuario) ni los de las ' +
  'que buscan la empresa de una carta web o de una mesa (empresa_de_carta, empresa_de_codigo_mesa). ' +
  'Usa ContextoEmpresa.ejecutar con { actor } o ContextoEmpresa.fijarActor.';

/** Formas de cargar un módulo concreto que `no-restricted-imports` no ve. */
function selectoresDeRuta(ruta, message) {
  return [
    { selector: `ImportExpression > Literal.source[value=/${ruta}/]`, message },
    {
      selector: `ImportExpression > TemplateLiteral.source > TemplateElement[value.cooked=/${ruta}/]`,
      message,
    },
    {
      selector: `CallExpression[callee.name='require'] > Literal.arguments:first-child[value=/${ruta}/]`,
      message,
    },
    {
      selector: `CallExpression[callee.name='require'] > TemplateLiteral.arguments:first-child > TemplateElement[value.cooked=/${ruta}/]`,
      message,
    },
    { selector: `TSExternalModuleReference > Literal[value=/${ruta}/]`, message },
    { selector: `TSImportType Literal[value=/${ruta}/]`, message },
  ];
}

/** `import()` y `require()` con una ruta que no es un texto fijo (no se sabe qué cargan). */
const SELECTORES_DINAMICOS = [
  {
    selector: 'ImportExpression > .source:not(Literal):not(TemplateLiteral[expressions.length=0])',
    message: MENSAJE_DINAMICO,
  },
  {
    selector:
      "CallExpression[callee.name='require'] > .arguments:first-child:not(Literal):not(TemplateLiteral[expressions.length=0])",
    message: MENSAJE_DINAMICO,
  },
];

const SELECTORES_INTERNOS_BD = selectoresDeRuta(RUTA_INTERNOS_BD, MENSAJE_INTERNOS_BD);
const SELECTORES_INTERNOS_BD_PLATAFORMA = selectoresDeRuta(
  RUTA_INTERNOS_BD_PLATAFORMA,
  MENSAJE_INTERNOS_BD,
);

const SELECTORES_CONEXION = [
  ...selectoresDeRuta(RUTA_CONEXION, MENSAJE_CONEXION),
  ...SELECTORES_DINAMICOS,
];

/**
 * El texto SQL de fijación: su nombre (importado, reexportado, desestructurado o como propiedad de un
 * espacio de nombres) y la carga dinámica del archivo que lo define. Las importaciones estáticas las
 * cubre `no-restricted-imports`.
 */
const SELECTORES_SQL_CONTEXTO = [
  { selector: "Identifier[name='SQL_FIJAR_CONTEXTO']", message: MENSAJE_SQL_CONTEXTO },
  { selector: "Literal[value='SQL_FIJAR_CONTEXTO']", message: MENSAJE_SQL_CONTEXTO },
  { selector: "Identifier[name='SQL_FIJAR_ACTOR']", message: MENSAJE_SQL_CONTEXTO },
  { selector: "Literal[value='SQL_FIJAR_ACTOR']", message: MENSAJE_SQL_CONTEXTO },
  ...selectoresDeRuta(RUTA_SQL_CONTEXTO, MENSAJE_SQL_CONTEXTO),
  ...selectoresDeRuta(RUTA_AUTORIZACION, MENSAJE_AUTORIZACION),
];

/**
 * El texto del parámetro de contexto (`app.empresa_id`) y el de la función que lo fija
 * (`fijar_contexto_empresa`, criterio 22e), entre comillas o en una plantilla (ya calculado por el
 * parser). Sin distinguir mayúsculas.
 */
const SELECTORES_PARAMETRO = [
  {
    selector: 'Literal[value=/app\\.empresa_id|fijar_contexto_empresa/i]',
    message: MENSAJE_PARAMETRO,
  },
  {
    selector: 'TemplateElement[value.raw=/app\\.empresa_id|fijar_contexto_empresa/i]',
    message: MENSAJE_PARAMETRO,
  },
];

/**
 * Los nombres de la función que fija el actor y de la que busca la empresa de un usuario (historia 002),
 * entre comillas o en una plantilla (ya calculado por el parser), sin distinguir mayúsculas y sin
 * confundirlos con otro identificador que los contenga (`fijar_contexto_actores`).
 */
const SELECTORES_FUNCIONES_DE_ACCESO = [
  {
    selector:
      'Literal[value=/fijar_contexto_actor(?![A-Za-z0-9_$])|empresa_de_usuario(?![A-Za-z0-9_$])|empresa_de_carta(?![A-Za-z0-9_$])|empresa_de_codigo_mesa(?![A-Za-z0-9_$])/i]',
    message: MENSAJE_FUNCIONES_DE_ACCESO,
  },
  {
    selector:
      'TemplateElement[value.raw=/fijar_contexto_actor(?![A-Za-z0-9_$])|empresa_de_usuario(?![A-Za-z0-9_$])|empresa_de_carta(?![A-Za-z0-9_$])|empresa_de_codigo_mesa(?![A-Za-z0-9_$])/i]',
    message: MENSAJE_FUNCIONES_DE_ACCESO,
  },
];

const PATRON_CONEXION = {
  regex: '(^|/)conexion-plataforma(\\.[cm]?[jt]sx?)?$',
  message: MENSAJE_CONEXION,
};
// Con `importNames`, solo se prohíbe el nombre `SQL_FIJAR_CONTEXTO` (y `import *` / `export *`); el
// resto de lo que exportan el archivo y el barril de la carpeta (`ContextoEmpresa`…) se importa normal.
const PATRON_SQL_CONTEXTO = {
  regex: '(^|/)contexto-empresa(/(index|contexto-empresa))?(\\.[cm]?[jt]sx?)?$',
  importNames: ['SQL_FIJAR_CONTEXTO'],
  message: MENSAJE_SQL_CONTEXTO,
};
// El archivo que define el texto de fijación: nada de fuera de `src/nucleo/` lo importa.
const PATRON_TEXTO_DE_FIJACION = {
  regex: '(^|/)fijar-contexto(\\.[cm]?[jt]sx?)?$',
  message: MENSAJE_SQL_CONTEXTO,
};
const PATRON_AUTORIZACION = {
  regex: '(^|/)autorizacion-transaccion(\\.[cm]?[jt]sx?)?$',
  message: MENSAJE_AUTORIZACION,
};

/** `no-restricted-imports` con los patrones dados más las importaciones de la regla de acceso crudo. */
const PATRON_INTERNOS_BD = {
  regex: '(^|/)nucleo/base-de-datos/(?!index(\\.[cm]?[jt]sx?)?$)[^/]+(/.*)?$',
  message: MENSAJE_INTERNOS_BD,
};
// El módulo de plataforma sí importa `conexion-plataforma`.
const PATRON_INTERNOS_BD_PLATAFORMA = {
  regex: '(^|/)nucleo/base-de-datos/(?!(index|conexion-plataforma)(\\.[cm]?[jt]sx?)?$)[^/]+(/.*)?$',
  message: MENSAJE_INTERNOS_BD,
};

const importaciones = (...patterns) => {
  const crudo = importacionesProhibidas();
  return ['error', { paths: crudo.paths, patterns: [...patterns, ...crudo.patterns] }];
};
const importacionesSinPg = (...patterns) => {
  const crudo = importacionesProhibidas({ conPg: false });
  return ['error', { paths: crudo.paths, patterns: [...patterns, ...crudo.patterns] }];
};
// `src/nucleo/` no lleva la regla de acceso crudo; solo no importa la conexión de plataforma.
const importacionesDelNucleo = (...patterns) => ['error', { patterns }];

module.exports = [
  ...base,
  {
    // Todo `src/`: el parser que calcula los textos formados solo por literales.
    files: [SRC],
    languageOptions: { parser: parserAccesoCrudo },
  },
  // Importaciones estáticas y reexportes (`no-restricted-imports`).
  {
    files: [SRC],
    ignores: [PLATAFORMA, NUCLEO],
    rules: {
      'no-restricted-imports': importaciones(
        PATRON_CONEXION,
        PATRON_SQL_CONTEXTO,
        PATRON_TEXTO_DE_FIJACION,
        PATRON_AUTORIZACION,
        PATRON_INTERNOS_BD,
      ),
    },
  },
  {
    // El módulo de plataforma sí puede usar la conexión de plataforma.
    files: [PLATAFORMA],
    rules: {
      'no-restricted-imports': importaciones(
        PATRON_SQL_CONTEXTO,
        PATRON_TEXTO_DE_FIJACION,
        PATRON_AUTORIZACION,
        PATRON_INTERNOS_BD_PLATAFORMA,
      ),
    },
  },
  {
    // `src/nucleo/` sí usa el texto SQL de fijación y el registro de autorización.
    files: [NUCLEO],
    rules: { 'no-restricted-imports': importacionesDelNucleo(PATRON_CONEXION) },
  },
  // `no-restricted-syntax` es una sola regla por archivo: cada bloque de abajo trae el conjunto de
  // selectores que le toca, y los bloques no se solapan.
  {
    // Casi todo `src/`: todas las reglas.
    files: [SRC],
    ignores: [PLATAFORMA, NUCLEO, MIGRACIONES],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...SELECTORES_CONEXION,
        ...SELECTORES_SQL_CONTEXTO,
        ...SELECTORES_PARAMETRO,
        ...SELECTORES_FUNCIONES_DE_ACCESO,
        ...SELECTORES_ACCESO_CRUDO,
        ...SELECTORES_INTERNOS_BD,
      ],
    },
  },
  {
    // Las migraciones sí nombran el parámetro y la función (su SQL lo necesita).
    files: [MIGRACIONES],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...SELECTORES_CONEXION,
        ...SELECTORES_SQL_CONTEXTO,
        ...SELECTORES_ACCESO_CRUDO,
        ...SELECTORES_INTERNOS_BD,
      ],
    },
  },
  {
    // El módulo de plataforma sí puede usar la conexión de plataforma.
    files: [PLATAFORMA],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...SELECTORES_SQL_CONTEXTO,
        ...SELECTORES_PARAMETRO,
        ...SELECTORES_FUNCIONES_DE_ACCESO,
        ...SELECTORES_ACCESO_CRUDO,
        ...SELECTORES_INTERNOS_BD_PLATAFORMA,
      ],
    },
  },
  {
    // `src/nucleo/`, salvo el servicio de contexto, el archivo del texto de fijación y las consultas sin
    // empresa: sí usa el SQL de fijación, pero no escribe el parámetro ni los nombres de las funciones.
    files: [NUCLEO],
    ignores: [SERVICIO_DE_CONTEXTO, TEXTO_DE_FIJACION, CONSULTAS_SIN_EMPRESA],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...SELECTORES_CONEXION,
        ...SELECTORES_PARAMETRO,
        ...SELECTORES_FUNCIONES_DE_ACCESO,
      ],
    },
  },
  {
    // El servicio de contexto nombra el parámetro y la función de la empresa; el actor lo fija con
    // `SQL_FIJAR_ACTOR`, sin escribir el nombre de su función.
    files: [SERVICIO_DE_CONTEXTO],
    rules: {
      'no-restricted-syntax': ['error', ...SELECTORES_CONEXION, ...SELECTORES_FUNCIONES_DE_ACCESO],
    },
  },
  {
    // El archivo del texto de fijación nombra el parámetro y las funciones.
    files: [TEXTO_DE_FIJACION],
    rules: { 'no-restricted-syntax': ['error', ...SELECTORES_CONEXION] },
  },
  {
    // Las consultas sin empresa nombran `empresa_de_usuario` (la consulta fija de ingreso).
    files: [CONSULTAS_SIN_EMPRESA],
    rules: { 'no-restricted-syntax': ['error', ...SELECTORES_CONEXION, ...SELECTORES_PARAMETRO] },
  },
  // Regla de acceso crudo (historia 001): propiedades prohibidas en todo `src/` salvo `src/nucleo/`.
  {
    files: [SRC],
    ignores: [NUCLEO],
    rules: { 'no-restricted-properties': ['error', ...PROPIEDADES_ACCESO_CRUDO] },
  },
  {
    // Única excepción de importación: la carga del padrón de RUC usa `pg` para su conexión propia.
    files: PADRON_CON_PG,
    rules: {
      'no-restricted-imports': importacionesSinPg(
        PATRON_CONEXION,
        PATRON_SQL_CONTEXTO,
        PATRON_TEXTO_DE_FIJACION,
        PATRON_AUTORIZACION,
        PATRON_INTERNOS_BD,
      ),
    },
  },
];
