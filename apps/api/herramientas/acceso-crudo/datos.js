// Datos de la regla de acceso crudo (historia 001, aislamiento entre empresas): qué nombres, tipos y rutas se prohíben fuera de
// `src/nucleo/`, y el mensaje de cada grupo. Las reglas del plugin (`reglas/`) solo leen estas listas; no hay selectores escritos
// como cadenas.
//
// Modelo de amenaza (decidido por el usuario): la guarda de consultas del núcleo (`src/nucleo/base-de-datos/`) protege en ejecución
// contra los ERRORES de los módulos y contra las opciones ordinarias de Sequelize. La regla prohíbe el acceso crudo y los patrones
// NOMBRADOS de manipulación: todo lo que podría ocultarle una consulta a la guarda o reemplazar lo que comparte toda la aplicación
// (la conexión física, los ganchos, el almacén de la operación, el prototipo de los objetos básicos y de las clases de Sequelize, las
// opciones de la instancia, las opciones de llamada que cambian el SQL o la conexión, las propiedades de los objetos compartidos,
// nuevas instancias de Sequelize, su configuración y su cierre, la interfaz de consultas y los escapes Unicode `U&"…"` del SQL).
//
// Riesgo residual: un módulo que manipula A PROPÓSITO objetos compartidos de una forma que la regla no ve (un objeto compartido pasado
// por una función auxiliar sin tipo que lo escribe, un tipo con alias propio, un nombre armado con datos de ejecución, varias
// asignaciones encadenadas para esconder la clase) no lo detiene ni la guarda ni el lint: lo cubre la revisión de código.

'use strict';

const PIE = 'La guarda de consultas del núcleo no puede verlo; ver spec 001.';
/** Todo mensaje del plugin termina remitiendo a la historia 001. */
const mensaje = (porQue) => `${porQue} ${PIE}`;

// --- Nombres de propiedad prohibidos (`x.nombre`, `x['nombre']`, `{ nombre } = x`) ----------------------------------------------------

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
  // `setPrototypeOf` no está aquí: lo trata la regla `prototipo-prohibido`, que deja pasar `Object.setPrototypeOf(this, MiError.prototype)`
  // en el constructor de una clase de error propia.
  // Leer el prototipo de una instancia (`Object.getPrototypeOf(x).query`) da el método original, sin la guarda.
  'getPrototypeOf',
  '__proto__',
  '__defineGetter__',
  '__defineSetter__',
];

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

/** Propiedad prohibida -> mensaje (`propiedad-prohibida`). */
const PROPIEDADES_PROHIBIDAS = new Map([
  ['connectionManager', MENSAJE_CONNECTION_MANAGER],
  ['connection', MENSAJE_CONNECTION],
  ...GANCHOS.map((nombre) => [nombre, MENSAJE_GANCHOS]),
  ['hooks', MENSAJE_GANCHOS],
  ...PROTOTIPOS.map((nombre) => [nombre, MENSAJE_PROTOTIPOS]),
  ...OPCIONES_DE_LLAMADA.map((nombre) => [nombre, MENSAJE_OPCIONES]),
  ['getBuiltinModule', MENSAJE_MODULOS_INTERNOS],
  ['getQueryInterface', MENSAJE_QUERY_INTERFACE],
  ['queryInterface', MENSAJE_QUERY_INTERFACE],
]);

// --- Claves de un objeto literal (`clave-prohibida`) ----------------------------------------------------------------------------------

/** Claves prohibidas en un objeto literal -> mensaje: ganchos (`{ hooks: { … } }`, `{ beforeCreate() {} }`), opciones de llamada y `__proto__`. */
const CLAVES_PROHIBIDAS = new Map([
  ...[...GANCHOS, 'hooks'].map((nombre) => [nombre, MENSAJE_GANCHOS]),
  ...OPCIONES_DE_LLAMADA.map((nombre) => [nombre, MENSAJE_OPCIONES]),
  ['__proto__', MENSAJE_PROTOTIPOS],
]);

// --- Nombres en un texto (`nombre-en-texto`) ----------------------------------------------------------------------------------------

const MENSAJE_NOMBRE_EN_TEXTO = mensaje(
  'Leer, escribir o describir por nombre (en un texto) una propiedad de acceso crudo es lo mismo que nombrarla: connection, connectionManager, ganchos (afterCommit…), options, finished, prototipos y las opciones de llamada están prohibidos.',
);
const MENSAJE_ASSIGN_DE_TRANSACCION = mensaje(
  'Object.assign con options, finished o connection reescribe el estado de una transacción de Sequelize (un getter en options corre dentro del cierre de la transacción; finished = undefined la reabre).',
);

/**
 * Nombres de propiedad que no pueden ir como texto en una función que lee o escribe por nombre (`Reflect.get(x, 'connection')`,
 * `Object.getOwnPropertyDescriptor(s, 'connectionManager')`, `Reflect.set(tx, 'options', o)`). Un nombre que viene de una variable no se
 * puede calcular y queda fuera del alcance de una regla estática.
 */
const NOMBRES_EN_TEXTO = new Set([...PROPIEDADES_PROHIBIDAS.keys(), ...PROPIEDADES_DE_TRANSACCION]);
/** Funciones de `Reflect` y de `Object` que leen o escriben una propiedad por su nombre. */
const FUNCIONES_POR_NOMBRE = new Set([
  'get',
  'set',
  'has',
  'hasOwn',
  'deleteProperty',
  'getOwnPropertyDescriptor',
  'getOwnPropertyDescriptors',
]);
const CLAVES_DE_TRANSACCION = new Set(PROPIEDADES_DE_TRANSACCION);

// --- Objetos compartidos de la aplicación -----------------------------------------------------------------------------------------

/**
 * Nombres con que los módulos reciben los objetos que comparte toda la aplicación (`@Inject(CONEXION_API) conexion`, `ContextoEmpresa`
 * como `contexto`, `OperacionPlataforma` como `operacion`, la instancia como `sequelize` y el pool separado como `aparte`; la lista sale
 * de los constructores de `src/modulos`). Reemplazar, borrar o escribir cualquiera de sus propiedades cambia el comportamiento de todas
 * las peticiones. Un acceso por este nombre (`x.conexion`, `this['contexto']`) es un objeto compartido; un identificador suelto con ese
 * nombre (`operacion`, `contexto`) no: se reconoce por su tipo o su decorador.
 */
const NOMBRES_COMPARTIDOS = new Set([
  'conexion',
  'contexto',
  'operacion',
  'sequelize',
  'aparte',
  'conexionApi',
  'conexionAparte',
  'conexionPlataforma',
]);

/** De los anteriores, los que son una conexión (`.close()` la cierra para toda la aplicación). `contexto` no: en `src/crear-worker.ts` es el contexto de Nest. */
const NOMBRES_DE_CONEXION = new Set([
  'conexion',
  'sequelize',
  'aparte',
  'conexionApi',
  'conexionAparte',
  'conexionPlataforma',
]);

/** Tipos (clases de la aplicación y de Sequelize) cuyo valor es un objeto compartido: la conexión, el contexto y la operación de plataforma. */
const TIPOS_DE_CONEXION = new Set(['Sequelize', 'ConexionPlataforma']);
const TIPOS_COMPARTIDOS = new Set([...TIPOS_DE_CONEXION, 'ContextoEmpresa', 'OperacionPlataforma']);
/** Fichas de `@Inject(…)` que son una conexión: `CONEXION_API`, `CONEXION_APARTE`, `CONEXION_PLATAFORMA`. */
const ER_FICHA_DE_CONEXION = /^CONEXION_[A-Z_]+$/;

/** Clases de Sequelize y del núcleo cuyo `.prototype` da los métodos originales, sin la guarda (se prohíbe leerlo). */
const CLASES_CON_PROTOTIPO_PROHIBIDO = new Set([
  'Sequelize',
  'Model',
  'Transaction',
  'QueryInterface',
  'ConnectionManager',
  'ContextoEmpresa',
  'OperacionPlataforma',
  'ConexionPlataforma',
]);

/** Tipos básicos de JavaScript: se pueden leer (`Array.prototype.slice.call`) pero no escribir (`WeakMap.prototype.get = …`). */
const TIPOS_BASICOS = new Set([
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
]);

/** Propiedades de una conexión que un módulo no debe leer ni desestructurar. */
const PROPIEDADES_DE_CONEXION_PROHIBIDAS = new Set(['config', 'close']);

const MENSAJE_OPTIONS = mensaje(
  'Escribir en options de una instancia de Sequelize (dialectOptions, minifyAliases, query…) cambia cómo se arman o se envían las consultas.',
);
const MENSAJE_PROTOTIPO_GLOBAL = mensaje(
  'Asignar, borrar o reemplazar propiedades del .prototype de un tipo básico (Object, Array, Function, Promise, Map, Set, WeakMap, WeakSet, String, Date, RegExp…) ' +
    'cambia el comportamiento de todos los objetos y registros de la aplicación, incluidos los de la guarda; leerlo (Array.prototype.slice.call) sí se permite.',
);
const MENSAJE_COMPARTIDOS = mensaje(
  'Asignar, borrar o desestructurar como destino una propiedad de la conexión, del contexto de empresa o de la operación de plataforma ' +
    '(this.conexion, this.contexto, this.operacion, sequelize…), o pasarlos a Object.assign o Reflect.set, reemplaza lo que comparte toda la aplicación y puede desactivar la guarda.',
);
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

// --- Módulos que no se cargan (`importacion-prohibida`) ----------------------------------------------------------------------------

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

/** Rutas de módulo prohibidas, en el orden en que se prueban. `pg` es el nombre exacto; las demás rutas de `pg` van en `pgOtros`. */
const RUTAS_PROHIBIDAS = [
  { id: 'async_hooks', regex: /^(node:)?async_hooks$/, message: MENSAJE_ASYNC_HOOKS },
  { id: 'pg', regex: /^pg$/, message: MENSAJE_PG },
  {
    id: 'pgOtros',
    regex:
      /^(pg\/.*|pg-(pool|native|protocol|types|cursor|query-stream|connection-string)(\/.*)?)$/,
    message: MENSAJE_PG,
  },
  { id: 'sequelize/lib', regex: /^sequelize\/lib(\/.*)?$/, message: MENSAJE_SEQUELIZE_LIB },
  { id: 'module', regex: /^(node:)?module$/, message: MENSAJE_MODULE },
];

const MENSAJE_ALMACEN = MENSAJE_ASYNC_HOOKS;

module.exports = {
  CLASES_CON_PROTOTIPO_PROHIBIDO,
  CLAVES_DE_TRANSACCION,
  CLAVES_PROHIBIDAS,
  ER_FICHA_DE_CONEXION,
  FUNCIONES_POR_NOMBRE,
  MENSAJE_ALIAS_DE_SEQUELIZE,
  MENSAJE_ALMACEN,
  MENSAJE_ASSIGN_DE_TRANSACCION,
  MENSAJE_CIERRE_DE_CONEXION,
  MENSAJE_COMPARTIDOS,
  MENSAJE_CONFIG,
  MENSAJE_ESCAPE_UNICODE,
  MENSAJE_NOMBRE_EN_TEXTO,
  MENSAJE_NUEVA_INSTANCIA,
  MENSAJE_OPTIONS,
  MENSAJE_PROTOTIPO_DE_CLASE,
  MENSAJE_PROTOTIPO_GLOBAL,
  MENSAJE_SET_PROTOTYPE_OF,
  NOMBRES_COMPARTIDOS,
  NOMBRES_DE_CONEXION,
  NOMBRES_EN_TEXTO,
  PROPIEDADES_DE_CONEXION_PROHIBIDAS,
  PROPIEDADES_PROHIBIDAS,
  RUTAS_PROHIBIDAS,
  TIPOS_BASICOS,
  TIPOS_COMPARTIDOS,
  TIPOS_DE_CONEXION,
  mensaje,
};
