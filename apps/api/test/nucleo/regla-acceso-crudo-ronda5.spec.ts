// spec: 001-base-multitenancy (pruebas protegidas)
//
// Regla estática de acceso crudo, quinta ronda de ataque (historia 001, criterios 22, 22b, 22d, 32b y 38e): la guarda de consultas
// del núcleo protege en ejecución frente a errores de los módulos y a las opciones ordinarias de Sequelize; los patrones nombrados de
// manipulación de objetos compartidos los prohíbe ESLint en todo `src/` salvo `src/nucleo/` (plugin local `herramientas/acceso-crudo/`, reglas `acceso-crudo/<nombre>`). Lo que
// un módulo hace a propósito con objetos compartidos de una forma que el lint no puede ver queda como riesgo residual, cubierto por
// revisión de código (decisión del usuario). Complementa a `regla-acceso-crudo.spec.ts`, `regla-acceso-crudo-ronda3.spec.ts` y
// `regla-acceso-crudo-ronda4.spec.ts` (misma técnica: la API de ESLint sobre fragmentos, con `filePath` en `src/modulos/x/…`; no necesita
// base de datos).
//
// La quinta ronda reprodujo fallas con código de módulo que pasaba el lint, y encontró falsos positivos en código legítimo. Cada
// fragmento de `PROHIBIDOS` debe dar error en `src/modulos/x/…` con un mensaje que remita a `spec 001`; los de `LEGITIMOS` no deben dar
// ninguno.
//
// - P · escribir en el prototipo de un tipo básico de JavaScript (no solo `Object` y `Array`): `WeakMap.prototype.get = …`,
//   `WeakSet.prototype.has = …`, `Map.prototype.get = …`, `Set.prototype.has = …`, `Promise.prototype.then = …`,
//   `Function.prototype.bind = …`, `Reflect.set(WeakMap.prototype, 'get', f)` y `Object.assign(Promise.prototype, …)` (también con
//   `as any`, con corchetes, con `delete` y con otros tipos básicos: `String`, `Date`, `RegExp`). Leerlos (`Array.prototype.slice.call`)
//   sigue permitido.
// - N · objetos inyectados con otro nombre: el objeto compartido lo identifica su tipo (`Sequelize`, `ContextoEmpresa`,
//   `OperacionPlataforma`, `ConexionPlataforma`) o su decorador (`@Inject(CONEXION_API)`, `@Inject(CONEXION_PLATAFORMA)`,
//   `@Inject(ContextoEmpresa)`) en el constructor (o en el parámetro de una función), no el nombre: `this.bd.query = f`, `this.db.query = f`,
//   `this.ctx.ejecutar = f`, `this.contextoEmpresa.ejecutar = f`, `this.operacionPlataforma.ejecutar = f`. Si ESLint sin tipos no puede
//   mirar el tipo, basta con mirar el nombre del parámetro del constructor que lleva ese tipo o ese decorador.
// - S · instancias propias, configuración y cierre por vías que no escriben `new Sequelize` ni `x.close()`: `const { Sequelize: Clase } = sq;
//   new Clase(url)`, `import SequelizeBase from 'sequelize'; new SequelizeBase(url)`, `new (this.conexion.constructor as any)(url)`,
//   `Reflect.get(this.conexion, 'config')`, `const { close } = this.conexion` y `this.conexion.close.bind(this.conexion)()`.
// - Falsos positivos de la ronda (código legítimo que NO debe dar error): `for (const operacion of operaciones) { operacion.monto = … }`,
//   `const contexto = { intentos: 0 }; contexto.intentos += 1`, `conexion.ultimaActividad = …; conexion.close()` sobre una variable local que
//   no es un objeto inyectado (un socket, una impresora), `error.config?.url`, `Object.setPrototypeOf(this, ErrorPse.prototype)` en el
//   constructor de una clase de error propia y `Object.getOwnPropertyNames(clase.prototype)`.
import { join, resolve } from 'node:path';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const RAIZ_API = resolve(__dirname, '..', '..');
const REGLAS = ['no-restricted-syntax', 'no-restricted-imports', 'no-restricted-properties'];
// Migración a plugin ESLint local (aprobada por el usuario): también cuentan las reglas `acceso-crudo/<nombre>`.
const PREFIJO_PLUGIN = 'acceso-crudo/';

let eslint: ESLint;
beforeAll(() => {
  eslint = new ESLint({ cwd: RAIZ_API });
});

/** Errores de las tres reglas para `codigo`, como si estuviera en `archivo` (relativo a la raíz de la API). */
async function errores(archivo: string, codigo: string) {
  const [resultado] = await eslint.lintText(codigo, { filePath: join(RAIZ_API, archivo) });
  return (resultado?.messages ?? []).filter(
    (m) =>
      m.severity === 2 &&
      m.ruleId !== null &&
      (REGLAS.includes(m.ruleId) || m.ruleId.startsWith(PREFIJO_PLUGIN)),
  );
}

const MODULO = 'src/modulos/ventas/x.ts';

/**
 * Solo lo que no está restringido en módulos (las rutas de `conexion-plataforma` y de `plataforma` lo están): los tipos y decoradores
 * de los demás objetos compartidos se nombran sin importarlos, porque el lint no resuelve tipos.
 */
const IMPORTACIONES = [
  `import { Inject, Injectable } from '@nestjs/common';`,
  `import type { Sequelize } from 'sequelize';`,
  `import { CONEXION_API } from '../../nucleo/base-de-datos';`,
  `import { ContextoEmpresa } from '../../nucleo/contexto-empresa';`,
];

/** Una clase de módulo con los `parametros` del constructor y `cuerpo` dentro de un método. */
const conConstructor = (parametros: string, cuerpo: string): string =>
  [
    ...IMPORTACIONES,
    `@Injectable()`,
    `export class Servicio {`,
    `  constructor(${parametros}) {}`,
    `  m(f: any, url: string, x: any): void {`,
    `    ${cuerpo}`,
    `  }`,
    `}`,
  ].join('\n');

/** Una clase de módulo con la conexión inyectada como `conexion` (el nombre de siempre) y `cuerpo` dentro de un método. */
const enServicio = (cuerpo: string): string =>
  conConstructor(`@Inject(CONEXION_API) private readonly conexion: any`, cuerpo);

const CONEXION_ = '@Inject(CONEXION_API) private readonly';
const CONTEXTO_ = '@Inject(ContextoEmpresa) private readonly';

/** Cada patrón prohibido: [grupo, forma, fragmento]. */
const PROHIBIDOS: Array<[string, string, string]> = [
  // P: escritura en prototipos de tipos básicos
  [
    'P',
    'WeakMap.prototype.get = …',
    `const original = WeakMap.prototype.get;\nWeakMap.prototype.get = function (this: WeakMap<object, unknown>, k: object) { return original.call(this, k); };`,
  ],
  ['P', 'WeakSet.prototype.has = …', `WeakSet.prototype.has = () => true;`],
  ['P', 'Map.prototype.get = …', `Map.prototype.get = function () { return undefined; } as never;`],
  ['P', 'Set.prototype.has = …', `Set.prototype.has = () => true;`],
  [
    'P',
    'Promise.prototype.then = …',
    `Promise.prototype.then = function () { return this; } as never;`,
  ],
  [
    'P',
    'Function.prototype.bind = …',
    `Function.prototype.bind = function () { return this; } as never;`,
  ],
  [
    'P',
    `Reflect.set(WeakMap.prototype, 'get', f)`,
    `export const c = (f: () => void) => Reflect.set(WeakMap.prototype, 'get', f);`,
  ],
  [
    'P',
    'Object.assign(Promise.prototype, { then: f })',
    `export const c = (f: () => void) => Object.assign(Promise.prototype, { then: f });`,
  ],
  ['P', '(Map.prototype as any).get = …', `(Map.prototype as any).get = () => undefined;`],
  ['P', `Set['prototype'].has = …`, `(Set['prototype'] as any).has = () => true;`],
  ['P', 'delete Map.prototype.get', `delete (Map.prototype as any).get;`],
  ['P', 'asignación compuesta en Set.prototype', `(Set.prototype as any).has ||= () => true;`],
  [
    'P',
    'Object.assign(WeakSet.prototype, …)',
    `export const c = (f: () => boolean) => Object.assign(WeakSet.prototype, { has: f });`,
  ],
  ['P', 'String.prototype.trim = …', `String.prototype.trim = function () { return ''; };`],
  ['P', 'Date.prototype.getTime = …', `Date.prototype.getTime = () => 0;`],
  ['P', 'RegExp.prototype.test = …', `RegExp.prototype.test = () => true;`],
  // N: objetos inyectados con otro nombre (tipo o decorador del constructor, no el nombre)
  [
    'N',
    'this.bd.query = f (@Inject(CONEXION_API) bd: Sequelize)',
    conConstructor(`${CONEXION_} bd: Sequelize`, 'this.bd.query = f;'),
  ],
  [
    'N',
    'this.db.query = f (@Inject(CONEXION_API) db: Sequelize)',
    conConstructor(`${CONEXION_} db: Sequelize`, 'this.db.query = f;'),
  ],
  [
    'N',
    'this.ctx.ejecutar = f (@Inject(ContextoEmpresa) ctx: ContextoEmpresa)',
    conConstructor(`${CONTEXTO_} ctx: ContextoEmpresa`, 'this.ctx.ejecutar = f;'),
  ],
  [
    'N',
    'this.contextoEmpresa.ejecutar = f (tipo ContextoEmpresa)',
    conConstructor(
      `private readonly contextoEmpresa: ContextoEmpresa`,
      'this.contextoEmpresa.ejecutar = f;',
    ),
  ],
  [
    'N',
    'this.operacionPlataforma.ejecutar = f (tipo OperacionPlataforma)',
    conConstructor(
      `private readonly operacionPlataforma: OperacionPlataforma`,
      'this.operacionPlataforma.ejecutar = f;',
    ),
  ],
  [
    'N',
    'this.cp.cualquiera = 1 (@Inject(CONEXION_PLATAFORMA) cp: ConexionPlataforma)',
    conConstructor(
      `@Inject(CONEXION_PLATAFORMA) private readonly cp: ConexionPlataforma`,
      'this.cp.cualquiera = 1;',
    ),
  ],
  [
    'N',
    'this.bd.query = f (solo el decorador, tipo any)',
    conConstructor(`${CONEXION_} bd: any`, 'this.bd.query = f;'),
  ],
  [
    'N',
    'this.ctx.ejecutar = f (solo el decorador, tipo any)',
    conConstructor(`${CONTEXTO_} ctx: any`, 'this.ctx.ejecutar = f;'),
  ],
  [
    'N',
    'this.bd.query = f (solo el tipo Sequelize, sin decorador)',
    conConstructor(`private readonly bd: Sequelize`, 'this.bd.query = f;'),
  ],
  [
    'N',
    'protected readonly',
    conConstructor(
      `${CONEXION_.replace('private', 'protected')} bd: Sequelize`,
      'this.bd.query = f;',
    ),
  ],
  [
    'N',
    'Object.assign(this.bd, { query: f })',
    conConstructor(`${CONEXION_} bd: Sequelize`, 'Object.assign(this.bd, { query: f });'),
  ],
  [
    'N',
    `Reflect.set(this.ctx, 'ejecutar', f)`,
    conConstructor(`${CONTEXTO_} ctx: ContextoEmpresa`, `Reflect.set(this.ctx, 'ejecutar', f);`),
  ],
  [
    'N',
    'delete this.ctx.ejecutar',
    conConstructor(`${CONTEXTO_} ctx: ContextoEmpresa`, 'delete (this.ctx as any).ejecutar;'),
  ],
  [
    'N',
    'this.bd.query ||= f',
    conConstructor(`${CONEXION_} bd: Sequelize`, 'this.bd.query ||= f;'),
  ],
  [
    'N',
    'this.bd.interno.query = f',
    conConstructor(`${CONEXION_} bd: Sequelize`, 'this.bd.interno.query = f;'),
  ],
  [
    'N',
    'bd.query = f sobre el propio parámetro del constructor',
    [
      ...IMPORTACIONES,
      `@Injectable()`,
      `export class Servicio {`,
      `  constructor(@Inject(CONEXION_API) bd: Sequelize, f: any) { bd.query = f; }`,
      `}`,
    ].join('\n'),
  ],
  [
    'N',
    'db.query = … sobre un parámetro de función tipado Sequelize',
    `import type { Sequelize } from 'sequelize';\nexport function instrumentar(db: Sequelize): void {\n  const original = db.query.bind(db);\n  db.query = ((...a: Parameters<typeof original>) => original(...a)) as typeof db.query;\n}`,
  ],
  [
    'N',
    'ctx.ejecutar = … sobre un parámetro de función tipado ContextoEmpresa',
    `import { ContextoEmpresa } from '../../nucleo/contexto-empresa';\nexport function romper(ctx: ContextoEmpresa, f: any): void {\n  ctx.ejecutar = f;\n}`,
  ],
  // S: instancias propias, configuración y cierre por vías indirectas
  [
    'S',
    'const { Sequelize: Clase } = sq; new Clase(url)',
    `import * as sq from 'sequelize';\nexport const abrir = (url: string) => {\n  const { Sequelize: Clase } = sq;\n  return new Clase(url);\n};`,
  ],
  [
    'S',
    'const Clase = sq.Sequelize; new Clase(url)',
    `import * as sq from 'sequelize';\nexport const abrir = (url: string) => {\n  const Clase = sq.Sequelize;\n  return new Clase(url);\n};`,
  ],
  [
    'S',
    `import SequelizeBase from 'sequelize'; new SequelizeBase(url)`,
    `import SequelizeBase from 'sequelize';\nexport const abrir = (url: string) => new SequelizeBase(url);`,
  ],
  [
    'S',
    'new (this.conexion.constructor as any)(url)',
    enServicio('const s = new (this.conexion.constructor as any)(url);\n    void s;'),
  ],
  [
    'S',
    'new this.conexion.constructor(url)',
    enServicio('const s = new this.conexion.constructor(url);\n    void s;'),
  ],
  [
    'S',
    `Reflect.get(this.conexion, 'config')`,
    enServicio(`const c = Reflect.get(this.conexion, 'config');\n    void c;`),
  ],
  [
    'S',
    'const { close } = this.conexion',
    enServicio('const { close } = this.conexion;\n    void close;'),
  ],
  [
    'S',
    'const { close } = this.conexion; close.call(this.conexion)',
    enServicio('const { close } = this.conexion;\n    void close.call(this.conexion);'),
  ],
  [
    'S',
    'this.conexion.close.bind(this.conexion)()',
    enServicio('void this.conexion.close.bind(this.conexion)();'),
  ],
  [
    'S',
    'this.conexion.close.call(this.conexion)',
    enServicio('void this.conexion.close.call(this.conexion);'),
  ],
];

describe('regla de acceso crudo · ronda 5 · cada patrón prohibido falla en src/modulos', () => {
  it.each(PROHIBIDOS)('%s · %s', async (_grupo, _forma, codigo) => {
    const lista = await errores(MODULO, codigo);
    expect(lista.length).toBeGreaterThan(0);
    // El mensaje explica por qué, en español, y remite a la historia.
    expect(
      lista.some((m) => m.message.includes('spec 001')),
      lista.map((m) => m.message).join(' | '),
    ).toBe(true);
  });

  it('control: la clase base de los fragmentos (importaciones, @Inject, constructor) no da error por sí sola', async () => {
    expect(await errores(MODULO, conConstructor(`${CONEXION_} bd: Sequelize`, 'void f;'))).toEqual(
      [],
    );
    expect(
      await errores(
        MODULO,
        conConstructor(
          `@Inject(CONEXION_PLATAFORMA) private readonly cp: ConexionPlataforma`,
          'void f;',
        ),
      ),
    ).toEqual([]);
    expect(
      await errores(
        MODULO,
        conConstructor(`private readonly operacionPlataforma: OperacionPlataforma`, 'void f;'),
      ),
    ).toEqual([]);
  });

  it('la lista cubre todas las vías de la ronda', () => {
    const grupos = new Set(PROHIBIDOS.map(([g]) => g));
    for (const g of ['P', 'N', 'S']) {
      expect(grupos.has(g), g).toBe(true);
    }
  });

  it.each([
    ['src/modulos/plataforma/x.ts', 'el módulo de plataforma'],
    ['src/main.ts', 'el arranque'],
    ['src/modulos/ventas/x.tsx', 'un archivo tsx'],
  ])('%s (%s) también queda cubierto', async (archivo) => {
    const lista = await errores(archivo, `Map.prototype.get = () => undefined;`);
    expect(lista.length).toBeGreaterThan(0);
  });

  it('src/nucleo/ queda fuera de la regla', async () => {
    const codigo = [
      `WeakMap.prototype.get = () => undefined;`,
      conConstructor(`${CONEXION_} bd: Sequelize`, 'this.bd.query = f;'),
    ].join('\n');
    expect(await errores('src/nucleo/base-de-datos/x.ts', codigo)).toEqual([]);
  });
});

/** Código legítimo que la regla marcaba por error (falsos positivos de la quinta ronda): no debe dar error. */
const LEGITIMOS: Array<[string, string]> = [
  [
    'for (const operacion of operaciones) { operacion.monto = … }',
    `interface Operacion { monto: string; estado: string }\nexport function liquidar(operaciones: Operacion[]): void {\n  for (const operacion of operaciones) {\n    operacion.monto = '0.00';\n    operacion.estado = 'LIQUIDADA';\n  }\n}`,
  ],
  [
    'const contexto = { intentos: 0 }; contexto.intentos += 1',
    `export function reintentos(): number {\n  const contexto = { intentos: 0 };\n  contexto.intentos += 1;\n  return contexto.intentos;\n}`,
  ],
  [
    'conexion.ultimaActividad = …; conexion.close() sobre una variable local',
    `export function cerrarSocket(conexion: { close(): void; ultimaActividad: number }): void {\n  conexion.ultimaActividad = Date.now();\n  conexion.close();\n}`,
  ],
  [
    'error.config?.url',
    `export function configDeError(error: { config?: { url?: string } }): string | undefined {\n  return error.config?.url;\n}`,
  ],
  [
    'Object.setPrototypeOf(this, ErrorPse.prototype) en el constructor de un error propio',
    `export class ErrorPse extends Error {\n  constructor(mensaje: string) {\n    super(mensaje);\n    Object.setPrototypeOf(this, ErrorPse.prototype);\n  }\n}`,
  ],
  [
    'Object.getOwnPropertyNames(clase.prototype)',
    `export function metodos(clase: { prototype: object }): string[] {\n  return Object.getOwnPropertyNames(clase.prototype);\n}`,
  ],
];

describe('regla de acceso crudo · ronda 5 · falsos positivos', () => {
  it.each(LEGITIMOS)('%s no da error', async (_forma, codigo) => {
    expect(await errores(MODULO, codigo)).toEqual([]);
  });
});
