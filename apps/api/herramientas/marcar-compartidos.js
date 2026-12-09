// Marcas de objetos compartidos para la regla de acceso crudo (historia 001, ronda 5).
//
// Motivo: los selectores de `no-restricted-syntax` solo ven la forma de un nodo, no de qué tipo es ni cómo se declaró. Las rondas 4 y 5
// pedían dos cosas que se contradicen si solo se mira el nombre: marcar `this.bd.query = f` aunque la conexión se llame `bd` (el objeto
// inyectado se reconoce por su tipo o su decorador, no por el nombre) y NO marcar `for (const operacion of operaciones) {
// operacion.monto = … }` ni `error.config?.url` (un identificador local suelto que casualmente se llama como un objeto compartido).
//
// Este paso corre una sola vez por archivo, después del parser de textos calculados, y escribe marcas en los nodos del árbol que los
// selectores de `regla-acceso-crudo.js` leen como atributos (`[marcaCompartido]`, `[marcaConexion]`, `[marcaClase]`). No cambia el
// árbol de ninguna otra forma ni lo que ve ninguna otra regla.
//
// Qué se marca:
//   · `marcaCompartido`: una expresión que es el objeto compartido de la aplicación (la conexión, `ContextoEmpresa`,
//     `OperacionPlataforma`, `ConexionPlataforma`):
//       - un acceso `x.conexion`, `this.contexto`, `this['operacion']`… por NOMBRE (`NOMBRES_COMPARTIDOS`), sea cual sea el objeto;
//       - un acceso `this.<campo>` a un campo de la clase declarado con el TIPO de un objeto compartido (`bd: Sequelize`,
//         `ctx: ContextoEmpresa`…) o con un DECORADOR `@Inject(CONEXION_API | CONEXION_APARTE | CONEXION_PLATAFORMA |
//         ContextoEmpresa | …)`, ya sea parámetro del constructor con `private`/`protected`/`public`/`readonly` o propiedad de la clase;
//       - cada uso de un parámetro de función o de una variable con ese tipo o ese decorador (`function f(db: Sequelize)`,
//         `const s = app.get<Sequelize>(…)`, `const s = x as Sequelize`), también en un parámetro del constructor sin `private`;
//       - un `x as Sequelize`, `x!` o `<Sequelize>x` sobre algo ya marcado.
//     Un identificador suelto (`operacion`, `contexto`, `conexion`) sin ese tipo ni decorador NO se marca: no se sabe qué es.
//   · `marcaConexion`: lo anterior, cuando además es una conexión (`Sequelize`, `ConexionPlataforma`, `CONEXION_*` o un nombre de
//     `NOMBRES_DE_CONEXION`): `.close` y `.config` de ellas están prohibidos; los de `ContextoEmpresa` no (en `src/crear-worker.ts`
//     `contexto` es el contexto de aplicación de Nest, que sí se cierra).
//   · `marcaClase`: un alias de la CLASE `Sequelize` (`import SequelizeBase from 'sequelize'`, `const Clase = sq.Sequelize`,
//     `const { Sequelize: Clase } = sq`, `Clase = sq.Sequelize`), con el que se escribiría `new Clase(…)` o `Clase.prototype`.
//
// Alcance: es una aproximación sin tipos (typescript-eslint sin proyecto no resuelve tipos). Un objeto que llega por una función
// auxiliar sin tipo o con un tipo propio, una clase de otro nombre, un alias por varias asignaciones encadenadas o un tipo con alias
// (`type Bd = Sequelize`) quedan como riesgo residual, cubierto por la revisión de código (decisión del usuario).

const {
  NOMBRES_COMPARTIDOS,
  NOMBRES_DE_CONEXION,
  TIPOS_COMPARTIDOS,
  TIPOS_DE_CONEXION,
} = require('./regla-acceso-crudo');

const SI = 'si';

const ER_DECORADOR_DE_CONEXION = /^CONEXION_[A-Z_]+$/;

const ENVOLTORIOS = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
]);

/** Fusiona dos clases de marca: `'conexion'` gana sobre `'otro'`; `undefined` no cambia nada. */
function fusionar(a, b) {
  if (a === 'conexion' || b === 'conexion') return 'conexion';
  return a ?? b;
}

/** Nombre del miembro de `a.b`, `a['b']` o ``a[`b`]``, o `undefined` si no es un texto fijo. */
function nombreDeMiembro(miembro) {
  const propiedad = miembro.property;
  if (!miembro.computed) return propiedad.type === 'Identifier' ? propiedad.name : undefined;
  if (propiedad.type === 'Literal')
    return typeof propiedad.value === 'string' ? propiedad.value : undefined;
  if (propiedad.type === 'TemplateLiteral' && propiedad.expressions.length === 0) {
    return propiedad.quasis[0].value.cooked ?? undefined;
  }
  return undefined;
}

/** Clase de marca del tipo de una anotación (`: Sequelize`, `: Sequelize | undefined`, `as Sequelize`, `<Sequelize>`), o `undefined`. */
function marcaDeTipo(tipo) {
  if (!tipo) return undefined;
  switch (tipo.type) {
    case 'TSTypeAnnotation':
      return marcaDeTipo(tipo.typeAnnotation);
    case 'TSTypeReference': {
      const nombre = tipo.typeName;
      const simple = nombre.type === 'Identifier' ? nombre.name : (nombre.right?.name ?? undefined);
      if (simple === undefined) return undefined;
      if (TIPOS_DE_CONEXION.includes(simple)) return 'conexion';
      return TIPOS_COMPARTIDOS.includes(simple) ? 'otro' : undefined;
    }
    case 'TSUnionType':
    case 'TSIntersectionType':
      return tipo.types.map(marcaDeTipo).reduce(fusionar, undefined);
    case 'TSParenthesizedType':
      return marcaDeTipo(tipo.typeAnnotation);
    default:
      return undefined;
  }
}

/** Clase de marca de los decoradores de un parámetro o propiedad: `@Inject(CONEXION_API)`, `@Inject(ContextoEmpresa)`… */
function marcaDeDecoradores(decoradores) {
  let marca;
  for (const decorador of decoradores ?? []) {
    const llamada = decorador.expression;
    if (llamada?.type !== 'CallExpression' || llamada.callee?.name !== 'Inject') continue;
    const ficha = llamada.arguments[0];
    if (ficha?.type !== 'Identifier') continue;
    if (ER_DECORADOR_DE_CONEXION.test(ficha.name) || TIPOS_DE_CONEXION.includes(ficha.name)) {
      marca = fusionar(marca, 'conexion');
    } else if (TIPOS_COMPARTIDOS.includes(ficha.name)) {
      marca = fusionar(marca, 'otro');
    }
  }
  return marca;
}

/** El identificador de un parámetro (`bd`, `bd = x`, `private bd`), con las capas que lo envuelven: sus anotaciones y decoradores. */
function marcaDeParametro(parametro) {
  let marca;
  let actual = parametro;
  if (actual.type === 'TSParameterProperty') {
    marca = fusionar(marca, marcaDeDecoradores(actual.decorators));
    actual = actual.parameter;
  }
  if (actual.type === 'AssignmentPattern') {
    marca = fusionar(marca, marcaDeDecoradores(actual.decorators));
    actual = actual.left;
  }
  if (actual.type === 'Identifier') {
    marca = fusionar(marca, marcaDeTipo(actual.typeAnnotation));
    marca = fusionar(marca, marcaDeDecoradores(actual.decorators));
  }
  return marca;
}

function nombreDeParametro(parametro) {
  let actual = parametro;
  if (actual.type === 'TSParameterProperty') actual = actual.parameter;
  if (actual.type === 'AssignmentPattern') actual = actual.left;
  return actual.type === 'Identifier' ? actual.name : undefined;
}

/** Quita `as T`, `x!`, `<T>x` y `satisfies T` de una expresión. */
function sinEnvoltorio(nodo) {
  let actual = nodo;
  while (actual && ENVOLTORIOS.has(actual.type)) actual = actual.expression;
  return actual;
}

/** `true` si la expresión es `x.Sequelize`, `x['Sequelize']` o un identificador `Sequelize`: la clase misma. */
function esLaClase(expresion) {
  const nodo = sinEnvoltorio(expresion);
  if (!nodo) return false;
  if (nodo.type === 'Identifier') return nodo.name === 'Sequelize';
  if (nodo.type === 'MemberExpression') return nombreDeMiembro(nodo) === 'Sequelize';
  return false;
}

/** Marca de lo que una expresión inicializa: `x as Sequelize`, `app.get<Sequelize>(…)`, `<Sequelize>x`. */
function marcaDeInicializacion(expresion) {
  let marca;
  let actual = expresion;
  while (actual && ENVOLTORIOS.has(actual.type)) {
    if (actual.type === 'TSAsExpression' || actual.type === 'TSTypeAssertion') {
      marca = fusionar(marca, marcaDeTipo(actual.typeAnnotation));
    }
    actual = actual.expression;
  }
  if (actual?.type === 'AwaitExpression') actual = sinEnvoltorio(actual.argument);
  if (actual?.type === 'CallExpression' || actual?.type === 'NewExpression') {
    const argumentos = actual.typeArguments ?? actual.typeParameters;
    for (const tipo of argumentos?.params ?? []) marca = fusionar(marca, marcaDeTipo(tipo));
  }
  return marca;
}

function marcarNodo(nodo, marca) {
  if (marca === undefined) return;
  nodo.marcaCompartido = SI;
  if (marca === 'conexion') nodo.marcaConexion = SI;
}

function marcarClase(nodo) {
  nodo.marcaClase = SI;
}

/**
 * Escribe las marcas en el árbol que devolvió el parser (modifica `resultado.ast`).
 * @param {{ ast: object, scopeManager?: object, visitorKeys?: object }} resultado
 */
function marcarCompartidos(resultado) {
  const { ast, scopeManager, visitorKeys = {} } = resultado;
  const padres = new WeakMap();

  const hijos = (nodo) => {
    const claves = visitorKeys[nodo.type] ?? [];
    const lista = [];
    for (const clave of claves) {
      const valor = nodo[clave];
      if (Array.isArray(valor)) {
        for (const elemento of valor)
          if (elemento && typeof elemento.type === 'string') lista.push(elemento);
      } else if (valor && typeof valor.type === 'string') {
        lista.push(valor);
      }
    }
    return lista;
  };

  // 1. Padres de cada nodo (el parser no los deja puestos).
  const pendientes = [ast];
  while (pendientes.length > 0) {
    const nodo = pendientes.pop();
    for (const hijo of hijos(nodo)) {
      padres.set(hijo, nodo);
      pendientes.push(hijo);
    }
  }

  // 2. Variables y parámetros con el tipo o el decorador de un objeto compartido, y alias de la clase `Sequelize`.
  for (const alcance of scopeManager?.scopes ?? []) {
    for (const variable of alcance.variables) {
      let marca;
      let esClase = false;
      for (const definicion of variable.defs) {
        const nombre = definicion.name;
        if (definicion.type === 'Parameter') {
          const parametro = envolturaDeParametro(nombre, padres);
          marca = fusionar(marca, marcaDeParametro(parametro));
        } else if (definicion.type === 'Variable') {
          marca = fusionar(marca, marcaDeTipo(nombre.typeAnnotation));
          const declarador = definicion.node;
          if (declarador?.init) {
            marca = fusionar(marca, marcaDeInicializacion(declarador.init));
            if (esLaClase(declarador.init) && declarador.id === nombre) esClase = true;
          }
          if (claveDeDesestructuracion(nombre, padres) === 'Sequelize') esClase = true;
        } else if (definicion.type === 'ImportBinding') {
          const especificador = definicion.node;
          const importacion = definicion.parent;
          const origen = importacion?.source?.value;
          if (especificador?.type === 'ImportDefaultSpecifier' && origen === 'sequelize')
            esClase = true;
          if (
            especificador?.type === 'ImportSpecifier' &&
            especificador.imported?.name === 'Sequelize'
          ) {
            esClase = true;
          }
        }
      }
      for (const referencia of variable.references) {
        // `Clase = sq.Sequelize;` y `({ Sequelize: Clase } = sq);`
        if (referencia.isWrite()) {
          if (referencia.writeExpr && esLaClase(referencia.writeExpr)) {
            const padre = padres.get(referencia.identifier);
            if (padre?.type === 'AssignmentExpression' && padre.left === referencia.identifier)
              esClase = true;
          }
          if (claveDeDesestructuracion(referencia.identifier, padres) === 'Sequelize')
            esClase = true;
          if (referencia.writeExpr)
            marca = fusionar(marca, marcaDeInicializacion(referencia.writeExpr));
        }
      }
      if (marca === undefined && !esClase) continue;
      for (const referencia of variable.references) {
        marcarNodo(referencia.identifier, marca);
        if (esClase) marcarClase(referencia.identifier);
      }
    }
  }

  // 3. Accesos por nombre y campos de clase; las marcas suben por los `as`, `!` y `satisfies`.
  const pilaDeClases = [];
  const visitar = (nodo) => {
    let esCuerpoDeClase = false;
    if (nodo.type === 'ClassBody') {
      pilaDeClases.push(camposCompartidosDe(nodo));
      esCuerpoDeClase = true;
    }
    for (const hijo of hijos(nodo)) visitar(hijo);
    if (esCuerpoDeClase) pilaDeClases.pop();

    if (nodo.type === 'MemberExpression') {
      const nombre = nombreDeMiembro(nodo);
      if (nombre !== undefined) {
        if (NOMBRES_COMPARTIDOS.includes(nombre)) {
          marcarNodo(nodo, NOMBRES_DE_CONEXION.includes(nombre) ? 'conexion' : 'otro');
        }
        if (nodo.object.type === 'ThisExpression') {
          const marca = pilaDeClases[pilaDeClases.length - 1]?.get(nombre);
          marcarNodo(nodo, marca);
        }
      }
    } else if (ENVOLTORIOS.has(nodo.type)) {
      // `x as Sequelize` es una conexión; `(this.conexion as any)` sigue siendo lo que ya era.
      const propia =
        nodo.type === 'TSAsExpression' || nodo.type === 'TSTypeAssertion'
          ? marcaDeTipo(nodo.typeAnnotation)
          : undefined;
      marcarNodo(nodo, propia);
      const interior = nodo.expression;
      if (interior?.marcaCompartido) nodo.marcaCompartido = SI;
      if (interior?.marcaConexion) nodo.marcaConexion = SI;
      if (interior?.marcaClase) nodo.marcaClase = SI;
    }
  };
  visitar(ast);
}

/** El parámetro completo (con `private`, valor por defecto y decoradores) cuyo identificador es `nombre`. */
function envolturaDeParametro(nombre, padres) {
  let actual = nombre;
  let padre = padres.get(actual);
  if (padre?.type === 'AssignmentPattern' && padre.left === actual) {
    actual = padre;
    padre = padres.get(actual);
  }
  if (padre?.type === 'TSParameterProperty') actual = padre;
  return actual;
}

/** Si `identificador` es el valor de una propiedad de un patrón (`{ Sequelize: Clase }`), el nombre de la clave. */
function claveDeDesestructuracion(identificador, padres) {
  let actual = identificador;
  let padre = padres.get(actual);
  if (padre?.type === 'AssignmentPattern' && padre.left === actual) {
    actual = padre;
    padre = padres.get(actual);
  }
  if (padre?.type !== 'Property' || padre.value !== actual) return undefined;
  if (padres.get(padre)?.type !== 'ObjectPattern') return undefined;
  const clave = padre.key;
  if (!padre.computed && clave.type === 'Identifier') return clave.name;
  if (clave.type === 'Literal' && typeof clave.value === 'string') return clave.value;
  return undefined;
}

/** Campos de la clase (`this.<campo>`) declarados con el tipo o el decorador de un objeto compartido: nombre -> clase de marca. */
function camposCompartidosDe(cuerpo) {
  const campos = new Map();
  for (const miembro of cuerpo.body) {
    if (miembro.type === 'MethodDefinition' && miembro.kind === 'constructor') {
      for (const parametro of miembro.value.params) {
        if (parametro.type !== 'TSParameterProperty') continue;
        const nombre = nombreDeParametro(parametro);
        const marca = marcaDeParametro(parametro);
        if (nombre !== undefined && marca !== undefined)
          campos.set(nombre, fusionar(campos.get(nombre), marca));
      }
    } else if (
      (miembro.type === 'PropertyDefinition' || miembro.type === 'TSAbstractPropertyDefinition') &&
      !miembro.computed &&
      miembro.key.type === 'Identifier'
    ) {
      const marca = fusionar(
        marcaDeTipo(miembro.typeAnnotation),
        marcaDeDecoradores(miembro.decorators),
      );
      if (marca !== undefined) {
        campos.set(miembro.key.name, fusionar(campos.get(miembro.key.name), marca));
      }
    }
  }
  return campos;
}

module.exports = { marcarCompartidos };
