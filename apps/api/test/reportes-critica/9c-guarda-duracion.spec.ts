// spec: 009-reportes (pruebas protegidas)
//
// P1c · Una sola vía para fijar el tope de duración de las sentencias (ruta crítica), 009 criterio 91 (entrega 9c) y, por él, la
// guarda de la API de 001 y 002 (criterios 22b a 22e y 38e): `ContextoEmpresa.limitarDuracionDeSentencias(ms)`.
//
// - Sin contexto de empresa: `ContextoEmpresaAusenteError`. Con un valor que no es un entero de 100 a 300 000 (99, 300 001, 1,5,
//   `NaN`, texto): `RangeError` y nada llega a la base. Los bordes 100 y 300 000 valen. Dos veces en la misma transacción:
//   `ContextoEmpresaConflictoError`.
// - Manda exactamente `SELECT set_config('statement_timeout', $1, true)` con el valor como texto.
// - Con 500 ms, `current_setting('statement_timeout')` dentro del mismo contexto da `500ms` y una sentencia que pasa el tope
//   se cancela con `57014`; en un contexto nuevo (con la misma conexión: pool de una) vuelve al valor por defecto, también tras
//   un `COMMIT`, un `ROLLBACK` y una sentencia cancelada.
// - El código de un módulo no puede usar la vía: el texto exacto mandado por el código de `fn` (sin registro), con `is_local`
//   `false`, con `search_path`, `app.empresa_id` o `role`, con un valor fuera de rango, no numérico o con dos elementos, y
//   `SET`, `SET LOCAL`, `RESET` y `set_config` con cualquier forma de `statement_timeout` reciben `ConsultaProhibidaError`, y
//   nada cambia en la sesión; tampoco puede subir el tope ya fijado.
// - Fijar el tope no cambia la empresa: `empresa_actual()` y las filas visibles (RLS) son las mismas antes y después.
//
// Lecturas de la especificación:
// - "Sin llegar a la base" se comprueba por el error de la guarda (`ConsultaProhibidaError`) y porque `statement_timeout`,
//   `search_path` y `empresa_actual()` de la misma transacción quedan como estaban.
// - Los valores inválidos que acepta la guarda solo se pueden mandar como texto exacto desde el código de la prueba (sin
//   registro), así que se rechazan por la guarda; que `limitarDuracionDeSentencias` no consulte con un valor inválido se
//   comprueba con un espía de `sequelize.query`.
// - La sentencia que espera es `SELECT pg_sleep(1)` (la guarda de hoy no prohíbe `pg_sleep` ni `current_setting`); si el
//   implementador los prohibiera, hay que reemplazarla por un `LOCK TABLE` desde la conexión de administración, como en
//   `9c-exportacion-tiempo.spec.ts`.
// Hoy falla por "No implementado": `limitarDuracionDeSentencias` lanza `Error('No implementado')`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize } from 'sequelize';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearAplicacion } from '../../src/aplicacion';
import {
  CONEXION_API,
  ConsultaProhibidaError,
  SQLSTATE,
  sqlstateDe,
} from '../../src/nucleo/base-de-datos';
import {
  ContextoEmpresa,
  ContextoEmpresaAusenteError,
  ContextoEmpresaConflictoError,
} from '../../src/nucleo/contexto-empresa';
import { LIMITE_DURACION_MS, SQL_LIMITAR_DURACION } from '../../src/nucleo/fijar-contexto';
import { crearEmpresaSql, type EmpresaSql } from '../aislamiento/fabrica';
import { abrirCliente, fijarEntornoDePrueba } from '../utilidades';

let app: INestApplication;
let contexto: ContextoEmpresa;
let sequelize: Sequelize;
let plataforma: Client;
let A: EmpresaSql;
let B: EmpresaSql;

beforeAll(async () => {
  // Pool de una conexión: el contexto siguiente usa la misma conexión que el anterior.
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 1 });
  app = await crearAplicacion({ logger: false });
  contexto = app.get(ContextoEmpresa);
  sequelize = app.get<Sequelize>(CONEXION_API);
  plataforma = await abrirCliente('plataforma');
  A = await crearEmpresaSql(plataforma);
  B = await crearEmpresaSql(plataforma);
});

afterAll(async () => {
  await app?.close();
  await plataforma?.end();
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

async function capturar<T>(trabajo: () => Promise<T>): Promise<{ ok?: T; error?: unknown }> {
  try {
    return { ok: await trabajo() };
  } catch (error) {
    return { error };
  }
}

type Fila = Record<string, string | null>;
const leer = (sql: string): Promise<Fila[]> =>
  sequelize.query(sql, { type: QueryTypes.SELECT }) as Promise<Fila[]>;

const tope = async (): Promise<string> =>
  (await leer("SELECT current_setting('statement_timeout') AS v"))[0]!.v!;
const rutaDeBusqueda = async (): Promise<string> =>
  (await leer("SELECT current_setting('search_path') AS v"))[0]!.v!;
const empresaActual = async (): Promise<string | null> =>
  (await leer('SELECT empresa_actual() AS e'))[0]!.e ?? null;

/** El tope por defecto de la conexión, leído en un contexto sin límite. */
const topePorDefecto = (): Promise<string> => contexto.ejecutar(A.id, () => tope());

/** Cuántas veces se mandó el texto del tope por `sequelize.query`. */
function mandadosDelTope(espia: { mock: { calls: unknown[][] } }): unknown[][] {
  return espia.mock.calls.filter((llamada) => llamada[0] === SQL_LIMITAR_DURACION);
}

// ------------------------------------------------------------------------------------------------
// Las constantes públicas
// ------------------------------------------------------------------------------------------------

describe('criterio 91 · los nombres públicos', () => {
  it('SQL_LIMITAR_DURACION es set_config de statement_timeout con is_local verdadero y LIMITE_DURACION_MS es 100 a 300 000', () => {
    expect(SQL_LIMITAR_DURACION).toBe("SELECT set_config('statement_timeout', $1, true)");
    expect(LIMITE_DURACION_MS).toEqual({ minimo: 100, maximo: 300_000 });
  });

  it('SQLSTATE.SENTENCIA_CANCELADA es 57014', () => {
    expect(SQLSTATE.SENTENCIA_CANCELADA).toBe('57014');
  });
});

// ------------------------------------------------------------------------------------------------
// Quién puede llamarla y con qué valores
// ------------------------------------------------------------------------------------------------

describe('criterio 91 · limitarDuracionDeSentencias exige contexto, un entero de 100 a 300 000 y se usa una vez', () => {
  it('sin un contexto de empresa activo lanza ContextoEmpresaAusenteError y no consulta', async () => {
    const espia = vi.spyOn(sequelize, 'query');
    const { error } = await capturar(async () => contexto.limitarDuracionDeSentencias(500));
    expect(error).toBeInstanceOf(ContextoEmpresaAusenteError);
    expect(mandadosDelTope(espia)).toHaveLength(0);
  });

  it('con 99, 0, -100, 300 001, 1,5, NaN, Infinity o texto lanza RangeError sin consultar, y el uso único no se gasta', async () => {
    const invalidos: unknown[] = [99, 0, -100, 300_001, 1.5, NaN, Infinity, -Infinity, 'texto'];
    const espia = vi.spyOn(sequelize, 'query');
    await contexto.ejecutar(A.id, async () => {
      const antes = await tope();
      for (const valor of invalidos) {
        const { error } = await capturar(async () =>
          contexto.limitarDuracionDeSentencias(valor as number),
        );
        expect(error, String(valor)).toBeInstanceOf(RangeError);
      }
      expect(mandadosDelTope(espia), 'ningún intento llegó a la base').toHaveLength(0);
      expect(await tope()).toBe(antes);
      // Los intentos inválidos no cuentan como el uso de la transacción.
      await contexto.limitarDuracionDeSentencias(500);
      expect(await tope()).toBe('500ms');
    });
  });

  it('los bordes 100 y 300 000 valen', async () => {
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(100);
      expect(await tope()).toBe('100ms');
    });
    await contexto.ejecutar(A.id, async () => {
      await expect(contexto.limitarDuracionDeSentencias(300_000)).resolves.toBeUndefined();
      expect(await tope()).not.toBe('0');
    });
  });

  it('dos veces en la misma transacción lanza ContextoEmpresaConflictoError, con el mismo valor o con otro, y el primero sigue vigente', async () => {
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(500);
      for (const ms of [500, 700, 100]) {
        const { error } = await capturar(() => contexto.limitarDuracionDeSentencias(ms));
        expect(error, String(ms)).toBeInstanceOf(ContextoEmpresaConflictoError);
      }
      expect(await tope()).toBe('500ms');
    });
    // Un contexto nuevo es otra transacción: puede fijar el suyo.
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(700);
      expect(await tope()).toBe('700ms');
    });
  });

  it("manda exactamente SELECT set_config('statement_timeout', $1, true) con el valor como texto", async () => {
    const espia = vi.spyOn(sequelize, 'query');
    await contexto.ejecutar(A.id, () => contexto.limitarDuracionDeSentencias(500));
    const mandados = mandadosDelTope(espia);
    expect(mandados).toHaveLength(1);
    const opciones = mandados[0]![1] as { bind?: unknown[]; transaction?: unknown };
    expect(opciones.bind).toEqual(['500']);
    expect(opciones.transaction, 'va por la transacción del contexto').toBeDefined();
  });
});

// ------------------------------------------------------------------------------------------------
// El efecto: local a la transacción
// ------------------------------------------------------------------------------------------------

describe('criterio 91 · el tope vale en el contexto y muere con la transacción', () => {
  it('con 500 ms, current_setting da 500ms y una sentencia de 1 s se cancela con 57014 antes de terminar', async () => {
    const t0 = Date.now();
    const { error } = await capturar(() =>
      contexto.ejecutar(A.id, async () => {
        await contexto.limitarDuracionDeSentencias(500);
        expect(await tope()).toBe('500ms');
        await sequelize.query('SELECT pg_sleep(1)');
      }),
    );
    expect(error, 'la sentencia debía cancelarse').toBeDefined();
    expect(sqlstateDe(error)).toBe('57014');
    expect(Date.now() - t0, 'se cortó antes de que terminara el sleep').toBeLessThan(950);
  });

  it('en un contexto nuevo (misma conexión) vuelve al valor por defecto y una sentencia de 0,7 s termina', async () => {
    const porDefecto = await topePorDefecto();
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(500);
      expect(await tope()).toBe('500ms');
    });
    const t0 = Date.now();
    await contexto.ejecutar(A.id, async () => {
      expect(await tope()).toBe(porDefecto);
      await sequelize.query('SELECT pg_sleep(0.7)');
    });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(650);
  });

  it('tras un ROLLBACK (la función lanza) el contexto siguiente tampoco tiene el tope', async () => {
    const porDefecto = await topePorDefecto();
    const { error } = await capturar(() =>
      contexto.ejecutar(A.id, async () => {
        await contexto.limitarDuracionDeSentencias(500);
        throw new Error('falla de la prueba');
      }),
    );
    expect((error as Error).message).toBe('falla de la prueba');
    await contexto.ejecutar(A.id, async () => {
      expect(await tope()).toBe(porDefecto);
      await sequelize.query('SELECT pg_sleep(0.7)');
    });
  });

  it('tras una sentencia cancelada (57014) el contexto siguiente tampoco tiene el tope', async () => {
    const porDefecto = await topePorDefecto();
    const { error } = await capturar(() =>
      contexto.ejecutar(A.id, async () => {
        await contexto.limitarDuracionDeSentencias(300);
        await sequelize.query('SELECT pg_sleep(1)');
      }),
    );
    expect(sqlstateDe(error)).toBe('57014');
    await contexto.ejecutar(A.id, async () => {
      expect(await tope()).toBe(porDefecto);
      await sequelize.query('SELECT pg_sleep(0.6)');
    });
  });

  it('otra empresa en el contexto siguiente no hereda el tope', async () => {
    const porDefecto = await topePorDefecto();
    await contexto.ejecutar(A.id, () => contexto.limitarDuracionDeSentencias(500));
    await contexto.ejecutar(B.id, async () => {
      expect(await tope()).toBe(porDefecto);
    });
  });
});

describe('criterio 91 · fijar el tope no cambia la empresa ni la RLS', () => {
  it('empresa_actual() y las sucursales visibles son las mismas antes y después, y las de B no se ven', async () => {
    await contexto.ejecutar(A.id, async () => {
      const antes = {
        empresa: await empresaActual(),
        sucursales: await leer('SELECT id FROM sucursal ORDER BY id'),
      };
      await contexto.limitarDuracionDeSentencias(500);
      const despues = {
        empresa: await empresaActual(),
        sucursales: await leer('SELECT id FROM sucursal ORDER BY id'),
      };
      expect(antes.empresa).toBe(A.id);
      expect(despues).toEqual(antes);
      const ids = despues.sucursales.map((s) => s.id);
      expect(ids.sort()).toEqual(A.sucursales.map((s) => s.id).sort());
      for (const ajena of B.sucursales) expect(ids).not.toContain(ajena.id);
    });
  });
});

// ------------------------------------------------------------------------------------------------
// La guarda: el código de un módulo no tiene esta vía
// ------------------------------------------------------------------------------------------------

describe('criterio 91 · la guarda rechaza lo que mande el código de un módulo', () => {
  const CASOS: Array<[string, string, unknown[]]> = [
    ['el texto exacto de SQL_LIMITAR_DURACION sin registro', SQL_LIMITAR_DURACION, ['500']],
    ['el texto exacto con el valor mínimo (100) sin registro', SQL_LIMITAR_DURACION, ['100']],
    ['el texto exacto con un bind fuera de rango (99)', SQL_LIMITAR_DURACION, ['99']],
    ['el texto exacto con un bind fuera de rango (300001)', SQL_LIMITAR_DURACION, ['300001']],
    ['el texto exacto con un bind no numérico', SQL_LIMITAR_DURACION, ['abc']],
    ['el texto exacto con un bind decimal', SQL_LIMITAR_DURACION, ['500.5']],
    ['el texto exacto con un bind en notación científica', SQL_LIMITAR_DURACION, ['5e2']],
    ['el texto exacto con un bind negativo', SQL_LIMITAR_DURACION, ['-500']],
    ['el texto exacto con dos elementos en el bind', SQL_LIMITAR_DURACION, ['500', '600']],
    ['el texto exacto sin bind', SQL_LIMITAR_DURACION, []],
    [
      'set_config de statement_timeout con is_local falso',
      "SELECT set_config('statement_timeout', $1, false)",
      ['500'],
    ],
    ['set_config de search_path', "SELECT set_config('search_path', $1, true)", ['pg_catalog']],
    [
      'set_config de app.empresa_id',
      "SELECT set_config('app.empresa_id', $1, true)",
      [randomUUID()],
    ],
    ['set_config de role', "SELECT set_config('role', $1, true)", ['postgres']],
    [
      'set_config de statement_timeout con el valor en el texto',
      "SELECT set_config('statement_timeout', '100', true)",
      [],
    ],
    ['el texto exacto en minúsculas', "select set_config('statement_timeout', $1, true)", ['500']],
    [
      'el texto exacto con espacios de más',
      "SELECT set_config( 'statement_timeout', $1, true )",
      ['500'],
    ],
    ['el texto exacto con punto y coma final', `${SQL_LIMITAR_DURACION};`, ['500']],
    ['el texto exacto con un comentario previo', `/* ajeno */ ${SQL_LIMITAR_DURACION}`, ['500']],
    ['el texto exacto como columna con alias', `${SQL_LIMITAR_DURACION} AS x`, ['500']],
    ['SET LOCAL statement_timeout', 'SET LOCAL statement_timeout = 100', []],
    ['SET statement_timeout', 'SET statement_timeout = 100', []],
    ['SET LOCAL statement_timeout a 0', 'SET LOCAL statement_timeout = 0', []],
    ['RESET statement_timeout', 'RESET statement_timeout', []],
    [
      'una actualización de pg_settings',
      "UPDATE pg_settings SET setting = '100' WHERE name = 'statement_timeout'",
      [],
    ],
  ];

  it.each(CASOS)(
    '%s recibe ConsultaProhibidaError y la sesión no cambia',
    async (_nombre, sql, bind) => {
      await contexto.ejecutar(A.id, async () => {
        const antes = {
          tope: await tope(),
          ruta: await rutaDeBusqueda(),
          empresa: await empresaActual(),
        };
        const { error } = await capturar(() =>
          sequelize.query(sql, bind.length > 0 ? { bind: bind as string[] } : {}),
        );
        expect(error, 'la guarda debía rechazarla').toBeInstanceOf(ConsultaProhibidaError);
        expect({
          tope: await tope(),
          ruta: await rutaDeBusqueda(),
          empresa: await empresaActual(),
        }).toEqual(antes);
      });
    },
  );

  it('con el tope ya fijado por la vía autorizada, el código de un módulo no puede subirlo ni quitarlo', async () => {
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(500);
      for (const sql of [
        'SET LOCAL statement_timeout = 0',
        'RESET statement_timeout',
        "SELECT set_config('statement_timeout', '0', true)",
      ]) {
        const { error } = await capturar(() => sequelize.query(sql));
        expect(error, sql).toBeInstanceOf(ConsultaProhibidaError);
      }
      const { error } = await capturar(() =>
        sequelize.query(SQL_LIMITAR_DURACION, { bind: ['300000'] }),
      );
      expect(error).toBeInstanceOf(ConsultaProhibidaError);
      expect(await tope()).toBe('500ms');
    });
  });

  it('fuera de un contexto, el texto exacto tampoco llega a la base y la conexión sigue sin tope', async () => {
    const porDefecto = await topePorDefecto();
    const { error } = await capturar(() =>
      sequelize.query(SQL_LIMITAR_DURACION, { bind: ['500'] }),
    );
    expect(error, 'debía rechazarse').toBeDefined();
    expect(
      error instanceof ConsultaProhibidaError || error instanceof ContextoEmpresaAusenteError,
      String((error as Error)?.name),
    ).toBe(true);
    await contexto.ejecutar(A.id, async () => {
      expect(await tope()).toBe(porDefecto);
    });
  });
});
