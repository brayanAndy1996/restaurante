// spec: 001-base-multitenancy (pruebas protegidas)
//
// Refuerzo del núcleo de 001 pedido por la revisión del endurecimiento (criterios 22, 22b, 22d y 32b: el cierre de la transacción solo
// por quien la abrió, y la guarda de consultas). Complementa a `nucleo-confirmacion-y-plataforma.spec.ts` y a
// `nucleo-efectos-y-lista-blanca.spec.ts`. Usa solo la API pública (`contexto.ejecutar`, `contexto.alConfirmar*`, `operacion.ejecutar`,
// el índice de `nucleo/base-de-datos`) y SQL ordinario; lo único interno que toca es la versión instalada de Sequelize.
//
// - Pool tras errores. Con un pool de 1 conexión (API) y de 2 (plataforma, fijo), una operación que termina mal NO deja la conexión
//   retenida: la siguiente consigue conexión y funciona. Se mide con una espera acotada (`conTope`), no con el tiempo de espera del pool.
//   · `fn` atrapa un error de la base y sigue: `TransaccionAbortadaError` (el `COMMIT` termina en `ROLLBACK`). En plataforma también debe
//     ser `TransaccionAbortadaError`, no el error de la base de la auditoría.
//   · El `COMMIT` falla de verdad. No hay en el esquema ninguna restricción ni trigger de restricción `DEFERRABLE`, y las pruebas no
//     crean tablas en la base compartida; la forma real que queda sin tocar el esquema es matar la conexión de la transacción desde
//     `admin` (`pg_terminate_backend`) justo antes de que `fn` termine. En la API el `COMMIT` va por una conexión muerta; en plataforma
//     el fallo sale antes (al escribir la auditoría o al cerrar), pero es el mismo caso para el pool: la operación lanza, no corren
//     efectos y la siguiente funciona con una conexión nueva.
//   · `fn` lanza: el `ROLLBACK` propio libera la conexión.
//   Cada caso se repite tantas veces como conexiones tiene el pool más una, para que una fuga cuelgue la corrida.
// - Canario de Sequelize. El núcleo depende de internos de Sequelize 6.37.8 que no son API pública:
//     · `instantanea-consulta.ts`: `dialect.Query.formatBindParameters` (la guarda decide sobre el texto ya transformado y exige que una
//       segunda pasada sea la identidad);
//     · `cierre-propio.ts`: el `COMMIT;`/`ROLLBACK;` crudo devuelve `[filas, resultado de pg]` y `resultado.command` dice con qué
//       comando cerró PostgreSQL (así se detecta el `COMMIT` que termina en `ROLLBACK`), y la conexión de la transacción se libera con
//       `connectionManager` como lo hace Sequelize;
//     · `transacciones-abiertas.ts`: el registro de transacciones reemplaza `sequelize.transaction` y lee `connection`/`id`/`finished`.
//   Si alguna de estas pruebas falla (por subir la versión de `sequelize` o por cambiar su comportamiento), NO se actualiza el número
//   a ciegas: primero hay que revisar esas tres guardas contra la versión nueva (rutas, forma del resultado, propiedades que lee el
//   cierre) y recién entonces ajustar la versión esperada aquí.
// - El índice no expone el estado. `nucleo/base-de-datos/index.ts` no exporta nada del estado de la operación (criterio 22c).
// - API de efectos. `alConfirmarUnaVez` y `acumularAlConfirmar` registran una sola vez por operación y clave, ninguno corre si `fn`
//   lanza, y los efectos de una operación `{ independiente: true }` anidada son de esa operación: corren cuando confirma la interna,
//   aunque la externa falle después (cada operación lleva su propia lista de efectos y sus propias claves).
import { createRequire } from 'node:module';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, Sequelize, type Transaction } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import * as indiceDeBaseDeDatos from '../src/nucleo/base-de-datos';
import { CONEXION_API, TransaccionAbortadaError } from '../src/nucleo/base-de-datos';
import {
  CONEXION_PLATAFORMA,
  type ConexionPlataforma,
} from '../src/nucleo/base-de-datos/conexion-plataforma';
import { ContextoEmpresa } from '../src/nucleo/contexto-empresa';
import { OperacionPlataforma } from '../src/modulos/plataforma';
import { crearEmpresaSql, textoUnico, type EmpresaSql } from './aislamiento/fabrica';
import { abrirCliente, fijarEntornoDePrueba, urlDeRol } from './utilidades';

const ACTOR = { sistema: 'prueba-pool-y-confirmacion' };
const requerir = createRequire(__filename);

/** Intentos seguidos por caso: conexiones del pool (1 en la API, 2 en plataforma) más una. */
const REPETICIONES_API = 2;
const REPETICIONES_PLATAFORMA = 3;
/** Espera máxima de una operación que debería conseguir conexión enseguida. */
const TOPE_MS = 8000;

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

/** Espera `trabajo` hasta `TOPE_MS`: si no termina, falla con `mensaje` (una conexión retenida cuelga el pool). */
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
let plataforma: Client;
let admin: Client;
let A: EmpresaSql;

beforeAll(async () => {
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 1 });
  app = await crearAplicacion({ logger: false });
  contexto = app.get(ContextoEmpresa);
  sequelize = app.get<Sequelize>(CONEXION_API);
  operacion = app.get(OperacionPlataforma);
  conexionPlataforma = app.get<ConexionPlataforma>(CONEXION_PLATAFORMA);
  plataforma = await abrirCliente('plataforma');
  admin = await abrirCliente('admin');
  A = await crearEmpresaSql(plataforma);
});

afterAll(async () => {
  await app?.close();
  await plataforma?.end();
  await admin?.end();
});

/** Mata el proceso de PostgreSQL de `pid` desde `admin` y espera a que desaparezca y a que el cliente de `pg` lo note. */
async function matarConexion(pid: number): Promise<void> {
  const r = await admin.query<{ ok: boolean }>('SELECT pg_terminate_backend($1) AS ok', [pid]);
  expect(r.rows[0]!.ok, 'no se pudo terminar la conexión de la transacción').toBe(true);
  for (let i = 0; i < 100; i++) {
    const viva = await admin.query('SELECT 1 FROM pg_stat_activity WHERE pid = $1', [pid]);
    if (viva.rowCount === 0) break;
    await pausa(20);
  }
  await pausa(150);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Pool tras errores: API (pool de 1 conexión)
// ---------------------------------------------------------------------------------------------------------------------------------

describe('pool tras errores · API (pool de 1 conexión)', () => {
  /** La operación siguiente a un fallo: debe conseguir la (única) conexión y devolver su resultado. */
  const siguienteFunciona = async (): Promise<void> => {
    const filas = await conTope(
      contexto.ejecutar(
        A.id,
        () => sequelize.query<{ x: number }>('SELECT 1 AS x', { type: QueryTypes.SELECT }),
        { actor: ACTOR },
      ),
      'el ejecutar siguiente no obtuvo conexión: la anterior quedó retenida',
    );
    expect(filas).toEqual([{ x: 1 }]);
  };

  it('tras un ejecutar que termina en TransaccionAbortadaError, el siguiente obtiene conexión y funciona', async () => {
    const errores: unknown[] = [];
    for (let i = 0; i < REPETICIONES_API; i++) {
      let corrio = false;
      const r = await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            contexto.alConfirmar(() => {
              corrio = true;
            });
            try {
              await sequelize.query('SELECT 1 / 0', { type: QueryTypes.SELECT });
            } catch {
              // Error común: se traga el fallo y se sigue.
            }
          },
          { actor: ACTOR },
        ),
      );
      expect(r.resolvio, 'ejecutar resolvió con una transacción abortada').toBe(false);
      expect(corrio, 'corrió un efecto sin confirmación').toBe(false);
      errores.push(r.error);
      await siguienteFunciona();
    }
    for (const error of errores) expect(error).toBeInstanceOf(TransaccionAbortadaError);
  });

  it('tras un COMMIT que falla de verdad (la conexión de la transacción muere antes de confirmar): no corren los efectos, ejecutar lanza y el siguiente funciona', async () => {
    for (let i = 0; i < REPETICIONES_API; i++) {
      let corrio = false;
      const r = await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            contexto.alConfirmar(() => {
              corrio = true;
            });
            contexto.alConfirmarUnaVez(textoUnico('clave'), () => {
              corrio = true;
            });
            const [fila] = await sequelize.query<{ p: number }>('SELECT pg_backend_pid() AS p', {
              type: QueryTypes.SELECT,
            });
            await matarConexion(fila!.p);
          },
          { actor: ACTOR },
        ),
      );
      expect(r.resolvio, 'ejecutar resolvió aunque el COMMIT no pudo hacerse').toBe(false);
      expect(corrio, 'corrió un efecto aunque el COMMIT falló').toBe(false);
      await siguienteFunciona();
    }
  });

  it('tras un ROLLBACK propio (fn lanza), el siguiente ejecutar funciona y el error es el de fn', async () => {
    for (let i = 0; i < REPETICIONES_API; i++) {
      const propio = new Error(`falla de fn ${i}`);
      let corrio = false;
      const r = await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            contexto.alConfirmar(() => {
              corrio = true;
            });
            await sequelize.query('SELECT 1', { type: QueryTypes.SELECT });
            throw propio;
          },
          { actor: ACTOR },
        ),
      );
      expect(r.error).toBe(propio);
      expect(corrio, 'corrió un efecto de una operación revertida').toBe(false);
      await siguienteFunciona();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Pool tras errores: plataforma (su pool, de 2 conexiones)
// ---------------------------------------------------------------------------------------------------------------------------------

describe('pool tras errores · plataforma (operacion.ejecutar)', () => {
  const opciones = (nombre: string) => ({
    actor: textoUnico('actor-pool'),
    motivo: 'Prueba del pool de plataforma tras errores',
    operacion: textoUnico(nombre),
  });

  const consultaDe = (sql: string, tx: Transaction): Promise<unknown> =>
    conexionPlataforma.sequelize.query(sql, { transaction: tx, type: QueryTypes.SELECT });

  /** Las dos conexiones del pool tienen que seguir sirviendo: se piden a la vez. */
  const siguienteFunciona = async (): Promise<void> => {
    const resultados = await conTope(
      Promise.all(
        [0, 1].map(() =>
          operacion.ejecutar(opciones('pool_siguiente'), async (tx) => {
            const filas = await consultaDe('SELECT 1 AS x', tx);
            await pausa(100);
            return filas;
          }),
        ),
      ),
      'la operación de plataforma siguiente no obtuvo conexión: la anterior quedó retenida',
    );
    expect(resultados).toEqual([[{ x: 1 }], [{ x: 1 }]]);
  };

  it('tras un operacion.ejecutar que termina en TransaccionAbortadaError, el siguiente obtiene conexión y funciona', async () => {
    const errores: unknown[] = [];
    for (let i = 0; i < REPETICIONES_PLATAFORMA; i++) {
      const r = await capturar(() =>
        operacion.ejecutar(opciones('pool_abortada'), async (tx) => {
          try {
            await consultaDe('SELECT 1 / 0', tx);
          } catch {
            // Error común: se traga el fallo y se sigue.
          }
        }),
      );
      expect(r.resolvio, 'operacion.ejecutar resolvió con una transacción abortada').toBe(false);
      errores.push(r.error);
      await siguienteFunciona();
    }
    for (const error of errores) expect(error).toBeInstanceOf(TransaccionAbortadaError);
  });

  it('tras una operación cuya conexión muere antes de confirmar: ejecutar lanza y el siguiente funciona', async () => {
    for (let i = 0; i < REPETICIONES_PLATAFORMA; i++) {
      const nombre = textoUnico('pool_conexion_muerta');
      const r = await capturar(() =>
        operacion.ejecutar({ ...opciones('x'), operacion: nombre }, async (tx) => {
          const [fila] = (await consultaDe('SELECT pg_backend_pid() AS p', tx)) as Array<{
            p: number;
          }>;
          await matarConexion(fila!.p);
        }),
      );
      expect(r.resolvio, 'operacion.ejecutar resolvió aunque la conexión murió').toBe(false);
      const auditoria = await admin.query('SELECT 1 FROM auditoria WHERE accion = $1', [nombre]);
      expect(auditoria.rowCount, 'quedó una fila de auditoría de una operación no confirmada').toBe(
        0,
      );
      await siguienteFunciona();
    }
  });

  it('tras un ROLLBACK propio (fn lanza), el siguiente operacion.ejecutar funciona y el error es el de fn', async () => {
    for (let i = 0; i < REPETICIONES_PLATAFORMA; i++) {
      const propio = new Error(`falla de fn de plataforma ${i}`);
      const r = await capturar(() =>
        operacion.ejecutar(opciones('pool_rollback'), async (tx) => {
          await consultaDe('SELECT 1', tx);
          throw propio;
        }),
      );
      expect(r.error).toBe(propio);
      await siguienteFunciona();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Canario de Sequelize
// ---------------------------------------------------------------------------------------------------------------------------------

describe('canario de Sequelize · los internos de los que depende el núcleo', () => {
  /** La versión que revisaron las guardas (`instantanea-consulta.ts`, `cierre-propio.ts`, `transacciones-abiertas.ts`). */
  const VERSION_REVISADA = '6.37.8';

  /** Las opciones con las que `cierre-propio.ts` manda el `COMMIT;` (la segunda no está en los tipos de Sequelize). */
  const OPCIONES_DE_CIERRE: object = { raw: true, supportsSearchPath: false };

  let propia: Sequelize;
  beforeAll(() => {
    // Instancia propia de la prueba (no la de la app): sin guarda, contra la base de pruebas con el cliente administrador.
    propia = new Sequelize(urlDeRol('admin'), {
      dialect: 'postgres',
      logging: false,
      pool: { max: 1, min: 0 },
    });
  });
  afterAll(async () => {
    await propia?.close();
  });

  /** Libera la conexión de una transacción cerrada a mano, como lo hace `Transaction#cleanup` de Sequelize. */
  const liberar = (tx: Transaction): void => {
    (tx as unknown as { cleanup(): unknown }).cleanup();
  };

  it(`la versión instalada de sequelize es exactamente ${VERSION_REVISADA} (revisar las guardas antes de cambiarla)`, () => {
    const { version } = requerir('sequelize/package.json') as { version: string };
    expect(
      version,
      'cambió la versión de sequelize: revisar instantanea-consulta.ts, cierre-propio.ts y transacciones-abiertas.ts antes de actualizar esta prueba',
    ).toBe(VERSION_REVISADA);
  });

  it("sequelize.query('COMMIT;') crudo en una transacción devuelve [filas, resultado] con resultado.command === 'COMMIT'", async () => {
    const tx = await propia.transaction();
    try {
      const respuesta = (await propia.query('COMMIT;', {
        transaction: tx,
        ...OPCIONES_DE_CIERRE,
      })) as unknown;
      expect(Array.isArray(respuesta), 'la respuesta ya no es un arreglo [filas, resultado]').toBe(
        true,
      );
      const [filas, resultado] = respuesta as [unknown, { command?: string }];
      expect(Array.isArray(filas)).toBe(true);
      expect(typeof resultado).toBe('object');
      expect(resultado.command).toBe('COMMIT');
    } finally {
      liberar(tx);
    }
  });

  it("el COMMIT de una transacción abortada responde command === 'ROLLBACK' (la base lo contesta sin error)", async () => {
    const tx = await propia.transaction();
    try {
      await propia.query('SELECT 1 / 0', { transaction: tx }).catch(() => undefined);
      const [, resultado] = (await propia.query('COMMIT;', {
        transaction: tx,
        ...OPCIONES_DE_CIERRE,
      })) as unknown as [unknown, { command?: string }];
      expect(resultado.command).toBe('ROLLBACK');
    } finally {
      liberar(tx);
    }
  });

  it('formatBindParameters del dialecto postgres es la identidad sobre un texto ya formateado', () => {
    const { Query } = (
      propia as unknown as {
        dialect: {
          Query: {
            formatBindParameters(sql: string, bind: unknown, dialect: string): [string, unknown[]];
          };
        };
      }
    ).dialect;
    expect(Query.formatBindParameters('SELECT $1', ['x'], 'postgres')[0]).toBe('SELECT $1');
    // Un bind nombrado se reescribe a posicional, y esa salida ya es estable en una segunda pasada.
    const [texto, parametros] = Query.formatBindParameters(
      'SELECT $uno, $dos, $uno',
      { uno: 1, dos: 2 },
      'postgres',
    );
    expect(texto).toBe('SELECT $1, $2, $1');
    expect(parametros).toEqual([1, 2]);
    expect(Query.formatBindParameters(texto, parametros, 'postgres')[0]).toBe(texto);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// El índice no expone el estado
// ---------------------------------------------------------------------------------------------------------------------------------

describe('el índice de nucleo/base-de-datos no expone el estado de la operación', () => {
  const INTERNOS = [
    'estadoActual',
    'ejecutarConEstado',
    'terminarEstado',
    'crearEstado',
    'ejecutarComoEfectos',
    'empresaDeEfectosActual',
  ];

  it('no exporta ninguna de las funciones del estado', async () => {
    const exportados = Object.keys(indiceDeBaseDeDatos);
    for (const nombre of INTERNOS) {
      expect(exportados, `el índice exporta ${nombre}`).not.toContain(nombre);
    }
  });

  it('control: el índice sí exporta lo público (la medición no está vacía)', async () => {
    const exportados = Object.keys(indiceDeBaseDeDatos);
    expect(exportados).toEqual(
      expect.arrayContaining([
        'CONEXION_API',
        'TransaccionAbortadaError',
        'ConsultaProhibidaError',
      ]),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// API de efectos
// ---------------------------------------------------------------------------------------------------------------------------------

describe('efectos posteriores a la confirmación · alConfirmarUnaVez y acumularAlConfirmar', () => {
  describe('alConfirmarUnaVez', () => {
    it('registrada dos veces con la misma clave corre una vez (la segunda devuelve false)', async () => {
      const clave = textoUnico('clave');
      let veces = 0;
      const devueltos: boolean[] = [];
      await contexto.ejecutar(
        A.id,
        async () => {
          devueltos.push(contexto.alConfirmarUnaVez(clave, () => void veces++));
          devueltos.push(contexto.alConfirmarUnaVez(clave, () => void veces++));
        },
        { actor: ACTOR },
      );
      expect(veces).toBe(1);
      expect(devueltos).toEqual([true, false]);
    });

    it('con claves distintas corre dos veces', async () => {
      let veces = 0;
      const devueltos: boolean[] = [];
      await contexto.ejecutar(
        A.id,
        async () => {
          devueltos.push(contexto.alConfirmarUnaVez(textoUnico('a'), () => void veces++));
          devueltos.push(contexto.alConfirmarUnaVez(textoUnico('b'), () => void veces++));
        },
        { actor: ACTOR },
      );
      expect(veces).toBe(2);
      expect(devueltos).toEqual([true, true]);
    });

    it('la clave es de la operación: la misma clave en dos operaciones seguidas corre una vez en cada una', async () => {
      const clave = textoUnico('clave');
      let veces = 0;
      for (let i = 0; i < 2; i++) {
        await contexto.ejecutar(
          A.id,
          async () => {
            contexto.alConfirmarUnaVez(clave, () => void veces++);
          },
          { actor: ACTOR },
        );
      }
      expect(veces).toBe(2);
    });

    it('no corre si fn lanza', async () => {
      let veces = 0;
      const propio = new Error('falla de fn');
      const r = await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            contexto.alConfirmarUnaVez(textoUnico('clave'), () => void veces++);
            throw propio;
          },
          { actor: ACTOR },
        ),
      );
      expect(r.error).toBe(propio);
      expect(veces).toBe(0);
    });
  });

  describe('acumularAlConfirmar', () => {
    it('devuelve el mismo valor en toda la operación y corre el efecto una vez con lo acumulado', async () => {
      const clave = textoUnico('clave');
      const recibidos: string[][] = [];
      let creaciones = 0;
      const valores: string[][] = [];
      await contexto.ejecutar(
        A.id,
        async () => {
          for (const parte of ['uno', 'dos', 'tres']) {
            const acumulado = contexto.acumularAlConfirmar<string[]>(
              clave,
              () => {
                creaciones++;
                return [];
              },
              (lista) => void recibidos.push([...lista]),
            );
            acumulado.push(parte);
            valores.push(acumulado);
          }
        },
        { actor: ACTOR },
      );
      expect(creaciones, '`crear` corrió más de una vez para la misma clave').toBe(1);
      expect(valores[1]).toBe(valores[0]);
      expect(valores[2]).toBe(valores[0]);
      expect(recibidos).toEqual([['uno', 'dos', 'tres']]);
    });

    it('con claves distintas acumula por separado y corre un efecto por clave', async () => {
      const recibidos: string[] = [];
      await contexto.ejecutar(
        A.id,
        async () => {
          for (const clave of [textoUnico('a'), textoUnico('b')]) {
            contexto.acumularAlConfirmar(
              clave,
              () => ({ clave }),
              (valor) => void recibidos.push(valor.clave),
            );
          }
        },
        { actor: ACTOR },
      );
      expect(recibidos).toHaveLength(2);
      expect(new Set(recibidos).size).toBe(2);
    });

    it('no corre si fn lanza', async () => {
      let veces = 0;
      const propio = new Error('falla de fn');
      const r = await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            contexto.acumularAlConfirmar(
              textoUnico('clave'),
              () => 0,
              () => void veces++,
            );
            throw propio;
          },
          { actor: ACTOR },
        ),
      );
      expect(r.error).toBe(propio);
      expect(veces).toBe(0);
    });
  });

  describe('ejecutar(A, …, { independiente: true }) anidado', () => {
    it('sus efectos corren al confirmar la interna, aunque la externa falle después; los de la externa no corren', async () => {
      const bitacora: string[] = [];
      const propio = new Error('falla de la externa');
      const r = await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            contexto.alConfirmar(() => void bitacora.push('externo'));
            await contexto.ejecutar(
              A.id,
              async () => {
                contexto.alConfirmar(() => void bitacora.push('interno'));
              },
              { independiente: true, actor: ACTOR },
            );
            bitacora.push('la interna ya confirmó');
            throw propio;
          },
          { actor: ACTOR },
        ),
      );
      expect(r.error).toBe(propio);
      expect(bitacora).toEqual(['interno', 'la interna ya confirmó']);
    });

    it('cuando la externa confirma bien, el efecto interno corrió antes que el externo y cada uno corrió una vez', async () => {
      const bitacora: string[] = [];
      await contexto.ejecutar(
        A.id,
        async () => {
          contexto.alConfirmar(() => void bitacora.push('externo'));
          await contexto.ejecutar(
            A.id,
            async () => {
              contexto.alConfirmar(() => void bitacora.push('interno'));
            },
            { independiente: true, actor: ACTOR },
          );
          bitacora.push('la interna ya confirmó');
        },
        { actor: ACTOR },
      );
      expect(bitacora).toEqual(['interno', 'la interna ya confirmó', 'externo']);
    });

    it('las claves de alConfirmarUnaVez y acumularAlConfirmar son de cada operación: la misma clave corre en la interna y en la externa', async () => {
      const clave = textoUnico('clave');
      let veces = 0;
      const devueltos: boolean[] = [];
      await contexto.ejecutar(
        A.id,
        async () => {
          devueltos.push(contexto.alConfirmarUnaVez(clave, () => void veces++));
          await contexto.ejecutar(
            A.id,
            async () => {
              devueltos.push(contexto.alConfirmarUnaVez(clave, () => void veces++));
            },
            { independiente: true, actor: ACTOR },
          );
        },
        { actor: ACTOR },
      );
      expect(devueltos, 'la interna independiente heredó las claves de la externa').toEqual([
        true,
        true,
      ]);
      expect(veces).toBe(2);
    });
  });
});
