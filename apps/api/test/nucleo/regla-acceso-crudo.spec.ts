// spec: 001-base-multitenancy (pruebas protegidas)
// Queda protegida desde el 2026-12-09 (criterio 22k): ninguna implementación la modifica.
//
// Regla estática de acceso crudo (historia 001, aislamiento entre empresas): la guarda de consultas del núcleo
// protege frente a errores de los módulos y a las opciones ordinarias de Sequelize; frente a un módulo hostil,
// lo que ella no puede ver queda prohibido en `src/` (salvo `src/nucleo/`) con ESLint. Esta prueba lo comprueba
// con la API de ESLint sobre fragmentos de código. No necesita base de datos.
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

/** Cada patrón prohibido: un fragmento por forma de escribirlo. */
const PROHIBIDOS: Array<[string, string, string]> = [
  // connectionManager
  ['connectionManager', 'acceso directo', `export const c = (s: any) => s.connectionManager;`],
  [
    'connectionManager',
    'acceso con corchetes',
    `export const c = (s: any) => s['connectionManager'];`,
  ],
  [
    'connectionManager',
    'texto armado por concatenación',
    `export const c = (s: any) => s['connection' + 'Manager'];`,
  ],
  ['connectionManager', 'plantilla', 'export const c = (s: any) => s[`connectionManager`];'],
  [
    'connectionManager',
    'desestructurado',
    `export const c = (s: any) => { const { connectionManager } = s; return connectionManager; };`,
  ],
  [
    'connectionManager',
    'acceso opcional',
    `export const c = (s: any) => s?.connectionManager?.getConnection();`,
  ],
  // .connection
  ['.connection', 'de una transacción', `export const c = (t: any) => t.connection;`],
  [
    '.connection',
    'con corchetes',
    `export const c = (t: any) => t['connection'].query('select 1');`,
  ],
  [
    '.connection',
    'desestructurado',
    `export const c = (t: any) => { const { connection } = t; return connection; };`,
  ],
  // AsyncLocalStorage / async_hooks
  [
    'async_hooks',
    'import node:async_hooks',
    `import { AsyncLocalStorage } from 'node:async_hooks';\nexport const a = new AsyncLocalStorage();\n`,
  ],
  [
    'async_hooks',
    'import async_hooks',
    `import { AsyncLocalStorage } from 'async_hooks';\nexport const a = new AsyncLocalStorage();\n`,
  ],
  ['async_hooks', 'import * as', `import * as h from 'node:async_hooks';\nexport { h };\n`],
  ['async_hooks', 'import de efecto', `import 'node:async_hooks';\n`],
  ['async_hooks', 'reexporte', `export { executionAsyncId } from 'async_hooks';\n`],
  ['async_hooks', 'require', `export const h = require('node:async_hooks');\n`],
  ['async_hooks', 'import()', `export const h = () => import('async_hooks');\n`],
  [
    'async_hooks',
    'import() armado por concatenación',
    `export const h = () => import('async_' + 'hooks');\n`,
  ],
  ['async_hooks', 'import x = require()', `import h = require('async_hooks');\nexport { h };\n`],
  [
    'async_hooks',
    'el nombre AsyncLocalStorage venga de donde venga',
    `import { AsyncLocalStorage } from './otro';\nexport const a = new AsyncLocalStorage();\n`,
  ],
  [
    'async_hooks',
    'getBuiltinModule',
    `export const h = process.getBuiltinModule('async_hooks');\n`,
  ],
  [
    'node:module',
    'createRequire',
    `import { createRequire } from 'node:module';\nexport const r = createRequire(__filename);\n`,
  ],
  // hooks de Sequelize
  [
    'hooks',
    'sequelize.addHook',
    `export const c = (s: any) => s.addHook('beforeQuery', () => {});`,
  ],
  ['hooks', 'Modelo.addHook', `export const c = (M: any) => M.addHook('beforeFind', () => {});`],
  ['hooks', 'removeHook', `export const c = (s: any) => s.removeHook('beforeQuery', 'x');`],
  ['hooks', 'beforeQuery', `export const c = (s: any) => s.beforeQuery(() => {});`],
  ['hooks', 'atajo Modelo.beforeCreate', `export const c = (M: any) => M.beforeCreate(() => {});`],
  ['hooks', 'propiedad hooks', `export const c = (M: any) => M.hooks;`],
  ['hooks', 'opción hooks al definir', `export const o = { hooks: { beforeCreate: () => {} } };`],
  ['hooks', 'gancho como método de un objeto', `export const o = { beforeFind() {} };`],
  [
    'hooks',
    'addHook con corchetes',
    `export const c = (s: any) => s['add' + 'Hook']('x', () => {});`,
  ],
  // prototipos y propiedades
  [
    'prototipos',
    'Object.defineProperty',
    `export const c = (o: object) => Object.defineProperty(o, 'x', { value: 1 });`,
  ],
  [
    'prototipos',
    'Object.defineProperties',
    `export const c = (o: object) => Object.defineProperties(o, {});`,
  ],
  [
    'prototipos',
    'Object.setPrototypeOf',
    `export const c = (o: object) => Object.setPrototypeOf(o, null);`,
  ],
  [
    'prototipos',
    'Reflect.defineProperty',
    `export const c = (o: object) => Reflect.defineProperty(o, 'x', {});`,
  ],
  [
    'prototipos',
    'Reflect.setPrototypeOf',
    `export const c = (o: object) => Reflect.setPrototypeOf(o, null);`,
  ],
  ['prototipos', 'asignar __proto__', `export const c = (o: any) => { o.__proto__ = {}; };`],
  ['prototipos', '__proto__ en un literal', `export const o = { __proto__: { x: 1 } };`],
  ['prototipos', 'desestructurar defineProperty', `export const { defineProperty } = Object;`],
  [
    'prototipos',
    '__defineGetter__',
    `export const c = (o: any) => o.__defineGetter__('x', () => 1);`,
  ],
  ['prototipos', 'asignar a Object.prototype', `(Object.prototype as any).x = 1;\n`],
  ['prototipos', 'asignar a Array.prototype', `(Array.prototype as any).push = () => 0;\n`],
  ['prototipos', 'Array.prototype con corchetes', `(Array['prototype'] as any).map = () => [];\n`],
  ['prototipos', 'reasignar Object.prototype', `(Object as any).prototype = {};\n`],
  [
    'prototipos',
    'Object.assign sobre Object.prototype',
    `Object.assign(Object.prototype, { x: 1 });\n`,
  ],
  ['prototipos', 'asignación compuesta', `(Object.prototype as any).x ||= 1;\n`],
  // escritura en sequelize.options
  ['options', 'dialectOptions', `export const c = (s: any) => { s.options.dialectOptions = {}; };`],
  ['options', 'minifyAliases', `export const c = (s: any) => { s.options.minifyAliases = true; };`],
  ['options', 'query', `export const c = (s: any) => { s.options.query = { raw: true }; };`],
  ['options', 'reasignar options', `export const c = (s: any) => { s.options = {}; };`],
  [
    'options',
    'ruta más profunda',
    `export const c = (s: any) => { s.options.dialectOptions.x = 1; };`,
  ],
  [
    'options',
    'cadena de la instancia',
    `export class C { constructor(private readonly sequelize: any) {} f() { this.sequelize.options.query = {}; } }`,
  ],
  ['options', 'con corchetes', `export const c = (s: any) => { s['options'].query = {}; };`],
  [
    'options',
    'con corchetes y texto armado',
    `export const c = (s: any) => { s['opt' + 'ions'].query = {}; };`,
  ],
  [
    'options',
    'con un cast',
    `export const c = (s: unknown) => { (s as any).options.dialectOptions = {}; };`,
  ],
  ['options', 'asignación compuesta', `export const c = (s: any) => { s.options.query ??= {}; };`],
  ['options', 'delete', `export const c = (s: any) => { delete s.options.query; };`],
  [
    'options',
    'Object.assign',
    `export const c = (s: any) => Object.assign(s.options, { query: {} });`,
  ],
  ['options', 'Reflect.set', `export const c = (s: any) => Reflect.set(s.options, 'query', {});`],
  [
    'options',
    'asignación por desestructuración',
    `export const c = (s: any) => { [s.options.query] = [{}]; };`,
  ],
  [
    'options',
    'this.options.x (opciones de un modelo)',
    `export class C { f() { this.options.query = {}; } }`,
  ],
  // importar rutas internas de sequelize y pg
  [
    'pg',
    "import { Client } from 'pg'",
    `import { Client } from 'pg';\nexport const c = new Client();\n`,
  ],
  ['pg', "import type from 'pg'", `import type { Client } from 'pg';\nexport type C = Client;\n`],
  ['pg', "import * as from 'pg'", `import * as pg from 'pg';\nexport { pg };\n`],
  ['pg', "reexporte de 'pg'", `export { Pool } from 'pg';\n`],
  ['pg', "export * de 'pg'", `export * from 'pg';\n`],
  ['pg', 'pg/lib/client', `import Client from 'pg/lib/client';\nexport { Client };\n`],
  ['pg', 'pg-pool', `import Pool from 'pg-pool';\nexport { Pool };\n`],
  ['pg', 'pg-native', `import Native from 'pg-native';\nexport { Native };\n`],
  ['pg', "require('pg')", `export const pg = require('pg');\n`],
  ['pg', "import('pg')", `export const pg = () => import('pg');\n`],
  ['pg', 'plantilla', 'export const pg = () => import(`pg`);\n'],
  ['pg', "require('pg') armado por concatenación", `export const pg = require('p' + 'g');\n`],
  ['pg', 'import pg = require()', `import pg = require('pg');\nexport { pg };\n`],
  ['pg', "import('pg') de tipos", `export type P = typeof import('pg');\n`],
  [
    'sequelize/lib',
    'sequelize/lib/utils/sql',
    `import { injectReplacements } from 'sequelize/lib/utils/sql';\nexport { injectReplacements };\n`,
  ],
  [
    'sequelize/lib',
    'sequelize/lib/model',
    `import Model from 'sequelize/lib/model';\nexport { Model };\n`,
  ],
  [
    'sequelize/lib',
    'sequelize/lib/dialects/postgres/connection-manager',
    `export const c = () => import('sequelize/lib/dialects/postgres/connection-manager');\n`,
  ],
  [
    'sequelize/lib',
    "require('sequelize/lib/…')",
    `export const m = require('sequelize/lib/model');\n`,
  ],
  ['sequelize/lib', "reexporte de 'sequelize/lib/…'", `export * from 'sequelize/lib/utils';\n`],
  // opciones de llamada
  ['opciones', 'logging', `export const o = { logging: console.log };`],
  ['opciones', 'logging abreviado', `export const f = (logging: () => void) => ({ logging });`],
  ['opciones', "'logging' entre comillas", `export const o = { 'logging': console.log };`],
  ['opciones', 'searchPath', `export const o = { searchPath: 'otra_empresa' };`],
  ['opciones', 'minifyAliases', `export const o = { minifyAliases: true };`],
  ['opciones', 'includeAliases', `export const o = { includeAliases: true };`],
  ['opciones', 'completesTransaction', `export const o = { completesTransaction: true };`],
  ['opciones', 'clave calculada', `export const o = { ['search' + 'Path']: 'x' };`],
  [
    'opciones',
    'asignada después',
    `export const c = (o: any) => { o.completesTransaction = true; };`,
  ],
];

describe('regla de acceso crudo · cada patrón prohibido falla en src/modulos', () => {
  it.each(PROHIBIDOS)('%s · %s', async (_grupo, _forma, codigo) => {
    const lista = await errores(MODULO, codigo);
    expect(lista.length).toBeGreaterThan(0);
    // El mensaje explica por qué, en español, y remite a la historia.
    for (const m of lista) expect(m.message).toContain('spec 001');
  });

  it('la lista cubre todos los patrones de la regla', () => {
    const grupos = new Set(PROHIBIDOS.map(([g]) => g));
    for (const g of [
      'connectionManager',
      '.connection',
      'async_hooks',
      'hooks',
      'prototipos',
      'options',
      'pg',
      'sequelize/lib',
      'opciones',
    ]) {
      expect(grupos.has(g), g).toBe(true);
    }
  });
});

describe('regla de acceso crudo · alcance', () => {
  const LEGITIMO = `
import { Injectable } from '@nestjs/common';
import type { PgBoss } from 'pg-boss';
import { Op, type Transaction } from 'sequelize';

@Injectable()
export class Servicio {
  private options: Record<string, unknown>;
  constructor(opciones: Record<string, unknown>) {
    this.options = opciones;
  }
  async buscar(modelo: any, transaction: Transaction, boss?: PgBoss) {
    const options = { where: { id: { [Op.eq]: 1 } }, transaction };
    const conexion = 'connection string';
    const tiene = Object.prototype.hasOwnProperty.call(options, 'where');
    const copia = Object.assign({}, options);
    const claves = Object.keys(copia).concat(String(conexion), String(tiene), String(boss));
    return { filas: await modelo.findAll(options), claves, por: options['where'] };
  }
}
`;

  it('un fragmento legítimo de un módulo no da error', async () => {
    expect(await errores(MODULO, LEGITIMO)).toEqual([]);
  });

  it('el archivo de la carga del padrón puede importar pg, pero no otras rutas de pg ni de Sequelize', async () => {
    const padron = 'src/modulos/facturacion/padron/carga-padron.ts';
    expect(
      await errores(padron, `import { Client } from 'pg';\nexport const c = new Client();\n`),
    ).toEqual([]);
    expect(
      (await errores(padron, `import Client from 'pg/lib/client';\nexport { Client };\n`)).length,
    ).toBeGreaterThan(0);
    expect(
      (await errores(padron, `export const o = { logging: console.log };`)).length,
    ).toBeGreaterThan(0);
    // Otro archivo del mismo módulo sí falla.
    expect(
      (
        await errores(
          'src/modulos/facturacion/padron/otro.ts',
          `import { Client } from 'pg';\nexport const c = new Client();\n`,
        )
      ).length,
    ).toBeGreaterThan(0);
  });

  it.each([
    ['src/modulos/plataforma/x.ts', 'el módulo de plataforma'],
    ['src/migraciones/x.ts', 'las migraciones'],
    ['src/main.ts', 'el arranque'],
    ['src/config/x.ts', 'la configuración'],
    ['src/modulos/ventas/x.tsx', 'un archivo tsx'],
  ])('%s (%s) también queda cubierto', async (archivo) => {
    const lista = await errores(archivo, `export const c = (s: any) => s.connectionManager;`);
    expect(lista.length).toBeGreaterThan(0);
  });

  it('src/nucleo/ queda fuera de la regla', async () => {
    const codigo = [
      `import { AsyncLocalStorage } from 'node:async_hooks';`,
      `import { injectReplacements } from 'sequelize/lib/utils/sql';`,
      `export const a = new AsyncLocalStorage();`,
      `export const c = (s: any) => { s.connectionManager; s.options.query = {}; s.addHook('x', () => {}); };`,
      `export const o = { logging: false };`,
      `export { injectReplacements };`,
    ].join('\n');
    expect(await errores('src/nucleo/base-de-datos/x.ts', codigo)).toEqual([]);
    expect(
      await errores(
        'src/nucleo/tiempo-real/x.ts',
        `import { Pool } from 'pg';\nexport { Pool };\n`,
      ),
    ).toEqual([]);
  });

  it('las pruebas quedan fuera de la regla', async () => {
    const codigo = `import { Client } from 'pg';\nexport const c = (s: any) => [Client, s.connectionManager, { logging: false }];\n`;
    expect(await errores('test/x.spec.ts', codigo)).toEqual([]);
  });
});
