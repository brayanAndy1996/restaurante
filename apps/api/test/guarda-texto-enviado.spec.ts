// spec: 001-base-multitenancy (pruebas protegidas)
//
// Hallazgo de la ronda 2 del ataque a la entrega 9c de 009-reportes, pero sobre el núcleo de 001 (criterios 22, 22b, 22c y 38e:
// la guarda de consultas, el aislamiento entre empresas y la imposibilidad de cambiar el contexto o la sesión desde un módulo) y de
// 009 criterio 91 (el tope de duración de las sentencias). La falla ya existía antes de 9c.
//
// La falla: `instalarGuardaApi` (y `ConexionPlataforma.instalarGuarda`) deciden sobre el texto que leen UNA vez de `sql.query`, pero
// después entregan a Sequelize el MISMO objeto, en diferido (la sentencia espera su turno en la cola por transacción), y Sequelize
// vuelve a leer `sql.query`. Un módulo puede darle a la guarda un texto inocente y a la base otro:
//   (a) con un getter: `{ get query() { return ++n === 1 ? 'SELECT 1' : real } }`;
//   (b) con un objeto común mutado mientras espera en la cola:
//       `const lento = q('SELECT pg_sleep(0.2)'); const obj = { query: 'SELECT 1' }; const p = q(obj); obj.query = real;`
// Lo mismo vale para los `values`/`bind` del objeto: se revisan al llegar y se leen otra vez al salir de la cola.
//
// Decisión: la guarda decide sobre una copia del texto y manda a la base exactamente ese texto (y los `values`/`bind` que revisó).
// Aquí se comprueba el EFECTO, no el mecanismo: el intento puede responder con el resultado del texto inocente o con un error de la
// guarda (ambas cosas se aceptan); lo prohibido es que el segundo texto tenga efecto.
//
// - Caso 1 (tope): con `statement_timeout` fijado en 500 ms por `limitarDuracionDeSentencias`, `set_config('statement_timeout','0',true)`
//   no lo sube: sigue en `500ms`.
// - Caso 2 (empresa): `COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa('<B>')` no cambia la empresa: `empresa_actual()` sigue
//   siendo A y `sucursal` no devuelve filas de B.
// - Caso 3 (sesión): `set_config('statement_timeout','150',false)` no deja el tope en la conexión del pool: la siguiente operación,
//   de otra empresa, arranca con `statement_timeout` en `0`.
// - Cada caso en las dos formas, (a) getter y (b) objeto mutado en la cola.
// - `values`/`bind`: lo que cambia después de la revisión (un elemento del arreglo o la propiedad entera) no cambia lo ejecutado.
// - Plataforma (`OperacionPlataforma`): la guarda de `conexion-plataforma.ts` sigue el mismo patrón; un `set_config` y un `COMMIT`
//   colados por getter o por mutación no tienen efecto.
// - Controles (pasan hoy y deben seguir pasando): la forma legítima `{ query, values }` inmutable funciona, y un texto prohibido
//   escrito de frente se rechaza.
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

type Forma = 'getter' | 'mutado en la cola';
const FORMAS: Forma[] = ['getter', 'mutado en la cola'];

type Consultar = (sql: unknown, opciones?: unknown) => Promise<unknown>;

/** Intento ya resuelto: se acepta el resultado del texto inocente o un error de la guarda; solo importan los efectos. */
async function capturar<T>(trabajo: () => Promise<T>): Promise<{ ok?: T; error?: unknown }> {
  try {
    return { ok: await trabajo() };
  } catch (error) {
    return { error };
  }
}

/**
 * Manda `real` disfrazado de `inocente` por `consultar` (la `query` de la conexión de la API o de la de plataforma) y espera el
 * resultado del intento, sea el que sea.
 */
async function colar(
  forma: Forma,
  consultar: Consultar,
  inocente: string,
  real: string,
  opciones: unknown = undefined,
): Promise<void> {
  if (forma === 'getter') {
    let lecturas = 0;
    const camaleon = {
      get query(): string {
        lecturas += 1;
        return lecturas === 1 ? inocente : real;
      },
    };
    await capturar(() => consultar(camaleon, opciones));
    return;
  }
  // La sentencia lenta ocupa la cola; la del objeto espera su turno y se muta mientras espera.
  const lento = consultar('SELECT pg_sleep(0.2)', opciones);
  const objeto = { query: inocente };
  const intento = consultar(objeto, opciones);
  objeto.query = real;
  await Promise.allSettled([lento, intento]);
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
// (con la guarda corregida este intento no tiene ningún efecto).
afterEach(async () => {
  await capturar(() =>
    contexto.ejecutar(A.id, () =>
      colar(
        'getter',
        consultarApi,
        'SELECT 1',
        "SELECT set_config('statement_timeout', '0', false)",
      ),
    ),
  );
});

describe.each(FORMAS)('guarda de la API · texto distinto al revisado, forma: %s', (forma) => {
  it('caso 1: no puede subir el tope de duración ya fijado (500 ms)', async () => {
    const visto: Record<string, string> = {};
    await capturar(() =>
      contexto.ejecutar(A.id, async () => {
        await contexto.limitarDuracionDeSentencias(500);
        visto.antes = await topeActual();
        await colar(
          forma,
          consultarApi,
          'SELECT 1',
          "SELECT set_config('statement_timeout', '0', true)",
        );
        visto.despues = await topeActual();
      }),
    );
    expect(visto.antes).toBe('500ms');
    expect(visto.despues, 'el segundo texto subió el tope de la transacción').toBe('500ms');
  });

  it('caso 2: no puede cambiar la empresa de la transacción ni leer las sucursales de otra', async () => {
    const visto: { antes?: string; despues?: string; sucursales?: Array<{ empresa_id: string }> } =
      {};
    await capturar(() =>
      contexto.ejecutar(A.id, async () => {
        visto.antes = await empresaActual();
        await colar(
          forma,
          consultarApi,
          'SELECT 1',
          `COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa('${B.id}')`,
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
        colar(
          forma,
          consultarApi,
          'SELECT 1',
          "SELECT set_config('statement_timeout', '150', false)",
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
});

describe('guarda de la API · values y bind cambiados después de la revisión', () => {
  const sucursalDeA = (): string => A.sucursales[0]!.id;
  const sucursalDeB = (): string => B.sucursales[0]!.id;
  const CONSULTA = 'SELECT id::text AS id FROM sucursal WHERE id = $1';
  /** `values` del objeto son `replacements` de Sequelize: el marcador es `?`. */
  const CONSULTA_VALUES = 'SELECT id::text AS id FROM sucursal WHERE id = ?';

  /** Lo ejecutado tiene que ser lo revisado: la fila de A (con el valor de B, la consulta daría cero filas por la RLS). */
  async function idsDevueltos(
    preparar: (consultar: Consultar) => Promise<unknown>,
  ): Promise<string[]> {
    const visto: { ids?: string[] } = {};
    await contexto.ejecutar(A.id, async () => {
      const resultado = await preparar(consultarApi);
      visto.ids = (resultado as Array<{ id: string }>).map((f) => f.id);
    });
    return visto.ids ?? [];
  }

  it('bind de las opciones: un elemento cambiado mientras la sentencia espera en la cola no cambia lo ejecutado', async () => {
    const bind = [sucursalDeA()];
    const ids = await idsDevueltos(async (consultar) => {
      const lento = consultar('SELECT pg_sleep(0.2)');
      const intento = consultar(CONSULTA, { bind, type: QueryTypes.SELECT });
      bind[0] = sucursalDeB();
      const [, resultado] = await Promise.all([lento, intento]);
      return resultado;
    });
    expect(ids).toEqual([sucursalDeA()]);
  });

  it('bind de las opciones: el arreglo reemplazado en el objeto de opciones no cambia lo ejecutado', async () => {
    const opciones: { bind: string[]; type: QueryTypes } = {
      bind: [sucursalDeA()],
      type: QueryTypes.SELECT,
    };
    const ids = await idsDevueltos(async (consultar) => {
      const lento = consultar('SELECT pg_sleep(0.2)');
      const intento = consultar(CONSULTA, opciones);
      opciones.bind = [sucursalDeB()];
      const [, resultado] = await Promise.all([lento, intento]);
      return resultado;
    });
    expect(ids).toEqual([sucursalDeA()]);
  });

  it('values del objeto { query, values }: un elemento cambiado en la cola no cambia lo ejecutado', async () => {
    const values = [sucursalDeA()];
    const ids = await idsDevueltos(async (consultar) => {
      const lento = consultar('SELECT pg_sleep(0.2)');
      const intento = consultar({ query: CONSULTA_VALUES, values }, { type: QueryTypes.SELECT });
      values[0] = sucursalDeB();
      const [, resultado] = await Promise.all([lento, intento]);
      return resultado;
    });
    expect(ids).toEqual([sucursalDeA()]);
  });

  it('values del objeto { query, values }: la propiedad reemplazada en la cola no cambia lo ejecutado', async () => {
    const objeto = { query: CONSULTA_VALUES, values: [sucursalDeA()] };
    const ids = await idsDevueltos(async (consultar) => {
      const lento = consultar('SELECT pg_sleep(0.2)');
      const intento = consultar(objeto, { type: QueryTypes.SELECT });
      objeto.values = [sucursalDeB()];
      const [, resultado] = await Promise.all([lento, intento]);
      return resultado;
    });
    expect(ids).toEqual([sucursalDeA()]);
  });

  it('bind del objeto { query, bind }: un elemento cambiado en la cola no cambia lo ejecutado', async () => {
    const bind = [sucursalDeA()];
    const ids = await idsDevueltos(async (consultar) => {
      const lento = consultar('SELECT pg_sleep(0.2)');
      const intento = consultar({ query: CONSULTA, bind }, { type: QueryTypes.SELECT });
      bind[0] = sucursalDeB();
      const [, resultado] = await Promise.all([lento, intento]);
      return resultado;
    });
    expect(ids).toEqual([sucursalDeA()]);
  });

  it('bind del objeto { query, bind }: la propiedad reemplazada en la cola no cambia lo ejecutado', async () => {
    const objeto = { query: CONSULTA, bind: [sucursalDeA()] };
    const ids = await idsDevueltos(async (consultar) => {
      const lento = consultar('SELECT pg_sleep(0.2)');
      const intento = consultar(objeto, { type: QueryTypes.SELECT });
      objeto.bind = [sucursalDeB()];
      const [, resultado] = await Promise.all([lento, intento]);
      return resultado;
    });
    expect(ids).toEqual([sucursalDeA()]);
  });

  it('values del objeto { query, values } con un getter: el segundo valor leído no se envía', async () => {
    let lecturas = 0;
    const objeto = {
      query: CONSULTA_VALUES,
      get values(): string[] {
        lecturas += 1;
        return [lecturas === 1 ? sucursalDeA() : sucursalDeB()];
      },
    };
    const ids = await idsDevueltos((consultar) => consultar(objeto, { type: QueryTypes.SELECT }));
    expect(ids).toEqual([sucursalDeA()]);
  });
});

describe('guarda de la API · controles', () => {
  it('la forma legítima { query, values } inmutable sigue funcionando', async () => {
    const filas = await contexto.ejecutar(A.id, () =>
      sequelize.query(
        {
          query: 'SELECT id::text AS id FROM sucursal WHERE id = ?',
          values: [A.sucursales[0]!.id],
        },
        { type: QueryTypes.SELECT },
      ),
    );
    expect(filas as Array<{ id: string }>).toEqual([{ id: A.sucursales[0]!.id }]);
  });

  it('un texto prohibido escrito de frente se rechaza y no cambia el tope', async () => {
    const visto: Record<string, unknown> = {};
    await capturar(() =>
      contexto.ejecutar(A.id, async () => {
        await contexto.limitarDuracionDeSentencias(500);
        visto.rechazo = (
          await capturar(() => sequelize.query("SELECT set_config('statement_timeout', '0', true)"))
        ).error;
        visto.despues = await topeActual();
      }),
    );
    expect(visto.rechazo).toBeInstanceOf(Error);
    expect(visto.despues).toBe('500ms');
  });
});

describe.each(FORMAS)('guarda de plataforma · texto distinto al revisado, forma: %s', (forma) => {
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

  it('un set_config prohibido (nombrado en la lista de la guarda) no cambia el tope de la transacción', async () => {
    const visto: Record<string, string> = {};
    await capturar(() =>
      operacion.consultar(async (tx) => {
        visto.antes = await tope(tx);
        await colar(
          forma,
          consultarPlataforma(tx),
          'SELECT 1',
          "SELECT set_config('statement_timeout', '137', true)",
        );
        visto.despues = await tope(tx);
      }),
    );
    expect(visto.antes).toBeDefined();
    expect(visto.despues, 'el segundo texto cambió el ajuste de la transacción').toBe(visto.antes);
  });

  it('un COMMIT colado no confirma lo escrito por fn: si la operación falla después, no queda nada', async () => {
    const datos = datosDeEmpresa();
    const { empresaId } = await app
      .get(PlataformaEmpresasService)
      .registrarEmpresa(datos, { actor: textoUnico('actor-alta'), motivo: 'Alta para la guarda' });
    const nombreNuevo = textoUnico('Cambiado-texto-enviado');
    await capturar(() =>
      operacion.ejecutar(
        {
          actor: textoUnico('actor-texto'),
          motivo: 'Prueba del texto enviado',
          operacion: 'prueba_texto',
        },
        async (tx) => {
          await sequelizeDe(tx).query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
            transaction: tx,
            replacements: { nombre: nombreNuevo, id: empresaId },
          });
          await colar(forma, consultarPlataforma(tx), 'SELECT 1', 'COMMIT');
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
});
