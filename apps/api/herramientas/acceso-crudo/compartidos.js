// Reconocimiento de los objetos compartidos de la aplicación (la conexión, `ContextoEmpresa`, `OperacionPlataforma`,
// `ConexionPlataforma`) sin tipos y sin tocar el árbol.
//
// ESLint sin información de tipos no sabe qué es una variable, pero la declaración de un objeto inyectado lo dice en la sintaxis. Las
// reglas del plugin preguntan por una expresión concreta (`claseDeCompartido`, `esAliasDeLaClase`) y la respuesta sale de:
//   · el TIPO (`bd: Sequelize`, `ctx: ContextoEmpresa`) o el DECORADOR (`@Inject(CONEXION_API) db: any`) con que se declaró una
//     variable o un parámetro de función, leídos con `context.sourceCode.getScope` y el administrador de alcances;
//   · el tipo o el decorador de un campo de la clase (`this.bd`, con `bd` un parámetro del constructor con `private`/`readonly`/… o una
//     propiedad de la clase);
//   · el NOMBRE de un acceso (`x.conexion`, `this['contexto']`, `x.sequelize`: ver `NOMBRES_COMPARTIDOS`);
//   · un `x as Sequelize`, `<Sequelize>x`, `app.get<Sequelize>(…)`; los `as`, `!` y `satisfies` heredan lo que envuelven.
// Un identificador local suelto sin ese tipo (`operacion`, `contexto`, `conexion` de una variable cualquiera, `error.config`) NO es un
// objeto compartido: así `for (const operacion of operaciones) { operacion.monto = … }` no da error y `this.operacion.x = 1` sí.
//
// Alcance: es una aproximación sin tipos. Un objeto que llega por una función auxiliar sin tipo o con un tipo propio, una clase de otro
// nombre, un alias por varias asignaciones encadenadas o un tipo con alias (`type Bd = Sequelize`) quedan como riesgo residual, cubierto
// por la revisión de código (decisión del usuario).

'use strict';

const {
  ER_FICHA_DE_CONEXION,
  NOMBRES_COMPARTIDOS,
  NOMBRES_DE_CONEXION,
  TIPOS_COMPARTIDOS,
  TIPOS_DE_CONEXION,
} = require('./datos');
const { ENVOLTORIOS_DE_TIPO, nombreDeMiembro, sinEnvoltorios } = require('./ast');

const CONEXION = 'conexion';
const OTRO = 'otro';

/** Fusiona dos clases de marca: `'conexion'` gana sobre `'otro'`; `undefined` no cambia nada. */
function fusionar(a, b) {
  if (a === CONEXION || b === CONEXION) return CONEXION;
  return a ?? b;
}

/** Clase de marca del tipo de una anotación (`: Sequelize`, `: Sequelize | undefined`, `as Sequelize`, `<Sequelize>`), o `undefined`. */
function marcaDeTipo(tipo) {
  let marca;
  const pendientes = [tipo];
  while (pendientes.length > 0) {
    const actual = pendientes.pop();
    if (!actual) continue;
    switch (actual.type) {
      case 'TSTypeAnnotation':
        pendientes.push(actual.typeAnnotation);
        break;
      case 'TSTypeReference': {
        const nombre = actual.typeName;
        const simple = nombre.type === 'Identifier' ? nombre.name : nombre.right?.name;
        if (simple === undefined) break;
        if (TIPOS_DE_CONEXION.has(simple)) marca = fusionar(marca, CONEXION);
        else if (TIPOS_COMPARTIDOS.has(simple)) marca = fusionar(marca, OTRO);
        break;
      }
      case 'TSUnionType':
      case 'TSIntersectionType':
        pendientes.push(...actual.types);
        break;
      default:
        break;
    }
  }
  return marca;
}

/** Clase de marca de los decoradores de un parámetro o propiedad: `@Inject(CONEXION_API)`, `@Inject(ContextoEmpresa)`… */
function marcaDeDecoradores(decoradores) {
  let marca;
  for (const decorador of decoradores ?? []) {
    const llamada = decorador.expression;
    if (llamada?.type !== 'CallExpression' || llamada.callee?.name !== 'Inject') continue;
    const ficha = llamada.arguments[0];
    if (ficha?.type !== 'Identifier') continue;
    if (ER_FICHA_DE_CONEXION.test(ficha.name) || TIPOS_DE_CONEXION.has(ficha.name)) {
      marca = fusionar(marca, CONEXION);
    } else if (TIPOS_COMPARTIDOS.has(ficha.name)) {
      marca = fusionar(marca, OTRO);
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

/** El parámetro completo (con `private`, valor por defecto y decoradores) cuyo identificador es `nombre`. */
function parametroCompleto(nombre) {
  let actual = nombre;
  let padre = actual.parent;
  if (padre?.type === 'AssignmentPattern' && padre.left === actual) {
    actual = padre;
    padre = actual.parent;
  }
  if (padre?.type === 'TSParameterProperty') actual = padre;
  return actual;
}

/** `true` si la expresión es `x.Sequelize`, `x['Sequelize']` o un identificador `Sequelize`: la clase misma. */
function esLaClase(expresion) {
  const nodo = sinEnvoltorios(expresion);
  if (!nodo) return false;
  if (nodo.type === 'Identifier') return nodo.name === 'Sequelize';
  if (nodo.type === 'MemberExpression') return nombreDeMiembro(nodo) === 'Sequelize';
  return false;
}

/** Marca de lo que una expresión inicializa: `x as Sequelize`, `app.get<Sequelize>(…)`, `<Sequelize>x`. */
function marcaDeInicializacion(expresion) {
  let marca;
  let actual = expresion;
  while (actual && ENVOLTORIOS_DE_TIPO.has(actual.type)) {
    if (actual.type === 'TSAsExpression' || actual.type === 'TSTypeAssertion') {
      marca = fusionar(marca, marcaDeTipo(actual.typeAnnotation));
    }
    actual = actual.expression;
  }
  if (actual?.type === 'AwaitExpression') actual = sinEnvoltorios(actual.argument);
  if (actual?.type === 'CallExpression' || actual?.type === 'NewExpression') {
    // `typeArguments` desde typescript-eslint 6; `typeParameters` antes.
    const argumentos = actual.typeArguments ?? actual.typeParameters;
    for (const tipo of argumentos?.params ?? []) marca = fusionar(marca, marcaDeTipo(tipo));
  }
  return marca;
}

/** Si `identificador` es el valor de una propiedad de un patrón (`{ Sequelize: Clase }`), el nombre de la clave. */
function claveDeDesestructuracion(identificador) {
  let actual = identificador;
  let padre = actual.parent;
  if (padre?.type === 'AssignmentPattern' && padre.left === actual) {
    actual = padre;
    padre = actual.parent;
  }
  if (padre?.type !== 'Property' || padre.value !== actual) return undefined;
  if (padre.parent?.type !== 'ObjectPattern') return undefined;
  const clave = padre.key;
  if (!padre.computed && clave.type === 'Identifier') return clave.name;
  if (clave.type === 'Literal' && typeof clave.value === 'string') return clave.value;
  return undefined;
}

/** `true` si el identificador es el destino directo de lo que se escribe (`x = …`, `const x = …`), no uno de un patrón. */
function esDestinoDirecto(identificador) {
  const padre = identificador.parent;
  return (
    (padre?.type === 'AssignmentExpression' && padre.left === identificador) ||
    (padre?.type === 'VariableDeclarator' && padre.id === identificador)
  );
}

const analisisPorVariable = new WeakMap();

/**
 * Qué es una variable: la clase de marca de su tipo, su decorador o su valor inicial, y si es un alias de la CLASE `Sequelize`
 * (`import S from 'sequelize'`, `const C = sq.Sequelize`, `const { Sequelize: C } = sq`, `C = sq.Sequelize`).
 */
function analizarVariable(variable) {
  const guardado = analisisPorVariable.get(variable);
  if (guardado) return guardado;
  let marca;
  let esClase = false;
  for (const definicion of variable.defs) {
    const nombre = definicion.name;
    if (definicion.type === 'Parameter') {
      marca = fusionar(marca, marcaDeParametro(parametroCompleto(nombre)));
    } else if (definicion.type === 'Variable') {
      marca = fusionar(marca, marcaDeTipo(nombre.typeAnnotation));
      const declarador = definicion.node;
      if (declarador?.init && declarador.id === nombre) {
        marca = fusionar(marca, marcaDeInicializacion(declarador.init));
        if (esLaClase(declarador.init)) esClase = true;
      }
      if (claveDeDesestructuracion(nombre) === 'Sequelize') esClase = true;
    } else if (definicion.type === 'ImportBinding') {
      const especificador = definicion.node;
      const origen = definicion.parent?.source?.value;
      if (especificador?.type === 'ImportDefaultSpecifier' && origen === 'sequelize')
        esClase = true;
      if (especificador?.type === 'ImportSpecifier') {
        const importado = especificador.imported;
        if ((importado?.name ?? importado?.value) === 'Sequelize') esClase = true;
      }
    }
  }
  for (const referencia of variable.references) {
    // `Clase = sq.Sequelize;` y `({ Sequelize: Clase } = sq);`
    if (!referencia.isWrite()) continue;
    const identificador = referencia.identifier;
    if (claveDeDesestructuracion(identificador) === 'Sequelize') esClase = true;
    if (!referencia.writeExpr || !esDestinoDirecto(identificador)) continue;
    marca = fusionar(marca, marcaDeInicializacion(referencia.writeExpr));
    if (identificador.parent.type === 'AssignmentExpression' && esLaClase(referencia.writeExpr)) {
      esClase = true;
    }
  }
  const analisis = { marca, esClase };
  analisisPorVariable.set(variable, analisis);
  return analisis;
}

/** La variable que el identificador nombra en su alcance, o `undefined` (una global sin declarar). */
function buscarVariable(identificador, sourceCode) {
  for (let alcance = sourceCode.getScope(identificador); alcance; alcance = alcance.upper) {
    const variable = alcance.set.get(identificador.name);
    if (variable) return variable;
  }
  return undefined;
}

const camposPorClase = new WeakMap();

/** Campos de la clase (`this.<campo>`) declarados con el tipo o el decorador de un objeto compartido: nombre -> clase de marca. */
function camposCompartidosDe(cuerpo) {
  const guardado = camposPorClase.get(cuerpo);
  if (guardado) return guardado;
  const campos = new Map();
  for (const miembro of cuerpo.body) {
    if (miembro.type === 'MethodDefinition' && miembro.kind === 'constructor') {
      for (const parametro of miembro.value.params) {
        if (parametro.type !== 'TSParameterProperty') continue;
        const identificador =
          parametro.parameter.type === 'AssignmentPattern'
            ? parametro.parameter.left
            : parametro.parameter;
        if (identificador.type !== 'Identifier') continue;
        const marca = marcaDeParametro(parametro);
        if (marca !== undefined)
          campos.set(identificador.name, fusionar(campos.get(identificador.name), marca));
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
  camposPorClase.set(cuerpo, campos);
  return campos;
}

/** El cuerpo de la clase más interna que contiene al nodo. */
function cuerpoDeClaseDe(nodo) {
  for (let actual = nodo.parent; actual; actual = actual.parent) {
    if (actual.type === 'ClassBody') return actual;
  }
  return undefined;
}

/** Marca de un acceso o un identificador, sin mirar envoltorios. */
function marcaBase(nodo, sourceCode) {
  if (nodo.type === 'Identifier') {
    const variable = buscarVariable(nodo, sourceCode);
    return variable ? analizarVariable(variable).marca : undefined;
  }
  if (nodo.type !== 'MemberExpression') return undefined;
  const nombre = nombreDeMiembro(nodo);
  if (nombre === undefined) return undefined;
  let marca;
  if (NOMBRES_COMPARTIDOS.has(nombre)) {
    marca = fusionar(marca, NOMBRES_DE_CONEXION.has(nombre) ? CONEXION : OTRO);
  }
  if (nodo.object.type === 'ThisExpression') {
    const cuerpo = cuerpoDeClaseDe(nodo);
    if (cuerpo) marca = fusionar(marca, camposCompartidosDe(cuerpo).get(nombre));
  }
  return marca;
}

/**
 * `'conexion'` si la expresión es un objeto compartido que es una conexión (`Sequelize`, `ConexionPlataforma`, `CONEXION_*`,
 * `x.conexion`…), `'otro'` si es otro objeto compartido (`ContextoEmpresa`, `OperacionPlataforma`), `undefined` si no se sabe que lo sea.
 */
function claseDeCompartido(nodo, sourceCode) {
  let marca;
  let actual = nodo;
  while (actual && ENVOLTORIOS_DE_TIPO.has(actual.type)) {
    // `x as Sequelize` es una conexión; `(this.conexion as any)` sigue siendo lo que ya era.
    if (actual.type === 'TSAsExpression' || actual.type === 'TSTypeAssertion') {
      marca = fusionar(marca, marcaDeTipo(actual.typeAnnotation));
    }
    actual = actual.expression;
  }
  return actual ? fusionar(marca, marcaBase(actual, sourceCode)) : marca;
}

/** `true` si la expresión es un alias de la CLASE `Sequelize` (con la que se escribiría `new Clase(…)` o `Clase.prototype`). */
function esAliasDeLaClase(nodo, sourceCode) {
  const actual = sinEnvoltorios(nodo);
  if (actual?.type !== 'Identifier') return false;
  const variable = buscarVariable(actual, sourceCode);
  return variable ? analizarVariable(variable).esClase : false;
}

module.exports = { CONEXION, claseDeCompartido, esAliasDeLaClase };
