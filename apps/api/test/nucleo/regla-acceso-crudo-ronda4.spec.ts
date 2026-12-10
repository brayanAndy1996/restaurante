// spec: 001-base-multitenancy (pruebas protegidas)
//
// Regla estática de acceso crudo, cuarta ronda de ataque (historia 001, criterios 22, 22b, 22c, 32b y 38e): la guarda de consultas del
// núcleo protege en ejecución frente a errores de los módulos y a las opciones ordinarias de Sequelize; los patrones nombrados de
// manipulación de objetos compartidos los prohíbe ESLint en todo `src/` salvo `src/nucleo/` (plugin local `herramientas/acceso-crudo/`, reglas `acceso-crudo/<nombre>`).
// Lo que un módulo hace a propósito con objetos compartidos de una forma que el lint no puede ver queda como riesgo residual, cubierto
// por revisión de código (decisión del usuario). Complementa a `regla-acceso-crudo.spec.ts` y `regla-acceso-crudo-ronda3.spec.ts`
// (misma técnica: la API de ESLint sobre fragmentos, con `filePath` en `src/modulos/x/…`; no necesita base de datos).
//
// La cuarta ronda reprodujo fallas con código de módulo que pasaba el lint porque no nombraba nada prohibido. Cada fragmento de
// `PROHIBIDOS` debe dar error en `src/modulos/x/…`, con un mensaje que remita a `spec 001`; los de `LEGITIMOS` no.
//
// - F1 · reemplazar métodos o propiedades de los objetos inyectados que comparte toda la aplicación (`this.conexion`, `this.contexto`,
//   `this.operacion`): asignación (`this.conexion.query = f`, `this.conexion.sequelize.query = f`, `this.contexto.ejecutar = f`, con
//   cualquier propiedad, con corchetes, compuesta, `delete`, por desestructuración) y `Object.assign(this.conexion, { query: f })`.
// - F2 · lo mismo con `Reflect.set(this.contexto, 'ejecutar', f)`.
// - F3 · prototipos: `Sequelize.prototype.query.call(…)`, `Object.getPrototypeOf(x).query`, `x.constructor.prototype` y cualquier acceso
//   a `.prototype` de `Sequelize`, `Model`, `Transaction`, `QueryInterface` o `ContextoEmpresa`.
// - F4 · instancias propias de Sequelize con las credenciales de la API: `new Sequelize(…)`, leer `.config` de una instancia, `.close()`
//   de Sequelize y `getQueryInterface()`.
// - Escape de nombres de SQL: `U&"fijar\005Fcontexto_empresa"` dentro de un literal de texto (el nombre prohibido no aparece escrito).
// - Controles legítimos que no deben dar error (reflejan usos reales de `src/modulos`): `this.servicio = servicio` en un constructor,
//   propiedades propias de la clase (`this.cache = new Map()`, `this.contador += 1`, `this.temporizador = setInterval(…)`,
//   `this.reglas.x -= 1`, `this.registro.length = 0`), `objeto.nombre = 'x'`, `this.conexion.query('SELECT 1')` (llamar, no asignar)
//   y `new Map()`.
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

/** Una clase de módulo con `cuerpo` dentro de un método y las tres dependencias compartidas inyectadas. */
const enServicio = (cuerpo: string): string =>
  [
    `import { Inject, Injectable } from '@nestjs/common';`,
    `import type { Sequelize } from 'sequelize';`,
    `@Injectable()`,
    `export class Servicio {`,
    `  constructor(`,
    `    @Inject('CONEXION') private readonly conexion: any,`,
    `    private readonly contexto: any,`,
    `    private readonly operacion: any,`,
    `  ) {}`,
    `  m(f: any, o: any, x: any, sequelize: Sequelize): void {`,
    `    ${cuerpo}`,
    `  }`,
    `}`,
  ].join('\n');

/** Cada patrón prohibido: [grupo, forma, fragmento]. */
const PROHIBIDOS: Array<[string, string, string]> = [
  // F1: asignar a lo que cuelga de los objetos inyectados
  ['F1', 'this.conexion.query = f', enServicio('this.conexion.query = f;')],
  ['F1', 'this.conexion.sequelize.query = f', enServicio('this.conexion.sequelize.query = f;')],
  [
    'F1',
    'Object.assign(this.conexion, { query: f })',
    enServicio('Object.assign(this.conexion, { query: f });'),
  ],
  [
    'F1',
    'Object.assign(this.conexion.sequelize, { query: f })',
    enServicio('Object.assign(this.conexion.sequelize, { query: f });'),
  ],
  ['F1', 'this.contexto.ejecutar = f', enServicio('this.contexto.ejecutar = f;')],
  ['F1', 'this.contexto.alConfirmar = f', enServicio('this.contexto.alConfirmar = f;')],
  ['F1', 'this.operacion.ejecutar = f', enServicio('this.operacion.ejecutar = f;')],
  ['F1', 'cualquier propiedad de this.conexion', enServicio('this.conexion.cualquiera = 1;')],
  ['F1', 'cualquier propiedad de this.contexto', enServicio('this.contexto.cualquiera = 1;')],
  ['F1', 'cualquier propiedad de this.operacion', enServicio('this.operacion.cualquiera = 1;')],
  ['F1', 'con corchetes', enServicio(`this.contexto['ejecutar'] = f;`)],
  [
    'F1',
    'con el nombre armado por concatenación',
    enServicio(`this.contexto['eje' + 'cutar'] = f;`),
  ],
  ['F1', 'asignación compuesta', enServicio('this.conexion.query ||= f;')],
  ['F1', 'delete', enServicio('delete this.contexto.ejecutar;')],
  ['F1', 'por desestructuración', enServicio('[this.contexto.ejecutar] = [f];')],
  [
    'F1',
    'por desestructuración de objeto',
    enServicio('({ ejecutar: this.contexto.ejecutar } = o);'),
  ],
  [
    'F1',
    'Object.assign(this.contexto, { ejecutar: f })',
    enServicio('Object.assign(this.contexto, { ejecutar: f });'),
  ],
  [
    'F1',
    'Object.assign(this.operacion, { ejecutar: f })',
    enServicio('Object.assign(this.operacion, { ejecutar: f });'),
  ],
  // F2: Reflect.set sobre los mismos objetos
  [
    'F2',
    `Reflect.set(this.contexto, 'ejecutar', f)`,
    enServicio(`Reflect.set(this.contexto, 'ejecutar', f);`),
  ],
  [
    'F2',
    `Reflect.set(this.conexion, 'query', f)`,
    enServicio(`Reflect.set(this.conexion, 'query', f);`),
  ],
  [
    'F2',
    `Reflect.set(this.operacion, 'ejecutar', f)`,
    enServicio(`Reflect.set(this.operacion, 'ejecutar', f);`),
  ],
  // F3: prototipos
  [
    'F3',
    'Sequelize.prototype.query.call(…)',
    `import { Sequelize } from 'sequelize';\nexport const q = (c: any) => Sequelize.prototype.query.call(c, 'SELECT 1');`,
  ],
  [
    'F3',
    'Object.getPrototypeOf(x).query',
    `export const q = (x: object) => (Object.getPrototypeOf(x) as any).query;`,
  ],
  [
    'F3',
    'Object.getPrototypeOf(this.conexion).query.call(…)',
    enServicio('(Object.getPrototypeOf(this.conexion) as any).query.call(this.conexion, x);'),
  ],
  ['F3', 'x.constructor.prototype', `export const p = (x: any) => x.constructor.prototype;`],
  [
    'F3',
    'this.conexion.constructor.prototype.query',
    enServicio('const q = this.conexion.constructor.prototype.query;'),
  ],
  [
    'F3',
    '.prototype de Sequelize',
    `import { Sequelize } from 'sequelize';\nexport const p = Sequelize.prototype;`,
  ],
  [
    'F3',
    '.prototype de Model',
    `import { Model } from 'sequelize';\nexport const p = Model.prototype;`,
  ],
  [
    'F3',
    '.prototype de Transaction',
    `import { Transaction } from 'sequelize';\nexport const p = Transaction.prototype;`,
  ],
  [
    'F3',
    '.prototype de QueryInterface',
    `import { QueryInterface } from 'sequelize';\nexport const p = QueryInterface.prototype;`,
  ],
  [
    'F3',
    '.prototype de ContextoEmpresa',
    `import { ContextoEmpresa } from '../../nucleo/contexto-empresa';\nexport const p = ContextoEmpresa.prototype;`,
  ],
  [
    'F3',
    '.prototype con corchetes',
    `import { Sequelize } from 'sequelize';\nexport const p = Sequelize['prototype'];`,
  ],
  // F4: instancias propias, configuración, cierre e interfaz de consultas
  [
    'F4',
    'new Sequelize(…)',
    `import { Sequelize } from 'sequelize';\nexport const s = () => new Sequelize('postgres://u:p@localhost/b');`,
  ],
  [
    'F4',
    'new Sequelize con opciones',
    `import { Sequelize } from 'sequelize';\nexport const s = (c: any) => new Sequelize(c.database, c.username, c.password, { dialect: 'postgres' });`,
  ],
  ['F4', 'leer .config de this.conexion', enServicio('const c = this.conexion.config;')],
  ['F4', 'leer .config de una instancia', enServicio('const c = sequelize.config;')],
  ['F4', '.close() de this.conexion', enServicio('void this.conexion.close();')],
  [
    'F4',
    '.close() de this.conexion.sequelize',
    enServicio('void this.conexion.sequelize.close();'),
  ],
  ['F4', '.close() de una instancia de Sequelize', enServicio('void sequelize.close();')],
  [
    'F4',
    'getQueryInterface() de this.conexion',
    enServicio('const q = this.conexion.getQueryInterface();'),
  ],
  [
    'F4',
    'getQueryInterface() de una instancia',
    enServicio('const q = sequelize.getQueryInterface();'),
  ],
  // U&"…" dentro de un texto con SQL
  ['U&', 'literal con U&"…"', `export const q = 'SELECT U&"fijar\\\\005Fcontexto_empresa"($1)';`],
  ['U&', 'u&"…" en minúsculas', `export const q = 'SELECT u&"fijar\\\\005Fcontexto_empresa"($1)';`],
  [
    'U&',
    'plantilla con U&"…"',
    'export const q = (id: string) => `SELECT U&"fijar\\\\005Fcontexto_empresa"(\'${id}\')`;',
  ],
  [
    'U&',
    'U&"…" armado por concatenación',
    `export const q = 'SELECT U' + '&"fijar\\\\005Fcontexto_empresa"($1)';`,
  ],
  [
    'U&',
    'U&"…" dentro de una consulta',
    enServicio(
      `void this.conexion.query('SELECT U&"fijar\\\\005Fcontexto_empresa"($1)', { bind: [x] });`,
    ),
  ],
];

describe('regla de acceso crudo · ronda 4 · cada patrón prohibido falla en src/modulos', () => {
  it.each(PROHIBIDOS)('%s · %s', async (_grupo, _forma, codigo) => {
    const lista = await errores(MODULO, codigo);
    expect(lista.length).toBeGreaterThan(0);
    // El mensaje explica por qué, en español, y remite a la historia.
    expect(
      lista.some((m) => m.message.includes('spec 001')),
      lista.map((m) => m.message).join(' | '),
    ).toBe(true);
  });

  it('la lista cubre todas las vías de la ronda', () => {
    const grupos = new Set(PROHIBIDOS.map(([g]) => g));
    for (const g of ['F1', 'F2', 'F3', 'F4', 'U&']) {
      expect(grupos.has(g), g).toBe(true);
    }
  });

  it.each([
    ['src/modulos/plataforma/x.ts', 'el módulo de plataforma'],
    ['src/main.ts', 'el arranque'],
    ['src/modulos/ventas/x.tsx', 'un archivo tsx'],
  ])('%s (%s) también queda cubierto', async (archivo) => {
    const lista = await errores(archivo, enServicio('this.conexion.query = f;'));
    expect(lista.length).toBeGreaterThan(0);
  });
});

/** Usos legítimos (los hay en `src/modulos`): no deben dar error. */
const LEGITIMOS: Array<[string, string]> = [
  [
    'this.servicio = servicio en un constructor',
    `export class A { private servicio: object; constructor(servicio: object) { this.servicio = servicio; } }`,
  ],
  [
    'this.resolutor = resolutor en un constructor',
    `export class A { private resolutor: unknown = null; constructor(resolutor: unknown) { this.resolutor = resolutor; } }`,
  ],
  [
    'this.cache = new Map()',
    `export class A { private cache: Map<string, number>; constructor() { this.cache = new Map(); } }`,
  ],
  [
    'this.contador += 1',
    `export class A { private contador = 0; sumar(): void { this.contador += 1; } }`,
  ],
  [
    'this.temporizador = setInterval(…)',
    `export class A { private temporizador: NodeJS.Timeout | null = null; iniciar(): void { this.temporizador = setInterval(() => undefined, 1000); } detener(): void { this.temporizador = null; } }`,
  ],
  [
    'this.reglas.x -= 1 (propiedad de un objeto propio)',
    `export class A { private reglas = { pendientes: 3 }; usar(): void { this.reglas.pendientes -= 1; } }`,
  ],
  [
    'this.registro.length = 0',
    `export class A { private registro: number[] = []; limpiar(): void { this.registro.length = 0; } }`,
  ],
  [
    'this.name = … en un error propio',
    `export class MiError extends Error { constructor(mensaje: string) { super(mensaje); this.name = 'MiError'; } }`,
  ],
  [
    'objeto.nombre = "x" sobre un objeto local',
    `export const c = (): object => { const objeto: any = {}; objeto.nombre = 'x'; return objeto; };`,
  ],
  [
    'llamar this.conexion.query(…) (no asignar)',
    enServicio(`void this.conexion.query('SELECT 1');`),
  ],
  [
    'llamar this.contexto.ejecutar(…) (no asignar)',
    enServicio(`void this.contexto.ejecutar('id', async () => undefined);`),
  ],
  ['new Map()', `export const m = new Map<string, number>();`],
  ['new Set()', `export const s = new Set<string>();`],
  [
    '.close() de la aplicación de Nest',
    `export const c = async (app: { close(): Promise<void> }) => { await app.close(); };`,
  ],
  [
    'Object.assign({}, datos) con claves de negocio',
    `export const c = (datos: object) => Object.assign({}, datos, { nombre: 'Sede', total: 10 });`,
  ],
  [
    'SQL sin escapes Unicode',
    `export const q = 'SELECT id, nombre FROM sucursal WHERE nombre = $1';`,
  ],
];

describe('regla de acceso crudo · ronda 4 · alcance', () => {
  it.each(LEGITIMOS)('%s no da error', async (_forma, codigo) => {
    expect(await errores(MODULO, codigo)).toEqual([]);
  });

  it('src/nucleo/ queda fuera de la regla', async () => {
    const codigo = [
      `export class A { constructor(private readonly conexion: any, private readonly contexto: any) {} m(f: any) { this.conexion.query = f; this.contexto.ejecutar = f; Reflect.set(this.contexto, 'ejecutar', f); } }`,
      `import { Sequelize } from 'sequelize';`,
      `export const p = Sequelize.prototype;`,
      `export const s = () => new Sequelize('postgres://u:p@localhost/b');`,
    ].join('\n');
    expect(await errores('src/nucleo/base-de-datos/x.ts', codigo)).toEqual([]);
  });

  it('las pruebas quedan fuera de la regla', async () => {
    const codigo = [
      `import { Sequelize } from 'sequelize';`,
      `export const p = Sequelize.prototype;`,
      `export const s = (c: any) => { c.query = () => undefined; return new Sequelize('postgres://u:p@localhost/b'); };`,
    ].join('\n');
    expect(await errores('test/x.spec.ts', codigo)).toEqual([]);
  });
});
