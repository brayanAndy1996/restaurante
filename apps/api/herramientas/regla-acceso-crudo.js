// Regla estática contra el acceso crudo a Sequelize y a PostgreSQL (historia 001, aislamiento entre empresas).
//
// La guarda de consultas del núcleo (`src/nucleo/base-de-datos/`) protege el aislamiento frente a los
// ERRORES de los módulos y frente al uso de las opciones ordinarias de Sequelize. Frente a un módulo hostil,
// por decisión del usuario, se protege con esta regla: todo lo que podría ocultarle una consulta a la guarda
// (la conexión física, los ganchos, el almacén de la operación, el prototipo de los objetos, las opciones
// de la instancia o las opciones de llamada que cambian el SQL o la conexión) queda prohibido en todo
// `src/` salvo `src/nucleo/`. No hay forma de comprobar en estático qué es una instancia de Sequelize, así
// que se prohíben los nombres, sin mirar el tipo.
//
// Este archivo solo arma los datos de las tres reglas de ESLint; `eslint.config.js` los aplica:
//   · `SELECTORES_ACCESO_CRUDO`   -> `no-restricted-syntax`
//   · `PROPIEDADES_ACCESO_CRUDO`  -> `no-restricted-properties`
//   · `RESTRICCION_DE_IMPORTACION_*` -> `no-restricted-imports`
//
// El parser de `parser-textos-calculados` ya reemplazó `'a' + 'b'` y las plantillas de literales por un solo
// literal, así que `x['conne' + 'ction']` se ve como `x['connection']`. Lo que depende de una variable no se
// puede calcular y queda fuera del alcance de una regla estática.

const PIE = 'La guarda de consultas del núcleo no puede verlo; ver spec 001.';
const mensaje = (porQue) => `${porQue} ${PIE}`;

// --- Nombres prohibidos ---------------------------------------------------------------------------------

/** Ganchos de Sequelize: `addHook` y sus atajos de modelo y de instancia (`Model.beforeCreate(fn)`, etc.). */
const GANCHOS = [
  'addHook',
  'removeHook',
  'hasHook',
  'hasHooks',
  'runHooks',
  'beforeValidate',
  'afterValidate',
  'validationFailed',
  'beforeCreate',
  'afterCreate',
  // Gancho de la transacción (`tx.afterCommit(fn)`): corre aunque el `COMMIT` falle y sin que la guarda lo vea.
  'afterCommit',
  'beforeDestroy',
  'afterDestroy',
  'beforeRestore',
  'afterRestore',
  'beforeUpdate',
  'afterUpdate',
  'beforeSave',
  'afterSave',
  'beforeUpsert',
  'afterUpsert',
  'beforeBulkCreate',
  'afterBulkCreate',
  'beforeBulkDestroy',
  'afterBulkDestroy',
  'beforeBulkRestore',
  'afterBulkRestore',
  'beforeBulkUpdate',
  'afterBulkUpdate',
  'beforeFind',
  'beforeFindAfterExpandIncludeAll',
  'beforeFindAfterOptions',
  'afterFind',
  'beforeCount',
  'beforeSync',
  'afterSync',
  'beforeBulkSync',
  'afterBulkSync',
  'beforeQuery',
  'afterQuery',
  'beforeDefine',
  'afterDefine',
  'beforeInit',
  'afterInit',
  'beforeConnect',
  'afterConnect',
  'beforeDisconnect',
  'afterDisconnect',
  'beforePoolAcquire',
  'afterPoolAcquire',
];

/** Opciones de llamada que cambian el SQL, la conexión o lo que ve la guarda. */
const OPCIONES_DE_LLAMADA = [
  'logging',
  'searchPath',
  'minifyAliases',
  'includeAliases',
  'completesTransaction',
];

/**
 * Propiedades de una `Transaction` de Sequelize que un módulo no debe escribir con una función ni por una clave de objeto
 * (`Object.assign(tx, { options })`, `Reflect.set(tx, 'finished', x)`): la guarda no confía en ellas, pero reescribirlas confunde a
 * Sequelize y a quien las lea. `connection` y `connectionManager` ya están prohibidas por su nombre en cualquier acceso.
 */
const PROPIEDADES_DE_TRANSACCION = ['options', 'finished', 'connection'];

/** Formas de cambiar prototipos y propiedades de objetos ajenos. */
const PROTOTIPOS = [
  'defineProperty',
  'defineProperties',
  'setPrototypeOf',
  '__proto__',
  '__defineGetter__',
  '__defineSetter__',
];

const alternativa = (nombres) => `(${nombres.join('|')})`;

// --- no-restricted-properties ---------------------------------------------------------------------------
// Acceso `a.nombre`, `a['nombre']`, `a?.nombre` y desestructuración `{ nombre } = a`. ESLint lo evalúa sin
// importar el objeto, que es lo que se quiere (no se sabe de qué clase es).

const MENSAJE_CONNECTION_MANAGER = mensaje(
  'connectionManager da la conexión física de pg: con ella se puede consultar sin pasar por la guarda.',
);
const MENSAJE_CONNECTION = mensaje(
  '`.connection` de una transacción (o de Sequelize) es el cliente de pg: con él se puede consultar sin pasar por la guarda.',
);
const MENSAJE_GANCHOS = mensaje(
  'Los ganchos de Sequelize (hooks) pueden reescribir o ejecutar consultas fuera del control de la guarda.',
);
const MENSAJE_PROTOTIPOS = mensaje(
  'Cambiar propiedades o prototipos de objetos puede desactivar o engañar a la guarda sin dejar rastro.',
);
const MENSAJE_OPCIONES = mensaje(
  'Esta opción cambia el SQL, la ruta de búsqueda o la conexión de una consulta, o el registro de transacciones; el módulo no debe usarla.',
);
const MENSAJE_MODULOS_INTERNOS = mensaje(
  'getBuiltinModule carga módulos de Node (async_hooks, módulos internos) sin pasar por un import que la regla pueda ver.',
);

const PROPIEDADES_ACCESO_CRUDO = [
  { property: 'connectionManager', message: MENSAJE_CONNECTION_MANAGER },
  { property: 'connection', message: MENSAJE_CONNECTION },
  ...GANCHOS.map((property) => ({ property, message: MENSAJE_GANCHOS })),
  { property: 'hooks', message: MENSAJE_GANCHOS },
  ...PROTOTIPOS.map((property) => ({ property, message: MENSAJE_PROTOTIPOS })),
  ...OPCIONES_DE_LLAMADA.map((property) => ({ property, message: MENSAJE_OPCIONES })),
  { property: 'getBuiltinModule', message: MENSAJE_MODULOS_INTERNOS },
];

// --- no-restricted-syntax -------------------------------------------------------------------------------

// Las rutas de módulo llevan `\x2f` en lugar de `/` porque esquery no admite la barra en una expresión regular.
const RUTA_ASYNC_HOOKS = '^(node:)?async_hooks$';
const RUTA_PG =
  '^pg(-pool|-native|-protocol|-types|-cursor|-query-stream|-connection-string)?(\\x2f.*)?$';
const RUTA_SEQUELIZE_LIB = '^sequelize\\x2flib(\\x2f.*)?$';
const RUTA_MODULE = '^(node:)?module$';

const MENSAJE_ASYNC_HOOKS = mensaje(
  'AsyncLocalStorage y async_hooks permiten leer y falsear el estado de la operación en curso (la empresa y la transacción autorizada).',
);
const MENSAJE_PG = mensaje(
  'Importar pg directamente abre una conexión sin RLS ni guarda; usa ContextoEmpresa.ejecutar con el modelo de Sequelize.',
);
const MENSAJE_SEQUELIZE_LIB = mensaje(
  'Las rutas internas sequelize/lib/** saltan la API pública de Sequelize y la guarda no las vigila.',
);
const MENSAJE_MODULE = mensaje(
  'node:module (createRequire) carga paquetes con require sin que la regla de importaciones lo vea.',
);

/** Formas de cargar un módulo concreto: `import()`, `require()`, `import x = require()` y `import('…')` de tipos. */
function selectoresDeModulo(ruta, message) {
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

const NOMBRES_DE_OPCIONES = alternativa(OPCIONES_DE_LLAMADA);
const NOMBRES_DE_GANCHOS = alternativa([...GANCHOS, 'hooks']);
const NOMBRES_DE_BUILTINS = '/^(Object|Array)$/';
// El objeto puede venir con un cast de TypeScript: `(Object as any).prototype = …`.
const OBJETO_BUILTIN = `:matches([object.name=${NOMBRES_DE_BUILTINS}], [object.expression.name=${NOMBRES_DE_BUILTINS}])`;

/**
 * Destino de una escritura: la ruta `a.options…` completa o cualquier tramo suyo que sea `.options`.
 * `<escritura> MemberExpression[...]` casa tanto la ruta misma como sus objetos intermedios.
 */
function escrituraEn(tramo, { directoExtra = '' } = {}) {
  return [
    `AssignmentExpression > MemberExpression.left${tramo}${directoExtra}`,
    `AssignmentExpression > .left MemberExpression${tramo}`,
    `UpdateExpression > MemberExpression.argument${tramo}`,
    `UpdateExpression > .argument MemberExpression${tramo}`,
    `UnaryExpression[operator='delete'] > MemberExpression.argument${tramo}`,
    `UnaryExpression[operator='delete'] > .argument MemberExpression${tramo}`,
    // `for (sequelize.options.x of …)` y `[sequelize.options.x] = …` quedan dentro de un patrón de asignación.
    `ForInStatement > MemberExpression.left${tramo}`,
    `ForOfStatement > MemberExpression.left${tramo}`,
    `:matches(ArrayPattern, ObjectPattern, RestElement) MemberExpression${tramo}`,
  ];
}

/** Escrituras hechas con una función: `Object.assign(a.options, …)` y `Reflect.set(a.options, …)`. */
function escrituraPorFuncion(tramo) {
  return [
    `CallExpression[callee.object.name='Object'][callee.property.name='assign'] > MemberExpression.arguments:first-child${tramo}`,
    `CallExpression[callee.object.name='Object'][callee.property.name='assign'] > .arguments:first-child MemberExpression${tramo}`,
    `CallExpression[callee.object.name='Reflect'][callee.property.name=/^(set|deleteProperty)$/] > MemberExpression.arguments:first-child${tramo}`,
    `CallExpression[callee.object.name='Reflect'][callee.property.name=/^(set|deleteProperty)$/] > .arguments:first-child MemberExpression${tramo}`,
  ];
}

const TRAMO_OPTIONS =
  ":matches([computed=false][property.name='options'], [computed=true][property.value='options'])";
const TRAMO_PROTOTIPO_BUILTIN = `${OBJETO_BUILTIN}:matches([computed=false][property.name='prototype'], [computed=true][property.value='prototype'])`;

const MENSAJE_OPTIONS = mensaje(
  'Escribir en options de una instancia de Sequelize (dialectOptions, minifyAliases, query…) cambia cómo se arman o se envían las consultas.',
);
const MENSAJE_PROTOTIPO_GLOBAL = mensaje(
  'Asignar a Object.prototype o Array.prototype cambia el comportamiento de todos los objetos, incluidos los de la guarda.',
);
const MENSAJE_CLAVE_DE_GANCHOS = mensaje(
  'Los ganchos de Sequelize (hooks) pueden reescribir o ejecutar consultas fuera del control de la guarda.',
);
const MENSAJE_CLAVE_DE_OPCIONES = MENSAJE_OPCIONES;
const MENSAJE_CLAVE_DE_PROTOTIPO = MENSAJE_PROTOTIPOS;
const MENSAJE_ALMACEN = MENSAJE_ASYNC_HOOKS;
const MENSAJE_NOMBRE_EN_TEXTO = mensaje(
  'Leer, escribir o describir por nombre (en un texto) una propiedad de acceso crudo es lo mismo que nombrarla: connection, connectionManager, ganchos (afterCommit…), options, finished, prototipos y las opciones de llamada están prohibidos.',
);
const MENSAJE_ASSIGN_DE_TRANSACCION = mensaje(
  'Object.assign con options, finished o connection reescribe el estado de una transacción de Sequelize (un getter en options corre dentro del cierre de la transacción; finished = undefined la reabre).',
);

/**
 * Nombres de propiedad que no pueden ir como texto en una función que lee o escribe por nombre (`Reflect.get(x, 'connection')`,
 * `Object.getOwnPropertyDescriptor(s, 'connectionManager')`, `Reflect.set(tx, 'options', o)`). El texto armado por concatenación o
 * plantilla con partes ya llega calculado (parser de `herramientas/`); una plantilla sin partes se mira aparte. Un nombre que viene
 * de una variable no se puede calcular y queda fuera del alcance de una regla estática.
 */
const NOMBRES_EN_TEXTO = alternativa([
  ...new Set([
    ...PROPIEDADES_ACCESO_CRUDO.map(({ property }) => property),
    ...PROPIEDADES_DE_TRANSACCION,
  ]),
]);
const FUNCIONES_POR_NOMBRE =
  '/^(get|set|has|hasOwn|deleteProperty|getOwnPropertyDescriptor|getOwnPropertyDescriptors)$/';
const LLAMADA_POR_NOMBRE = `CallExpression[callee.object.name=/^(Reflect|Object)$/]:matches([callee.property.name=${FUNCIONES_POR_NOMBRE}], [callee.property.value=${FUNCIONES_POR_NOMBRE}])`;
const LLAMADA_A_ASSIGN =
  "CallExpression[callee.object.name='Object']:matches([callee.property.name='assign'], [callee.property.value='assign'])";
const CLAVES_DE_TRANSACCION = alternativa(PROPIEDADES_DE_TRANSACCION);

const SELECTORES_ACCESO_CRUDO = [
  // `AsyncLocalStorage`: el nombre (importado de donde sea) y la carga dinámica de `async_hooks`.
  { selector: "Identifier[name='AsyncLocalStorage']", message: MENSAJE_ALMACEN },
  { selector: "Literal[value='AsyncLocalStorage']", message: MENSAJE_ALMACEN },
  ...selectoresDeModulo(RUTA_ASYNC_HOOKS, MENSAJE_ASYNC_HOOKS),
  // `pg` y las rutas internas de Sequelize cargadas con `import()` o `require()`.
  ...selectoresDeModulo(RUTA_PG, MENSAJE_PG),
  ...selectoresDeModulo(RUTA_SEQUELIZE_LIB, MENSAJE_SEQUELIZE_LIB),
  ...selectoresDeModulo(RUTA_MODULE, MENSAJE_MODULE),
  // Ganchos como claves de un objeto: `{ hooks: { … } }` en `init`/`define` y `{ beforeCreate() {} }`.
  {
    selector: `ObjectExpression > Property[key.name=/^${NOMBRES_DE_GANCHOS}$/]`,
    message: MENSAJE_CLAVE_DE_GANCHOS,
  },
  {
    selector: `ObjectExpression > Property[key.value=/^${NOMBRES_DE_GANCHOS}$/]`,
    message: MENSAJE_CLAVE_DE_GANCHOS,
  },
  // Opciones de llamada: `{ logging: … }`, `{ 'searchPath': … }` y `{ ['minifyAliases']: … }`.
  {
    selector: `ObjectExpression > Property[key.name=/^${NOMBRES_DE_OPCIONES}$/]`,
    message: MENSAJE_CLAVE_DE_OPCIONES,
  },
  {
    selector: `ObjectExpression > Property[key.value=/^${NOMBRES_DE_OPCIONES}$/]`,
    message: MENSAJE_CLAVE_DE_OPCIONES,
  },
  // `{ __proto__: x }` cambia el prototipo del objeto; `{ defineProperty }` no es un riesgo por sí solo.
  {
    selector: `ObjectExpression > Property[key.name='__proto__']`,
    message: MENSAJE_CLAVE_DE_PROTOTIPO,
  },
  {
    selector: `ObjectExpression > Property[key.value='__proto__']`,
    message: MENSAJE_CLAVE_DE_PROTOTIPO,
  },
  // Escritura en `x.options…`.
  // `this.options = …` (un servicio que guarda sus propias opciones) no es la instancia de Sequelize: se permite;
  // `this.sequelize.options = …` y `this.options.x = …` sí fallan.
  ...escrituraEn(TRAMO_OPTIONS, { directoExtra: ":not([object.type='ThisExpression'])" }).map(
    (selector) => ({ selector, message: MENSAJE_OPTIONS }),
  ),
  ...escrituraPorFuncion(TRAMO_OPTIONS).map((selector) => ({ selector, message: MENSAJE_OPTIONS })),
  // Propiedades de acceso crudo nombradas con un texto: `Reflect.get(x, 'connection')`, `Reflect.set(tx, 'options', o)`,
  // `Object.getOwnPropertyDescriptor(s, 'connectionManager')`, con comillas, concatenación o plantilla (el parser ya la calculó).
  {
    selector: `${LLAMADA_POR_NOMBRE} > Literal.arguments[value=/^${NOMBRES_EN_TEXTO}$/]`,
    message: MENSAJE_NOMBRE_EN_TEXTO,
  },
  {
    selector: `${LLAMADA_POR_NOMBRE} > TSAsExpression.arguments > Literal[value=/^${NOMBRES_EN_TEXTO}$/]`,
    message: MENSAJE_NOMBRE_EN_TEXTO,
  },
  {
    selector: `${LLAMADA_POR_NOMBRE} > TemplateLiteral.arguments > TemplateElement[value.cooked=/^${NOMBRES_EN_TEXTO}$/]`,
    message: MENSAJE_NOMBRE_EN_TEXTO,
  },
  // `Object.assign(tx, { options: … })`, también con `finished` y `connection`, con comillas o con la clave calculada.
  {
    selector: `${LLAMADA_A_ASSIGN} > ObjectExpression.arguments > Property[computed=false][key.name=/^${CLAVES_DE_TRANSACCION}$/]`,
    message: MENSAJE_ASSIGN_DE_TRANSACCION,
  },
  {
    selector: `${LLAMADA_A_ASSIGN} > ObjectExpression.arguments > Property[key.value=/^${CLAVES_DE_TRANSACCION}$/]`,
    message: MENSAJE_ASSIGN_DE_TRANSACCION,
  },
  // Escritura en `Object.prototype…` y `Array.prototype…`.
  ...escrituraEn(TRAMO_PROTOTIPO_BUILTIN).map((selector) => ({
    selector,
    message: MENSAJE_PROTOTIPO_GLOBAL,
  })),
  ...escrituraPorFuncion(TRAMO_PROTOTIPO_BUILTIN).map((selector) => ({
    selector,
    message: MENSAJE_PROTOTIPO_GLOBAL,
  })),
];

// --- no-restricted-imports ------------------------------------------------------------------------------

const PATRONES_DE_IMPORTACION = {
  async_hooks: { regex: '^(node:)?async_hooks$', message: MENSAJE_ASYNC_HOOKS },
  sequelize_lib: { regex: '^sequelize/lib(/.*)?$', message: MENSAJE_SEQUELIZE_LIB },
  // Todo lo que empieza en `pg` salvo el nombre exacto `pg` (ese va en `paths`, para poder exceptuarlo solo a él).
  pgOtros: {
    regex: '^(pg/.*|pg-(pool|native|protocol|types|cursor|query-stream|connection-string)(/.*)?)$',
    message: MENSAJE_PG,
  },
  module: { regex: '^(node:)?module$', message: MENSAJE_MODULE },
};

/** Las importaciones prohibidas fuera de `src/nucleo/`. `conPg: false` permite solo `import … from 'pg'` (excepciones expresas). */
function importacionesProhibidas({ conPg = true } = {}) {
  const { async_hooks, sequelize_lib, pgOtros, module } = PATRONES_DE_IMPORTACION;
  return {
    paths: [
      { name: 'async_hooks', message: MENSAJE_ASYNC_HOOKS },
      { name: 'node:async_hooks', message: MENSAJE_ASYNC_HOOKS },
      ...(conPg ? [{ name: 'pg', message: MENSAJE_PG }] : []),
    ],
    patterns: [async_hooks, sequelize_lib, pgOtros, module],
  };
}

module.exports = {
  PROPIEDADES_ACCESO_CRUDO,
  SELECTORES_ACCESO_CRUDO,
  importacionesProhibidas,
};
