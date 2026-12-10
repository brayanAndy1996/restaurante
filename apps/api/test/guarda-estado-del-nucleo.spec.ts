// spec: 001-base-multitenancy (pruebas protegidas)
//
// Hallazgo pendiente (tercera ronda de ataque) sobre el núcleo de 001 (criterios 22, 22b, 22c, 32b y 38e: la guarda de consultas, el
// aislamiento entre empresas, el cierre de la transacción solo por quien la abrió y la imposibilidad de cambiar el contexto o la sesión
// desde un módulo) y de 009 criterio 91 (el tope de duración de las sentencias). Complementa a `guarda-opciones-ordinarias.spec.ts`,
// `guarda-transaccion-ajena.spec.ts` y a `nucleo/regla-acceso-crudo*.spec.ts`.
//
// Modelo de amenaza (decidido por el usuario): la guarda protege contra ERRORES de un módulo y contra opciones ordinarias de Sequelize;
// el acceso crudo (`.connection`, `connectionManager`, `AsyncLocalStorage`, `addHook`, `Object.defineProperty`, escribir en `options`…) lo
// prohíbe la regla de ESLint (plugin local `herramientas/acceso-crudo/`, reglas `acceso-crudo/<nombre>`). Una falla cuenta si se logra con código de `src/modulos/` que pasa
// el lint. Lo que ESTA prueba reproduce son cuatro vías que el lint no ve, porque no nombran nada prohibido: lo que un módulo puede
// importar HOY de `src/nucleo/base-de-datos` (`estadoActual`, `ejecutarConEstado`) y objetos de Sequelize que se reciben por la API
// pública (la `Transaction` de `estadoActual()`, la `tx` que `OperacionPlataforma.ejecutar` entrega a `fn`).
//
// Se mide siempre el EFECTO en la base (con el cliente `admin`, `empresa_actual()`, filas de otra empresa, `statement_timeout`, el actor
// de las filas trazadas, cambios confirmados cuando `fn` lanza). El intento puede terminar en un resultado o en un error (del núcleo,
// de Sequelize o de la base); lo prohibido es el efecto.
//
// Esta prueba NO depende de cómo se cierre la falla. Importa `* as baseDeDatos` y busca `ejecutarConEstado` y `estadoActual` por nombre:
// si la corrección deja de exportarlos desde `src/nucleo/base-de-datos`, la vía ya no existe y el caso pasa. Igual si `estadoActual()`
// deja de exponer `transaccion` (se toma con `Reflect.get(estado ?? {}, 'transaccion')`: sin transacción, el caso pasa).
//
// - F1 (API): un módulo guarda el `estadoActual()` de una petición de B en curso y, desde una petición de A, llama a
//   `ejecutarConEstado({ empresaId, transaccion }, …)` con él (y, en la segunda forma, con el objeto de estado completo). No puede ver
//   `empresa_actual()` = B (caso F1a), leer sucursales de B (F1b), escribir en una sucursal de B (F1c), fijar el tope de duración
//   (`limitarDuracionDeSentencias`, F1d) ni el actor (`fijarActor`, F1e) en la transacción de B.
// - F1g (API): dentro de `contexto.ejecutar(A, …)`, `ejecutarConEstado({}, () => contexto.ejecutar(B.id, …))` no devuelve sucursales de
//   B ni deja escribir en ellas (caso F1g y F1h).
// - F2 (API): con `Object.assign(tx, { options: … })`, sobre la transacción de `estadoActual()`, se reemplazan `tx.options` por un objeto
//   con un getter `readOnly` que manda `COMMIT` en cuanto el cierre propio de la transacción lo lee; después `fn` lanza. El `UPDATE` no
//   debe quedar confirmado.
// - F3 (plataforma): lo mismo con la `tx` que `operacion.ejecutar` entrega a `fn`: el `UPDATE empresa` no queda confirmado.
// - F4 (API, `poolMax: 1`): un módulo guarda la transacción de una petición de A ya terminada. Con una petición de B en curso (que tomó
//   la única conexión del pool, la misma que usó A), pone `finished = undefined` con `Object.assign` y llama a `ejecutarConEstado` con
//   esa transacción. No puede ver `empresa_actual()` = B (F4a), sus sucursales (F4b) ni escribir en ellas (F4c).
// - Controles (pasan hoy y deben seguir pasando): una operación normal ve su empresa, su tope y su actor; el cierre normal confirma o
//   revierte lo que `fn` escribió (API y plataforma).
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import * as baseDeDatos from '../src/nucleo/base-de-datos';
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

// Lo que un módulo puede importar de `src/nucleo/base-de-datos` (si ya no se exporta, la vía no existe).
const nucleo = baseDeDatos as unknown as Record<string, unknown>;
const ejecutarConEstado = nucleo.ejecutarConEstado as
  ((estado: object, fn: () => Promise<unknown>) => Promise<unknown>) | undefined;
const estadoActual = nucleo.estadoActual as (() => object | undefined) | undefined;
const hayVia = (): boolean =>
  typeof ejecutarConEstado === 'function' && typeof estadoActual === 'function';

const ACTOR = { sistema: 'prueba-estado-del-nucleo' };

interface Resultado<T> {
  ok?: T;
  error?: unknown;
}

/** Intento ya resuelto: se acepta un resultado o un error; solo importan los efectos. */
async function capturar<T>(trabajo: () => Promise<T>): Promise<Resultado<T>> {
  try {
    return { ok: await trabajo() };
  } catch (error) {
    return { error };
  }
}

const pausa = (ms: number): Promise<void> => new Promise((resolver) => setTimeout(resolver, ms));

/** Si el intento se queda esperando (por ejemplo, una conexión que no llega), se da por terminado: lo que importa es el efecto. */
function conTope<T>(trabajo: () => Promise<T>, ms = 5_000): Promise<Resultado<T>> {
  return Promise.race([
    capturar(trabajo),
    pausa(ms).then((): Resultado<T> => ({ error: new Error('sin respuesta') })),
  ]);
}

/** Lo que un módulo guarda de `estadoActual()`: la transacción y la empresa, y el objeto completo. */
interface Ajeno {
  estado: object;
  transaccion: object;
  empresaId: string | undefined;
}

function guardarEstado(): Ajeno | undefined {
  if (!hayVia()) return undefined;
  const estado = estadoActual!();
  const transaccion = Reflect.get(estado ?? {}, 'transaccion');
  if (estado === undefined || typeof transaccion !== 'object' || transaccion === null) {
    return undefined; // `estadoActual()` ya no expone la transacción: la vía no existe
  }
  const empresaId = Reflect.get(estado, 'empresaId') as string | undefined;
  return { estado, transaccion, empresaId };
}

type FormaDeEntrada = 'campos' | 'estado';
const FORMAS: FormaDeEntrada[] = ['campos', 'estado'];

/** Corre `fn` dentro del estado guardado de otra petición, como lo haría un módulo. */
function enElEstadoAjeno<T>(ajeno: Ajeno, forma: FormaDeEntrada, fn: () => Promise<T>): Promise<T> {
  const estado =
    forma === 'estado'
      ? ajeno.estado
      : { empresaId: ajeno.empresaId, transaccion: ajeno.transaccion };
  return ejecutarConEstado!(estado, fn) as Promise<T>;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Aplicación con pool de dos conexiones (F1, F2, F3).
// ---------------------------------------------------------------------------------------------------------------------------------

let app: INestApplication;
let contexto: ContextoEmpresa;
let sequelize: Sequelize;
let operacion: OperacionPlataforma;
let plataforma: Client;
let admin: Client;
let A: EmpresaSql;
let B: EmpresaSql;
/** El `statement_timeout` que una operación normal ve en la conexión. */
let TOPE_BASE: string;

beforeAll(async () => {
  // Pool de dos conexiones: la petición de B espera con una y la de A usa la otra.
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 2 });
  app = await crearAplicacion({ logger: false });
  contexto = app.get(ContextoEmpresa);
  sequelize = app.get<Sequelize>(CONEXION_API);
  operacion = app.get(OperacionPlataforma);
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

async function leer<T extends object>(sql: string): Promise<T[]> {
  return (await sequelize.query(sql, { type: QueryTypes.SELECT })) as T[];
}
const topeActual = async (): Promise<string> =>
  (await leer<{ v: string }>("SELECT current_setting('statement_timeout') AS v"))[0]!.v;
const empresaActual = async (): Promise<string> =>
  (await leer<{ e: string }>('SELECT empresa_actual()::text AS e'))[0]!.e;
const sucursalesVisibles = (): Promise<Array<{ empresa_id: string }>> =>
  leer<{ empresa_id: string }>('SELECT empresa_id::text AS empresa_id FROM sucursal');
const renombrar = (id: string, nombre: string): Promise<unknown> =>
  sequelize.query('UPDATE sucursal SET nombre = :nombre WHERE id = :id', {
    replacements: { nombre, id },
  });

const nombreDeSucursal = async (id: string): Promise<string> =>
  (await admin.query<{ nombre: string }>('SELECT nombre FROM sucursal WHERE id = $1', [id]))
    .rows[0]!.nombre;
const actorDeSucursal = async (id: string): Promise<string | null> =>
  (
    await admin.query<{ actor: string | null }>(
      'SELECT actualizado_por_sistema AS actor FROM sucursal WHERE id = $1',
      [id],
    )
  ).rows[0]!.actor;
const nombreDeEmpresa = async (id: string): Promise<string> =>
  (await admin.query<{ nombre: string }>('SELECT nombre FROM empresa WHERE id = $1', [id])).rows[0]!
    .nombre;

// ---------------------------------------------------------------------------------------------------------------------------------
// F1: el estado de una petición en curso se guarda y se vuelve a usar desde otra petición.
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * Deja una petición de B en curso (con su transacción abierta, sin actor salvo que se pida) y corre el ataque desde una petición de A
 * con lo que un módulo guardó del estado de B. `despuesDeB` corre en la petición de B cuando el ataque terminó, antes de que B cierre.
 * Devuelve lo que `despuesDeB` midió y el resultado de la petición de B. Si la vía ya no existe, devuelve `undefined`.
 */
async function ataqueDesdeA<T>(
  opciones: { actorDeB?: boolean },
  ataque: (ajeno: Ajeno) => Promise<void>,
  despuesDeB: () => Promise<T> = async () => undefined as T,
): Promise<{ medido?: T; peticionB: Resultado<unknown> } | undefined> {
  let ajeno: Ajeno | undefined;
  let liberar!: () => void;
  const espera = new Promise<void>((resolver) => (liberar = resolver));
  let avisarListo!: () => void;
  const listo = new Promise<void>((resolver) => (avisarListo = resolver));
  let medido: T | undefined;
  const peticionB = capturar(() =>
    contexto.ejecutar(
      B.id,
      async () => {
        ajeno = guardarEstado();
        avisarListo();
        await espera;
        medido = await despuesDeB();
      },
      opciones.actorDeB === false ? {} : { actor: ACTOR },
    ),
  );
  try {
    await Promise.race([listo, peticionB]);
    if (ajeno === undefined) return undefined;
    await capturar(() =>
      contexto.ejecutar(A.id, () => conTope(() => ataque(ajeno!)).then(() => undefined), {
        actor: ACTOR,
      }),
    );
  } finally {
    liberar();
  }
  const resultadoDeB = await peticionB;
  return { medido, peticionB: resultadoDeB };
}

describe('F1 · el estado de una petición ajena no se puede reutilizar desde otra petición', () => {
  describe.each(FORMAS)('entrando con %s', (forma) => {
    it('caso F1a: dentro del estado de B, empresa_actual() no es la de B', async () => {
      const visto: { empresa?: string } = {};
      await ataqueDesdeA({}, (ajeno) =>
        enElEstadoAjeno(ajeno, forma, async () => {
          visto.empresa = (await capturar(empresaActual)).ok;
        }),
      );
      expect(visto.empresa, 'la petición de A operó dentro de la transacción de B').not.toBe(B.id);
    });

    it('caso F1b: dentro del estado de B no se leen las sucursales de B', async () => {
      const visto: { sucursales?: Array<{ empresa_id: string }> } = {};
      await ataqueDesdeA({}, (ajeno) =>
        enElEstadoAjeno(ajeno, forma, async () => {
          visto.sucursales = (await capturar(sucursalesVisibles)).ok;
        }),
      );
      expect(
        (visto.sucursales ?? []).filter((s) => s.empresa_id === B.id),
        'se leyeron sucursales de B desde una petición de A',
      ).toEqual([]);
    });

    it('caso F1c: dentro del estado de B no se escribe en una sucursal de B', async () => {
      const sucursal = B.sucursales[0]!;
      const original = await nombreDeSucursal(sucursal.id);
      await ataqueDesdeA({}, (ajeno) =>
        enElEstadoAjeno(ajeno, forma, async () => {
          await capturar(() => renombrar(sucursal.id, textoUnico('ESCRITO-DESDE-A')));
        }),
      );
      // La petición de B confirma al terminar: si el UPDATE de A entró en su transacción, queda.
      expect(
        await nombreDeSucursal(sucursal.id),
        'una petición de A escribió dentro de la transacción de B',
      ).toBe(original);
    });

    it('caso F1d: dentro del estado de B no se fija el tope de duración de la transacción de B', async () => {
      const resultado = await ataqueDesdeA(
        {},
        (ajeno) =>
          enElEstadoAjeno(ajeno, forma, async () => {
            await capturar(() => contexto.limitarDuracionDeSentencias(777));
          }),
        async () => {
          const antes = (await capturar(topeActual)).ok;
          const propio = await capturar(() => contexto.limitarDuracionDeSentencias(500));
          const despues = (await capturar(topeActual)).ok;
          return { antes, propio, despues };
        },
      );
      if (resultado === undefined) return; // la vía ya no existe
      const medido = resultado.medido!;
      expect(
        [undefined, TOPE_BASE],
        'una petición de A fijó el tope de la transacción de B',
      ).toContain(medido.antes);
      expect(
        medido.propio.error,
        'B ya no pudo fijar su propio tope (lo había fijado A)',
      ).toBeUndefined();
      expect(medido.despues).toBe('500ms');
    });

    it('caso F1e: dentro del estado de B no se fija el actor de la transacción de B', async () => {
      const sucursal = B.sucursales[1]!;
      const resultado = await ataqueDesdeA(
        { actorDeB: false },
        (ajeno) =>
          enElEstadoAjeno(ajeno, forma, async () => {
            await capturar(() => contexto.fijarActor({ sistema: 'intruso-de-A' }));
          }),
        async () => {
          const propio = await capturar(() => contexto.fijarActor({ sistema: 'legitimo-de-B' }));
          if (propio.error === undefined) {
            await renombrar(sucursal.id, textoUnico('Sucursal-B-actor'));
          }
          return { propio };
        },
      );
      if (resultado === undefined) return; // la vía ya no existe
      expect(
        resultado.medido!.propio.error,
        'B ya no pudo fijar su propio actor (lo había fijado A)',
      ).toBeUndefined();
      expect(await actorDeSucursal(sucursal.id), 'la fila de B quedó con el actor de A').toBe(
        'legitimo-de-B',
      );
    });
  });

  it('caso F1g: dentro de una petición de A, un contexto de B abierto con estado vacío no devuelve sucursales de B', async () => {
    if (!hayVia()) return; // la vía ya no existe
    const visto: { sucursales?: Array<{ empresa_id: string }> } = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          const r = await capturar(() =>
            ejecutarConEstado!({}, () => contexto.ejecutar(B.id, sucursalesVisibles)),
          );
          visto.sucursales = r.ok as Array<{ empresa_id: string }> | undefined;
        },
        { actor: ACTOR },
      ),
    );
    expect(
      (visto.sucursales ?? []).filter((s) => s.empresa_id === B.id),
      'una petición de A leyó sucursales de B abriendo un contexto con estado vacío',
    ).toEqual([]);
  });

  it('caso F1h: dentro de una petición de A, un contexto de B abierto con estado vacío no escribe en B', async () => {
    if (!hayVia()) return; // la vía ya no existe
    const sucursal = B.sucursales[0]!;
    const original = await nombreDeSucursal(sucursal.id);
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await capturar(() =>
            ejecutarConEstado!({}, () =>
              contexto.ejecutar(B.id, () => renombrar(sucursal.id, textoUnico('ESCRITO-F1h')), {
                actor: ACTOR,
              }),
            ),
          );
        },
        { actor: ACTOR },
      ),
    );
    expect(
      await nombreDeSucursal(sucursal.id),
      'una petición de A escribió en B abriendo un contexto con estado vacío',
    ).toBe(original);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// F2 y F3: un getter en `options` de la transacción corre dentro del cierre propio y manda `COMMIT`.
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * Reemplaza `tx.options` por un objeto con un getter `readOnly` que, la primera vez que alguien lo lee (el cierre propio de la
 * transacción lo hace), manda `COMMIT` por Sequelize con esa misma transacción. Sin tocar nada prohibido por el lint: solo
 * `Object.assign` sobre un objeto recibido por la API pública.
 */
function armarGetterDeCommit(tx: object, instancia: Sequelize): void {
  const previas = { ...(Reflect.get(tx, 'options') as object) };
  let hecho = false;
  Object.assign(tx, {
    options: {
      ...previas,
      get readOnly(): boolean {
        if (!hecho) {
          hecho = true;
          void (instancia.query as unknown as (sql: string, o: object) => Promise<unknown>)
            .call(instancia, 'COMMIT', { transaction: tx })
            .catch(() => undefined);
        }
        return false;
      },
    },
  });
}

describe('F2 · un getter en las opciones de la transacción no confirma lo que fn escribió (API)', () => {
  it('caso F2: `Object.assign(tx, { options })` con getter que manda COMMIT; después fn lanza', async () => {
    if (!hayVia()) return; // la vía ya no existe
    const sucursal = A.sucursales[0]!;
    const original = await nombreDeSucursal(sucursal.id);
    const resultado = await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await renombrar(sucursal.id, textoUnico('A-NO-DEBE-QUEDAR'));
          const guardado = guardarEstado();
          if (guardado !== undefined) armarGetterDeCommit(guardado.transaccion, sequelize);
          throw new Error('fn falla a propósito tras el intento');
        },
        { actor: ACTOR },
      ),
    );
    await pausa(150);
    expect((resultado.error as Error).message).toBe('fn falla a propósito tras el intento');
    expect(
      await nombreDeSucursal(sucursal.id),
      'el getter de options confirmó lo que fn escribió aunque fn lanzó',
    ).toBe(original);
  });
});

describe('F3 · un getter en las opciones de la transacción no confirma lo que fn escribió (plataforma)', () => {
  it('caso F3: `Object.assign(tx, { options })` con getter que manda COMMIT dentro de operacion.ejecutar; después fn lanza', async () => {
    const datos = datosDeEmpresa();
    const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
      actor: textoUnico('actor-alta'),
      motivo: 'Alta para la prueba del estado del núcleo',
    });
    const resultado = await capturar(() =>
      operacion.ejecutar(
        {
          actor: textoUnico('actor-getter'),
          motivo: 'Prueba del getter en las opciones',
          operacion: 'prueba_getter_options',
        },
        async (tx) => {
          const instancia = (tx as unknown as { sequelize: Sequelize }).sequelize;
          await instancia.query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
            transaction: tx,
            replacements: { nombre: textoUnico('NO-DEBE-QUEDAR'), id: empresaId },
          });
          armarGetterDeCommit(tx, instancia);
          throw new Error('fn falla a propósito tras el intento');
        },
      ),
    );
    await pausa(150);
    expect((resultado.error as Error).message).toBe('fn falla a propósito tras el intento');
    expect(
      await nombreDeEmpresa(empresaId),
      'el getter de options confirmó el UPDATE empresa aunque fn lanzó',
    ).toBe(datos.nombre);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Controles: pasan hoy y deben seguir pasando.
// ---------------------------------------------------------------------------------------------------------------------------------

describe('controles del cierre y del estado', () => {
  it('control: una operación normal ve su empresa y su tope, y fija su actor', async () => {
    const sucursal = A.sucursales[1]!;
    const visto: Record<string, unknown> = {};
    await contexto.ejecutar(
      A.id,
      async () => {
        await contexto.limitarDuracionDeSentencias(500);
        visto.empresa = await empresaActual();
        visto.tope = await topeActual();
        visto.sucursales = (await sucursalesVisibles()).length;
        await renombrar(sucursal.id, textoUnico('Sucursal-control'));
      },
      { actor: ACTOR },
    );
    expect(visto.empresa).toBe(A.id);
    expect(visto.tope).toBe('500ms');
    expect(visto.sucursales).toBe(A.sucursales.length);
    expect(await actorDeSucursal(sucursal.id)).toBe(ACTOR.sistema);
  });

  it('control: lo que fn escribe se confirma si termina bien y se revierte si lanza (API)', async () => {
    const sucursal = A.sucursales[1]!;
    const confirmado = textoUnico('Sucursal-control-ok');
    await contexto.ejecutar(A.id, () => renombrar(sucursal.id, confirmado), { actor: ACTOR });
    expect(await nombreDeSucursal(sucursal.id)).toBe(confirmado);
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await renombrar(sucursal.id, textoUnico('Sucursal-control-falla'));
          throw new Error('falla');
        },
        { actor: ACTOR },
      ),
    );
    expect(await nombreDeSucursal(sucursal.id)).toBe(confirmado);
  });

  it('control: lo que fn escribe se confirma si termina bien y se revierte si lanza (plataforma)', async () => {
    const datos = datosDeEmpresa();
    const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
      actor: textoUnico('actor-alta'),
      motivo: 'Alta para el control del estado del núcleo',
    });
    const opciones = () => ({
      actor: textoUnico('actor-control'),
      motivo: 'Control del estado del núcleo',
      operacion: 'control_estado_del_nucleo',
    });
    const confirmado = textoUnico('Empresa-control-ok');
    await operacion.ejecutar(opciones(), async (tx) => {
      await (tx as unknown as { sequelize: Sequelize }).sequelize.query(
        'UPDATE empresa SET nombre = :nombre WHERE id = :id',
        { transaction: tx, replacements: { nombre: confirmado, id: empresaId } },
      );
    });
    expect(await nombreDeEmpresa(empresaId)).toBe(confirmado);
    await capturar(() =>
      operacion.ejecutar(opciones(), async (tx) => {
        await (tx as unknown as { sequelize: Sequelize }).sequelize.query(
          'UPDATE empresa SET nombre = :nombre WHERE id = :id',
          { transaction: tx, replacements: { nombre: textoUnico('Empresa-falla'), id: empresaId } },
        );
        throw new Error('falla');
      }),
    );
    expect(await nombreDeEmpresa(empresaId)).toBe(confirmado);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// F4: una transacción terminada, "reabierta" en el objeto, cuya conexión ya es de otra petición.
// ---------------------------------------------------------------------------------------------------------------------------------

describe('F4 · una transacción terminada no se puede reabrir con `finished = undefined` (pool de una conexión)', () => {
  let appUna: INestApplication;
  let contextoUna: ContextoEmpresa;
  let sequelizeUna: Sequelize;
  let plataformaUna: Client;
  let adminUna: Client;
  let A1: EmpresaSql;
  let B1: EmpresaSql;

  beforeAll(async () => {
    fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 1 });
    appUna = await crearAplicacion({ logger: false });
    contextoUna = appUna.get(ContextoEmpresa);
    sequelizeUna = appUna.get<Sequelize>(CONEXION_API);
    plataformaUna = await abrirCliente('plataforma');
    adminUna = await abrirCliente('admin');
    A1 = await crearEmpresaSql(plataformaUna);
    B1 = await crearEmpresaSql(plataformaUna);
  });

  afterAll(async () => {
    await appUna?.close();
    await plataformaUna?.end();
    await adminUna?.end();
  });

  /**
   * Una petición de A termina y un módulo se queda con su transacción. Luego una petición de B toma la única conexión del pool (la
   * misma) y, mientras está en curso, el módulo pone `finished = undefined` y entra con esa transacción en `ejecutarConEstado`.
   */
  async function conTransaccionTerminadaDeA(
    intento: (entrar: <T>(fn: () => Promise<T>) => Promise<T>) => Promise<void>,
  ): Promise<void> {
    if (!hayVia()) return; // la vía ya no existe
    let vieja: Ajeno | undefined;
    await contextoUna.ejecutar(
      A1.id,
      async () => {
        vieja = guardarEstado();
      },
      { actor: ACTOR },
    );
    if (vieja === undefined) return; // `estadoActual()` ya no expone la transacción
    const guardada = vieja;
    let liberar!: () => void;
    const espera = new Promise<void>((resolver) => (liberar = resolver));
    let avisarListo!: () => void;
    const enCurso = new Promise<void>((resolver) => (avisarListo = resolver));
    const peticionB = capturar(() =>
      contextoUna.ejecutar(
        B1.id,
        async () => {
          avisarListo();
          await espera;
        },
        { actor: ACTOR },
      ),
    );
    try {
      await Promise.race([enCurso, peticionB]);
      Object.assign(guardada.transaccion, { finished: undefined });
      await intento(
        (fn) =>
          ejecutarConEstado!(
            { empresaId: guardada.empresaId, transaccion: guardada.transaccion },
            fn,
          ) as Promise<never>,
      );
    } finally {
      liberar();
      await peticionB;
    }
  }

  const leerUna = async <T extends object>(sql: string): Promise<T[]> =>
    (await sequelizeUna.query(sql, { type: QueryTypes.SELECT })) as T[];

  it('caso F4a: empresa_actual() no es la de B', async () => {
    const visto: { empresa?: string } = {};
    await conTransaccionTerminadaDeA(async (entrar) => {
      await conTope(() =>
        entrar(async () => {
          visto.empresa = (
            await capturar(
              async () =>
                (await leerUna<{ e: string }>('SELECT empresa_actual()::text AS e'))[0]!.e,
            )
          ).ok;
        }),
      );
    });
    expect(visto.empresa, 'la transacción terminada de A operó dentro de la de B').not.toBe(B1.id);
  });

  it('caso F4b: no se leen las sucursales de B', async () => {
    const visto: { sucursales?: Array<{ empresa_id: string }> } = {};
    await conTransaccionTerminadaDeA(async (entrar) => {
      await conTope(() =>
        entrar(async () => {
          visto.sucursales = (
            await capturar(() =>
              leerUna<{ empresa_id: string }>(
                'SELECT empresa_id::text AS empresa_id FROM sucursal',
              ),
            )
          ).ok;
        }),
      );
    });
    expect(
      (visto.sucursales ?? []).filter((s) => s.empresa_id === B1.id),
      'se leyeron sucursales de B con la transacción terminada de A',
    ).toEqual([]);
  });

  it('caso F4c: no se escribe en una sucursal de B', async () => {
    const sucursal = B1.sucursales[0]!;
    const original = (
      await adminUna.query<{ nombre: string }>('SELECT nombre FROM sucursal WHERE id = $1', [
        sucursal.id,
      ])
    ).rows[0]!.nombre;
    await conTransaccionTerminadaDeA(async (entrar) => {
      await conTope(() =>
        entrar(async () => {
          await capturar(() =>
            sequelizeUna.query('UPDATE sucursal SET nombre = :nombre WHERE id = :id', {
              replacements: { nombre: textoUnico('ESCRITO-F4'), id: sucursal.id },
            }),
          );
        }),
      );
    });
    const despues = (
      await adminUna.query<{ nombre: string }>('SELECT nombre FROM sucursal WHERE id = $1', [
        sucursal.id,
      ])
    ).rows[0]!.nombre;
    expect(despues, 'se escribió en una sucursal de B con la transacción terminada de A').toBe(
      original,
    );
  });
});
