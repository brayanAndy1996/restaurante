// spec: 001-base-multitenancy (pruebas protegidas)
//
// Regla estática de acceso crudo, tercera ronda de ataque (historia 001, criterios 22, 22b, 22c, 32b y 38e): la guarda de consultas del
// núcleo protege frente a errores de los módulos y a las opciones ordinarias de Sequelize; el acceso crudo lo prohíbe ESLint en todo
// `src/` salvo `src/nucleo/` (plugin local `herramientas/acceso-crudo/`, reglas `acceso-crudo/<nombre>`). Complementa a `regla-acceso-crudo.spec.ts` (misma técnica: la API de
// ESLint sobre fragmentos, con `filePath` en `src/modulos/x/…`; no necesita base de datos).
//
// La tercera ronda reprodujo fallas con código que pasaba el lint, porque no nombraba nada prohibido como propiedad: el nombre iba en un
// texto (`Reflect.get(x, 'connection')`) o como clave de un objeto que se vuelca sobre la transacción (`Object.assign(tx, { options })`).
// Cada fragmento de `PROHIBIDOS` debe dar error en `src/modulos/x/…`; los de `LEGITIMOS` no.
//
// - Leer por nombre `connection` o `connectionManager` con `Reflect.get(x, '…')`, también encadenado
//   (`Reflect.get(Reflect.get(s, 'dialect'), 'connectionManager')`) y con el nombre armado por concatenación o plantilla.
// - Leer el descriptor de `connectionManager` con `Object.getOwnPropertyDescriptor` (y `Reflect.getOwnPropertyDescriptor`).
// - Escribir `options`, `finished` o `connection` de una transacción con `Reflect.set(tx, 'options', o)` y con
//   `Object.assign(tx, { options: o })` (también `finished` y `connection`).
// - Hooks con `afterCommit` (`tx.afterCommit(fn)`, con corchetes, como clave de un objeto y en el atajo de modelo).
// - Controles legítimos que no deben dar error: `Object.assign({}, datos)` con claves de negocio, `Reflect.get(obj, 'nombre')`.
//
// `Object.values(tx)` y la enumeración de propiedades no se pueden ver en estático: no se prueban aquí; los cubre en efecto
// `guarda-estado-del-nucleo.spec.ts` en lo posible (modelo de amenaza acordado con el usuario).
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

/** Cada patrón prohibido: [grupo, forma, fragmento]. */
const PROHIBIDOS: Array<[string, string, string]> = [
  // Reflect.get de `connection` y `connectionManager`
  ['Reflect.get', 'connection', `export const c = (x: object) => Reflect.get(x, 'connection');`],
  [
    'Reflect.get',
    'connectionManager',
    `export const c = (x: object) => Reflect.get(x, 'connectionManager');`,
  ],
  [
    'Reflect.get',
    'connectionManager encadenado con dialect',
    `export const c = (s: object) => Reflect.get(Reflect.get(s, 'dialect') as object, 'connectionManager');`,
  ],
  [
    'Reflect.get',
    'connection con el nombre armado por concatenación',
    `export const c = (x: object) => Reflect.get(x, 'conne' + 'ction');`,
  ],
  [
    'Reflect.get',
    'connectionManager con plantilla',
    'export const c = (x: object) => Reflect.get(x, `connectionManager`);',
  ],
  // descriptor de la propiedad
  [
    'descriptor',
    'Object.getOwnPropertyDescriptor de connectionManager',
    `export const c = (s: object) => Object.getOwnPropertyDescriptor(s, 'connectionManager');`,
  ],
  [
    'descriptor',
    'Reflect.getOwnPropertyDescriptor de connectionManager',
    `export const c = (s: object) => Reflect.getOwnPropertyDescriptor(s, 'connectionManager');`,
  ],
  [
    'descriptor',
    'Object.getOwnPropertyDescriptor de connection',
    `export const c = (t: object) => Object.getOwnPropertyDescriptor(t, 'connection');`,
  ],
  // Reflect.set sobre una transacción
  [
    'Reflect.set',
    'options',
    `export const c = (tx: object, o: object) => Reflect.set(tx, 'options', o);`,
  ],
  [
    'Reflect.set',
    'finished',
    `export const c = (tx: object, v: unknown) => Reflect.set(tx, 'finished', v);`,
  ],
  [
    'Reflect.set',
    'connection',
    `export const c = (tx: object, v: unknown) => Reflect.set(tx, 'connection', v);`,
  ],
  [
    'Reflect.set',
    'options con el nombre armado por concatenación',
    `export const c = (tx: object, o: object) => Reflect.set(tx, 'opt' + 'ions', o);`,
  ],
  // Object.assign sobre una transacción
  [
    'Object.assign',
    'options',
    `export const c = (tx: object, o: object) => Object.assign(tx, { options: o });`,
  ],
  [
    'Object.assign',
    'finished',
    `export const c = (tx: object) => Object.assign(tx, { finished: undefined });`,
  ],
  [
    'Object.assign',
    'connection',
    `export const c = (tx: object, conexion: object) => Object.assign(tx, { connection: conexion });`,
  ],
  [
    'Object.assign',
    'options con un getter',
    `export const c = (tx: object) => Object.assign(tx, { options: { get readOnly() { return false; } } });`,
  ],
  [
    'Object.assign',
    'options con comillas',
    `export const c = (tx: object, o: object) => Object.assign(tx, { 'options': o });`,
  ],
  [
    'Object.assign',
    'finished con clave calculada',
    `export const c = (tx: object) => Object.assign(tx, { ['fini' + 'shed']: undefined });`,
  ],
  [
    'Object.assign',
    'options junto a claves de negocio',
    `export const c = (tx: object, o: object) => Object.assign(tx, { nombre: 'x', options: o });`,
  ],
  // hooks con afterCommit
  ['afterCommit', 'tx.afterCommit(fn)', `export const c = (tx: any) => tx.afterCommit(() => {});`],
  ['afterCommit', 'con corchetes', `export const c = (tx: any) => tx['afterCommit'](() => {});`],
  [
    'afterCommit',
    'con el nombre armado por concatenación',
    `export const c = (tx: any) => tx['after' + 'Commit'](() => {});`,
  ],
  ['afterCommit', 'como clave de un objeto', `export const o = { afterCommit: () => {} };`],
  ['afterCommit', 'como método de un objeto', `export const o = { afterCommit() {} };`],
  [
    'afterCommit',
    'en los ganchos de un modelo',
    `export const o = { hooks: { afterCommit: () => {} } };`,
  ],
  ['afterCommit', 'atajo de modelo', `export const c = (M: any) => M.afterCommit(() => {});`],
  [
    'afterCommit',
    'por addHook',
    `export const c = (tx: any) => tx.addHook('afterCommit', () => {});`,
  ],
];

describe('regla de acceso crudo · ronda 3 · cada patrón prohibido falla en src/modulos', () => {
  it.each(PROHIBIDOS)('%s · %s', async (_grupo, _forma, codigo) => {
    const lista = await errores(MODULO, codigo);
    expect(lista.length).toBeGreaterThan(0);
    // El mensaje explica por qué, en español, y remite a la historia.
    for (const m of lista) expect(m.message).toContain('spec 001');
  });

  it('la lista cubre todas las vías de la ronda', () => {
    const grupos = new Set(PROHIBIDOS.map(([g]) => g));
    for (const g of ['Reflect.get', 'descriptor', 'Reflect.set', 'Object.assign', 'afterCommit']) {
      expect(grupos.has(g), g).toBe(true);
    }
  });

  it.each([
    ['src/modulos/plataforma/x.ts', 'el módulo de plataforma'],
    ['src/main.ts', 'el arranque'],
    ['src/modulos/ventas/x.tsx', 'un archivo tsx'],
  ])('%s (%s) también queda cubierto', async (archivo) => {
    const lista = await errores(
      archivo,
      `export const c = (x: object) => Reflect.get(x, 'connection');`,
    );
    expect(lista.length).toBeGreaterThan(0);
  });
});

/** Usos legítimos de las mismas funciones: no deben dar error. */
const LEGITIMOS: Array<[string, string]> = [
  [
    'Object.assign({}, datos) con claves de negocio',
    `export const c = (datos: object) => Object.assign({}, datos, { nombre: 'Sede', total: 10 });`,
  ],
  [
    'Object.assign sobre un destino propio con claves de negocio',
    `export const c = (destino: Record<string, unknown>) => Object.assign(destino, { estado: 'abierta', mesa: 3 });`,
  ],
  ['Reflect.get(obj, nombre)', `export const c = (obj: object) => Reflect.get(obj, 'nombre');`],
  [
    'Reflect.get con una variable',
    `export const c = (obj: object, clave: string) => Reflect.get(obj, clave);`,
  ],
  [
    'Reflect.set de una clave de negocio',
    `export const c = (obj: object) => Reflect.set(obj, 'total', 10);`,
  ],
  [
    'Object.getOwnPropertyDescriptor de una clave de negocio',
    `export const c = (obj: object) => Object.getOwnPropertyDescriptor(obj, 'nombre');`,
  ],
];

describe('regla de acceso crudo · ronda 3 · alcance', () => {
  it.each(LEGITIMOS)('%s no da error', async (_forma, codigo) => {
    expect(await errores(MODULO, codigo)).toEqual([]);
  });

  it('src/nucleo/ queda fuera de la regla', async () => {
    const codigo = [
      `export const a = (x: object) => Reflect.get(x, 'connection');`,
      `export const b = (s: object) => Object.getOwnPropertyDescriptor(s, 'connectionManager');`,
      `export const c = (tx: object, o: object) => Reflect.set(tx, 'options', o);`,
      `export const d = (tx: object) => Object.assign(tx, { finished: undefined });`,
    ].join('\n');
    expect(await errores('src/nucleo/base-de-datos/x.ts', codigo)).toEqual([]);
  });

  it('las pruebas quedan fuera de la regla', async () => {
    const codigo = `export const c = (tx: object) => Object.assign(tx, { finished: undefined, options: {} });\n`;
    expect(await errores('test/x.spec.ts', codigo)).toEqual([]);
  });
});
