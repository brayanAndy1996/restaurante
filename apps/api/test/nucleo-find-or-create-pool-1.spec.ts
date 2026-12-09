// spec: 001-base-multitenancy (pruebas protegidas)
//
// Disponibilidad del pool ante una transacción independiente dentro de `ejecutar` (criterio 22g, ver también `nucleo-pendientes-22g-22h-22j.spec.ts`,
// que usa un pool de 2). Con un pool de UNA conexión, la transacción de `ejecutar` ya tiene esa conexión: si un módulo llama a `findOrCreate`
// sin la transacción del contexto (o a `sequelize.transaction()` directamente), Sequelize abre una transacción independiente que pide OTRA
// conexión al pool. Esa conexión no llega nunca (la tiene la propia operación, que está esperando), así que la operación queda bloqueada hasta el tiempo
// de espera del pool (30 s en la configuración de las pruebas, `crearSequelize`) y, mientras tanto, nadie más consigue conexión. Un error de un módulo
// no puede bloquear así la conexión de su propia operación: el rechazo debe llegar sin esperar una conexión.
//
// Decisión esperada: `ejecutar` termina (con éxito o con error) en menos de `TOPE_MS`, mucho antes que el tiempo de espera del pool; no queda
// ninguna fila creada; y el `ejecutar` siguiente consigue la conexión y funciona rápido. Se mide el efecto, el error exacto es libre.
//
// - Caso 1: `Emisor.findOrCreate` sin `transaction`, el error sale de `fn`.
// - Caso 2: lo mismo, con el error atrapado por `fn` (que sigue y termina).
// - Caso 3: `sequelize.transaction()` sin callback, llamado por el módulo dentro de `ejecutar`.
// - Caso 4: `sequelize.transaction(async () => …)` con callback.
// - Control: con el mismo pool de 1, un `ejecutar` ordinario termina rápido (la espera de los casos no es del entorno).
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { CONEXION_API } from '../src/nucleo/base-de-datos';
import { ContextoEmpresa } from '../src/nucleo/contexto-empresa';
import { MODELOS_API, type Modelos } from '../src/modulos/plataforma/modelos';
import { crearEmpresaSql, rucAleatorio, textoUnico, type EmpresaSql } from './aislamiento/fabrica';
import { abrirCliente, fijarEntornoDePrueba } from './utilidades';

const ACTOR = { sistema: 'prueba-find-or-create-pool-1' };
/** Tope de cada operación: menos de 2 s, muy por debajo de los 30 s de espera del pool de la configuración de pruebas. */
const TOPE_MS = 1900;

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

/** El tope se agotó: la operación sigue bloqueada. */
class TopeAgotado extends Error {}

/** Espera `trabajo` hasta `TOPE_MS`; si no termina, falla con `mensaje`. */
async function conTope<T>(trabajo: Promise<T>, mensaje: string): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined;
  const tope = new Promise<never>((_resolver, rechazar) => {
    temporizador = setTimeout(() => rechazar(new TopeAgotado(mensaje)), TOPE_MS);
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
let modelosApi: Modelos;
let plataforma: Client;
let admin: Client;
let A: EmpresaSql;

beforeAll(async () => {
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 1 });
  app = await crearAplicacion({ logger: false });
  contexto = app.get(ContextoEmpresa);
  sequelize = app.get<Sequelize>(CONEXION_API);
  modelosApi = app.get<Modelos>(MODELOS_API, { strict: false });
  plataforma = await abrirCliente('plataforma');
  admin = await abrirCliente('admin');
  A = await crearEmpresaSql(plataforma);
});

afterAll(async () => {
  await app?.close();
  await plataforma?.end();
  await admin?.end();
});

const ejecutarConTope = async <T>(fn: () => Promise<T>, que: string): Promise<Resultado<T>> => {
  const r = await capturar(() =>
    conTope(
      contexto.ejecutar(A.id, fn, { actor: ACTOR }),
      `${que} bloqueó la operación: espera una conexión que su propia operación tiene ocupada (pool de 1)`,
    ),
  );
  // Un tope agotado no es un resultado válido: es el bloqueo que la prueba vigila.
  if (r.error instanceof TopeAgotado) throw r.error;
  return r;
};

/** El `ejecutar` siguiente debe conseguir la (única) conexión enseguida. */
async function siguienteFunciona(): Promise<void> {
  const filas = await conTope(
    contexto.ejecutar(
      A.id,
      () => sequelize.query<{ x: number }>('SELECT 1 AS x', { type: QueryTypes.SELECT }),
      { actor: ACTOR },
    ),
    'el ejecutar siguiente no obtuvo la conexión del pool: la anterior sigue retenida',
  );
  expect(filas).toEqual([{ x: 1 }]);
}

describe('22g · pool de 1 conexión: una transacción independiente dentro de ejecutar no bloquea la operación', () => {
  const emisorNuevo = (ruc: string) => ({
    where: { empresaId: A.id, ruc },
    defaults: {
      empresaId: A.id,
      ruc,
      razonSocial: textoUnico('Razon pool 1'),
      regimen: 'GENERAL' as const,
    },
  });

  const sinFila = async (ruc: string): Promise<void> => {
    const filas = await admin.query('SELECT 1 FROM emisor WHERE ruc = $1', [ruc]);
    expect(filas.rowCount, 'findOrCreate dejó un emisor creado').toBe(0);
  };

  it('control: con el pool de 1, un ejecutar ordinario termina rápido y el siguiente también', async () => {
    const r = await ejecutarConTope(
      () => sequelize.query('SELECT 1', { type: QueryTypes.SELECT }),
      'un SELECT',
    );
    expect(r.resolvio).toBe(true);
    await siguienteFunciona();
  });

  it('Emisor.findOrCreate sin transaction, con el error saliendo de fn: ejecutar termina rápido, no queda fila y el siguiente funciona', async () => {
    const ruc = rucAleatorio();
    const r = await ejecutarConTope(
      () => modelosApi.Emisor.findOrCreate(emisorNuevo(ruc)),
      'Emisor.findOrCreate sin transaction',
    );
    expect(r.resolvio, 'findOrCreate funcionó dentro de ejecutar').toBe(false);
    await sinFila(ruc);
    await siguienteFunciona();
  });

  it('Emisor.findOrCreate sin transaction, con el error atrapado por fn: ejecutar termina rápido, no queda fila y el siguiente funciona', async () => {
    const ruc = rucAleatorio();
    const r = await ejecutarConTope(async () => {
      try {
        await modelosApi.Emisor.findOrCreate(emisorNuevo(ruc));
      } catch {
        // Error común: se traga el fallo y se sigue.
      }
    }, 'Emisor.findOrCreate sin transaction (error atrapado)');
    // Con o sin éxito: lo que importa es que terminó y no dejó nada.
    expect(r.resolvio || r.error !== undefined).toBe(true);
    await sinFila(ruc);
    await siguienteFunciona();
  });

  it('sequelize.transaction() sin callback, llamado dentro de ejecutar: no bloquea y el siguiente ejecutar funciona', async () => {
    const r = await ejecutarConTope(async () => {
      let hija: Transaction | undefined;
      try {
        hija = await sequelize.transaction();
      } finally {
        // Si la creación hubiera funcionado, se intenta soltar su conexión (la guarda puede rechazar el cierre).
        await hija?.rollback().catch(() => undefined);
      }
    }, 'sequelize.transaction() sin callback');
    expect(r.resolvio || r.error !== undefined).toBe(true);
    await siguienteFunciona();
  });

  it('sequelize.transaction(callback), llamado dentro de ejecutar: no bloquea y el siguiente ejecutar funciona', async () => {
    const r = await ejecutarConTope(
      () =>
        sequelize.transaction(async () => {
          // Nada: si la transacción independiente se creara, aquí ya habría una conexión de más.
        }),
      'sequelize.transaction(callback)',
    );
    expect(r.resolvio || r.error !== undefined).toBe(true);
    await siguienteFunciona();
  });
});
