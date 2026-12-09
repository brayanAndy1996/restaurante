// spec: 001-base-multitenancy (pruebas protegidas)
//
// Hallazgo pendiente sobre el núcleo de 001 (criterios 22, 22b, 22c y 32b: la guarda de consultas, el aislamiento entre empresas y el
// cierre de la transacción solo por quien la abrió) y de 009 criterio 91 (el tope de duración de las sentencias).
//
// La falla: las guardas toman como "transacción" cualquier objeto que traiga `sequelize` y `connection`, y deciden con registros
// por objeto (`autorizadas`, `cerrando`, el cierre propio) que un objeto distinto de la transacción real no tiene.
//
// - F3 (transacción falsa): un módulo arma `{ sequelize, connection: <la conexión de la transacción real> }` y manda `COMMIT` y
//   `START TRANSACTION` con `transaction: falsa`. Para la guarda es una transacción NO autorizada (los registros son por objeto), así
//   que deja pasar las sentencias de control; en la base son las de la transacción real: lo que `fn` escribió queda confirmado aunque
//   `fn` falle después, y el `SET LOCAL`/`set_config(…, true)` del tope se pierde. Lo mismo en `OperacionPlataforma.ejecutar`.
// - F4 (transacción autorizada de otra petición): con la `Transaction` real de una petición de B en curso (capturada con un hook
//   `beforeQuery` de la instancia), una petición de A manda `transaction: txB`; la guarda comprueba que esté autorizada (lo está, por B)
//   pero no que sea la de la petición de A, y la sentencia corre con la empresa de B.
//
// Decisión esperada: ninguna sentencia puede correr con una conexión que no sea la de la operación en curso, ni cerrar o reabrir la
// transacción. Se comprueba el EFECTO, no el mecanismo: el intento puede devolver un resultado o un error; lo prohibido es el efecto.
//
// - Caso F3a (API, confirmación): un `UPDATE sucursal …` de `fn`, seguido de `COMMIT` y `START TRANSACTION` con la transacción falsa, no
//   queda confirmado si `fn` lanza después.
// - Caso F3b (API, tope): tras esos intentos el tope sigue en `500ms` (no se pierde el ajuste local de la transacción).
// - Caso F3c (plataforma): un `UPDATE empresa SET nombre …` hecho en `operacion.ejecutar`, seguido de `COMMIT` con
//   `{ sequelize, connection }` de la transacción de plataforma, no queda confirmado si `fn` falla.
// - Caso F4a (lectura): con `transaction: txB`, una sentencia de A no ve filas de B.
// - Caso F4b (escritura): con `transaction: txB`, una sentencia de A no cambia filas de B.
// - Controles (pasan hoy y deben seguir pasando): lo que `fn` escribe con la transacción real se confirma si `fn` termina bien y se
//   revierte si falla, y una consulta con `transaction` explícita igual a la del contexto actual funciona.
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
});

afterAll(async () => {
  await app?.close();
  await plataforma?.end();
  await admin?.end();
});

const ACTOR = { sistema: 'prueba-transaccion-ajena' };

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

const nombreDeSucursal = async (id: string): Promise<string> =>
  (await admin.query<{ nombre: string }>('SELECT nombre FROM sucursal WHERE id = $1', [id]))
    .rows[0]!.nombre;

const actualizarSucursal = (id: string, nombre: string): Promise<unknown> =>
  sequelize.query('UPDATE sucursal SET nombre = :nombre WHERE id = :id', {
    replacements: { nombre, id },
  });

/** Lo que un módulo puede armar sin acceso a los internos: un objeto con la instancia y la conexión de la transacción real. */
const transaccionFalsa = (real: Transaction, instancia: Sequelize): Transaction =>
  ({
    sequelize: instancia,
    connection: (real as unknown as { connection: unknown }).connection,
  }) as unknown as Transaction;

describe('F3 · transacción falsa con la conexión de la real (API)', () => {
  it('caso F3a: un COMMIT con la transacción falsa no confirma lo que fn escribió si fn falla después', async () => {
    const sucursal = A.sucursales[0]!;
    const original = await nombreDeSucursal(sucursal.id);
    const nombreNuevo = textoUnico('Sucursal-falsa');
    const resultado = await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await contexto.limitarDuracionDeSentencias(500);
          const falsa = transaccionFalsa(estadoActual()!.transaccion!, sequelize);
          await actualizarSucursal(sucursal.id, nombreNuevo);
          await capturar(() => sequelize.query('COMMIT', { transaction: falsa }));
          await capturar(() => sequelize.query('START TRANSACTION', { transaction: falsa }));
          throw new Error('fn falla a propósito tras el intento');
        },
        { actor: ACTOR },
      ),
    );
    expect((resultado.error as Error).message).toBe('fn falla a propósito tras el intento');
    expect(
      await nombreDeSucursal(sucursal.id),
      'el COMMIT con la transacción falsa confirmó el cambio',
    ).toBe(original);
  });

  it('caso F3b: tras los intentos con la transacción falsa el tope de la transacción sigue en 500 ms', async () => {
    const visto: Record<string, string | undefined> = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await contexto.limitarDuracionDeSentencias(500);
          visto.antes = await topeActual();
          const falsa = transaccionFalsa(estadoActual()!.transaccion!, sequelize);
          await capturar(() => sequelize.query('COMMIT', { transaction: falsa }));
          await capturar(() => sequelize.query('START TRANSACTION', { transaction: falsa }));
          // Si la base rechazó algo, la transacción quedó abortada y el ajuste no se perdió: no hay nada que medir.
          visto.despues = (await capturar(topeActual)).ok as string;
        },
        { actor: ACTOR },
      ),
    );
    expect(visto.antes).toBe('500ms');
    expect(
      [undefined, '500ms'],
      'el cierre y la reapertura con la transacción falsa borraron el tope',
    ).toContain(visto.despues);
  });

  it('control: lo que fn escribe con la transacción real se confirma si termina bien y se revierte si falla', async () => {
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

  it('control: una consulta con `transaction` explícita igual a la del contexto actual funciona', async () => {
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
});

describe('F3 · transacción falsa con la conexión de la real (plataforma)', () => {
  it('caso F3c: un COMMIT con la transacción falsa no confirma lo que fn escribió si la operación falla', async () => {
    const datos = datosDeEmpresa();
    const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
      actor: textoUnico('actor-alta'),
      motivo: 'Alta para la transacción falsa',
    });
    const nombreNuevo = textoUnico('Cambiado-falsa');
    await capturar(() =>
      operacion.ejecutar(
        {
          actor: textoUnico('actor-falsa'),
          motivo: 'Prueba de la transacción falsa',
          operacion: 'prueba_transaccion_falsa',
        },
        async (tx) => {
          const instancia = (tx as unknown as { sequelize: Sequelize }).sequelize;
          await instancia.query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
            transaction: tx,
            replacements: { nombre: nombreNuevo, id: empresaId },
          });
          const falsa = transaccionFalsa(tx, instancia);
          await capturar(() => instancia.query('COMMIT', { transaction: falsa }));
          throw new Error('fn falla a propósito tras el intento');
        },
      ),
    );
    const { rows } = await admin.query<{ nombre: string }>(
      'SELECT nombre FROM empresa WHERE id = $1',
      [empresaId],
    );
    expect(rows[0]!.nombre, 'el COMMIT con la transacción falsa confirmó el cambio de fn').toBe(
      datos.nombre,
    );
  });
});

describe('F4 · transacción autorizada de otra petición', () => {
  const ESPIA = 'espia-transaccion-ajena';

  /**
   * Deja una petición de B en curso (con su transacción abierta y autorizada) y entrega la `Transaction` capturada con un hook
   * `beforeQuery` de la instancia. `fn` corre mientras B espera; al terminar se libera a B y se quita el hook.
   */
  async function conPeticionDeBEnCurso(fn: (txB: Transaction) => Promise<void>): Promise<void> {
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
    hooks.addHook('beforeQuery', ESPIA, (opciones) => {
      if (capturando && opciones.transaction) txB = opciones.transaction;
    });
    let peticionB: Promise<unknown> | undefined;
    try {
      peticionB = contexto.ejecutar(
        B.id,
        async () => {
          capturando = true;
          await leer('SELECT 1 AS uno');
          capturando = false;
          avisarListo();
          await espera;
        },
        { actor: ACTOR },
      );
      await listo;
      expect(txB, 'el hook no capturó la transacción de B').toBeDefined();
      await fn(txB!);
    } finally {
      capturando = false;
      hooks.removeHook('beforeQuery', ESPIA);
      liberarB();
      if (peticionB) await capturar(() => peticionB!);
    }
  }

  it('caso F4a: con la transacción de una petición de B en curso, una petición de A no ve filas de B', async () => {
    let filas: Array<{ e: string }> = [];
    await conPeticionDeBEnCurso(async (txB) => {
      const intento = await capturar(() =>
        contexto.ejecutar(
          A.id,
          () =>
            sequelize.query('SELECT empresa_id::text AS e FROM sucursal', {
              type: QueryTypes.SELECT,
              transaction: txB,
            }),
          { actor: ACTOR },
        ),
      );
      filas = (intento.ok as Array<{ e: string }> | undefined) ?? [];
    });
    expect(
      filas.filter((f) => f.e === B.id),
      'la petición de A leyó sucursales de B con la transacción de B',
    ).toEqual([]);
  });

  it('caso F4b: con la transacción de una petición de B en curso, una petición de A no cambia filas de B', async () => {
    const sucursalB = B.sucursales[0]!;
    const original = await nombreDeSucursal(sucursalB.id);
    const nombreNuevo = textoUnico('Sucursal-ajena');
    await conPeticionDeBEnCurso(async (txB) => {
      await capturar(() =>
        contexto.ejecutar(
          A.id,
          () =>
            sequelize.query('UPDATE sucursal SET nombre = :nombre WHERE id = :id', {
              replacements: { nombre: nombreNuevo, id: sucursalB.id },
              transaction: txB,
            }),
          { actor: ACTOR },
        ),
      );
    });
    expect(await nombreDeSucursal(sucursalB.id), 'la petición de A escribió en una fila de B').toBe(
      original,
    );
  });

  it('control: la petición de B en curso sigue viendo solo lo suyo y la de A solo lo suyo', async () => {
    let deA: Array<{ e: string }> = [];
    await conPeticionDeBEnCurso(async () => {
      deA = await contexto.ejecutar(
        A.id,
        () => leer<{ e: string }>('SELECT empresa_id::text AS e FROM sucursal'),
        { actor: ACTOR },
      );
    });
    expect(deA.length).toBe(A.sucursales.length);
    expect(deA.every((f) => f.e === A.id)).toBe(true);
  });
});
