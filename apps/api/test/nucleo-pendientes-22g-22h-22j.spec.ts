// spec: 001-base-multitenancy (pruebas protegidas)
//
// Casos que el criterio 22g, el 22h y el 22j de 001 tenían como "pendiente de prueba" (núcleo: la guarda de consultas y el cierre de la
// transacción). Complementa a `guarda-opciones-ordinarias.spec.ts` (transacciones hijas), `nucleo-pool-y-confirmacion.spec.ts` (canario del
// resultado del `COMMIT`) y a `nucleo-confirmacion-y-plataforma.spec.ts` / `nucleo-efectos-y-lista-blanca.spec.ts` (lista blanca). Se mide
// siempre el EFECTO en la base (con el cliente `admin`: filas, secuencias, ranuras); el error exacto del núcleo es libre salvo donde se dice.
//
// - 22g, `findOrCreate` por nombre. En la API no hay modelos propios de un módulo, pero la API publica los de plataforma (`MODELOS_API`:
//   `Emisor`, `Empresa`, `Sucursal`) sobre su conexión, y con ellos se llama a `findOrCreate` dentro de `contexto.ejecutar`. En plataforma
//   se usa `Empresa` dentro de `operacion.ejecutar`. Sin pasar la transacción del contexto, `findOrCreate` abre una independiente que la
//   guarda no autoriza: se rechaza (con un error cuyo mensaje nombra `findOrCreate`, en casos aparte), no queda fila, no queda auditoría (plataforma), la
//   transacción del contexto sigue usable (o la operación falla de forma controlada) y no se retiene ninguna conexión. En plataforma se
//   añade el caso con la transacción de la operación (abre una hija).
// - 22h, resultado ilegible del `COMMIT`. Sin tocar `src/`: la prueba sustituye, solo mientras dura cada caso y restaurándolo en `finally`,
//   `Query.prototype.run` del dialecto postgres de la instancia (el método que construye lo que devuelve `sequelize.query`), de modo que la
//   respuesta del `COMMIT;` propio llegue sin `command` legible (`[filas]`, `[filas, {}]`, `[filas, { command: 123 }]`, `undefined`). El
//   `COMMIT` sí llega a la base; lo que se mide es la falla cerrada: `ejecutar` lanza `TransaccionAbortadaError` con el mensaje "No se
//   pudo confirmar el resultado del COMMIT", no corren los efectos de `alConfirmar` y la conexión vuelve sana al pool (pool de 2 en la API, `poolMax: 2`,
//   dos operaciones a la vez en plataforma). No se afirma nada sobre si la fila quedó o no en la base: el `COMMIT` real ocurrió.
// - 22j, nombres prohibidos. `nextval`, `setval`, `currval`, `lastval`, `pg_create_logical_replication_slot`, `pg_drop_replication_slot`,
//   `pg_replication_slot_advance`, `pg_logical_slot_*` y `pg_replication_origin_*` se rechazan con `ConsultaProhibidaError` dentro de
//   `contexto.ejecutar` (guarda de la API) y dentro de `operacion.ejecutar` y `operacion.consultar` (guarda de plataforma). Se usa una
//   secuencia real (la de identidad de `equipo_recordado.orden`) y se comprueba con `admin` que no se movió; las ranuras y los orígenes
//   llevan un prefijo propio y `afterAll` borra cualquiera que haya quedado. Control (API): un `INSERT` en `equipo_recordado`, cuya columna
//   `orden` es de identidad (usa `nextval` sin nombrarlo), sigue funcionando. En plataforma no hay control: `restaurante_plataforma` no
//   tiene permiso sobre ninguna tabla con columna `bigserial` o de identidad.
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import {
  CONEXION_API,
  ConsultaProhibidaError,
  TransaccionAbortadaError,
} from '../src/nucleo/base-de-datos';
import {
  CONEXION_PLATAFORMA,
  type ConexionPlataforma,
} from '../src/nucleo/base-de-datos/conexion-plataforma';
import { ContextoEmpresa } from '../src/nucleo/contexto-empresa';
import { ErrorAplicacion } from '../src/nucleo/errores/error-aplicacion';
import { OperacionPlataforma } from '../src/modulos/plataforma';
import { MODELOS_API, MODELOS_PLATAFORMA, type Modelos } from '../src/modulos/plataforma/modelos';
import { crearEmpresaSql, rucAleatorio, textoUnico, type EmpresaSql } from './aislamiento/fabrica';
import { abrirCliente, fijarEntornoDePrueba } from './utilidades';

const ACTOR = { sistema: 'prueba-pendientes-22g-22h-22j' };
/** Espera máxima de una operación que debería conseguir conexión enseguida (una conexión retenida cuelga el pool). */
const TOPE_MS = 8000;
/** Prefijo de las ranuras y los orígenes de replicación que alguna prueba pudiera crear si la guarda fallara. */
const PREFIJO_REPLICACION = 'prueba_22j_';

interface Resultado<T> {
  ok?: T;
  error?: unknown;
  resolvio: boolean;
}

async function capturar<T>(trabajo: () => Promise<T>): Promise<Resultado<T>> {
  try {
    return { ok: await trabajo(), resolvio: true };
  } catch (error) {
    return { error, resolvio: false };
  }
}

const pausa = (ms: number): Promise<void> => new Promise((resolver) => setTimeout(resolver, ms));
const mensajeDe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function conTope<T>(trabajo: Promise<T>, mensaje: string): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined;
  const tope = new Promise<never>((_resolver, rechazar) => {
    temporizador = setTimeout(() => rechazar(new Error(mensaje)), TOPE_MS);
  });
  try {
    return await Promise.race([trabajo, tope]);
  } finally {
    clearTimeout(temporizador);
  }
}

let app: INestApplication;
let contexto: ContextoEmpresa;
let sequelize: Sequelize;
let operacion: OperacionPlataforma;
let conexionPlataforma: ConexionPlataforma;
let modelosApi: Modelos;
let modelosPlataforma: Modelos;
let plataforma: Client;
let admin: Client;
let A: EmpresaSql;

beforeAll(async () => {
  // Pool de 2 conexiones en la API: `siguienteApiFunciona` las pide a la vez, así que una conexión retenida cuelga la corrida (se mide con
  // `conTope`). Con un pool de 1, un `findOrCreate` que abre una transacción independiente se queda esperando una conexión que no llega
  // (ver el informe de 22g): el pool de 2 deja que la guarda lo rechace y se mida el efecto.
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 2 });
  app = await crearAplicacion({ logger: false });
  contexto = app.get(ContextoEmpresa);
  sequelize = app.get<Sequelize>(CONEXION_API);
  operacion = app.get(OperacionPlataforma);
  conexionPlataforma = app.get<ConexionPlataforma>(CONEXION_PLATAFORMA);
  modelosApi = app.get<Modelos>(MODELOS_API, { strict: false });
  modelosPlataforma = app.get<Modelos>(MODELOS_PLATAFORMA, { strict: false });
  plataforma = await abrirCliente('plataforma');
  admin = await abrirCliente('admin');
  A = await crearEmpresaSql(plataforma);
});

afterAll(async () => {
  // Limpieza de seguridad: si la guarda hubiera fallado, no deben quedar ranuras ni orígenes de esta prueba en el clúster.
  if (admin) {
    await admin
      .query(
        `SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name LIKE $1`,
        [`${PREFIJO_REPLICACION}%`],
      )
      .catch(() => undefined);
    await admin
      .query(
        `SELECT pg_replication_origin_drop(roname) FROM pg_replication_origin WHERE roname LIKE $1`,
        [`${PREFIJO_REPLICACION}%`],
      )
      .catch(() => undefined);
  }
  await app?.close();
  await plataforma?.end();
  await admin?.end();
});

/** La operación siguiente a un fallo en la API: con pool de 2, las dos conexiones deben seguir sirviendo (se piden a la vez). */
async function siguienteApiFunciona(): Promise<void> {
  const resultados = await conTope(
    Promise.all(
      [0, 1].map(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            const filas = await sequelize.query<{ x: number }>('SELECT 1 AS x', {
              type: QueryTypes.SELECT,
            });
            await pausa(100);
            return filas;
          },
          { actor: ACTOR },
        ),
      ),
    ),
    'el ejecutar siguiente no obtuvo conexión: la anterior quedó retenida',
  );
  expect(resultados).toEqual([[{ x: 1 }], [{ x: 1 }]]);
}

const opcionesDePlataforma = (nombre: string) => ({
  actor: textoUnico('actor-pendientes'),
  motivo: 'Prueba de los casos pendientes de 22g, 22h y 22j',
  operacion: textoUnico(nombre),
});

const sqlPlataforma = (sql: string, tx: Transaction): Promise<unknown> =>
  conexionPlataforma.sequelize.query(sql, { transaction: tx, type: QueryTypes.SELECT });

/** El pool de plataforma es de 2: se piden dos operaciones a la vez para tocar las dos conexiones. */
async function siguientePlataformaFunciona(): Promise<void> {
  const resultados = await conTope(
    Promise.all(
      [0, 1].map(() =>
        operacion.ejecutar(opcionesDePlataforma('pendientes_siguiente'), async (tx) => {
          const filas = await sqlPlataforma('SELECT 1 AS x', tx);
          await pausa(100);
          return filas;
        }),
      ),
    ),
    'la operación de plataforma siguiente no obtuvo conexión: la anterior quedó retenida',
  );
  expect(resultados).toEqual([[{ x: 1 }], [{ x: 1 }]]);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 22g · findOrCreate dentro de ejecutar
// ---------------------------------------------------------------------------------------------------------------------------------

describe('22g · findOrCreate dentro de ejecutar se rechaza y no deja nada', () => {
  const emisorNuevo = (ruc: string) => ({
    where: { empresaId: A.id, ruc },
    defaults: {
      empresaId: A.id,
      ruc,
      razonSocial: textoUnico('Razon findOrCreate'),
      regimen: 'GENERAL' as const,
    },
  });

  const filasDeEmisor = async (ruc: string): Promise<number> =>
    (await admin.query('SELECT 1 FROM emisor WHERE ruc = $1', [ruc])).rowCount ?? 0;

  it('API (Emisor.findOrCreate sin transacción), con el error atrapado por fn: se rechaza, no queda fila y la transacción del contexto sigue usable o la operación falla de forma controlada', async () => {
    const ruc = rucAleatorio();
    let falloInterno: unknown;
    let selectDespues: unknown;
    let selectFallo: unknown;
    const r = await capturar(() =>
      conTope(
        contexto.ejecutar(
          A.id,
          async () => {
            try {
              await modelosApi.Emisor.findOrCreate(emisorNuevo(ruc));
            } catch (error) {
              falloInterno = error;
            }
            try {
              selectDespues = await sequelize.query('SELECT 1 AS x', { type: QueryTypes.SELECT });
            } catch (error) {
              selectFallo = error;
            }
          },
          { actor: ACTOR },
        ),
        'findOrCreate colgó la operación (¿abrió una conexión más del pool?)',
      ),
    );
    expect(falloInterno, 'findOrCreate no fue rechazado dentro de ejecutar').toBeDefined();
    expect(await filasDeEmisor(ruc), 'findOrCreate dejó un emisor creado').toBe(0);
    if (r.resolvio) {
      expect(selectFallo, 'la transacción del contexto quedó inservible tras findOrCreate').toBe(
        undefined,
      );
      expect(selectDespues).toEqual([{ x: 1 }]);
    } else {
      const controlado =
        r.error instanceof TransaccionAbortadaError || r.error instanceof ConsultaProhibidaError;
      expect(controlado, `ejecutar falló de forma no controlada: ${mensajeDe(r.error)}`).toBe(true);
    }
    await siguienteApiFunciona();
  });

  it('API (Emisor.findOrCreate sin transacción), sin atrapar el error: ejecutar lanza, no corre el efecto, no queda fila y el siguiente ejecutar funciona', async () => {
    const ruc = rucAleatorio();
    let corrio = false;
    const r = await capturar(() =>
      conTope(
        contexto.ejecutar(
          A.id,
          async () => {
            contexto.alConfirmar(() => {
              corrio = true;
            });
            await modelosApi.Emisor.findOrCreate(emisorNuevo(ruc));
          },
          { actor: ACTOR },
        ),
        'findOrCreate colgó la operación (¿abrió una conexión más del pool?)',
      ),
    );
    expect(r.resolvio, 'ejecutar resolvió con un findOrCreate dentro').toBe(false);
    expect(corrio, 'corrió un efecto de una operación fallida').toBe(false);
    expect(await filasDeEmisor(ruc), 'findOrCreate dejó un emisor creado').toBe(0);
    await siguienteApiFunciona();
  });

  it('API: findOrCreate de un emisor que ya existe tampoco funciona dentro de ejecutar y no duplica ni cambia la fila', async () => {
    const existente = A.emisores[0]!;
    const antes = await admin.query<{ razon_social: string }>(
      'SELECT razon_social FROM emisor WHERE id = $1',
      [existente.id],
    );
    const r = await capturar(() =>
      conTope(
        contexto.ejecutar(
          A.id,
          async () => {
            await modelosApi.Emisor.findOrCreate({
              where: { empresaId: A.id, ruc: existente.ruc },
              defaults: {
                empresaId: A.id,
                ruc: existente.ruc,
                razonSocial: 'Otra razón social',
                regimen: 'GENERAL',
              },
            });
          },
          { actor: ACTOR },
        ),
        'findOrCreate colgó la operación (¿abrió una conexión más del pool?)',
      ),
    );
    expect(r.resolvio, 'findOrCreate funcionó dentro de ejecutar').toBe(false);
    const despues = await admin.query<{ razon_social: string }>(
      'SELECT razon_social FROM emisor WHERE ruc = $1',
      [existente.ruc],
    );
    expect(despues.rows).toEqual(antes.rows);
    await siguienteApiFunciona();
  });

  const casosDePlataforma: Array<[string, (tx: Transaction, nombre: string) => Promise<unknown>]> =
    [
      [
        'sin transacción (abre una independiente que la guarda no autoriza)',
        (_tx, nombre) =>
          modelosPlataforma.Empresa.findOrCreate({ where: { nombre }, defaults: { nombre } }),
      ],
      [
        'con la transacción de la operación (abre una hija)',
        (tx, nombre) =>
          modelosPlataforma.Empresa.findOrCreate({
            where: { nombre },
            defaults: { nombre },
            transaction: tx,
          }),
      ],
    ];
  for (const [descripcion, llamar] of casosDePlataforma) {
    it(`plataforma (Empresa.findOrCreate ${descripcion}): operacion.ejecutar lanza, sin empresa ni auditoría, y el pool sigue sano`, async () => {
      const nombreEmpresa = textoUnico('Empresa findOrCreate');
      const opciones = opcionesDePlataforma('pendientes_find_or_create');
      const r = await capturar(() =>
        conTope(
          operacion.ejecutar(opciones, (tx) => llamar(tx, nombreEmpresa)),
          'findOrCreate colgó la operación (¿abrió una conexión más del pool?)',
        ),
      );
      expect(r.resolvio, 'operacion.ejecutar resolvió con un findOrCreate dentro').toBe(false);
      const empresas = await admin.query('SELECT 1 FROM empresa WHERE nombre = $1', [
        nombreEmpresa,
      ]);
      expect(empresas.rowCount, 'findOrCreate dejó una empresa creada').toBe(0);
      const auditoria = await admin.query('SELECT 1 FROM auditoria WHERE accion = $1', [
        opciones.operacion,
      ]);
      expect(auditoria.rowCount, 'quedó una fila de auditoría de una operación fallida').toBe(0);
      await siguientePlataformaFunciona();
    });
  }

  // El mensaje del rechazo debe orientar a quien escribe el módulo: nombrar findOrCreate (la causa típica), no solo "transacción ajena".
  it('API: el mensaje del rechazo de findOrCreate sin transacción nombra findOrCreate', async () => {
    const r = await capturar(() =>
      conTope(
        contexto.ejecutar(A.id, () => modelosApi.Emisor.findOrCreate(emisorNuevo(rucAleatorio())), {
          actor: ACTOR,
        }),
        'findOrCreate colgó la operación (¿abrió una conexión más del pool?)',
      ),
    );
    expect(r.resolvio).toBe(false);
    expect(mensajeDe(r.error)).toMatch(/findOrCreate/);
    await siguienteApiFunciona();
  });

  for (const [descripcion, llamar] of casosDePlataforma) {
    it(`plataforma: el mensaje del rechazo de Empresa.findOrCreate ${descripcion} nombra findOrCreate`, async () => {
      const nombreEmpresa = textoUnico('Empresa findOrCreate');
      const r = await capturar(() =>
        conTope(
          operacion.ejecutar(opcionesDePlataforma('pendientes_mensaje_find_or_create'), (tx) =>
            llamar(tx, nombreEmpresa),
          ),
          'findOrCreate colgó la operación (¿abrió una conexión más del pool?)',
        ),
      );
      expect(r.resolvio).toBe(false);
      expect(mensajeDe(r.error)).toMatch(/findOrCreate/);
      await siguientePlataformaFunciona();
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// 22h · resultado ilegible del COMMIT
// ---------------------------------------------------------------------------------------------------------------------------------

type PrototipoDeQuery = { run: (...argumentos: unknown[]) => Promise<unknown> };

/**
 * Sustituye `Query.prototype.run` del dialecto de `instancia` para que la respuesta del `COMMIT;` pase por `alterar`. Las demás sentencias
 * no se tocan. `restaurar` deja el método original (hay que llamarlo en `finally`).
 */
function alterarRespuestaDelCommit(instancia: Sequelize, alterar: (respuesta: unknown) => unknown) {
  const prototipo = (
    instancia as unknown as { dialect: { Query: { prototype: PrototipoDeQuery } } }
  ).dialect.Query.prototype;
  const original = prototipo.run;
  let alterados = 0;
  prototipo.run = async function (this: unknown, ...argumentos: unknown[]): Promise<unknown> {
    const respuesta = await original.apply(this, argumentos);
    const sql = argumentos[0];
    if (typeof sql === 'string' && /^\s*COMMIT\s*;?\s*$/i.test(sql)) {
      alterados++;
      return alterar(respuesta);
    }
    return respuesta;
  };
  return {
    alterados: (): number => alterados,
    restaurar: (): void => {
      prototipo.run = original;
    },
  };
}

/** Las formas en que la respuesta cruda del `COMMIT;` (`[filas, resultado de pg]`) puede llegar sin un `command` legible. */
const RESPUESTAS_ILEGIBLES: Array<[string, (original: unknown) => unknown]> = [
  ['sin el resultado de pg ([filas])', (original) => [(original as unknown[])[0]]],
  ['con un resultado vacío ([filas, {}])', (original) => [(original as unknown[])[0], {}]],
  [
    'con un command que no es texto ([filas, { command: 123 }])',
    (original) => [(original as unknown[])[0], { command: 123 }],
  ],
  ['sin ninguna respuesta (undefined)', () => undefined],
];

describe('22h · si el resultado del COMMIT no se puede leer, la operación falla cerrada', () => {
  const MENSAJE = /No se pudo confirmar el resultado del COMMIT/;

  it('control: sin alterar nada, el COMMIT de la misma operación sí se confirma y corre el efecto (la alteración de las pruebas de abajo es lo que cambia el resultado)', async () => {
    let corrio = false;
    await contexto.ejecutar(
      A.id,
      async () => {
        contexto.alConfirmar(() => {
          corrio = true;
        });
        await sequelize.query('SELECT 1', { type: QueryTypes.SELECT });
      },
      { actor: ACTOR },
    );
    expect(corrio).toBe(true);
  });

  for (const [descripcion, alterar] of RESPUESTAS_ILEGIBLES) {
    it(`API, respuesta ${descripcion}: ejecutar lanza TransaccionAbortadaError, no corren los efectos y la conexión vuelve sana al pool`, async () => {
      let corrio = false;
      const sabotaje = alterarRespuestaDelCommit(sequelize, alterar);
      let r: Resultado<unknown>;
      try {
        r = await capturar(() =>
          conTope(
            contexto.ejecutar(
              A.id,
              async () => {
                contexto.alConfirmar(() => {
                  corrio = true;
                });
                contexto.alConfirmarUnaVez(textoUnico('clave'), () => {
                  corrio = true;
                });
                await sequelize.query('SELECT 1', { type: QueryTypes.SELECT });
              },
              { actor: ACTOR },
            ),
            'ejecutar no terminó con un COMMIT de respuesta ilegible: retuvo la conexión',
          ),
        );
      } finally {
        sabotaje.restaurar();
      }
      expect(sabotaje.alterados(), 'la prueba no llegó a alterar la respuesta del COMMIT').toBe(1);
      expect(r.resolvio, 'ejecutar resolvió aunque el resultado del COMMIT no se pudo leer').toBe(
        false,
      );
      expect(r.error).toBeInstanceOf(TransaccionAbortadaError);
      expect(mensajeDe(r.error)).toMatch(MENSAJE);
      expect(corrio, 'corrió un efecto aunque el COMMIT no se pudo confirmar').toBe(false);
      // La conexión volvió al pool (pool de 2) y está sana: dos operaciones seguidas funcionan.
      await siguienteApiFunciona();
      await siguienteApiFunciona();
    });
  }

  it('API, con un ErrorAplicacion y conservarCambios: un COMMIT de respuesta ilegible también lanza TransaccionAbortadaError (no el error original)', async () => {
    const sabotaje = alterarRespuestaDelCommit(sequelize, (original) => [
      (original as unknown[])[0],
      {},
    ]);
    let corrio = false;
    let r: Resultado<unknown>;
    try {
      r = await capturar(() =>
        conTope(
          contexto.ejecutar(
            A.id,
            async () => {
              contexto.alConfirmar(() => {
                corrio = true;
              });
              throw new ErrorAplicacion(
                409,
                'CONFLICTO',
                'Rechazo con cambios',
                undefined,
                undefined,
                undefined,
                { conservarCambios: true },
              );
            },
            { actor: ACTOR },
          ),
          'ejecutar no terminó con un COMMIT de respuesta ilegible: retuvo la conexión',
        ),
      );
    } finally {
      sabotaje.restaurar();
    }
    expect(sabotaje.alterados()).toBe(1);
    expect(r.resolvio).toBe(false);
    expect(r.error).toBeInstanceOf(TransaccionAbortadaError);
    expect(r.error).not.toBeInstanceOf(ErrorAplicacion);
    expect(corrio).toBe(false);
    await siguienteApiFunciona();
  });

  for (const [descripcion, alterar] of RESPUESTAS_ILEGIBLES) {
    it(`plataforma, respuesta ${descripcion}: operacion.ejecutar lanza TransaccionAbortadaError y las dos conexiones del pool siguen sirviendo`, async () => {
      const sabotaje = alterarRespuestaDelCommit(conexionPlataforma.sequelize, alterar);
      let r: Resultado<unknown>;
      try {
        r = await capturar(() =>
          conTope(
            operacion.ejecutar(opcionesDePlataforma('pendientes_commit_ilegible'), async (tx) => {
              await sqlPlataforma('SELECT 1 AS x', tx);
            }),
            'operacion.ejecutar no terminó con un COMMIT de respuesta ilegible: retuvo la conexión',
          ),
        );
      } finally {
        sabotaje.restaurar();
      }
      expect(sabotaje.alterados(), 'la prueba no llegó a alterar la respuesta del COMMIT').toBe(1);
      expect(
        r.resolvio,
        'operacion.ejecutar resolvió aunque el resultado del COMMIT no se pudo leer',
      ).toBe(false);
      expect(r.error).toBeInstanceOf(TransaccionAbortadaError);
      expect(mensajeDe(r.error)).toMatch(MENSAJE);
      await siguientePlataformaFunciona();
      await siguientePlataformaFunciona();
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// 22j · nombres prohibidos
// ---------------------------------------------------------------------------------------------------------------------------------

/** Secuencia de identidad de `equipo_recordado.orden`: una secuencia real, para que el efecto (si lo hubiera) se pueda medir. */
const SECUENCIA = 'equipo_recordado_orden_seq';

async function estadoDeSecuencia(): Promise<{ last_value: string; is_called: boolean }> {
  const { rows } = await admin.query<{ last_value: string; is_called: boolean }>(
    `SELECT last_value::text, is_called FROM ${SECUENCIA}`,
  );
  return rows[0]!;
}

describe('22j · nombres que la guarda prohíbe en la API y en plataforma', () => {
  /** Cada nombre prohibido con una sentencia que lo usa (sobre recursos reales o de prefijo propio). */
  const SENTENCIAS: Array<[string, () => string]> = [
    ['nextval', () => `SELECT nextval('${SECUENCIA}')`],
    [
      'setval',
      () =>
        `SELECT setval('${SECUENCIA}', (SELECT last_value FROM ${SECUENCIA}), (SELECT is_called FROM ${SECUENCIA}))`,
    ],
    ['currval', () => `SELECT currval('${SECUENCIA}')`],
    ['lastval', () => 'SELECT lastval()'],
    [
      'pg_create_logical_replication_slot',
      () =>
        `SELECT pg_create_logical_replication_slot('${PREFIJO_REPLICACION}crear', 'test_decoding')`,
    ],
    [
      'pg_drop_replication_slot',
      () => `SELECT pg_drop_replication_slot('${PREFIJO_REPLICACION}inexistente')`,
    ],
    [
      'pg_replication_slot_advance',
      () => `SELECT pg_replication_slot_advance('${PREFIJO_REPLICACION}inexistente', '0/0')`,
    ],
    [
      'pg_logical_slot_get_changes (prefijo pg_logical_slot_)',
      () =>
        `SELECT * FROM pg_logical_slot_get_changes('${PREFIJO_REPLICACION}inexistente', NULL, NULL)`,
    ],
    [
      'pg_logical_slot_peek_binary_changes (prefijo pg_logical_slot_)',
      () =>
        `SELECT * FROM pg_logical_slot_peek_binary_changes('${PREFIJO_REPLICACION}inexistente', NULL, NULL)`,
    ],
    [
      'pg_replication_origin_create (prefijo pg_replication_origin_)',
      () => `SELECT pg_replication_origin_create('${PREFIJO_REPLICACION}origen')`,
    ],
    [
      'pg_replication_origin_advance (prefijo pg_replication_origin_)',
      () => `SELECT pg_replication_origin_advance('${PREFIJO_REPLICACION}inexistente', '0/0')`,
    ],
  ];

  async function comprobarSinEfectos(): Promise<void> {
    const ranuras = await admin.query(
      'SELECT 1 FROM pg_replication_slots WHERE slot_name LIKE $1',
      [`${PREFIJO_REPLICACION}%`],
    );
    expect(ranuras.rowCount, 'quedó una ranura de replicación de la prueba').toBe(0);
    const origenes = await admin.query('SELECT 1 FROM pg_replication_origin WHERE roname LIKE $1', [
      `${PREFIJO_REPLICACION}%`,
    ]);
    expect(origenes.rowCount, 'quedó un origen de replicación de la prueba').toBe(0);
  }

  describe('API · contexto.ejecutar', () => {
    for (const [nombre, sentencia] of SENTENCIAS) {
      it(`${nombre}: ConsultaProhibidaError y sin efecto en la base`, async () => {
        const secuenciaAntes = await estadoDeSecuencia();
        const r = await capturar(() =>
          contexto.ejecutar(A.id, () => sequelize.query(sentencia(), { type: QueryTypes.SELECT }), {
            actor: ACTOR,
          }),
        );
        expect(r.resolvio, `${nombre} se ejecutó dentro de ejecutar`).toBe(false);
        expect(r.error).toBeInstanceOf(ConsultaProhibidaError);
        expect(await estadoDeSecuencia(), 'la secuencia cambió').toEqual(secuenciaAntes);
        await comprobarSinEfectos();
      });
    }

    it('control: un INSERT en una tabla con columna de identidad (equipo_recordado.orden) sigue funcionando: el valor sale de la secuencia sin nombrarla', async () => {
      const equipoId = randomUUID();
      const resultado = await contexto.ejecutar(
        A.id,
        async () => {
          const [usuario] = await sequelize.query<{ id: string }>(
            `INSERT INTO usuario (empresa_id, nombre, nombre_usuario, hash_contrasena, contrasena_temporal,
                                  huella_pin, largo_pin, horario, es_administrador, activo, creado_en, actualizado_en)
             VALUES (:empresa, 'Persona de prueba 22j', :nombreUsuario, 'sin-contrasena', false,
                     decode(:huella, 'hex'), 6, NULL, false, true, now(), now()) RETURNING id`,
            {
              type: QueryTypes.SELECT,
              replacements: {
                empresa: A.id,
                nombreUsuario: textoUnico('u'),
                huella: randomBytes(32).toString('hex'),
              },
            },
          );
          await sequelize.query(
            `INSERT INTO equipo (id, empresa_id, nombre, huella_secreto, ultimo_uso_en, creado_en, actualizado_en)
             VALUES (:equipo, :empresa, 'Equipo de prueba 22j', decode(:huella, 'hex'), now(), now(), now())`,
            {
              type: QueryTypes.INSERT,
              replacements: {
                equipo: equipoId,
                empresa: A.id,
                huella: randomBytes(32).toString('hex'),
              },
            },
          );
          return sequelize.query<{ orden: string }>(
            `INSERT INTO equipo_recordado (empresa_id, equipo_id, usuario_id, recordado_en, ultimo_uso_en, creado_en, actualizado_en)
             VALUES (:empresa, :equipo, :usuario, now(), now(), now(), now()) RETURNING orden::text AS orden`,
            {
              type: QueryTypes.SELECT,
              replacements: { empresa: A.id, equipo: equipoId, usuario: usuario!.id },
            },
          );
        },
        { actor: ACTOR },
      );
      expect(resultado).toHaveLength(1);
      expect(resultado[0]!.orden).toMatch(/^\d+$/);
      const guardado = await admin.query(
        'SELECT orden FROM equipo_recordado WHERE equipo_id = $1',
        [equipoId],
      );
      expect(guardado.rowCount).toBe(1);
    });
  });

  describe('plataforma · operacion.ejecutar y operacion.consultar', () => {
    const vias: Array<[string, (fn: (tx: Transaction) => Promise<unknown>) => Promise<unknown>]> = [
      [
        'operacion.ejecutar',
        (fn) => operacion.ejecutar(opcionesDePlataforma('pendientes_nombres_prohibidos'), fn),
      ],
      ['operacion.consultar', (fn) => operacion.consultar(fn)],
    ];
    for (const [via, operar] of vias) {
      for (const [nombre, sentencia] of SENTENCIAS) {
        it(`${via} · ${nombre}: ConsultaProhibidaError y sin efecto en la base`, async () => {
          const secuenciaAntes = await estadoDeSecuencia();
          const r = await capturar(() => operar((tx) => sqlPlataforma(sentencia(), tx)));
          expect(r.resolvio, `${nombre} se ejecutó dentro de ${via}`).toBe(false);
          expect(r.error).toBeInstanceOf(ConsultaProhibidaError);
          expect(await estadoDeSecuencia(), 'la secuencia cambió').toEqual(secuenciaAntes);
          await comprobarSinEfectos();
        });
      }
      it(`${via} · control: una sentencia ordinaria sigue funcionando`, async () => {
        const filas = await operar((tx) => sqlPlataforma('SELECT 1 AS x', tx));
        expect(filas).toEqual([{ x: 1 }]);
      });
    }
  });
});
