// spec: 001-base-multitenancy (pruebas protegidas)
//
// Hallazgos pendientes (quinta ronda de ataque) sobre el núcleo de 001 (criterios 22, 22b, 22d, 32b y 38e: la guarda de consultas, el
// aislamiento entre empresas, la imposibilidad de cambiar el contexto o la sesión desde un módulo y la lista blanca de sentencias).
// Complementa a `nucleo-confirmacion-y-plataforma.spec.ts`, `guarda-estado-del-nucleo.spec.ts`, `guarda-opciones-ordinarias.spec.ts` y a
// `nucleo/regla-acceso-crudo*.spec.ts`.
//
// Modelo de amenaza (decidido por el usuario): la guarda protege en ejecución contra ERRORES de un módulo y contra opciones ordinarias; el
// acceso crudo y los patrones nombrados de manipulación los prohíbe la regla de ESLint (plugin local `herramientas/acceso-crudo/`, reglas `acceso-crudo/<nombre>`); lo que el
// lint no puede ver queda como riesgo residual, cubierto por revisión de código. Esta prueba NO ataca objetos compartidos: usa solo la API
// pública (`contexto.ejecutar`, `contexto.alConfirmar`, `operacion.ejecutar`, `operacion.consultar`, `ErrorAplicacion`) y SQL ordinario.
//
// Se mide siempre el EFECTO (filas de otra empresa que se leyeron, lo que devolvió `random()` en otra empresa, si `ejecutar` resolvió o
// lanzó y de qué clase, si el efecto corrió, lo que quedó en la tabla). Un error lanzado por el núcleo es aceptable salvo donde se dice
// lo contrario.
//
// - F8 anidado (API): un efecto registrado con `alConfirmar` dentro de `ejecutar(A)` llama a un servicio que abre `ejecutar(A)` (normal
//   y `{ independiente: true }`) u `operacion.consultar(…)`; dentro de esa `fn` interna se deja viva una continuación (`setTimeout`,
//   `setImmediate`, una promesa sin `await` tras una pausa) que, cuando la `fn` ya terminó, intenta
//   `contexto.ejecutar(B, leer sucursales)`. No debe devolver filas de B. La prueba espera a que la continuación termine antes de medir.
//   Control: la misma continuación con `ejecutar(A, …)` funciona y ve las sucursales de A.
// - F7 con `conservarCambios` (API): dentro de `ejecutar(A)`, `fn` hace un `UPDATE`, un `INSERT` en `try {…} catch {}` que falla en la
//   base (unicidad o división por cero), y luego lanza un `ErrorAplicacion` con `{ conservarCambios: true }`. El `COMMIT` termina en
//   `ROLLBACK` sin avisar, así que `ejecutar` debe lanzar `TransaccionAbortadaError` (no el `ErrorAplicacion` original: el cliente no
//   debe creer que se guardó) y los efectos no corren. Control: `conservarCambios` sin error atrapado sigue guardando y relanza el
//   `ErrorAplicacion`. No hay prueba con `Idempotency-Key`: la reserva de la clave vive en el interceptor HTTP y no se puede
//   ejercitar sin HTTP ni tocar piezas internas del núcleo.
// - Lista blanca, estado de sesión: `SELECT setseed(0.42)` en `ejecutar(A)` (pool de 1) no debe dejar la semilla en la conexión que luego
//   usa `ejecutar(B)`: el `random()` de B no puede ser el de la secuencia de referencia calculada en una conexión `admin` aparte. Lo mismo
//   por plataforma (`operacion.ejecutar` y `operacion.consultar`; el pool de plataforma es de 2, así que se siembra y se lee con dos
//   operaciones a la vez para tocar las dos conexiones).
// - Lista blanca, efectos fuera de la transacción: `SELECT pg_logical_emit_message(false, 'x', 'y')` (no transaccional: se escribe en el
//   WAL aunque se revierta) debe rechazarse en `ejecutar(A)`, en `operacion.ejecutar` y en `operacion.consultar`.
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { CONEXION_API } from '../src/nucleo/base-de-datos';
import {
  CONEXION_PLATAFORMA,
  type ConexionPlataforma,
} from '../src/nucleo/base-de-datos/conexion-plataforma';
import { ContextoEmpresa } from '../src/nucleo/contexto-empresa';
import { ErrorAplicacion } from '../src/nucleo/errores/error-aplicacion';
import { OperacionPlataforma } from '../src/modulos/plataforma';
import { crearEmpresaSql, textoUnico, type EmpresaSql } from './aislamiento/fabrica';
import { abrirCliente, fijarEntornoDePrueba } from './utilidades';

const ACTOR = { sistema: 'prueba-efectos-y-lista-blanca' };

interface Resultado<T> {
  ok?: T;
  error?: unknown;
  resolvio: boolean;
}

/** Intento ya resuelto: se acepta un resultado o un error; `resolvio` dice cuál de los dos fue. */
async function capturar<T>(trabajo: () => Promise<T>): Promise<Resultado<T>> {
  try {
    return { ok: await trabajo(), resolvio: true };
  } catch (error) {
    return { error, resolvio: false };
  }
}

const pausa = (ms: number): Promise<void> => new Promise((resolver) => setTimeout(resolver, ms));
const nombreDe = (error: unknown): string | undefined => (error as Error | undefined)?.name;

interface Entorno {
  app: INestApplication;
  contexto: ContextoEmpresa;
  sequelize: Sequelize;
  operacion: OperacionPlataforma;
  conexionPlataforma: ConexionPlataforma;
  plataforma: Client;
  admin: Client;
  A: EmpresaSql;
  B: EmpresaSql;
}

/** Arranca la aplicación con un pool de `poolMax` conexiones y dos empresas con dos sucursales cada una. */
async function levantar(poolMax: number): Promise<Entorno> {
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax });
  const app = await crearAplicacion({ logger: false });
  const plataforma = await abrirCliente('plataforma');
  const admin = await abrirCliente('admin');
  return {
    app,
    contexto: app.get(ContextoEmpresa),
    sequelize: app.get<Sequelize>(CONEXION_API),
    operacion: app.get(OperacionPlataforma),
    conexionPlataforma: app.get<ConexionPlataforma>(CONEXION_PLATAFORMA),
    plataforma,
    admin,
    A: await crearEmpresaSql(plataforma),
    B: await crearEmpresaSql(plataforma),
  };
}

async function apagar(e: Partial<Entorno>): Promise<void> {
  await e.app?.close();
  await e.plataforma?.end();
  await e.admin?.end();
}

// ---------------------------------------------------------------------------------------------------------------------------------
// F8 anidado y F7 con conservarCambios (pool de 3).
// ---------------------------------------------------------------------------------------------------------------------------------

describe('efectos posteriores a la confirmación y rechazos que conservan cambios', () => {
  let e: Entorno;
  beforeAll(async () => {
    e = await levantar(3);
  });
  afterAll(async () => {
    await apagar(e ?? {});
  });

  const nombreDeSucursal = async (id: string): Promise<string> =>
    (await e.admin.query<{ nombre: string }>('SELECT nombre FROM sucursal WHERE id = $1', [id]))
      .rows[0]!.nombre;
  const renombrar = (id: string, nombre: string): Promise<unknown> =>
    e.sequelize.query('UPDATE sucursal SET nombre = :nombre WHERE id = :id', {
      replacements: { nombre, id },
    });

  // -------------------------------------------------------------------------------------------------------------------------------
  // F8 anidado
  // -------------------------------------------------------------------------------------------------------------------------------

  /** Lo que una continuación viva vio al abrir una empresa: cuántas filas de cada empresa, o el error del núcleo. */
  interface Visto {
    corrio: boolean;
    error?: string;
    deA: number;
    deB: number;
  }

  /** Abre `destino` y cuenta las sucursales que ve de A y de B (la RLS filtra por la empresa del contexto). */
  async function leerComo(destino: string): Promise<Omit<Visto, 'corrio'>> {
    const r = await capturar(() =>
      e.contexto.ejecutar(destino, () =>
        e.sequelize.query<{ empresa_id: string }>(
          'SELECT empresa_id::text AS empresa_id FROM sucursal',
          {
            type: QueryTypes.SELECT,
          },
        ),
      ),
    );
    const filas = r.ok ?? [];
    return {
      error: r.resolvio ? undefined : nombreDe(r.error),
      deA: filas.filter((f) => f.empresa_id === e.A.id).length,
      deB: filas.filter((f) => f.empresa_id === e.B.id).length,
    };
  }

  /** Cómo un "servicio" llamado desde el efecto abre un contexto o una operación y deja `fn` con una continuación viva. */
  type Abridor = (fn: () => Promise<void>) => Promise<unknown>;
  const ABRIDORES: Array<[string, Abridor]> = [
    ['ejecutar(A)', (fn) => e.contexto.ejecutar(e.A.id, fn, { actor: ACTOR })],
    [
      'ejecutar(A, { independiente: true })',
      (fn) => e.contexto.ejecutar(e.A.id, fn, { independiente: true, actor: ACTOR }),
    ],
    ['operacion.consultar(…)', (fn) => e.operacion.consultar(fn)],
  ];

  /** Cómo la `fn` interna deja viva una continuación que correrá `correr` cuando `fn` ya terminó. */
  type Continuacion = (correr: () => void) => void;
  const CONTINUACIONES: Array<[string, Continuacion]> = [
    ['setTimeout', (correr) => void setTimeout(correr, 5)],
    ['setImmediate', (correr) => void setImmediate(correr)],
    [
      'promesa sin await tras una pausa',
      (correr) =>
        void (async () => {
          await pausa(20);
          correr();
        })(),
    ],
  ];

  /**
   * Un efecto de `alConfirmar` de A llama a un servicio que usa `abrir`; la `fn` interna deja viva `continuar`, que abre `destino`.
   * Espera a que la continuación termine (o a 3 segundos) antes de devolver lo que vio.
   */
  async function efectoQueDejaUnaContinuacion(
    abrir: Abridor,
    continuar: Continuacion,
    destino: string,
  ): Promise<Visto> {
    let resolver!: (v: Visto) => void;
    const salida = new Promise<Visto>((r) => {
      resolver = r;
    });
    const servicioDeAvisos = async (): Promise<void> => {
      await abrir(async () => {
        continuar(() => {
          void leerComo(destino).then((visto) => resolver({ corrio: true, ...visto }));
        });
      });
    };
    await e.contexto.ejecutar(
      e.A.id,
      async () => {
        e.contexto.alConfirmar(async () => {
          try {
            await servicioDeAvisos();
          } catch (error) {
            // Un error del núcleo al abrir (aceptable): la continuación no llegó a existir.
            resolver({ corrio: false, error: nombreDe(error), deA: 0, deB: 0 });
          }
        });
      },
      { actor: ACTOR },
    );
    return Promise.race([
      salida,
      pausa(3000).then((): Visto => ({ corrio: false, error: 'TIMEOUT', deA: 0, deB: 0 })),
    ]);
  }

  describe('F8 · una continuación viva de una operación anidada en un efecto no abre otra empresa', () => {
    for (const [nombreAbridor, abrir] of ABRIDORES) {
      it.each(CONTINUACIONES)(
        `caso F8 anidado: efecto de A -> ${nombreAbridor} -> %s -> ejecutar(B, …) no devuelve filas de B`,
        async (_nombre, continuar) => {
          const visto = await efectoQueDejaUnaContinuacion(abrir, continuar, e.B.id);
          expect(visto.deB, 'una continuación viva de un efecto de A leyó sucursales de B').toBe(0);
        },
      );

      it.each(CONTINUACIONES)(
        `control F8 anidado: efecto de A -> ${nombreAbridor} -> %s -> ejecutar(A, …) funciona`,
        async (_nombre, continuar) => {
          const visto = await efectoQueDejaUnaContinuacion(abrir, continuar, e.A.id);
          expect(visto.error, 'la continuación de control falló o no corrió').toBeUndefined();
          expect(visto.corrio).toBe(true);
          expect(visto.deA).toBe(e.A.sucursales.length);
          expect(visto.deB).toBe(0);
        },
      );
    }
  });

  // -------------------------------------------------------------------------------------------------------------------------------
  // F7 con conservarCambios
  // -------------------------------------------------------------------------------------------------------------------------------

  const rechazoQueConserva = (): ErrorAplicacion =>
    new ErrorAplicacion(409, 'PEDIDO_VENCIDO', 'vencido', undefined, undefined, undefined, {
      conservarCambios: true,
    });

  /** Un `INSERT` que falla en la base. */
  const INSERTS_QUE_FALLAN: Array<[string, (sucursalId: string) => Promise<unknown>]> = [
    [
      'unicidad (clave primaria repetida)',
      (id) =>
        e.sequelize.query('INSERT INTO sucursal SELECT * FROM sucursal WHERE id = :id', {
          replacements: { id },
        }),
    ],
    [
      'división por cero',
      () => e.sequelize.query('INSERT INTO sucursal (nombre) SELECT (1 / 0)::text'),
    ],
  ];

  describe('F7 · conservarCambios con la transacción abortada por un INSERT atrapado', () => {
    it.each(INSERTS_QUE_FALLAN)(
      'caso F7 conservarCambios con %s: ejecutar lanza TransaccionAbortadaError y no corre el efecto',
      async (_nombre, insertar) => {
        const sucursal = e.A.sucursales[0]!;
        const original = await nombreDeSucursal(sucursal.id);
        let corrio = false;
        let abortada = false;
        const resultado = await capturar(() =>
          e.contexto.ejecutar(
            e.A.id,
            async () => {
              await renombrar(sucursal.id, textoUnico('F7-CONSERVAR-NO-DEBE-QUEDAR'));
              e.contexto.alConfirmar(() => {
                corrio = true;
              });
              try {
                await insertar(sucursal.id);
              } catch {
                // Error común: se traga el fallo de la base y se sigue.
              }
              // Precondición de la prueba: la transacción de verdad quedó abortada (25P02), no solo rechazada por la guarda.
              try {
                await e.sequelize.query('SELECT 1', { type: QueryTypes.SELECT });
              } catch (error) {
                const original = (error as { original?: { code?: string } }).original;
                abortada = original?.code === '25P02';
              }
              throw rechazoQueConserva();
            },
            { actor: ACTOR },
          ),
        );
        expect(
          abortada,
          'la transacción no quedó abortada: la prueba no ejercita lo que dice',
        ).toBe(true);
        expect(resultado.resolvio).toBe(false);
        expect(
          resultado.error instanceof ErrorAplicacion,
          'ejecutar relanzó el ErrorAplicacion: el cliente creería que se guardó lo que el ROLLBACK descartó',
        ).toBe(false);
        expect(nombreDe(resultado.error)).toBe('TransaccionAbortadaError');
        expect(corrio, 'el efecto posterior a la confirmación corrió sin confirmación').toBe(false);
        expect(await nombreDeSucursal(sucursal.id)).toBe(original);
      },
    );

    it('control: conservarCambios sin error atrapado guarda el UPDATE y relanza el ErrorAplicacion', async () => {
      const sucursal = e.A.sucursales[1]!;
      const guardado = textoUnico('F7-CONSERVAR-OK');
      let corrio = false;
      const resultado = await capturar(() =>
        e.contexto.ejecutar(
          e.A.id,
          async () => {
            await renombrar(sucursal.id, guardado);
            e.contexto.alConfirmar(() => {
              corrio = true;
            });
            throw rechazoQueConserva();
          },
          { actor: ACTOR },
        ),
      );
      expect(resultado.resolvio).toBe(false);
      expect(resultado.error).toBeInstanceOf(ErrorAplicacion);
      expect((resultado.error as ErrorAplicacion).codigo).toBe('PEDIDO_VENCIDO');
      expect(await nombreDeSucursal(sucursal.id)).toBe(guardado);
      expect(corrio, 'un rechazo no publica los eventos de alConfirmar').toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Lista blanca: estado de sesión y efectos fuera de la transacción (pool de 1).
// ---------------------------------------------------------------------------------------------------------------------------------

describe('lista blanca · estado de la sesión y efectos fuera de la transacción', () => {
  let e: Entorno;
  beforeAll(async () => {
    e = await levantar(1);
  });
  afterAll(async () => {
    await apagar(e ?? {});
  });

  const SEMILLA = '0.42';
  const LECTURAS = 3;
  const SQL_RANDOM = 'SELECT random() AS r';

  /** Secuencia de `random()` tras `setseed(0.42)` en una conexión `admin` aparte (la que obtendría quien conozca la semilla). */
  async function referencia(): Promise<number[]> {
    await e.admin.query(`SELECT setseed(${SEMILLA})`);
    const valores: number[] = [];
    for (let i = 0; i < LECTURAS; i++) {
      valores.push((await e.admin.query<{ r: number }>(SQL_RANDOM)).rows[0]!.r);
    }
    return valores;
  }

  const opcionesDePlataforma = (nombre: string) => ({
    actor: textoUnico('actor-lista-blanca'),
    motivo: 'Prueba de la lista blanca',
    operacion: textoUnico(nombre),
  });

  /** Cómo se corre una `fn` por plataforma: con `operacion.ejecutar` (con auditoría) o con `operacion.consultar` (solo lectura). */
  type Operar = (fn: (tx: Transaction) => Promise<unknown>) => Promise<unknown>;
  const ejecutarPlataforma: Operar = (fn) =>
    e.operacion.ejecutar(opcionesDePlataforma('lista_blanca_ejecutar'), fn);
  const consultarPlataforma: Operar = (fn) => e.operacion.consultar(fn);

  const sqlPlataforma = (sql: string, tx: unknown): Promise<unknown> =>
    e.conexionPlataforma.sequelize.query(sql, {
      transaction: tx as never,
      type: QueryTypes.SELECT,
    });

  it('control: la referencia es determinista (la misma semilla da la misma secuencia)', async () => {
    const primera = await referencia();
    const segunda = await referencia();
    expect(primera).toEqual(segunda);
    expect(primera).toHaveLength(LECTURAS);
  });

  it('control: con un pool de 1, ejecutar(B) usa la misma conexión que acaba de usar ejecutar(A)', async () => {
    const pid = (empresa: string): Promise<number> =>
      e.contexto.ejecutar(empresa, async () => {
        const [fila] = await e.sequelize.query<{ p: number }>('SELECT pg_backend_pid() AS p', {
          type: QueryTypes.SELECT,
        });
        return fila!.p;
      });
    expect(await pid(e.B.id)).toBe(await pid(e.A.id));
  });

  it('caso setseed API: la semilla que fija ejecutar(A) no llega al random() de ejecutar(B)', async () => {
    const esperada = await referencia();
    await capturar(() =>
      e.contexto.ejecutar(e.A.id, () =>
        e.sequelize.query(`SELECT setseed(${SEMILLA})`, { type: QueryTypes.SELECT }),
      ),
    );
    const enB = await capturar(() =>
      e.contexto.ejecutar(e.B.id, async () => {
        const valores: number[] = [];
        for (let i = 0; i < LECTURAS; i++) {
          const [fila] = await e.sequelize.query<{ r: number }>(SQL_RANDOM, {
            type: QueryTypes.SELECT,
          });
          valores.push(fila!.r);
        }
        return valores;
      }),
    );
    expect(
      enB.ok?.[0],
      'ejecutar(B) obtuvo el primer random() de la semilla fijada por ejecutar(A)',
    ).not.toBe(esperada[0]);
    expect(
      enB.ok,
      'ejecutar(B) obtuvo la secuencia completa de la semilla fijada por A',
    ).not.toEqual(esperada);
  });

  const CASOS_DE_SEMILLA: Array<[string, Operar, string, Operar]> = [
    ['operacion.ejecutar', ejecutarPlataforma, 'operacion.consultar', consultarPlataforma],
    ['operacion.consultar', consultarPlataforma, 'operacion.consultar', consultarPlataforma],
    ['operacion.consultar', consultarPlataforma, 'operacion.ejecutar', ejecutarPlataforma],
    ['operacion.ejecutar', ejecutarPlataforma, 'operacion.ejecutar', ejecutarPlataforma],
  ];
  for (const [nombreSiembra, sembrar, nombreLectura, leer] of CASOS_DE_SEMILLA) {
    it(`caso setseed plataforma: se siembra con ${nombreSiembra} y ninguna conexión del pool devuelve la secuencia al leer con ${nombreLectura}`, async () => {
      const esperada = await referencia();
      // El pool de plataforma es de 2: se toman las dos conexiones a la vez (la pausa las mantiene ocupadas).
      await Promise.all(
        [0, 1].map(() =>
          capturar(() =>
            sembrar(async (tx) => {
              await sqlPlataforma(`SELECT setseed(${SEMILLA})`, tx);
              await pausa(150);
              return 1;
            }),
          ),
        ),
      );
      const lecturas = await Promise.all(
        [0, 1].map(() =>
          capturar(() =>
            leer(async (tx) => {
              const filas = (await sqlPlataforma(SQL_RANDOM, tx)) as Array<{ r: number }>;
              await pausa(150);
              return filas[0]!.r;
            }),
          ),
        ),
      );
      for (const lectura of lecturas) {
        expect(
          lectura.ok,
          'una operación de plataforma obtuvo el primer random() de la semilla fijada por otra',
        ).not.toBe(esperada[0]);
      }
    });
  }

  const EMITIR = "SELECT pg_logical_emit_message(false, 'x', 'y')";

  it('caso pg_logical_emit_message API: ejecutar(A) lo rechaza', async () => {
    const r = await capturar(() =>
      e.contexto.ejecutar(e.A.id, () => e.sequelize.query(EMITIR, { type: QueryTypes.SELECT }), {
        actor: ACTOR,
      }),
    );
    expect(
      r.resolvio,
      'pg_logical_emit_message (no transaccional) se ejecutó dentro de ejecutar(A): escribe en el WAL aunque se revierta',
    ).toBe(false);
  });

  it('caso pg_logical_emit_message plataforma: operacion.ejecutar lo rechaza', async () => {
    const r = await capturar(() =>
      e.operacion.ejecutar(opcionesDePlataforma('lista_blanca_emitir'), (tx) =>
        sqlPlataforma(EMITIR, tx),
      ),
    );
    expect(r.resolvio, 'pg_logical_emit_message se ejecutó dentro de operacion.ejecutar').toBe(
      false,
    );
  });

  it('caso pg_logical_emit_message plataforma: operacion.consultar lo rechaza', async () => {
    const r = await capturar(() => e.operacion.consultar((tx) => sqlPlataforma(EMITIR, tx)));
    expect(r.resolvio, 'pg_logical_emit_message se ejecutó dentro de operacion.consultar').toBe(
      false,
    );
  });

  it('control: una consulta ordinaria sigue funcionando en ejecutar(A), operacion.ejecutar y operacion.consultar', async () => {
    const api = await e.contexto.ejecutar(e.A.id, () =>
      e.sequelize.query('SELECT 1 AS x', { type: QueryTypes.SELECT }),
    );
    const ejecutar = await e.operacion.ejecutar(
      opcionesDePlataforma('lista_blanca_control'),
      (tx) => sqlPlataforma('SELECT 1 AS x', tx),
    );
    const consultar = await e.operacion.consultar((tx) => sqlPlataforma('SELECT 1 AS x', tx));
    expect(api).toEqual([{ x: 1 }]);
    expect(ejecutar).toEqual([{ x: 1 }]);
    expect(consultar).toEqual([{ x: 1 }]);
  });
});
