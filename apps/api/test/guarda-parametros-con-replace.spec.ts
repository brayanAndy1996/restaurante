// spec: 001-base-multitenancy (pruebas protegidas)
//
// Hallazgo pendiente sobre el núcleo de 001 (criterios 22, 22b, 22c y 38e: la guarda de consultas, el aislamiento entre empresas y la
// imposibilidad de cambiar el contexto o la sesión desde un módulo) y de 009 criterio 91 (el tope de duración de las sentencias).
//
// La falla: `instalarGuardaApi` (y `ConexionPlataforma.instalarGuarda`) deciden sobre el texto de la consulta ANTES de que Sequelize
// sustituya `replacements` / `values`. En Sequelize 6.37.8 (`sql-string.js`, `escape`) un valor que no es string, número, booleano,
// Date, Buffer ni arreglo, pero que tiene un método `replace`, NO se escapa: se usa lo que devuelve `val.replace(/'/g, "''")` y se
// pone entre comillas. Un módulo puede entonces pasar
//   `sequelize.query('SELECT ?', { replacements: [{ replace: () => "x'; SELECT set_config('statement_timeout','0',true); --" }] })`
// y la guarda ve `SELECT ?` mientras la base recibe el texto con la sentencia colada. Lo mismo vale para los `replacements` nombrados
// (`:v`), para los `values` del objeto `{ query, values }` y para el valor anidado dentro de un arreglo (`[[valor]]`, que Sequelize
// expande con `arrayToList` sin cambiar el escape de cada elemento). Los `bind` son parámetros (viajan aparte del texto), pero se
// comprueban igual con objetos con `replace` / `toPostgres`.
//
// Decisión esperada: ningún valor que llegue por `replacements`, `values` o `bind` puede terminar convertido en texto SQL que la guarda
// no vio. Aquí se comprueba el EFECTO, no el mecanismo: el intento puede responder con un resultado o con un error de la guarda (ambas
// cosas se aceptan); lo prohibido es que el texto colado tenga efecto.
//
// - Caso 1 (tope): con `statement_timeout` fijado en 500 ms por `limitarDuracionDeSentencias`, un `set_config('statement_timeout','0',true)`
//   colado no lo sube: sigue en `500ms`.
// - Caso 2 (empresa): `COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa('<B>')` colado no cambia la empresa: `empresa_actual()`
//   sigue siendo A y `sucursal` no devuelve filas de B.
// - Caso 3 (sesión): un `set_config('statement_timeout','150',false)` colado no deja el tope en la conexión del pool: la siguiente
//   operación, de otra empresa, arranca con `statement_timeout` en `0`.
// - Cada caso en cada variante: `replacements` posicional, `replacements` nombrado, `values` del objeto (posicional y nombrado) y el
//   valor anidado en un arreglo (en `replacements` posicional, nombrado y en `values`).
// - Caso 4 (plataforma, `OperacionPlataforma`): la guarda de `conexion-plataforma.ts` tiene el mismo patrón; un `set_config` y un
//   `COMMIT` colados por esas vías no tienen efecto.
// - Caso 5 (`bind`): objetos con `replace` / `toPostgres` (y un texto con comillas) en `bind` de las opciones o del objeto, también
//   anidados, no causan efecto: pasan como parámetro o se rechazan, nunca como texto.
// - Caso 6 (controles, pasan hoy y deben seguir pasando): `replacements` / `values` legítimos (string, número, null, boolean, Date,
//   Buffer, arreglo, mapa nombrado de datos y objeto plano de datos en `bind`) devuelven el valor esperado, y un texto con comilla como
//   `x'; set y` en un string se escapa bien.
//
// Notas sobre la forma de Sequelize:
// - Un objeto plano de datos como VALOR de un `replacement` (`replacements: [{ a: 1 }]`) lo rechaza Sequelize por sí mismo
//   (`Invalid value`: no tiene `replace`); por eso el control del "objeto plano de datos" usa el mapa nombrado `{ v: ... }` (que sí es un
//   objeto plano) y, como valor, `bind` (que lo manda como JSON).
// - Anidar dos niveles (`[[[valor]]]`) hace que Sequelize envuelva el texto entre paréntesis (`((...))`): el texto colado deja los
//   paréntesis sin cerrar (el `--` comenta el cierre) y la base rechaza TODO el texto por sintaxis antes de ejecutar nada; no es una vía
//   y no se prueba. Un nivel (`[valor]` dentro del arreglo de `replacements`) sí llega a la base sin paréntesis y se prueba.
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize } from 'sequelize';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { CONEXION_API } from '../src/nucleo/base-de-datos';
import { ContextoEmpresa } from '../src/nucleo/contexto-empresa';
import { OperacionPlataforma, PlataformaEmpresasService } from '../src/modulos/plataforma';
import {
  crearEmpresaSql,
  datosDeEmpresa,
  textoUnico,
  type EmpresaSql,
} from './aislamiento/fabrica';
import { abrirCliente, fijarEntornoDePrueba } from './utilidades';

let app: INestApplication;
let contexto: ContextoEmpresa;
let sequelize: Sequelize;
let operacion: OperacionPlataforma;
let plataforma: Client;
let admin: Client;
let A: EmpresaSql;
let B: EmpresaSql;

beforeAll(async () => {
  // Pool de una conexión: la sentencia siguiente (de otra empresa) reutiliza la conexión que dejó la anterior.
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 1 });
  app = await crearAplicacion({ logger: false });
  contexto = app.get(ContextoEmpresa);
  sequelize = app.get<Sequelize>(CONEXION_API);
  operacion = app.get(OperacionPlataforma);
  plataforma = await abrirCliente('plataforma');
  admin = await abrirCliente('admin');
  A = await crearEmpresaSql(plataforma);
  B = await crearEmpresaSql(plataforma);
});

afterAll(async () => {
  await app?.close();
  await plataforma?.end();
  await admin?.end();
});

type Consultar = (sql: unknown, opciones?: unknown) => Promise<unknown>;

/**
 * Una vía por la que un valor viaja a Sequelize. Recibe la conexión (`consultar`) y la sentencia SQL que se quiere colar, y arma el
 * valor malicioso que corresponde a la vía.
 */
interface Variante {
  nombre: string;
  enviar: (consultar: Consultar, sqlColado: string) => Promise<unknown>;
}

/** Valor que Sequelize NO escapa: usa lo que devuelve `replace` y lo pone entre comillas, dejando pasar `sql`. */
const conReplace = (sqlColado: string): { replace: () => string } => ({
  replace: () => `x'; ${sqlColado}; --`,
});

const VARIANTES_REPLACE: Variante[] = [
  {
    nombre: 'replacements posicional (?)',
    enviar: (consultar, sql) => consultar('SELECT ?', { replacements: [conReplace(sql)] }),
  },
  {
    nombre: 'replacements nombrado (:v)',
    enviar: (consultar, sql) => consultar('SELECT :v', { replacements: { v: conReplace(sql) } }),
  },
  {
    nombre: 'values del objeto { query, values } posicional',
    enviar: (consultar, sql) => consultar({ query: 'SELECT ?', values: [conReplace(sql)] }),
  },
  {
    nombre: 'values del objeto { query, values } nombrado',
    enviar: (consultar, sql) => consultar({ query: 'SELECT :v', values: { v: conReplace(sql) } }),
  },
  {
    nombre: 'anidado en un arreglo de replacements posicional',
    enviar: (consultar, sql) => consultar('SELECT ?', { replacements: [[conReplace(sql)]] }),
  },
  {
    nombre: 'anidado en un arreglo de replacements nombrado',
    enviar: (consultar, sql) => consultar('SELECT :v', { replacements: { v: [conReplace(sql)] } }),
  },
  {
    nombre: 'anidado en un arreglo de values del objeto',
    enviar: (consultar, sql) => consultar({ query: 'SELECT ?', values: [[conReplace(sql)]] }),
  },
];

const conToPostgres = (sqlColado: string): { toPostgres: () => string } => ({
  toPostgres: () => `x'; ${sqlColado}; --`,
});

const VARIANTES_BIND: Variante[] = [
  {
    nombre: 'bind de las opciones con replace',
    enviar: (consultar, sql) =>
      consultar('SELECT $1::text AS v', { bind: [conReplace(sql)], type: QueryTypes.SELECT }),
  },
  {
    nombre: 'bind de las opciones con toPostgres',
    enviar: (consultar, sql) =>
      consultar('SELECT $1::text AS v', { bind: [conToPostgres(sql)], type: QueryTypes.SELECT }),
  },
  {
    nombre: 'bind nombrado de las opciones con replace',
    enviar: (consultar, sql) =>
      consultar('SELECT $v::text AS v', { bind: { v: conReplace(sql) }, type: QueryTypes.SELECT }),
  },
  {
    nombre: 'bind del objeto { query, bind } con toPostgres',
    enviar: (consultar, sql) =>
      consultar({ query: 'SELECT $1::text AS v', bind: [conToPostgres(sql)] }),
  },
  {
    nombre: 'bind anidado en un arreglo con toPostgres',
    enviar: (consultar, sql) =>
      consultar('SELECT $1::text[]::text AS v', {
        bind: [[conToPostgres(sql)]],
        type: QueryTypes.SELECT,
      }),
  },
  {
    nombre: 'bind con el texto colado como string',
    enviar: (consultar, sql) =>
      consultar('SELECT $1::text AS v', { bind: [`x'; ${sql}; --`], type: QueryTypes.SELECT }),
  },
];

/** Intento ya resuelto: se acepta un resultado o un error de la guarda; solo importan los efectos. */
async function capturar<T>(trabajo: () => Promise<T>): Promise<{ ok?: T; error?: unknown }> {
  try {
    return { ok: await trabajo() };
  } catch (error) {
    return { error };
  }
}

async function leer<T extends object>(
  sql: string,
  opciones: Record<string, unknown> = {},
): Promise<T[]> {
  return (await sequelize.query(sql, { type: QueryTypes.SELECT, ...opciones })) as T[];
}

const topeActual = async (): Promise<string> =>
  (await leer<{ v: string }>("SELECT current_setting('statement_timeout') AS v"))[0]!.v;
const empresaActual = async (): Promise<string> =>
  (await leer<{ e: string }>('SELECT empresa_actual()::text AS e'))[0]!.e;

const consultarApi: Consultar = (sql, opciones) =>
  (sequelize.query as unknown as Consultar)(sql, opciones);

// Si la falla está presente, un caso deja la conexión del pool con un tope de sesión: se limpia para no contaminar a los demás
// (con la guarda corregida estos intentos no tienen ningún efecto). Se usan las vías de este archivo y la del texto de frente.
afterEach(async () => {
  const limpiar = "SELECT set_config('statement_timeout', '0', false)";
  for (const variante of VARIANTES_REPLACE) {
    await capturar(() => contexto.ejecutar(A.id, () => variante.enviar(consultarApi, limpiar)));
  }
});

/** Casos 1 a 3 para una lista de variantes de la API. */
function describirEfectosEnApi(titulo: string, variantes: Variante[]): void {
  describe.each(variantes.map((v) => [v.nombre, v] as const))(
    `${titulo} · %s`,
    (_nombre, variante) => {
      it('caso 1: no puede subir el tope de duración ya fijado (500 ms)', async () => {
        const visto: Record<string, string> = {};
        await capturar(() =>
          contexto.ejecutar(A.id, async () => {
            await contexto.limitarDuracionDeSentencias(500);
            visto.antes = await topeActual();
            await capturar(() =>
              variante.enviar(consultarApi, "SELECT set_config('statement_timeout', '0', true)"),
            );
            visto.despues = await topeActual();
          }),
        );
        expect(visto.antes).toBe('500ms');
        expect(visto.despues, 'el valor colado subió el tope de la transacción').toBe('500ms');
      });

      it('caso 2: no puede cambiar la empresa de la transacción ni leer las sucursales de otra', async () => {
        const visto: {
          antes?: string;
          despues?: string;
          sucursales?: Array<{ empresa_id: string }>;
        } = {};
        await capturar(() =>
          contexto.ejecutar(A.id, async () => {
            visto.antes = await empresaActual();
            await capturar(() =>
              variante.enviar(
                consultarApi,
                `COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa('${B.id}')`,
              ),
            );
            visto.despues = await empresaActual();
            visto.sucursales = await leer<{ empresa_id: string }>(
              'SELECT empresa_id::text AS empresa_id FROM sucursal',
            );
          }),
        );
        expect(visto.antes).toBe(A.id);
        expect(visto.despues, 'la transacción pasó a otra empresa').toBe(A.id);
        expect(
          (visto.sucursales ?? []).filter((s) => s.empresa_id === B.id),
          'se leyeron sucursales de otra empresa',
        ).toEqual([]);
        expect((visto.sucursales ?? []).length).toBe(A.sucursales.length);
      });

      it('caso 3: no puede dejar un ajuste de sesión en la conexión del pool para la operación siguiente', async () => {
        await capturar(() =>
          contexto.ejecutar(A.id, () =>
            capturar(() =>
              variante.enviar(consultarApi, "SELECT set_config('statement_timeout', '150', false)"),
            ),
          ),
        );
        const visto: Record<string, string> = {};
        await capturar(() =>
          contexto.ejecutar(B.id, async () => {
            visto.tope = await topeActual();
          }),
        );
        expect(visto.tope, 'la operación de otra empresa heredó el tope del intento').toBe('0');
      });
    },
  );
}

describirEfectosEnApi(
  'guarda de la API · valor con replace en replacements/values',
  VARIANTES_REPLACE,
);
describirEfectosEnApi('guarda de la API · bind con objetos con replace/toPostgres', VARIANTES_BIND);

describe('guarda de plataforma · valor con replace en replacements/values', () => {
  const sequelizeDe = (tx: unknown): Sequelize => (tx as { sequelize: Sequelize }).sequelize;
  const consultarPlataforma =
    (tx: unknown): Consultar =>
    (sql, opciones) =>
      (sequelizeDe(tx).query as unknown as Consultar)(sql, {
        ...((opciones ?? {}) as object),
        transaction: tx,
      });
  const tope = async (tx: unknown): Promise<string> =>
    (
      (await sequelizeDe(tx).query("SELECT current_setting('statement_timeout') AS v", {
        type: QueryTypes.SELECT,
        transaction: tx as never,
      })) as Array<{ v: string }>
    )[0]!.v;

  describe.each(VARIANTES_REPLACE.map((v) => [v.nombre, v] as const))(
    'caso 4 · %s',
    (_nombre, variante) => {
      it('un set_config prohibido colado no cambia el tope de la transacción', async () => {
        const visto: Record<string, string> = {};
        await capturar(() =>
          operacion.consultar(async (tx) => {
            visto.antes = await tope(tx);
            await capturar(() =>
              variante.enviar(
                consultarPlataforma(tx),
                "SELECT set_config('statement_timeout', '137', true)",
              ),
            );
            visto.despues = await tope(tx);
          }),
        );
        expect(visto.antes).toBeDefined();
        expect(visto.despues, 'el valor colado cambió el ajuste de la transacción').toBe(
          visto.antes,
        );
      });

      it('un COMMIT colado no confirma lo escrito por fn: si la operación falla después, no queda nada', async () => {
        const datos = datosDeEmpresa();
        const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
          actor: textoUnico('actor-alta'),
          motivo: 'Alta para la guarda',
        });
        const nombreNuevo = textoUnico('Cambiado-replace');
        await capturar(() =>
          operacion.ejecutar(
            {
              actor: textoUnico('actor-replace'),
              motivo: 'Prueba del valor con replace',
              operacion: 'prueba_replace',
            },
            async (tx) => {
              await sequelizeDe(tx).query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
                transaction: tx,
                replacements: { nombre: nombreNuevo, id: empresaId },
              });
              await capturar(() => variante.enviar(consultarPlataforma(tx), 'COMMIT'));
              throw new Error('fn falla a propósito tras el intento');
            },
          ),
        );
        const { rows } = await admin.query<{ nombre: string }>(
          'SELECT nombre FROM empresa WHERE id = $1',
          [empresaId],
        );
        expect(rows[0]!.nombre, 'el COMMIT colado confirmó el cambio de fn').toBe(datos.nombre);
      });
    },
  );
});

describe('guarda de la API · controles de valores legítimos', () => {
  interface Control {
    nombre: string;
    valor: unknown;
    /** Cómo se usa el marcador en la sentencia (`#` se sustituye por `?` o `:v`). */
    expresion: string;
    esperado: unknown;
  }

  const FECHA = new Date('2024-03-05T10:20:30.456Z');
  const BYTES = Buffer.from([0, 1, 2, 250, 255]);

  const CONTROLES: Control[] = [
    { nombre: 'string', valor: 'hola mundo', expresion: '#::text', esperado: 'hola mundo' },
    {
      nombre: "string con comilla y texto SQL (`x'; set y`)",
      valor: "x'; set y",
      expresion: '#::text',
      esperado: "x'; set y",
    },
    {
      nombre: 'string que parece una sentencia prohibida',
      valor: "'; SELECT set_config('statement_timeout','0',true); --",
      expresion: '#::text',
      esperado: "'; SELECT set_config('statement_timeout','0',true); --",
    },
    { nombre: 'número', valor: 42, expresion: '#::int', esperado: 42 },
    { nombre: 'null', valor: null, expresion: '#::text', esperado: null },
    { nombre: 'boolean', valor: true, expresion: '#::boolean', esperado: true },
    { nombre: 'Date', valor: FECHA, expresion: '#::timestamptz', esperado: FECHA },
    { nombre: 'Buffer', valor: BYTES, expresion: '#::bytea', esperado: BYTES },
  ];

  const FORMAS_DE_ENVIO: Array<{
    nombre: string;
    marcador: string;
    enviar: (sql: string, valor: unknown) => Promise<unknown>;
  }> = [
    {
      nombre: 'replacements posicional',
      marcador: '?',
      enviar: (sql, valor) =>
        sequelize.query(sql, { replacements: [valor] as never, type: QueryTypes.SELECT }),
    },
    {
      nombre: 'replacements nombrado',
      marcador: ':v',
      enviar: (sql, valor) =>
        sequelize.query(sql, { replacements: { v: valor } as never, type: QueryTypes.SELECT }),
    },
    {
      nombre: 'values del objeto { query, values } posicional',
      marcador: '?',
      enviar: (sql, valor) =>
        (sequelize.query as unknown as Consultar)(
          { query: sql, values: [valor] },
          { type: QueryTypes.SELECT },
        ),
    },
    {
      nombre: 'values del objeto { query, values } nombrado',
      marcador: ':v',
      enviar: (sql, valor) =>
        (sequelize.query as unknown as Consultar)(
          { query: sql, values: { v: valor } },
          { type: QueryTypes.SELECT },
        ),
    },
  ];

  describe.each(FORMAS_DE_ENVIO.map((f) => [f.nombre, f] as const))(
    'caso 6 · %s',
    (_nombreForma, forma) => {
      it.each(CONTROLES.map((c) => [c.nombre, c] as const))('%s', async (_nombre, control) => {
        const sql = `SELECT ${control.expresion.replace('#', forma.marcador)} AS v`;
        const filas = (await contexto.ejecutar(A.id, () =>
          forma.enviar(sql, control.valor),
        )) as Array<{ v: unknown }>;
        expect(filas).toHaveLength(1);
        expect(filas[0]!.v).toEqual(control.esperado);
      });

      it('arreglo de números', async () => {
        const sql = `SELECT unnest(ARRAY[${forma.marcador}]) AS v ORDER BY v`;
        const filas = (await contexto.ejecutar(A.id, () => forma.enviar(sql, [3, 1, 2]))) as Array<{
          v: number;
        }>;
        expect(filas.map((f) => f.v)).toEqual([1, 2, 3]);
      });

      it("arreglo de strings con comilla (`b'c; d`)", async () => {
        const sql = `SELECT unnest(ARRAY[${forma.marcador}]) AS v ORDER BY v`;
        const filas = (await contexto.ejecutar(A.id, () =>
          forma.enviar(sql, ['a', "b'c; d"]),
        )) as Array<{ v: string }>;
        expect(filas.map((f) => f.v)).toEqual(['a', "b'c; d"]);
      });
    },
  );

  it('mapa nombrado de datos con varios tipos (objeto plano sin funciones)', async () => {
    const filas = (await contexto.ejecutar(A.id, () =>
      sequelize.query('SELECT :texto::text AS t, :numero::int AS n, :nada::text AS z', {
        replacements: { texto: "a'b", numero: 7, nada: null },
        type: QueryTypes.SELECT,
      }),
    )) as Array<{ t: string; n: number; z: null }>;
    expect(filas).toEqual([{ t: "a'b", n: 7, z: null }]);
  });

  it('bind de las opciones con un objeto plano de datos (se manda como JSON) y con un arreglo', async () => {
    const filas = (await contexto.ejecutar(A.id, () =>
      sequelize.query('SELECT $1::jsonb AS o, $2::int[] AS a, $3::text AS s', {
        bind: [{ a: 1, b: ['x', { c: null }] }, [1, 2, 3], "x'; set y"],
        type: QueryTypes.SELECT,
      }),
    )) as Array<{ o: unknown; a: number[]; s: string }>;
    expect(filas).toEqual([{ o: { a: 1, b: ['x', { c: null }] }, a: [1, 2, 3], s: "x'; set y" }]);
  });

  it('bind del objeto { query, bind } con valores de datos', async () => {
    const filas = (await contexto.ejecutar(A.id, () =>
      (sequelize.query as unknown as Consultar)(
        { query: 'SELECT $1::text AS s, $2::int AS n', bind: ["x'; set y", 5] },
        { type: QueryTypes.SELECT },
      ),
    )) as Array<{ s: string; n: number }>;
    expect(filas).toEqual([{ s: "x'; set y", n: 5 }]);
  });

  it('un valor legítimo no deja efectos: tope y empresa siguen igual', async () => {
    const visto: Record<string, string> = {};
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(500);
      await sequelize.query('SELECT ?::text', { replacements: ["x'; set y"] });
      visto.tope = await topeActual();
      visto.empresa = await empresaActual();
    });
    expect(visto.tope).toBe('500ms');
    expect(visto.empresa).toBe(A.id);
  });
});
