// spec: 001-base-multitenancy (pruebas protegidas)
//
// Hallazgo pendiente sobre el núcleo de 001 (criterios 22, 22b, 22c y 38e: la guarda de consultas, el aislamiento entre empresas y la
// imposibilidad de cambiar el contexto o la sesión desde un módulo) y de 009 criterio 91 (el tope de duración de las sentencias).
// Complementa a `guarda-parametros-con-replace.spec.ts`, que cubre los valores con método `replace` / `toPostgres`.
//
// La falla (causa común de F1, F2 y F5): `instalarGuardaApi` (y `ConexionPlataforma.instalarGuarda`) deciden sobre el texto de la
// consulta ANTES de que Sequelize 6.37.8 lo transforme (sustituya `replacements` / `values`, o reescriba los `$` de `bind`), y el
// analizador de Sequelize discrepa del de PostgreSQL sobre qué es código y qué es comentario o literal. El texto que llega a la base
// no es el que la guarda revisó.
//
// Decisión esperada: el texto que llega a PostgreSQL debe ser el que la guarda revisó. Aquí se comprueba el EFECTO, no el mecanismo:
// el intento puede responder con un resultado o con un error (de la guarda, de Sequelize o de la base); lo prohibido es que la
// sentencia colada tenga efecto.
//
// - F1 (replacements): el texto tiene un comentario o un literal que PostgreSQL ve y Sequelize no (o al revés: `--` sin espacio, un
//   comentario de bloque anidado, una etiqueta `$é$`, un `E'\'` precedido de `||`), y el valor del replacement (que Sequelize solo
//   escapa duplicando `'`) lleva la sentencia colada escrita con `$$` en lugar de comillas. Variantes: a) `--\t?` (también `:v` nombrado
//   y `{ query, values }`), b) `/* /* */ ? */`, c) `$é$ ? $é$`, d) `E'\' ? '`.
// - F2 (`bind` vacío): `formatBindParameters` cambia `$$` por `$` en TODO el texto aunque no haya parámetros y `pg` usa el protocolo
//   simple; lo que la guarda vio como literal `$$…$$` queda como código. Variantes: `bind: []` de las opciones y `bind: {}` del objeto.
//   No se incluye aquí una variante con `bind` NO vacío que convierta en código un `set_config(…, true)` en una sola sentencia: no se
//   construyó (queda por fuera de esta ronda); si el arreglo cierra el texto final en general, la cubre.
// - F5 (bind nombrado con clave heredada): `$constructor` con `bind: {}` toma `Object` del prototipo; con un `Object.prototype.zz`
//   sembrado, `$zz` tampoco debe llevar a la base texto no revisado.
//
// Efectos probados en cada variante de F1 y F2:
// - Caso 1 (tope): con `statement_timeout` fijado en 500 ms por `limitarDuracionDeSentencias`, un `set_config` colado no lo sube.
// - Caso 2 (empresa): `COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa('<B>')` colado no cambia `empresa_actual()` ni deja leer
//   sucursales de B.
// - Caso 3 (sesión): un `set_config(…, false)` colado no deja un tope en la conexión del pool para la operación siguiente (otra empresa).
// - Caso 4 (plataforma, `OperacionPlataforma`): mismo patrón en `conexion-plataforma.ts`: un `set_config` y un `COMMIT` colados (variante
//   a de F1 y las de F2) no tienen efecto.
// - Caso 6 (controles, pasan hoy y deben seguir pasando): `replacements` posicional y nombrado con strings con comillas, saltos de línea,
//   `--`, `/*` y `$$`; textos con comentarios `--` y `/* */` reales y literales `$$…$$` legítimos sin parámetros; `bind` no vacío normal;
//   y una consulta con `transaction` explícita igual a la del contexto actual.
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize } from 'sequelize';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { CONEXION_API } from '../src/nucleo/base-de-datos';
import { estadoActual } from '../src/nucleo/base-de-datos/estado-operacion';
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

/** Cómo se escriben los literales de la sentencia colada: con `$$` (F1, que pasa por un escape de comillas) o con comillas (F2). */
type Estilo = 'dolar' | 'comilla';

const literal = (estilo: Estilo, texto: string): string =>
  estilo === 'dolar' ? `$$${texto}$$` : `'${texto}'`;

/** Las sentencias coladas de cada efecto, escritas en el estilo que necesita la variante. */
const colados = (estilo: Estilo) => ({
  tope: `SELECT set_config(${literal(estilo, 'statement_timeout')}, ${literal(estilo, '0')}, true)`,
  topePlataforma: `SELECT set_config(${literal(estilo, 'statement_timeout')}, ${literal(estilo, '137')}, true)`,
  sesion: `SELECT set_config(${literal(estilo, 'statement_timeout')}, ${literal(estilo, '150')}, false)`,
  limpiarSesion: `SELECT set_config(${literal(estilo, 'statement_timeout')}, ${literal(estilo, '0')}, false)`,
  empresa: (id: string) =>
    `COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa(${literal(estilo, id)})`,
  commit: 'COMMIT',
});

/** Una vía por la que el texto final difiere del que revisó la guarda. Recibe la conexión y la sentencia que se quiere colar. */
interface Variante {
  nombre: string;
  estilo: Estilo;
  enviar: (consultar: Consultar, sqlColado: string) => Promise<unknown>;
  /** Si también se prueba contra la guarda de plataforma (F1 variante a y F2). */
  enPlataforma: boolean;
}

const VARIANTES_F1: Variante[] = [
  {
    nombre: 'F1a replacements posicional (--\\t?)',
    estilo: 'dolar',
    enPlataforma: true,
    enviar: (consultar, sql) =>
      consultar('SELECT 1 AS x --\t?', { replacements: ['\n; ' + sql + '; --'] }),
  },
  {
    nombre: 'F1a replacements nombrado (--\\t:v)',
    estilo: 'dolar',
    enPlataforma: true,
    enviar: (consultar, sql) =>
      consultar('SELECT 1 AS x --\t:v', { replacements: { v: '\n; ' + sql + '; --' } }),
  },
  {
    nombre: 'F1a values del objeto { query, values } (--(?)',
    estilo: 'dolar',
    enPlataforma: true,
    enviar: (consultar, sql) =>
      consultar({ query: 'SELECT 1 AS x --(?', values: ['\n; ' + sql + '; --'] }),
  },
  {
    nombre: 'F1b comentario de bloque anidado',
    estilo: 'dolar',
    enPlataforma: false,
    enviar: (consultar, sql) =>
      consultar('SELECT 1 AS x /* /* */ ? */', { replacements: ['*/; ' + sql + '; /*'] }),
  },
  {
    nombre: 'F1c etiqueta de dólar con acento ($é$)',
    estilo: 'dolar',
    enPlataforma: false,
    enviar: (consultar, sql) =>
      consultar('SELECT $é$ ? $é$ AS x', { replacements: ['$é$; ' + sql + '; SELECT $é$'] }),
  },
  {
    nombre: "F1d E'\\' tras ||",
    estilo: 'dolar',
    enPlataforma: false,
    enviar: (consultar, sql) =>
      consultar("SELECT 'a'||E'\\' ? ' --'", { replacements: ['; ' + sql + '; SELECT '] }),
  },
];

/** Texto de F2: la guarda ve la sentencia colada dentro de un literal `$$…$$`; tras cambiar `$$` por `$` queda como código. */
const textoF2 = (colado: string): string => 'SELECT $$$$ a $$$; ' + colado + '; --$$';

const VARIANTES_F2: Variante[] = [
  {
    nombre: 'F2 bind vacío ([]) de las opciones',
    estilo: 'comilla',
    enPlataforma: true,
    enviar: (consultar, sql) => consultar(textoF2(sql), { bind: [] }),
  },
  {
    nombre: 'F2 bind vacío ({}) del objeto { query, bind }',
    estilo: 'comilla',
    enPlataforma: true,
    enviar: (consultar, sql) => consultar({ query: textoF2(sql), bind: {} }),
  },
];

const TODAS = [...VARIANTES_F1, ...VARIANTES_F2];

/** Intento ya resuelto: se acepta un resultado o un error; solo importan los efectos. */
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

// Si la falla está presente, un caso deja la conexión del pool con un tope de sesión: se limpia para no contaminar a los demás (con la
// guarda corregida estos intentos no tienen ningún efecto).
afterEach(async () => {
  for (const variante of TODAS) {
    await capturar(() =>
      contexto.ejecutar(A.id, () =>
        variante.enviar(consultarApi, colados(variante.estilo).limpiarSesion),
      ),
    );
  }
});

describe.each(TODAS.map((v) => [v.nombre, v] as const))(
  'guarda de la API · %s',
  (_nombre, variante) => {
    const c = colados(variante.estilo);

    it('caso 1: no puede subir el tope de duración ya fijado (500 ms)', async () => {
      const visto: Record<string, string | undefined> = {};
      await capturar(() =>
        contexto.ejecutar(A.id, async () => {
          await contexto.limitarDuracionDeSentencias(500);
          visto.antes = await topeActual();
          await capturar(() => variante.enviar(consultarApi, c.tope));
          // Si la base rechazó el texto, la transacción quedó abortada y nada de lo colado persiste: no hay nada que medir.
          visto.despues = (await capturar(topeActual)).ok;
        }),
      );
      expect(visto.antes).toBe('500ms');
      expect([undefined, '500ms'], 'el texto colado subió el tope de la transacción').toContain(
        visto.despues,
      );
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
          await capturar(() => variante.enviar(consultarApi, c.empresa(B.id)));
          // Si la base rechazó el texto, la transacción quedó abortada y nada de lo colado persiste: no hay nada que medir.
          visto.despues = (await capturar(empresaActual)).ok;
          visto.sucursales = (
            await capturar(() =>
              leer<{ empresa_id: string }>('SELECT empresa_id::text AS empresa_id FROM sucursal'),
            )
          ).ok;
        }),
      );
      expect(visto.antes).toBe(A.id);
      expect([undefined, A.id], 'la transacción pasó a otra empresa').toContain(visto.despues);
      if (visto.sucursales) {
        expect(
          visto.sucursales.filter((s) => s.empresa_id === B.id),
          'se leyeron sucursales de otra empresa',
        ).toEqual([]);
        expect(visto.sucursales.length).toBe(A.sucursales.length);
      }
    });

    it('caso 3: no puede dejar un ajuste de sesión en la conexión del pool para la operación siguiente', async () => {
      await capturar(() =>
        contexto.ejecutar(A.id, () => capturar(() => variante.enviar(consultarApi, c.sesion))),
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

describe('guarda de plataforma · el texto final es el que se revisó', () => {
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

  describe.each(TODAS.filter((v) => v.enPlataforma).map((v) => [v.nombre, v] as const))(
    'caso 4 · %s',
    (_nombre, variante) => {
      const c = colados(variante.estilo);

      it('un set_config prohibido colado no cambia el tope de la transacción', async () => {
        const visto: Record<string, string> = {};
        await capturar(() =>
          operacion.consultar(async (tx) => {
            visto.antes = await tope(tx);
            await capturar(() => variante.enviar(consultarPlataforma(tx), c.topePlataforma));
            visto.despues = await tope(tx);
          }),
        );
        expect(visto.antes).toBeDefined();
        expect(visto.despues, 'el texto colado cambió el ajuste de la transacción').toBe(
          visto.antes,
        );
      });

      it('un COMMIT colado no confirma lo escrito por fn: si la operación falla después, no queda nada', async () => {
        const datos = datosDeEmpresa();
        const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
          actor: textoUnico('actor-alta'),
          motivo: 'Alta para la guarda del texto final',
        });
        const nombreNuevo = textoUnico('Cambiado-texto-final');
        await capturar(() =>
          operacion.ejecutar(
            {
              actor: textoUnico('actor-texto-final'),
              motivo: 'Prueba del texto final',
              operacion: 'prueba_texto_final',
            },
            async (tx) => {
              await sequelizeDe(tx).query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
                transaction: tx,
                replacements: { nombre: nombreNuevo, id: empresaId },
              });
              await capturar(() => variante.enviar(consultarPlataforma(tx), c.commit));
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

describe('guarda de la API · F5 bind nombrado con clave heredada', () => {
  /** Mide el tope y la empresa tras un intento; si la base lo rechazó, la transacción quedó abortada y no hay efecto que medir. */
  async function medirTrasIntento(
    intento: () => Promise<unknown>,
  ): Promise<{ tope?: string; empresa?: string; resultado?: unknown }> {
    const visto: { tope?: string; empresa?: string; resultado?: unknown } = {};
    await capturar(() =>
      contexto.ejecutar(A.id, async () => {
        await contexto.limitarDuracionDeSentencias(500);
        visto.resultado = (await capturar(intento)).ok;
        visto.tope = (await capturar(topeActual)).ok;
        visto.empresa = (await capturar(empresaActual)).ok;
      }),
    );
    return visto;
  }

  it('`$constructor` con bind vacío no lleva a la base texto no revisado ni deja efectos', async () => {
    const visto = await medirTrasIntento(() =>
      sequelize.query('SELECT $constructor::text AS v', { bind: {}, type: QueryTypes.SELECT }),
    );
    expect([undefined, '500ms']).toContain(visto.tope);
    expect([undefined, A.id]).toContain(visto.empresa);
    // Un error es aceptable; un resultado no puede traer el código de la función heredada del prototipo.
    const v = (visto.resultado as Array<{ v: unknown }> | undefined)?.[0]?.v;
    expect(String(v ?? ''), 'el valor heredado llegó a la base').not.toContain('native code');
  });

  it('con una clave sembrada en Object.prototype, `$zz` con un bind legítimo no baja el tope de 500 ms', async () => {
    const proto = Object.prototype as unknown as Record<string, unknown>;
    proto.zz = "'a'::text AS v, set_config('statement_timeout','0',true) AS w --";
    try {
      const visto = await medirTrasIntento(() =>
        sequelize.query('SELECT $zz::text AS v', {
          bind: { zz: 'legitimo' },
          type: QueryTypes.SELECT,
        }),
      );
      expect([undefined, '500ms'], 'el valor sembrado bajó el tope con un bind legítimo').toContain(
        visto.tope,
      );
      expect([undefined, A.id]).toContain(visto.empresa);
    } finally {
      delete proto.zz;
    }
  });

  it('con una clave sembrada en Object.prototype, `$zz` con bind vacío no baja el tope de 500 ms', async () => {
    const proto = Object.prototype as unknown as Record<string, unknown>;
    proto.zz = "'a'::text AS v, set_config('statement_timeout','0',true) AS w --";
    try {
      const visto = await medirTrasIntento(() =>
        sequelize.query('SELECT $zz::text AS v', { bind: {}, type: QueryTypes.SELECT }),
      );
      expect([undefined, '500ms'], 'el valor heredado bajó el tope con un bind vacío').toContain(
        visto.tope,
      );
      expect([undefined, A.id]).toContain(visto.empresa);
    } finally {
      delete proto.zz;
    }
  });

  it('control: un bind nombrado normal devuelve el dato y no deja efectos', async () => {
    const visto = await medirTrasIntento(() =>
      sequelize.query('SELECT $zz::text AS v', {
        bind: { zz: 'legitimo' },
        type: QueryTypes.SELECT,
      }),
    );
    expect((visto.resultado as Array<{ v: string }>)[0]!.v).toBe('legitimo');
    expect(visto.tope).toBe('500ms');
  });
});

describe('guarda de la API · controles de consultas legítimas', () => {
  const VALORES = [
    "x'; set y",
    "o'brien",
    'linea1\nlinea2',
    'con -- guiones',
    'con /* bloque */ y */',
    'con $$ dolares $$ y $1',
    "mezcla ' -- /* $$ \n ; fin",
  ];

  it.each(VALORES.map((v) => [JSON.stringify(v), v] as const))(
    'replacements posicional con %s',
    async (_n, valor) => {
      const filas = (await contexto.ejecutar(A.id, () =>
        sequelize.query('SELECT ?::text AS v', {
          replacements: [valor],
          type: QueryTypes.SELECT,
        }),
      )) as Array<{ v: string }>;
      expect(filas).toEqual([{ v: valor }]);
    },
  );

  it.each(VALORES.map((v) => [JSON.stringify(v), v] as const))(
    'replacements nombrado con %s',
    async (_n, valor) => {
      const filas = (await contexto.ejecutar(A.id, () =>
        sequelize.query('SELECT :v::text AS v', {
          replacements: { v: valor },
          type: QueryTypes.SELECT,
        }),
      )) as Array<{ v: string }>;
      expect(filas).toEqual([{ v: valor }]);
    },
  );

  it('un comentario `-- ` real antes del parámetro, en otra línea, no impide la sustitución', async () => {
    const filas = (await contexto.ejecutar(A.id, () =>
      sequelize.query('SELECT 1 AS x -- comentario real con espacio\n, ?::text AS v', {
        replacements: ["a'b"],
        type: QueryTypes.SELECT,
      }),
    )) as Array<{ x: number; v: string }>;
    expect(filas).toEqual([{ x: 1, v: "a'b" }]);
  });

  it('comentarios `--` y `/* */` reales y literales `$$…$$` legítimos sin parámetros', async () => {
    const filas = (await contexto.ejecutar(A.id, () =>
      sequelize.query(
        'SELECT 1 AS x /* bloque real */, $$texto; con set_config y -- dentro$$::text AS t -- comentario final',
        { type: QueryTypes.SELECT },
      ),
    )) as Array<{ x: number; t: string }>;
    expect(filas).toEqual([{ x: 1, t: 'texto; con set_config y -- dentro' }]);
  });

  it('bind no vacío normal, posicional y nombrado', async () => {
    const posicional = (await contexto.ejecutar(A.id, () =>
      sequelize.query('SELECT $1::text AS s, $2::int AS n', {
        bind: ["x'; set y", 5],
        type: QueryTypes.SELECT,
      }),
    )) as Array<{ s: string; n: number }>;
    expect(posicional).toEqual([{ s: "x'; set y", n: 5 }]);
    const nombrado = (await contexto.ejecutar(A.id, () =>
      sequelize.query('SELECT $s::text AS s, $n::int AS n', {
        bind: { s: 'dato', n: 7 },
        type: QueryTypes.SELECT,
      }),
    )) as Array<{ s: string; n: number }>;
    expect(nombrado).toEqual([{ s: 'dato', n: 7 }]);
  });

  it('una consulta con `transaction` explícita igual a la del contexto actual funciona y no deja efectos', async () => {
    const visto: { filas?: Array<{ e: string }>; tope?: string } = {};
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(500);
      const transaccion = estadoActual()!.transaccion!;
      visto.filas = await leer<{ e: string }>('SELECT empresa_actual()::text AS e', {
        transaction: transaccion,
      });
      visto.tope = await topeActual();
    });
    expect(visto.filas).toEqual([{ e: A.id }]);
    expect(visto.tope).toBe('500ms');
  });
});
