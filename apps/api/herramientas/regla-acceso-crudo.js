// Regla estática contra el acceso crudo a Sequelize y a PostgreSQL (historia 001, aislamiento entre empresas).
//
// Modelo de amenaza (decidido por el usuario): la guarda de consultas del núcleo (`src/nucleo/base-de-datos/`) protege en
// ejecución contra los ERRORES de los módulos y contra las opciones ordinarias de Sequelize. Esta regla prohíbe el acceso crudo y
// los patrones NOMBRADOS de manipulación: todo lo que podría ocultarle una consulta a la guarda o reemplazar lo que comparte toda la
// aplicación (la conexión física, los ganchos, el almacén de la operación, el prototipo de los objetos básicos y de las clases de
// Sequelize, las opciones de la instancia, las opciones de llamada que cambian el SQL o la conexión, las propiedades de los objetos
// compartidos, nuevas instancias de Sequelize, su configuración y su cierre, la interfaz de consultas y los escapes Unicode `U&"…"`
// del SQL) queda prohibido en todo `src/` salvo `src/nucleo/`.
//
// Objetos compartidos (ronda 5): ESLint sin tipos no sabe qué es una variable, pero la declaración de un objeto inyectado lo dice en
// la sintaxis. `herramientas/marcar-compartidos.js` recorre cada archivo una vez (lo llama el parser de `eslint.config.js`) y marca
// en el árbol (`marcaCompartido`, `marcaConexion`, `marcaClase`) los objetos compartidos por TIPO o DECORADOR, sea cual sea el nombre
// (`bd: Sequelize`, `@Inject(CONEXION_API) db: any`, `ctx: ContextoEmpresa`, un parámetro de función tipado `Sequelize`), los accesos
// `this.conexion`, `this.contexto`… por NOMBRE y los alias de la clase `Sequelize` (`import S from 'sequelize'`, `const C = sq.Sequelize`,
// `const { Sequelize: C } = sq`). Un identificador local suelto sin ese tipo (`operacion`, `contexto`, `conexion` de una variable
// cualquiera, `error.config`) NO se marca: así `for (const operacion of operaciones) { operacion.monto = … }` no da error y
// `this.operacion.x = 1` sí. Los selectores de abajo leen esas marcas.
//
// Riesgo residual: un módulo que manipula A PROPÓSITO objetos compartidos de una forma que esta regla no ve (un objeto compartido
// pasado por una función auxiliar sin tipo que lo escribe, un tipo con alias propio, un nombre armado con datos de ejecución, varias
// asignaciones encadenadas para esconder la clase) no lo detiene ni la guarda ni el lint: lo cubre la revisión de código. La regla
// busca los patrones que un error o una opción ordinaria producirían, no detiene a un módulo hostil decidido.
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
  // `setPrototypeOf` no está aquí: se prohíbe con un selector que deja pasar `Object.setPrototypeOf(this, MiError.prototype)` en el
  // constructor de una clase de error propia (ver `SELECTORES_DE_SETPROTOTYPEOF`).
  // Leer el prototipo de una instancia (`Object.getPrototypeOf(x).query`) da el método original, sin la guarda.
  'getPrototypeOf',
  '__proto__',
  '__defineGetter__',
  '__defineSetter__',
];

/**
 * Nombres con que los módulos reciben los objetos que comparte toda la aplicación (`@Inject(CONEXION_API) conexion`,
 * `ContextoEmpresa` como `contexto`, `OperacionPlataforma` como `operacion`, la instancia como `sequelize` y el pool separado como
 * `aparte`; la lista sale de los constructores de `src/modulos`). Reemplazar, borrar o escribir cualquiera de sus propiedades
 * cambia el comportamiento de todas las peticiones.
 */
const NOMBRES_COMPARTIDOS = [
  'conexion',
  'contexto',
  'operacion',
  'sequelize',
  'aparte',
  'conexionApi',
  'conexionAparte',
  'conexionPlataforma',
];

/** De los anteriores, los que son una conexión (`.close()` la cierra para toda la aplicación). `contexto` no: en `src/crear-worker.ts` es el contexto de Nest. */
const NOMBRES_DE_CONEXION = [
  'conexion',
  'sequelize',
  'aparte',
  'conexionApi',
  'conexionAparte',
  'conexionPlataforma',
];

/** Tipos (clases de la aplicación y de Sequelize) cuyo valor es un objeto compartido: la conexión, el contexto y la operación de plataforma. */
const TIPOS_DE_CONEXION = ['Sequelize', 'ConexionPlataforma'];
const TIPOS_COMPARTIDOS = [...TIPOS_DE_CONEXION, 'ContextoEmpresa', 'OperacionPlataforma'];

/** Clases de Sequelize y del núcleo cuyo `.prototype` da los métodos originales, sin la guarda (se prohíbe leerlo: ronda 4, F3). */
const CLASES_CON_PROTOTIPO_PROHIBIDO = [
  'Sequelize',
  'Model',
  'Transaction',
  'QueryInterface',
  'ConnectionManager',
  'ContextoEmpresa',
  'OperacionPlataforma',
  'ConexionPlataforma',
];

/** Tipos básicos de JavaScript: se pueden leer (`Array.prototype.slice.call`) pero no escribir (`WeakMap.prototype.get = …`). */
const TIPOS_BASICOS = [
  'Object',
  'Array',
  'Function',
  'String',
  'Number',
  'Boolean',
  'Symbol',
  'BigInt',
  'Date',
  'RegExp',
  'Promise',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Error',
  'TypeError',
  'RangeError',
  'Buffer',
  'Uint8Array',
  'ArrayBuffer',
  'WeakRef',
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

const MENSAJE_QUERY_INTERFACE = mensaje(
  'La interfaz de consultas de Sequelize (getQueryInterface, queryInterface) arma sentencias de definición de datos y usa su propia ruta de consulta.',
);

const PROPIEDADES_ACCESO_CRUDO = [
  { property: 'connectionManager', message: MENSAJE_CONNECTION_MANAGER },
  { property: 'connection', message: MENSAJE_CONNECTION },
  ...GANCHOS.map((property) => ({ property, message: MENSAJE_GANCHOS })),
  { property: 'hooks', message: MENSAJE_GANCHOS },
  ...PROTOTIPOS.map((property) => ({ property, message: MENSAJE_PROTOTIPOS })),
  ...OPCIONES_DE_LLAMADA.map((property) => ({ property, message: MENSAJE_OPCIONES })),
  { property: 'getBuiltinModule', message: MENSAJE_MODULOS_INTERNOS },
  { property: 'getQueryInterface', message: MENSAJE_QUERY_INTERFACE },
  { property: 'queryInterface', message: MENSAJE_QUERY_INTERFACE },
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
const NOMBRES_DE_BUILTINS = `/^${alternativa(TIPOS_BASICOS)}$/`;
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
  'Asignar, borrar o reemplazar propiedades del .prototype de un tipo básico (Object, Array, Function, Promise, Map, Set, WeakMap, WeakSet, String, Date, RegExp…) ' +
    'cambia el comportamiento de todos los objetos y registros de la aplicación, incluidos los de la guarda; leerlo (Array.prototype.slice.call) sí se permite.',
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

// --- Objetos compartidos de la aplicación (ronda 4: F1 y F2; ronda 5: por tipo y decorador) -----------------------------

const ER_CLASES_CON_PROTOTIPO_PROHIBIDO = `/^${alternativa(CLASES_CON_PROTOTIPO_PROHIBIDO)}$/`;

// Las marcas las escribe `marcar-compartidos.js` (ver la cabecera de este archivo): un objeto compartido por NOMBRE (`this.conexion`,
// `x.sequelize`), por TIPO o DECORADOR (`bd: Sequelize`, `@Inject(CONEXION_API) db`), nunca un identificador suelto.
/** Un objeto compartido: `this.conexion`, `this.bd` (campo inyectado), `db` (parámetro de tipo `Sequelize`), `this['contexto']`… */
const COMPARTIDO = '[marcaCompartido]';
/** De ellos, una conexión (tiene `.close()` y `.config`). */
const CONEXION = '[marcaConexion]';
// `[marcaClase]`: un alias de la clase `Sequelize` (`import S from 'sequelize'`, `const C = sq.Sequelize`, `const { Sequelize: C } = sq`).

/** Un tramo del camino `a.b.c` (o de uno con `as`, `!` o `?.` en medio): el nodo es el objeto de un acceso o la expresión de un envoltorio. */
const TRAMO_DE_RUTA = ':matches(.object, .expression)';
/** Cuántos tramos intermedios se siguen entre el destino y el objeto compartido (`this.conexion.a.b.c.d.e.f.g = x` llega a 8). */
const TRAMOS_INTERMEDIOS = 8;

/**
 * Selectores del objeto compartido que está en el camino de un destino de escritura: el destino `T` (cualquiera de `raices`, que
 * casa el nodo destino) es una propiedad, a cualquier profundidad hasta `TRAMOS_INTERMEDIOS`, de un objeto compartido. Se sigue solo
 * el camino de objetos (`.object`, `.expression`), no los índices calculados ni los argumentos de llamadas:
 * `this.cache[this.contexto.empresaActual()] = 1` no cuenta. `this.contexto = contexto` (el propio campo, que un constructor
 * asigna) tampoco: el objeto compartido tiene que estar por debajo del destino. Una sola alternativa `:matches` reúne todas las
 * raíces para que cada profundidad sea un único selector (la regla corre sobre todo `src/`).
 */
function propiedadDeCompartido(raices) {
  const destino = `:matches(${raices.join(', ')})`;
  return Array.from({ length: TRAMOS_INTERMEDIOS + 1 }, (_, k) => {
    const intermedios = ` > ${TRAMO_DE_RUTA}`.repeat(k);
    return `${destino}${intermedios} > ${COMPARTIDO}${TRAMO_DE_RUTA}`;
  });
}

/** Destinos de escritura: asignación (también compuesta), `++`/`--`, `delete`, `for … in/of`, y desestructuración. */
const DESTINOS_DE_ESCRITURA = [
  'AssignmentExpression > .left',
  'UpdateExpression > .argument',
  "UnaryExpression[operator='delete'] > .argument",
  'ForInStatement > .left',
  'ForOfStatement > .left',
  // `[this.contexto.x] = […]`, `({ x: this.contexto.x } = o)`, `[...this.contexto.xs] = […]`.
  ':matches(ArrayPattern, ObjectPattern, RestElement) MemberExpression',
];

/** Escrituras con una función: el primer argumento es el objeto que se cambia, y él mismo (o algo de su camino) es el compartido. */
const FUNCIONES_DE_ESCRITURA = [
  "CallExpression[callee.object.name='Object'][callee.property.name='assign']",
  "CallExpression[callee.object.name='Reflect'][callee.property.name=/^(set|deleteProperty|defineProperty|setPrototypeOf)$/]",
];
const PRIMER_ARGUMENTO = FUNCIONES_DE_ESCRITURA.map(
  (llamada) => `${llamada} > .arguments:first-child`,
);

const ESCRITURAS_EN_COMPARTIDOS = [
  ...propiedadDeCompartido([...DESTINOS_DE_ESCRITURA, ...PRIMER_ARGUMENTO]),
  // `Object.assign(this.conexion, …)`: el propio primer argumento es el objeto compartido.
  `:matches(${FUNCIONES_DE_ESCRITURA.join(', ')}) > ${COMPARTIDO}.arguments:first-child`,
];

const MENSAJE_COMPARTIDOS = mensaje(
  'Asignar, borrar o desestructurar como destino una propiedad de la conexión, del contexto de empresa o de la operación de plataforma ' +
    '(this.conexion, this.contexto, this.operacion, sequelize…), o pasarlos a Object.assign o Reflect.set, reemplaza lo que comparte toda la aplicación y puede desactivar la guarda.',
);

// --- Prototipos, instancias propias y cierre (ronda 4: F3 y F4) ---------------------------------------------

const MENSAJE_PROTOTIPO_DE_CLASE = mensaje(
  'El .prototype de una clase de Sequelize o del núcleo (Sequelize, Model, Transaction, QueryInterface, ContextoEmpresa…), de un alias de Sequelize o de ' +
    'una instancia (x.constructor.prototype) da los métodos originales, sin la guarda; el de un tipo básico de JavaScript (Object, Array…) solo se lee.',
);
const MENSAJE_NUEVA_INSTANCIA = mensaje(
  'new Sequelize (también con otro nombre: un alias de la clase, un import por defecto, x.constructor) abre una conexión propia con otras credenciales y sin guarda; las consultas van por la conexión inyectada y ContextoEmpresa.',
);
const MENSAJE_CONFIG = mensaje(
  'La configuración de una instancia de Sequelize (.config) trae el usuario, la contraseña y la base de la conexión.',
);
const MENSAJE_CIERRE_DE_CONEXION = mensaje(
  'Cerrar una conexión (close, también desestructurado o con bind/call) la cierra para toda la aplicación; solo el núcleo abre y cierra las conexiones (la aplicación de Nest se cierra con app.close()).',
);
const MENSAJE_ALIAS_DE_SEQUELIZE = mensaje(
  'Importar Sequelize con otro nombre esconde sus usos (new, .prototype) a la regla; impórtalo como Sequelize.',
);
const MENSAJE_SET_PROTOTYPE_OF = mensaje(
  'setPrototypeOf cambia el prototipo de un objeto y puede reemplazar los métodos de uno compartido; solo se admite Object.setPrototypeOf(this, MiClase.prototype) ' +
    '(o new.target.prototype) en el constructor de una clase propia, como en un error con nombre.',
);
const MENSAJE_ESCAPE_UNICODE = mensaje(
  'U&"…" o U&\'…\' escribe un nombre de SQL con escapes Unicode (U&"fijar\\005Fcontexto_empresa"), con el que la guarda no ve el nombre prohibido.',
);

/** Formas de envolver una expresión sin cambiar su valor: `(x as T)`, `x!`, `<T>x`, `x satisfies T`. */
const ENVOLTORIOS_DE_TS =
  ':matches(TSAsExpression, TSNonNullExpression, TSTypeAssertion, TSSatisfiesExpression)';
const NOMBRES_DE_CONEXION_PROHIBIDOS = '/^(config|close)$/';

/** `new X(…)` con `X` una expresión `…constructor`: `new x.constructor(…)`, `new (this.conexion.constructor as any)(…)`. */
const NEW_DE_CONSTRUCTOR = ['name', 'value'].flatMap((campo) => {
  const calculado = campo === 'value';
  return [
    `NewExpression > MemberExpression.callee[computed=${calculado}][property.${campo}='constructor']`,
    `NewExpression > ${ENVOLTORIOS_DE_TS}.callee > MemberExpression.expression[computed=${calculado}][property.${campo}='constructor']`,
  ];
});

/** Lectura de `config` o `close` de una conexión con `Reflect.get`/`Object.getOwnPropertyDescriptor`. */
const LECTURA_POR_FUNCION =
  'CallExpression[callee.object.name=/^(Reflect|Object)$/][callee.property.name=/^(get|getOwnPropertyDescriptor)$/]';

/**
 * El único `setPrototypeOf` que se deja pasar: `Object.setPrototypeOf(this, MiClase.prototype)` o `…(this, new.target.prototype)`, el
 * patrón de una clase de error propia (`class ErrorPse extends Error`, necesario al compilar a ES5).
 */
const SET_PROTOTYPE_OF_PERMITIDO =
  "CallExpression[arguments.length=2][arguments.0.type='ThisExpression'][arguments.1.type='MemberExpression'][arguments.1.computed=false][arguments.1.property.name='prototype'][arguments.1.object.type=/^(Identifier|MetaProperty)$/]";

const SELECTORES_DE_SETPROTOTYPEOF = [
  ...['name', 'value'].map((campo) => ({
    selector: `MemberExpression[computed=${campo === 'value'}][property.${campo}='setPrototypeOf']:not(${SET_PROTOTYPE_OF_PERMITIDO} > MemberExpression.callee)`,
    message: MENSAJE_SET_PROTOTYPE_OF,
  })),
  // `const { setPrototypeOf } = Object`.
  {
    selector: "ObjectPattern > Property[key.name='setPrototypeOf']",
    message: MENSAJE_SET_PROTOTYPE_OF,
  },
  {
    selector: "ObjectPattern > Property[key.value='setPrototypeOf']",
    message: MENSAJE_SET_PROTOTYPE_OF,
  },
];

const SELECTORES_DE_PROTOTIPOS_E_INSTANCIAS = [
  // `.prototype` de las clases de Sequelize y del núcleo, de un alias de la clase, de un objeto compartido o de `x.constructor`:
  // `Sequelize.prototype`, `Sequelize['prototype']`, `x.constructor.prototype`, `Clase.prototype`. El de una clase propia
  // (`MiError.prototype`) o el de un parámetro cualquiera (`clase.prototype`) se lee y se pasa sin problema.
  ...['name', 'value'].flatMap((campo) => {
    const calculado = campo === 'value';
    const prototipo = `MemberExpression[computed=${calculado}][property.${campo}='prototype']`;
    return [
      `${prototipo}:matches([object.name=${ER_CLASES_CON_PROTOTIPO_PROHIBIDO}], [object.expression.name=${ER_CLASES_CON_PROTOTIPO_PROHIBIDO}], [object.marcaClase], [object.marcaCompartido])`,
      `${prototipo}:matches([object.property.name='constructor'], [object.property.value='constructor'], [object.expression.property.name='constructor'])`,
    ].map((selector) => ({ selector, message: MENSAJE_PROTOTIPO_DE_CLASE }));
  }),
  // `const { prototype } = Sequelize`.
  {
    selector: ":matches(ObjectPattern > Property)[key.name='prototype']",
    message: MENSAJE_PROTOTIPO_DE_CLASE,
  },
  {
    selector: ":matches(ObjectPattern > Property)[key.value='prototype']",
    message: MENSAJE_PROTOTIPO_DE_CLASE,
  },
  ...SELECTORES_DE_SETPROTOTYPEOF,
  // `new Sequelize(…)`, también `new sq.Sequelize(…)`, `new (Sequelize as any)(…)`.
  {
    selector:
      "NewExpression:matches([callee.name='Sequelize'], [callee.expression.name='Sequelize'], [callee.property.name='Sequelize'], [callee.property.value='Sequelize'])",
    message: MENSAJE_NUEVA_INSTANCIA,
  },
  // `new Clase(…)` con `Clase` un alias de la clase (`const { Sequelize: Clase } = sq`, `const Clase = sq.Sequelize`,
  // `import SequelizeBase from 'sequelize'`), y `new x.constructor(…)`.
  { selector: `NewExpression[callee.marcaClase]`, message: MENSAJE_NUEVA_INSTANCIA },
  ...NEW_DE_CONSTRUCTOR.map((selector) => ({ selector, message: MENSAJE_NUEVA_INSTANCIA })),
  // `import { Sequelize as S }` (los usos de `S` ya no se verían).
  {
    selector: "ImportSpecifier[imported.name='Sequelize'][local.name!='Sequelize']",
    message: MENSAJE_ALIAS_DE_SEQUELIZE,
  },
  // `.config` de una conexión: `this.conexion.config`, `sequelize.config` con `sequelize: Sequelize`, `Reflect.get(this.conexion, 'config')`
  // y `const { config } = this.conexion`. El `.config` de cualquier otro objeto (`error.config?.url`) es de quien lo trae.
  ...['name', 'value'].flatMap((campo) =>
    ['config', 'close'].map((propiedad) => ({
      selector: `MemberExpression[computed=${campo === 'value'}][property.${campo}='${propiedad}'] > ${CONEXION}.object`,
      message: propiedad === 'config' ? MENSAJE_CONFIG : MENSAJE_CIERRE_DE_CONEXION,
    })),
  ),
  ...['name', 'value'].flatMap((campo) =>
    [
      `VariableDeclarator[init.marcaConexion] > ObjectPattern.id > Property[key.${campo}=${NOMBRES_DE_CONEXION_PROHIBIDOS}]`,
      `AssignmentExpression[right.marcaConexion] > ObjectPattern.left > Property[key.${campo}=${NOMBRES_DE_CONEXION_PROHIBIDOS}]`,
    ].map((selector) => ({ selector, message: MENSAJE_CIERRE_DE_CONEXION })),
  ),
  ...[
    `${LECTURA_POR_FUNCION} > ${CONEXION}.arguments:first-child ~ Literal.arguments[value=${NOMBRES_DE_CONEXION_PROHIBIDOS}]`,
    `${LECTURA_POR_FUNCION} > ${CONEXION}.arguments:first-child ~ TemplateLiteral.arguments > TemplateElement[value.cooked=${NOMBRES_DE_CONEXION_PROHIBIDOS}]`,
  ].map((selector) => ({ selector, message: MENSAJE_CIERRE_DE_CONEXION })),
  // `U&"…"` o `U&'…'` en un texto (también armado por concatenación o plantilla: el parser ya lo calculó).
  { selector: 'Literal[value=/u&[\\x22\\x27]/i]', message: MENSAJE_ESCAPE_UNICODE },
  { selector: 'TemplateElement[value.cooked=/u&[\\x22\\x27]/i]', message: MENSAJE_ESCAPE_UNICODE },
];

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
  // Ronda 4: escrituras en las propiedades de los objetos compartidos (`this.conexion.query = f`, `Reflect.set(this.contexto, …)`).
  ...ESCRITURAS_EN_COMPARTIDOS.map((selector) => ({ selector, message: MENSAJE_COMPARTIDOS })),
  // Ronda 4: prototipos de clases, `new Sequelize`, `.config`, cierre de conexiones y escapes `U&"…"`.
  ...SELECTORES_DE_PROTOTIPOS_E_INSTANCIAS,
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
  // Datos que usa `marcar-compartidos.js`.
  NOMBRES_COMPARTIDOS,
  NOMBRES_DE_CONEXION,
  TIPOS_COMPARTIDOS,
  TIPOS_DE_CONEXION,
  PROPIEDADES_ACCESO_CRUDO,
  SELECTORES_ACCESO_CRUDO,
  importacionesProhibidas,
};
