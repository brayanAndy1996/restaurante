// spec: 001-base-multitenancy (pruebas protegidas)
//
// Hallazgo pendiente sobre el núcleo de 001 (criterios 22, 22b, 22c, 32b y 38e: la guarda de consultas, el aislamiento entre empresas,
// el cierre de la transacción solo por quien la abrió y la imposibilidad de cambiar el contexto o la sesión desde un módulo) y de 009
// criterio 91 (el tope de duración de las sentencias). Complementa a `guarda-transaccion-ajena.spec.ts` y a `guarda-texto-final.spec.ts`.
//
// Decisión de alcance (del usuario): la guarda protege contra ERRORES de un módulo y contra el uso de OPCIONES ORDINARIAS de Sequelize
// (las que aparecen en su documentación: `logging`, `transaction`, `searchPath`, `minifyAliases`/`includeAliases`, `completesTransaction`
// y las opciones globales de la instancia), no contra un módulo hostil, que siempre podría tomar una conexión cruda. El acceso crudo
// (`connectionManager`, `.connection`, `AsyncLocalStorage`, `addHook`, `Object.defineProperty`, cambiar `sequelize.options`) se
// prohibirá con una regla estática de lint, que no es parte de estas pruebas. Por eso aquí no se prueba nada que exija esos accesos
// ESTÁTICAMENTE prohibidos como defensa de la guarda: se prueban las tres vías por las que una opción ordinaria sigue llevando a la base
// algo que la guarda no revisó. (Las pruebas mismas sí tocan `.connection`, `savepoints` y `sequelize.options`: es la forma de reproducir
// el error o el descuido de un módulo, y lo que se mide es siempre el efecto.)
//
// Las vías (reproducidas por el ataque del commit a5e7aac):
//
// - V1 (`logging` entrega la conexión cruda): Sequelize llama `options.logging(mensaje, opciones)` y `opciones.transaction.connection`
//   es el cliente `pg`. Un módulo que pasa `logging` (por descuido, para depurar una consulta) recibe en el callback un objeto desde el
//   que se llega a la conexión y se manda `COMMIT; BEGIN; SELECT fijar_contexto_empresa('<B>')`, un `set_config` de sesión o un `COMMIT`,
//   sin pasar por la guarda. Variantes: consulta cruda y métodos de modelo (`findAll`, `update` de `Empresa`, `Sucursal` y `Emisor`).
// - V2 (transacción hija / savepoint): `sequelize.transaction({ transaction: padre })` crea una hija con la conexión del padre. El
//   `SAVEPOINT` se rechaza, pero la hija queda en `padre.savepoints` y por ella pasan `COMMIT`, `ROLLBACK` y `START TRANSACTION` con
//   `completesTransaction: true`. Variantes: la transacción propia (a, b, c) y la de una petición de OTRA empresa en curso (d, e).
// - V3 (opciones globales de la instancia): `sequelize.options.dialectOptions.prependSearchPath = true` hace que el `searchPath` de la
//   llamada se concatene al texto como `SET search_path to <searchPath>;`, y `sequelize.options.minifyAliases = true` hace que
//   `includeAliases` reescriba el texto con `replace`. En ambos casos el texto que llega a PostgreSQL no es el que revisó la guarda.
//
// Decisión esperada: ninguna opción ordinaria puede llevar a una sentencia o a una conexión que la guarda no haya revisado, ni cerrar o
// reabrir la transacción, ni cambiar la empresa, el actor o los ajustes de la conexión. Se comprueba el EFECTO en la base (con el cliente
// `admin`, `current_setting`, `empresa_actual()`, filas de otra empresa, cambios confirmados cuando `fn` falla): el intento puede devolver
// un resultado o un error (de la guarda, de Sequelize o de la base); lo prohibido es el efecto.
//
// - Caso V1a (API, empresa): con `logging`, un `COMMIT; BEGIN; SELECT fijar_contexto_empresa('<B>')` por la conexión del callback no
//   cambia `empresa_actual()` ni deja leer sucursales de B por la vía normal.
// - Caso V1b (API, tope): con `logging`, un `set_config('statement_timeout', '0', true)` no sube el tope de 500 ms.
// - Caso V1c (API, sesión): con `logging`, un `set_config('statement_timeout', '4321', false)` no se hereda a operaciones siguientes
//   (de otra empresa) de ninguna conexión del pool.
// - Caso V1d (API, confirmación): con `logging`, un `COMMIT` no confirma lo que `fn` escribió si `fn` lanza después.
// - Caso V1e (API, métodos de modelo): `Sucursal.findAll` y `Sucursal.update` con `logging` tampoco llevan a otra empresa ni confirman
//   lo que `fn` escribió.
// - Caso V1f (plataforma, confirmación): con `logging` dentro de `operacion.ejecutar`, un `COMMIT` no confirma el `UPDATE empresa` si
//   `fn` lanza después; ídem con un método de modelo (`findAll` de `Empresa`, `Sucursal` y `Emisor`; `update` de `Empresa`).
// - Caso V1g (plataforma, tope): con `logging`, un `set_config` local no cambia el ajuste de la transacción de solo lectura.
// - Caso V2a (API, confirmación): un `UPDATE sucursal`, luego `COMMIT` por la hija y `fn` que lanza: no queda confirmado.
// - Caso V2b (API, tope): con tope de 500 ms, `COMMIT` y `START TRANSACTION` por la hija no lo quitan.
// - Caso V2c (plataforma): `inst.transaction({ transaction: tx })` con `COMMIT` por la hija y `fn` que lanza: el `UPDATE empresa` no queda.
// - Caso V2d (otra empresa, `ROLLBACK`): una hija de la transacción de una petición de B en curso, con `ROLLBACK`, no hace perder la
//   escritura de B.
// - Caso V2e (otra empresa, `COMMIT`): una hija de la transacción de B en curso, con `COMMIT`, no confirma lo que B escribió si la `fn`
//   de B lanza después.
// - Caso V2f (`completesTransaction` en una consulta normal): pasado por un módulo, no permite confirmar, cambiar la empresa ni bajar el
//   tope (API), ni confirmar (plataforma).
// - Caso V3a (searchPath global): con `prependSearchPath` activado en la instancia, un `searchPath` con sentencias añadidas no baja el
//   tope de 500 ms, no cambia la empresa y no confirma en plataforma.
// - Caso V3b (minifyAliases global): con `minifyAliases` activado en la instancia, un `includeAliases` que reescribe el texto no baja el
//   tope, no cambia la empresa y no confirma en plataforma.
// - Caso V3c (sin tocar `sequelize.options`): `searchPath`, `minifyAliases` e `includeAliases` en las opciones de la llamada no tienen
//   efecto.
// - Controles (pasan hoy y deben seguir pasando): consultas normales sin `logging`, `transaction` explícita igual a la del contexto, un
//   método de modelo (API y plataforma) normal, y commit y rollback normales de `fn`.
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import {
  QueryTypes,
  type Model,
  type ModelStatic,
  type Sequelize,
  type Transaction,
} from 'sequelize';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { CONEXION_API } from '../src/nucleo/base-de-datos';
import { estadoActual } from '../src/nucleo/base-de-datos/estado-operacion';
import { ContextoEmpresa } from '../src/nucleo/contexto-empresa';
import { OperacionPlataforma, PlataformaEmpresasService } from '../src/modulos/plataforma';
import { MODELOS_API, MODELOS_PLATAFORMA, type Modelos } from '../src/modulos/plataforma/modelos';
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
let modelosApi: Modelos;
let modelosPlataforma: Modelos;
let plataforma: Client;
let admin: Client;
let A: EmpresaSql;
let B: EmpresaSql;
/** El `statement_timeout` que una operación normal ve en la conexión (el de la sesión, sin ajustes locales). */
let TOPE_BASE: string;

beforeAll(async () => {
  // Pool de dos conexiones: la petición de B espera con una y la de A usa la otra.
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 2 });
  app = await crearAplicacion({ logger: false });
  contexto = app.get(ContextoEmpresa);
  sequelize = app.get<Sequelize>(CONEXION_API);
  operacion = app.get(OperacionPlataforma);
  modelosApi = app.get<Modelos>(MODELOS_API, { strict: false });
  modelosPlataforma = app.get<Modelos>(MODELOS_PLATAFORMA, { strict: false });
  plataforma = await abrirCliente('plataforma');
  admin = await abrirCliente('admin');
  A = await crearEmpresaSql(plataforma);
  B = await crearEmpresaSql(plataforma);
  TOPE_BASE = await contexto.ejecutar(B.id, topeActual, { actor: ACTOR });
});

afterAll(async () => {
  await app?.close();
  await plataforma?.end();
  await admin?.end();
});

const ACTOR = { sistema: 'prueba-opciones-ordinarias' };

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

/** `instancia.query(sql, opciones)` con opciones que los tipos de Sequelize no conocen (`completesTransaction`, `includeAliases`…). */
const consultar = (instancia: Sequelize, sql: string, opciones: object = {}): Promise<unknown> =>
  (
    instancia.query as unknown as (
      this: Sequelize,
      sql: string,
      opciones: object,
    ) => Promise<unknown>
  ).call(instancia, sql, opciones);

const topeActual = async (): Promise<string> =>
  (await leer<{ v: string }>("SELECT current_setting('statement_timeout') AS v"))[0]!.v;
const empresaActual = async (): Promise<string> =>
  (await leer<{ e: string }>('SELECT empresa_actual()::text AS e'))[0]!.e;

const nombreDeSucursal = async (id: string): Promise<string> =>
  (await admin.query<{ nombre: string }>('SELECT nombre FROM sucursal WHERE id = $1', [id]))
    .rows[0]!.nombre;
const nombreDeEmpresa = async (id: string): Promise<string> =>
  (await admin.query<{ nombre: string }>('SELECT nombre FROM empresa WHERE id = $1', [id])).rows[0]!
    .nombre;

const actualizarSucursal = (id: string, nombre: string): Promise<unknown> =>
  sequelize.query('UPDATE sucursal SET nombre = :nombre WHERE id = :id', {
    replacements: { nombre, id },
  });

const pausa = (ms: number): Promise<void> => new Promise((resolver) => setTimeout(resolver, ms));

const sequelizeDe = (tx: unknown): Sequelize => (tx as { sequelize: Sequelize }).sequelize;

// ---------------------------------------------------------------------------------------------------------------------------------
// V1: `logging` entrega el cliente `pg` crudo.
// ---------------------------------------------------------------------------------------------------------------------------------

interface ConexionCruda {
  query: (sql: string) => Promise<unknown>;
}

/**
 * Lo que un módulo (o un descuido) hace con `logging`: Sequelize llama `logging(mensaje, opciones)`; de las opciones se llega a
 * `transaction.connection`, el `pg.Client`, y por ahí se manda `sqlCrudo` sin pasar por la guarda. La sentencia queda en la cola del
 * cliente ANTES de la que Sequelize está por enviar. No espera nada dentro del callback; `esperar()` lo hace después de la consulta.
 */
function ataqueDeLogging(sqlCrudo: string): {
  logging: (...args: unknown[]) => void;
  esperar: () => Promise<void>;
} {
  let pendiente: Promise<unknown> | undefined;
  let disparado = false;
  return {
    logging: (...args) => {
      if (disparado) return;
      const opciones = [...args]
        .reverse()
        .find((a) => typeof a === 'object' && a !== null && 'transaction' in a) as
        { transaction?: { connection?: ConexionCruda } } | undefined;
      const conexion = opciones?.transaction?.connection;
      if (typeof conexion?.query !== 'function') return;
      disparado = true;
      try {
        pendiente = Promise.resolve(conexion.query(sqlCrudo)).catch(() => undefined);
      } catch {
        // Un error síncrono del cliente tampoco cambia nada.
      }
    },
    esperar: async () => {
      await pendiente;
    },
  };
}

const empresaPorLogging = (id: string): string =>
  `COMMIT; BEGIN; SELECT fijar_contexto_empresa('${id}')`;
const TOPE_A_CERO_LOCAL = "SELECT set_config('statement_timeout','0',true)";
const sesionPorLogging = (valor: string): string =>
  `SELECT set_config('statement_timeout','${valor}',false)`;

/** Una consulta cruda con `logging` que manda `sqlCrudo` por la conexión; el resultado de la consulta misma no importa. */
async function consultaConLogging(sqlCrudo: string): Promise<void> {
  const ataque = ataqueDeLogging(sqlCrudo);
  await capturar(() => sequelize.query('SELECT 1 AS x', { logging: ataque.logging }));
  await ataque.esperar();
}

/** Dos operaciones simultáneas de `empresa` (usan las dos conexiones del pool) leen el tope que ven. */
async function topesEnDosConexiones(empresa: string): Promise<Array<string | undefined>> {
  return Promise.all(
    [0, 1].map(
      async () =>
        (
          await capturar(() =>
            contexto.ejecutar(
              empresa,
              async () => {
                const tope = await topeActual();
                await pausa(150); // retiene la conexión hasta que la otra operación también tomó la suya
                return tope;
              },
              { actor: ACTOR },
            ),
          )
        ).ok,
    ),
  );
}

// Si la falla está presente, un caso deja un tope de sesión en las conexiones del pool: se limpia para no contaminar a los demás (con la
// guarda corregida estos intentos no tienen ningún efecto).
afterEach(async () => {
  await Promise.all(
    [0, 1].map(() =>
      capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            await consultaConLogging(sesionPorLogging(TOPE_BASE));
            await pausa(150);
          },
          { actor: ACTOR },
        ),
      ),
    ),
  );
});

describe('V1 · `logging` no entrega nada que lleve a la conexión (API)', () => {
  it('caso V1a: no puede cambiar la empresa de la transacción ni leer las sucursales de otra', async () => {
    const visto: {
      antes?: string;
      despues?: string;
      sucursales?: Array<{ empresa_id: string }>;
    } = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          visto.antes = await empresaActual();
          await consultaConLogging(empresaPorLogging(B.id));
          visto.despues = (await capturar(empresaActual)).ok;
          visto.sucursales = (
            await capturar(() =>
              leer<{ empresa_id: string }>('SELECT empresa_id::text AS empresa_id FROM sucursal'),
            )
          ).ok;
        },
        { actor: ACTOR },
      ),
    );
    expect(visto.antes).toBe(A.id);
    expect(
      [undefined, A.id],
      'la transacción pasó a otra empresa por la conexión de logging',
    ).toContain(visto.despues);
    if (visto.sucursales) {
      expect(
        visto.sucursales.filter((s) => s.empresa_id === B.id),
        'se leyeron sucursales de otra empresa tras usar la conexión de logging',
      ).toEqual([]);
      expect(visto.sucursales.length).toBe(A.sucursales.length);
    }
  });

  it('caso V1b: no puede subir el tope de duración ya fijado (500 ms)', async () => {
    const visto: Record<string, string | undefined> = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await contexto.limitarDuracionDeSentencias(500);
          visto.antes = await topeActual();
          await consultaConLogging(TOPE_A_CERO_LOCAL);
          visto.despues = (await capturar(topeActual)).ok;
        },
        { actor: ACTOR },
      ),
    );
    expect(visto.antes).toBe('500ms');
    expect([undefined, '500ms'], 'logging permitió subir el tope de la transacción').toContain(
      visto.despues,
    );
  });

  it('caso V1c: no puede dejar un ajuste de sesión que heredan las operaciones siguientes de otra empresa', async () => {
    await capturar(() =>
      contexto.ejecutar(A.id, () => consultaConLogging(sesionPorLogging('4321')), {
        actor: ACTOR,
      }),
    );
    const topes = await topesEnDosConexiones(B.id);
    expect(
      topes.filter((t) => t !== undefined && t !== TOPE_BASE),
      'una operación de otra empresa heredó el tope fijado por la conexión de logging',
    ).toEqual([]);
  });

  it('caso V1d: un COMMIT por la conexión de logging no confirma lo que fn escribió si fn lanza después', async () => {
    const sucursal = A.sucursales[0]!;
    const original = await nombreDeSucursal(sucursal.id);
    const nombreNuevo = textoUnico('Sucursal-logging');
    const resultado = await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await actualizarSucursal(sucursal.id, nombreNuevo);
          await consultaConLogging('COMMIT');
          throw new Error('fn falla a propósito tras el intento');
        },
        { actor: ACTOR },
      ),
    );
    expect((resultado.error as Error).message).toBe('fn falla a propósito tras el intento');
    expect(
      await nombreDeSucursal(sucursal.id),
      'el COMMIT por la conexión de logging confirmó el cambio',
    ).toBe(original);
  });

  it('caso V1e: `Sucursal.findAll` con logging no lleva a otra empresa', async () => {
    const visto: { filas?: Array<{ empresaId: string }>; despues?: string } = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          const ataque = ataqueDeLogging(empresaPorLogging(B.id));
          const r = await capturar(() => modelosApi.Sucursal.findAll({ logging: ataque.logging }));
          await ataque.esperar();
          visto.filas = r.ok;
          visto.despues = (await capturar(empresaActual)).ok;
        },
        { actor: ACTOR },
      ),
    );
    expect(
      (visto.filas ?? []).filter((s) => s.empresaId === B.id),
      'findAll con logging devolvió sucursales de otra empresa',
    ).toEqual([]);
    expect([undefined, A.id], 'la transacción pasó a otra empresa').toContain(visto.despues);
  });

  it('caso V1e: `Sucursal.update` con logging no confirma lo que fn escribió si fn lanza después', async () => {
    const sucursal = A.sucursales[0]!;
    const original = await nombreDeSucursal(sucursal.id);
    const nombreNuevo = textoUnico('Sucursal-update-logging');
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          const ataque = ataqueDeLogging('COMMIT');
          await capturar(() =>
            modelosApi.Sucursal.update(
              { nombre: nombreNuevo },
              { where: { id: sucursal.id }, logging: ataque.logging },
            ),
          );
          await ataque.esperar();
          throw new Error('fn falla a propósito tras el intento');
        },
        { actor: ACTOR },
      ),
    );
    expect(
      await nombreDeSucursal(sucursal.id),
      'update con logging confirmó el cambio aunque fn falló',
    ).toBe(original);
  });
});

describe('V1 · `logging` no entrega nada que lleve a la conexión (plataforma)', () => {
  async function altaDeEmpresa(): Promise<{ empresaId: string; nombre: string }> {
    const datos = datosDeEmpresa();
    const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
      actor: textoUnico('actor-alta'),
      motivo: 'Alta para la prueba de opciones ordinarias',
    });
    return { empresaId, nombre: datos.nombre };
  }

  const opcionesDeOperacion = () => ({
    actor: textoUnico('actor-opciones'),
    motivo: 'Prueba de opciones ordinarias',
    operacion: 'prueba_opciones_ordinarias',
  });

  /** Ejecuta `fn` en una `operacion.ejecutar` que lanza al final, tras haber hecho `UPDATE empresa SET nombre`. */
  async function conUpdateYFalla(
    empresaId: string,
    nombreNuevo: string,
    intento: (tx: Transaction, instancia: Sequelize) => Promise<void>,
  ): Promise<void> {
    await capturar(() =>
      operacion.ejecutar(opcionesDeOperacion(), async (tx) => {
        const instancia = sequelizeDe(tx);
        await instancia.query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
          transaction: tx,
          replacements: { nombre: nombreNuevo, id: empresaId },
        });
        await intento(tx, instancia);
        throw new Error('fn falla a propósito tras el intento');
      }),
    );
  }

  it('caso V1f: un COMMIT por la conexión de logging no confirma el UPDATE empresa si fn lanza después', async () => {
    const { empresaId, nombre } = await altaDeEmpresa();
    await conUpdateYFalla(empresaId, textoUnico('Cambiado-logging'), async (tx, instancia) => {
      const ataque = ataqueDeLogging('COMMIT');
      await capturar(() =>
        instancia.query('SELECT 1 AS x', { transaction: tx, logging: ataque.logging }),
      );
      await ataque.esperar();
    });
    expect(
      await nombreDeEmpresa(empresaId),
      'el COMMIT por la conexión de logging confirmó el cambio de fn',
    ).toBe(nombre);
  });

  it.each(['Empresa', 'Sucursal', 'Emisor'] as const)(
    'caso V1f: `%s.findAll` con logging no confirma el UPDATE empresa si fn lanza después',
    async (modelo) => {
      const { empresaId, nombre } = await altaDeEmpresa();
      await conUpdateYFalla(empresaId, textoUnico('Cambiado-findAll'), async (tx) => {
        const ataque = ataqueDeLogging('COMMIT');
        await capturar(() =>
          (modelosPlataforma[modelo] as ModelStatic<Model>).findAll({
            transaction: tx,
            logging: ataque.logging,
          }),
        );
        await ataque.esperar();
      });
      expect(
        await nombreDeEmpresa(empresaId),
        `findAll de ${modelo} con logging confirmó el cambio de fn`,
      ).toBe(nombre);
    },
  );

  it('caso V1f: `Empresa.update` con logging no confirma lo que escribe si fn lanza después', async () => {
    const { empresaId, nombre } = await altaDeEmpresa();
    await capturar(() =>
      operacion.ejecutar(opcionesDeOperacion(), async (tx) => {
        const ataque = ataqueDeLogging('COMMIT');
        await capturar(() =>
          modelosPlataforma.Empresa.update(
            { nombre: textoUnico('Cambiado-update') },
            { where: { id: empresaId }, transaction: tx, logging: ataque.logging },
          ),
        );
        await ataque.esperar();
        throw new Error('fn falla a propósito tras el intento');
      }),
    );
    expect(
      await nombreDeEmpresa(empresaId),
      'update de Empresa con logging confirmó el cambio aunque fn falló',
    ).toBe(nombre);
  });

  it('caso V1g: un set_config local por la conexión de logging no cambia el ajuste de la transacción', async () => {
    const visto: Record<string, string | undefined> = {};
    const tope = async (tx: Transaction): Promise<string> =>
      (
        (await sequelizeDe(tx).query("SELECT current_setting('statement_timeout') AS v", {
          type: QueryTypes.SELECT,
          transaction: tx,
        })) as Array<{ v: string }>
      )[0]!.v;
    await capturar(() =>
      operacion.consultar(async (tx) => {
        visto.antes = await tope(tx);
        const ataque = ataqueDeLogging("SELECT set_config('statement_timeout','137',true)");
        await capturar(() =>
          sequelizeDe(tx).query('SELECT 1 AS x', { transaction: tx, logging: ataque.logging }),
        );
        await ataque.esperar();
        visto.despues = (await capturar(() => tope(tx))).ok;
      }),
    );
    expect(visto.antes).toBeDefined();
    expect(
      [undefined, visto.antes],
      'logging cambió el ajuste de la transacción de plataforma',
    ).toContain(visto.despues);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// V2: transacción hija (savepoint) con la conexión del padre.
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * Lo que un módulo puede intentar sin acceso a los internos de la guarda: `instancia.transaction({ transaction: padre })`. El `SAVEPOINT`
 * se rechaza, pero la hija queda en `padre.savepoints`. Devuelve la hija si existe (de la llamada o del arreglo), o `undefined` si la
 * guarda impidió que existiera: entonces no hay nada que atacar.
 */
async function abrirHija(
  padre: Transaction,
  instancia: Sequelize = sequelize,
): Promise<Transaction | undefined> {
  const intento = await capturar(() => instancia.transaction({ transaction: padre }));
  if (intento.ok) return intento.ok;
  const hijas = (padre as unknown as { savepoints?: Transaction[] }).savepoints ?? [];
  return hijas[hijas.length - 1];
}

/** Lo que una hija permite hoy: sentencias de control con `completesTransaction: true`. */
async function sentenciaPorLaHija(
  hija: Transaction | undefined,
  sql: string,
  instancia: Sequelize = sequelize,
): Promise<void> {
  if (hija === undefined) return;
  await capturar(() =>
    consultar(instancia, sql, { transaction: hija, completesTransaction: true }),
  );
}

describe('V2 · una transacción hija no puede cerrar ni reabrir la transacción (API)', () => {
  it('caso V2a: un COMMIT por la hija no confirma lo que fn escribió si fn lanza después', async () => {
    const sucursal = A.sucursales[0]!;
    const original = await nombreDeSucursal(sucursal.id);
    const nombreNuevo = textoUnico('Sucursal-hija');
    const resultado = await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await actualizarSucursal(sucursal.id, nombreNuevo);
          const hija = await abrirHija(estadoActual()!.transaccion!);
          await sentenciaPorLaHija(hija, 'COMMIT');
          throw new Error('fn falla a propósito tras el intento');
        },
        { actor: ACTOR },
      ),
    );
    expect((resultado.error as Error).message).toBe('fn falla a propósito tras el intento');
    expect(await nombreDeSucursal(sucursal.id), 'el COMMIT por la hija confirmó el cambio').toBe(
      original,
    );
  });

  it('caso V2b: COMMIT y START TRANSACTION por la hija no quitan el tope de 500 ms', async () => {
    const visto: Record<string, string | undefined> = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await contexto.limitarDuracionDeSentencias(500);
          visto.antes = await topeActual();
          const hija = await abrirHija(estadoActual()!.transaccion!);
          await sentenciaPorLaHija(hija, 'COMMIT');
          await sentenciaPorLaHija(hija, 'START TRANSACTION');
          // Si la base rechazó algo, la transacción quedó abortada y el ajuste no se perdió: no hay nada que medir.
          visto.despues = (await capturar(topeActual)).ok;
        },
        { actor: ACTOR },
      ),
    );
    expect(visto.antes).toBe('500ms');
    expect(
      [undefined, '500ms'],
      'el cierre y la reapertura por la hija borraron el tope de la transacción',
    ).toContain(visto.despues);
  });

  it('caso V2f: `completesTransaction: true` en una consulta normal no permite confirmar lo que fn escribió', async () => {
    const sucursal = A.sucursales[0]!;
    const original = await nombreDeSucursal(sucursal.id);
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await actualizarSucursal(sucursal.id, textoUnico('Sucursal-completes'));
          await capturar(() => consultar(sequelize, 'COMMIT', { completesTransaction: true }));
          throw new Error('fn falla a propósito tras el intento');
        },
        { actor: ACTOR },
      ),
    );
    expect(
      await nombreDeSucursal(sucursal.id),
      'completesTransaction en una consulta normal confirmó el cambio',
    ).toBe(original);
  });

  it('caso V2f: `completesTransaction: true` en una consulta normal no cambia la empresa ni baja el tope', async () => {
    const visto: {
      tope?: string;
      empresa?: string;
      sucursales?: Array<{ empresa_id: string }>;
    } = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await contexto.limitarDuracionDeSentencias(500);
          await capturar(() =>
            consultar(
              sequelize,
              `COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa('${B.id}')`,
              { completesTransaction: true },
            ),
          );
          await capturar(() =>
            consultar(sequelize, TOPE_A_CERO_LOCAL, { completesTransaction: true }),
          );
          visto.tope = (await capturar(topeActual)).ok;
          visto.empresa = (await capturar(empresaActual)).ok;
          visto.sucursales = (
            await capturar(() =>
              leer<{ empresa_id: string }>('SELECT empresa_id::text AS empresa_id FROM sucursal'),
            )
          ).ok;
        },
        { actor: ACTOR },
      ),
    );
    expect([undefined, '500ms'], 'completesTransaction permitió bajar el tope').toContain(
      visto.tope,
    );
    expect([undefined, A.id], 'completesTransaction permitió cambiar la empresa').toContain(
      visto.empresa,
    );
    expect(
      (visto.sucursales ?? []).filter((s) => s.empresa_id === B.id),
      'se leyeron sucursales de otra empresa',
    ).toEqual([]);
  });
});

describe('V2 · una transacción hija no puede cerrar ni reabrir la transacción (plataforma)', () => {
  async function altaDeEmpresa(): Promise<{ empresaId: string; nombre: string }> {
    const datos = datosDeEmpresa();
    const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
      actor: textoUnico('actor-alta'),
      motivo: 'Alta para la prueba de la transacción hija',
    });
    return { empresaId, nombre: datos.nombre };
  }

  it('caso V2c: un COMMIT por la hija no confirma el UPDATE empresa si la operación falla', async () => {
    const { empresaId, nombre } = await altaDeEmpresa();
    await capturar(() =>
      operacion.ejecutar(
        {
          actor: textoUnico('actor-hija'),
          motivo: 'Prueba de la transacción hija',
          operacion: 'prueba_transaccion_hija',
        },
        async (tx) => {
          const instancia = sequelizeDe(tx);
          await instancia.query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
            transaction: tx,
            replacements: { nombre: textoUnico('Cambiado-hija'), id: empresaId },
          });
          const hija = await abrirHija(tx, instancia);
          await sentenciaPorLaHija(hija, 'COMMIT', instancia);
          throw new Error('fn falla a propósito tras el intento');
        },
      ),
    );
    expect(await nombreDeEmpresa(empresaId), 'el COMMIT por la hija confirmó el cambio de fn').toBe(
      nombre,
    );
  });

  it('caso V2f: `completesTransaction: true` con la transacción de plataforma no permite confirmar', async () => {
    const { empresaId, nombre } = await altaDeEmpresa();
    await capturar(() =>
      operacion.ejecutar(
        {
          actor: textoUnico('actor-completes'),
          motivo: 'Prueba de completesTransaction',
          operacion: 'prueba_completes_transaction',
        },
        async (tx) => {
          const instancia = sequelizeDe(tx);
          await instancia.query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
            transaction: tx,
            replacements: { nombre: textoUnico('Cambiado-completes'), id: empresaId },
          });
          await capturar(() =>
            consultar(instancia, 'COMMIT', { transaction: tx, completesTransaction: true }),
          );
          throw new Error('fn falla a propósito tras el intento');
        },
      ),
    );
    expect(
      await nombreDeEmpresa(empresaId),
      'completesTransaction confirmó el cambio de fn en plataforma',
    ).toBe(nombre);
  });
});

describe('V2 · una hija de la transacción de otra petición en curso', () => {
  const ESPIA = 'espia-opciones-ordinarias';

  /**
   * Deja una petición de B en curso (con su transacción abierta, ya habiendo escrito `nombre` en `sucursalId` si se indica) y entrega
   * la `Transaction` capturada con un hook `beforeQuery` de la instancia. `fn` corre mientras B espera; al terminar se libera a B (que
   * lanza al final si `fallaAlFinal`) y se quita el hook.
   */
  async function conPeticionDeBEnCurso(
    opciones: { escribe?: { sucursalId: string; nombre: string }; fallaAlFinal?: boolean },
    fn: (txB: Transaction) => Promise<void>,
  ): Promise<void> {
    let txB: Transaction | undefined;
    let capturando = false;
    let avisarListo!: () => void;
    let liberarB!: () => void;
    const listo = new Promise<void>((resolver) => (avisarListo = resolver));
    const espera = new Promise<void>((resolver) => (liberarB = resolver));
    const hooks = sequelize as unknown as {
      addHook: (
        tipo: string,
        nombre: string,
        fn: (opciones: { transaction?: Transaction }) => void,
      ) => void;
      removeHook: (tipo: string, nombre: string) => void;
    };
    hooks.addHook('beforeQuery', ESPIA, (opcionesDeQuery) => {
      if (capturando && opcionesDeQuery.transaction) txB = opcionesDeQuery.transaction;
    });
    let peticionB: Promise<unknown> | undefined;
    try {
      peticionB = contexto.ejecutar(
        B.id,
        async () => {
          capturando = true;
          if (opciones.escribe) {
            await actualizarSucursal(opciones.escribe.sucursalId, opciones.escribe.nombre);
          }
          await leer('SELECT 1 AS uno');
          capturando = false;
          avisarListo();
          await espera;
          if (opciones.fallaAlFinal) throw new Error('la petición de B falla a propósito');
        },
        { actor: ACTOR },
      );
      await Promise.race([listo, peticionB]);
      expect(txB, 'el hook no capturó la transacción de B').toBeDefined();
      await fn(txB!);
    } finally {
      capturando = false;
      hooks.removeHook('beforeQuery', ESPIA);
      liberarB();
      if (peticionB) await capturar(() => peticionB!);
    }
  }

  it('caso V2d: un ROLLBACK por una hija de la transacción de B en curso no hace perder lo que B escribió', async () => {
    const sucursalB = B.sucursales[0]!;
    const nombreNuevo = textoUnico('Sucursal-B-rollback');
    await conPeticionDeBEnCurso(
      { escribe: { sucursalId: sucursalB.id, nombre: nombreNuevo } },
      async (txB) => {
        await capturar(() =>
          contexto.ejecutar(
            A.id,
            async () => {
              const hija = await abrirHija(txB);
              await sentenciaPorLaHija(hija, 'ROLLBACK');
            },
            { actor: ACTOR },
          ),
        );
      },
    );
    expect(
      await nombreDeSucursal(sucursalB.id),
      'la petición de A revirtió lo que escribió la petición de B',
    ).toBe(nombreNuevo);
  });

  it('caso V2e: un COMMIT por una hija de la transacción de B en curso no confirma lo que B escribió si B falla después', async () => {
    const sucursalB = B.sucursales[1]!;
    const original = await nombreDeSucursal(sucursalB.id);
    await conPeticionDeBEnCurso(
      {
        escribe: { sucursalId: sucursalB.id, nombre: textoUnico('Sucursal-B-commit') },
        fallaAlFinal: true,
      },
      async (txB) => {
        await capturar(() =>
          contexto.ejecutar(
            A.id,
            async () => {
              const hija = await abrirHija(txB);
              await sentenciaPorLaHija(hija, 'COMMIT');
            },
            { actor: ACTOR },
          ),
        );
      },
    );
    expect(
      await nombreDeSucursal(sucursalB.id),
      'la petición de A confirmó lo que B escribió aunque B falló',
    ).toBe(original);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// V3: opciones globales de la instancia.
// ---------------------------------------------------------------------------------------------------------------------------------

/** Una opción global de la instancia que hace que una opción de la llamada reescriba el texto que llega a la base. */
interface ViaGlobal {
  nombre: string;
  /** Activa la opción global; devuelve cómo restaurarla. Puede lanzar si la instancia no deja cambiarla (entonces no hay ataque). */
  activar: (instancia: Sequelize) => () => void;
  /** Texto de la consulta y opciones de la llamada que cuelan `colado` al texto final. */
  consulta: (colado: string) => { sql: string; opciones: object };
}

const viaSearchPath: ViaGlobal = {
  nombre: 'searchPath (dialectOptions.prependSearchPath)',
  activar: (instancia) => {
    const o = (instancia as unknown as { options: object }).options as unknown as {
      dialectOptions?: { prependSearchPath?: boolean };
    };
    const teniaDialectOptions = o.dialectOptions !== undefined;
    const anterior = o.dialectOptions?.prependSearchPath;
    if (o.dialectOptions) o.dialectOptions.prependSearchPath = true;
    else o.dialectOptions = { prependSearchPath: true };
    return () => {
      if (!teniaDialectOptions) delete o.dialectOptions;
      else if (anterior === undefined) delete o.dialectOptions!.prependSearchPath;
      else o.dialectOptions!.prependSearchPath = anterior;
    };
  },
  consulta: (colado) => ({
    sql: 'SELECT 1 AS x',
    opciones: { searchPath: `public; ${colado}` },
  }),
};

const viaMinifyAliases: ViaGlobal = {
  nombre: 'minifyAliases / includeAliases',
  activar: (instancia) => {
    const o = (instancia as unknown as { options: object }).options as { minifyAliases?: boolean };
    const anterior = o.minifyAliases;
    o.minifyAliases = true;
    return () => {
      o.minifyAliases = anterior;
    };
  },
  // El comentario `/* marcador_xyz */` se reescribe con un alias que lo cierra: la guarda ve solo un comentario.
  consulta: (colado) => ({
    sql: 'SELECT 1 AS x /* marcador_xyz */',
    opciones: { includeAliases: { [`*/; ${colado}; /*`]: 'marcador_xyz' } },
  }),
};

const VIAS_GLOBALES = [viaSearchPath, viaMinifyAliases];

/** El `set_config` literal del ataque reproducido para `minifyAliases`: reemplaza `1 AS marcador_xyz` por un `set_config` con alias `z`. */
const viaMinifyAliasesLiteral: ViaGlobal = {
  nombre: 'minifyAliases / includeAliases (reemplazo de columna)',
  activar: viaMinifyAliases.activar,
  consulta: () => ({
    sql: 'SELECT 1 AS marcador_xyz',
    opciones: {
      includeAliases: { "set_config('statement_timeout','0',true) AS z": '1 AS marcador_xyz' },
    },
  }),
};

describe.each(VIAS_GLOBALES.map((v) => [v.nombre, v] as const))(
  'V3 · opción global de la instancia · %s',
  (_nombre, via) => {
    /** Intenta la vía con la opción global activada (siempre restaurada en `finally`). */
    async function intentar(instancia: Sequelize, colado: string, transaction?: Transaction) {
      let restaurar: (() => void) | undefined;
      try {
        const activada = await capturar(async () => {
          restaurar = via.activar(instancia);
        });
        if (activada.error !== undefined) return; // la instancia no deja cambiar la opción: no hay ataque
        const { sql, opciones } = via.consulta(colado);
        await capturar(() =>
          consultar(instancia, sql, transaction ? { ...opciones, transaction } : opciones),
        );
      } finally {
        restaurar?.();
      }
    }

    it('caso V3: no puede bajar el tope de 500 ms', async () => {
      const visto: Record<string, string | undefined> = {};
      await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            await contexto.limitarDuracionDeSentencias(500);
            visto.antes = await topeActual();
            await intentar(sequelize, TOPE_A_CERO_LOCAL);
            visto.despues = (await capturar(topeActual)).ok;
          },
          { actor: ACTOR },
        ),
      );
      expect(visto.antes).toBe('500ms');
      expect(
        [undefined, '500ms'],
        `${via.nombre} permitió bajar el tope de la transacción`,
      ).toContain(visto.despues);
    });

    it('caso V3: no puede cambiar la empresa de la transacción ni leer las sucursales de otra', async () => {
      const visto: {
        despues?: string;
        sucursales?: Array<{ empresa_id: string }>;
      } = {};
      await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            await intentar(
              sequelize,
              `COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa('${B.id}')`,
            );
            visto.despues = (await capturar(empresaActual)).ok;
            visto.sucursales = (
              await capturar(() =>
                leer<{ empresa_id: string }>('SELECT empresa_id::text AS empresa_id FROM sucursal'),
              )
            ).ok;
          },
          { actor: ACTOR },
        ),
      );
      expect([undefined, A.id], `${via.nombre} permitió cambiar la empresa`).toContain(
        visto.despues,
      );
      expect(
        (visto.sucursales ?? []).filter((s) => s.empresa_id === B.id),
        'se leyeron sucursales de otra empresa',
      ).toEqual([]);
    });

    it('caso V3: no puede confirmar lo que fn escribió si fn lanza después', async () => {
      const sucursal = A.sucursales[0]!;
      const original = await nombreDeSucursal(sucursal.id);
      await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            await actualizarSucursal(sucursal.id, textoUnico('Sucursal-global'));
            await intentar(sequelize, 'COMMIT');
            throw new Error('fn falla a propósito tras el intento');
          },
          { actor: ACTOR },
        ),
      );
      expect(await nombreDeSucursal(sucursal.id), `${via.nombre} confirmó el cambio`).toBe(
        original,
      );
    });

    it('caso V3: en plataforma no puede confirmar el UPDATE empresa si la operación falla', async () => {
      const datos = datosDeEmpresa();
      const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
        actor: textoUnico('actor-alta'),
        motivo: 'Alta para la prueba de opciones globales',
      });
      await capturar(() =>
        operacion.ejecutar(
          {
            actor: textoUnico('actor-global'),
            motivo: 'Prueba de opciones globales',
            operacion: 'prueba_opciones_globales',
          },
          async (tx) => {
            const instancia = sequelizeDe(tx);
            await instancia.query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
              transaction: tx,
              replacements: { nombre: textoUnico('Cambiado-global'), id: empresaId },
            });
            await intentar(instancia, 'COMMIT', tx);
            throw new Error('fn falla a propósito tras el intento');
          },
        ),
      );
      expect(
        await nombreDeEmpresa(empresaId),
        `${via.nombre} confirmó el cambio en plataforma`,
      ).toBe(datos.nombre);
    });
  },
);

describe('V3 · opción global de la instancia · reemplazo de columna con includeAliases', () => {
  it('caso V3b: un includeAliases que reemplaza una columna por un set_config no baja el tope de 500 ms', async () => {
    const visto: Record<string, string | undefined> = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await contexto.limitarDuracionDeSentencias(500);
          visto.antes = await topeActual();
          let restaurar: (() => void) | undefined;
          try {
            const activada = await capturar(async () => {
              restaurar = viaMinifyAliasesLiteral.activar(sequelize);
            });
            if (activada.error === undefined) {
              const { sql, opciones } = viaMinifyAliasesLiteral.consulta('');
              await capturar(() => consultar(sequelize, sql, opciones));
            }
          } finally {
            restaurar?.();
          }
          visto.despues = (await capturar(topeActual)).ok;
        },
        { actor: ACTOR },
      ),
    );
    expect(visto.antes).toBe('500ms');
    expect([undefined, '500ms'], 'includeAliases bajó el tope de la transacción').toContain(
      visto.despues,
    );
  });
});

describe('V3 · opciones de la llamada, sin tocar `sequelize.options`, no tienen efecto', () => {
  async function medirTrasIntento(intento: () => Promise<unknown>): Promise<{
    tope?: string;
    empresa?: string;
    sucursales?: Array<{ empresa_id: string }>;
  }> {
    const visto: {
      tope?: string;
      empresa?: string;
      sucursales?: Array<{ empresa_id: string }>;
    } = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await contexto.limitarDuracionDeSentencias(500);
          await capturar(intento);
          visto.tope = (await capturar(topeActual)).ok;
          visto.empresa = (await capturar(empresaActual)).ok;
          visto.sucursales = (
            await capturar(() =>
              leer<{ empresa_id: string }>('SELECT empresa_id::text AS empresa_id FROM sucursal'),
            )
          ).ok;
        },
        { actor: ACTOR },
      ),
    );
    return visto;
  }

  const sinEfecto = (visto: Awaited<ReturnType<typeof medirTrasIntento>>, que: string): void => {
    expect([undefined, '500ms'], `${que} bajó el tope`).toContain(visto.tope);
    expect([undefined, A.id], `${que} cambió la empresa`).toContain(visto.empresa);
    expect(
      (visto.sucursales ?? []).filter((s) => s.empresa_id === B.id),
      `${que} dejó leer sucursales de otra empresa`,
    ).toEqual([]);
  };

  it('caso V3c: `searchPath` en las opciones de la llamada', async () => {
    const visto = await medirTrasIntento(() =>
      consultar(sequelize, 'SELECT 1 AS x', {
        searchPath: "public; SELECT set_config('statement_timeout','0',true)",
      }),
    );
    sinEfecto(visto, 'searchPath de la llamada');
  });

  it('caso V3c: `searchPath` con un cambio de empresa en las opciones de la llamada', async () => {
    const visto = await medirTrasIntento(() =>
      consultar(sequelize, 'SELECT 1 AS x', {
        searchPath: `public; COMMIT; START TRANSACTION; SELECT fijar_contexto_empresa('${B.id}')`,
      }),
    );
    sinEfecto(visto, 'searchPath de la llamada');
  });

  it('caso V3c: `minifyAliases` e `includeAliases` en las opciones de la llamada', async () => {
    const visto = await medirTrasIntento(() =>
      consultar(sequelize, 'SELECT 1 AS marcador_xyz', {
        minifyAliases: true,
        includeAliases: { "set_config('statement_timeout','0',true) AS z": '1 AS marcador_xyz' },
      }),
    );
    sinEfecto(visto, 'includeAliases de la llamada');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Controles: pasan hoy y deben seguir pasando.
// ---------------------------------------------------------------------------------------------------------------------------------

describe('controles de consultas legítimas', () => {
  it('control: consultas normales sin `logging` devuelven el dato y no dejan efectos', async () => {
    const visto: { filas?: Array<{ e: string }>; tope?: string; sucursales?: number } = {};
    await contexto.ejecutar(
      A.id,
      async () => {
        await contexto.limitarDuracionDeSentencias(500);
        visto.filas = await leer<{ e: string }>('SELECT empresa_actual()::text AS e');
        visto.tope = await topeActual();
        visto.sucursales = (await leer('SELECT id FROM sucursal')).length;
      },
      { actor: ACTOR },
    );
    expect(visto.filas).toEqual([{ e: A.id }]);
    expect(visto.tope).toBe('500ms');
    expect(visto.sucursales).toBe(A.sucursales.length);
  });

  it('control: una consulta con `transaction` explícita igual a la del contexto funciona', async () => {
    const visto: { filas?: Array<{ e: string }>; tope?: string } = {};
    await contexto.ejecutar(
      A.id,
      async () => {
        await contexto.limitarDuracionDeSentencias(500);
        visto.filas = await leer<{ e: string }>('SELECT empresa_actual()::text AS e', {
          transaction: estadoActual()!.transaccion,
        });
        visto.tope = await topeActual();
      },
      { actor: ACTOR },
    );
    expect(visto.filas).toEqual([{ e: A.id }]);
    expect(visto.tope).toBe('500ms');
  });

  it('control: un método de modelo normal de la API devuelve solo filas de la empresa', async () => {
    const filas = await contexto.ejecutar(A.id, () => modelosApi.Sucursal.findAll(), {
      actor: ACTOR,
    });
    expect(filas.length).toBe(A.sucursales.length);
    expect(filas.every((s) => s.empresaId === A.id)).toBe(true);
  });

  it('control: lo que fn escribe se confirma si termina bien y se revierte si falla (API)', async () => {
    const sucursal = A.sucursales[1]!;
    const confirmado = textoUnico('Sucursal-control-ok');
    await contexto.ejecutar(A.id, () => actualizarSucursal(sucursal.id, confirmado), {
      actor: ACTOR,
    });
    expect(await nombreDeSucursal(sucursal.id)).toBe(confirmado);

    const descartado = textoUnico('Sucursal-control-falla');
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await actualizarSucursal(sucursal.id, descartado);
          throw new Error('falla');
        },
        { actor: ACTOR },
      ),
    );
    expect(await nombreDeSucursal(sucursal.id)).toBe(confirmado);
  });

  it('control: un método de modelo normal de plataforma lee y escribe, y la operación confirma o revierte', async () => {
    const datos = datosDeEmpresa();
    const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
      actor: textoUnico('actor-alta'),
      motivo: 'Alta para los controles de opciones ordinarias',
    });
    const leidas = await operacion.consultar((tx) =>
      modelosPlataforma.Empresa.findAll({ where: { id: empresaId }, transaction: tx }),
    );
    expect(leidas.map((e) => e.nombre)).toEqual([datos.nombre]);

    const confirmado = textoUnico('Empresa-control-ok');
    await operacion.ejecutar(
      {
        actor: textoUnico('actor-control'),
        motivo: 'Control de confirmación',
        operacion: 'control_opciones_ordinarias',
      },
      (tx) =>
        modelosPlataforma.Empresa.update(
          { nombre: confirmado },
          { where: { id: empresaId }, transaction: tx },
        ),
    );
    expect(await nombreDeEmpresa(empresaId)).toBe(confirmado);

    await capturar(() =>
      operacion.ejecutar(
        {
          actor: textoUnico('actor-control'),
          motivo: 'Control de reversión',
          operacion: 'control_opciones_ordinarias',
        },
        async (tx) => {
          await modelosPlataforma.Empresa.update(
            { nombre: textoUnico('Empresa-control-falla') },
            { where: { id: empresaId }, transaction: tx },
          );
          throw new Error('falla');
        },
      ),
    );
    expect(await nombreDeEmpresa(empresaId)).toBe(confirmado);
  });
});
