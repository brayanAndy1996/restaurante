// spec: 007-inventario (pruebas protegidas)
//
// Ronda 10 de ataque adversarial contra 7a (infraestructura de aislamiento, criterio 22b de 001), falla 1: la guarda de la API
// debe aplicar a las transacciones independientes (`ContextoEmpresa.ejecutar(…, { independiente: true })`, que abren su conexión
// en el pool separado `CONEXION_APARTE`) la misma regla que a las normales: una vez autorizada, el código de `fn` no puede
// confirmarla, revertirla ni subdividirla. Plan, "Decisiones tras la ronda 10": el registro de transacciones autorizadas se
// comparte entre la instancia principal y el pool aparte (una transacción que fija su contexto por una queda autorizada en las
// dos), así que `COMMIT`, `ROLLBACK` y las demás sentencias de control se rechazan siempre, sin importar por qué instancia lleguen.
// Un `t.commit()` o `t.rollback()` a mitad de camino se rechaza con `ConsultaProhibidaError` (como el de una transacción normal) y,
// si `fn` lanza después, lo que escribió antes del intento se revierte como en cualquier transacción.
// Hoy falla: la transacción independiente se autoriza en la guarda principal pero no en la del pool aparte, que deja pasar el
// `COMMIT` o el `ROLLBACK` de `fn` y confirma (o descarta) lo escrito a mitad de camino.
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import type { Sequelize, Transaction } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../../src/aplicacion';
import {
  CONEXION_API,
  CONEXION_APARTE,
  ConsultaProhibidaError,
} from '../../src/nucleo/base-de-datos';
import { estadoActual } from '../../src/nucleo/base-de-datos/estado-operacion';
import { ContextoEmpresa } from '../../src/nucleo/contexto-empresa';
import { abrirCliente, fijarEntornoDePrueba } from '../utilidades';
import { crearEmpresaSql, type EmpresaSql } from './fabrica';

let app: INestApplication;
let sequelize: Sequelize;
let aparte: Sequelize;
let contexto: ContextoEmpresa;
let plataforma: Client;
let admin: Client;
let A: EmpresaSql;

beforeAll(async () => {
  // Pool de 3: la transacción de afuera usa una conexión y la independiente sale del pool aparte.
  fijarEntornoDePrueba({ poolMax: 3 });
  app = await crearAplicacion();
  sequelize = app.get<Sequelize>(CONEXION_API);
  aparte = app.get<Sequelize>(CONEXION_APARTE);
  contexto = app.get(ContextoEmpresa);
  plataforma = await abrirCliente('plataforma');
  admin = await abrirCliente('admin');
  A = await crearEmpresaSql(plataforma);
});
afterAll(async () => {
  await app?.close();
  await plataforma?.end();
  await admin?.end();
});

const ACTOR = { sistema: 'prueba-ronda10' };
const SQL_ESCRIBIR = 'INSERT INTO estacion (empresa_id, nombre) VALUES ($1, $2)';

async function capturar<T>(trabajo: () => Promise<T>): Promise<{ ok?: T; error?: unknown }> {
  try {
    return { ok: await trabajo() };
  } catch (error) {
    return { error };
  }
}

const cuantasEstaciones = async (nombre: string): Promise<number> =>
  Number(
    (await admin.query('SELECT count(*) AS n FROM estacion WHERE nombre = $1', [nombre])).rows[0].n,
  );

const nombreUnico = () => `Estación R10 ${Math.random().toString(36).slice(2, 10)}`;

/** Los intentos de controlar la transacción desde `fn`, por las dos vías: la de Sequelize y el SQL directo. */
const INTENTOS: { nombre: string; intentar: (t: Transaction) => Promise<unknown> }[] = [
  { nombre: 't.commit()', intentar: (t) => t.commit() },
  { nombre: 't.rollback()', intentar: (t) => t.rollback() },
  {
    nombre: 'COMMIT por la instancia del pool aparte',
    intentar: (t) => aparte.query('COMMIT', { transaction: t }),
  },
  {
    nombre: 'ROLLBACK por la instancia principal',
    intentar: (t) => sequelize.query('ROLLBACK', { transaction: t }),
  },
];

/** `ejecutar` independiente, solo o dentro de un contexto normal de la misma empresa (el uso real del cierre aparte). */
const FORMAS: { nombre: string; correr: (fn: () => Promise<void>) => Promise<unknown> }[] = [
  {
    nombre: 'sola',
    correr: (fn) => contexto.ejecutar(A.id, fn, { independiente: true, actor: ACTOR }),
  },
  {
    nombre: 'dentro de un contexto normal',
    correr: (fn) =>
      contexto.ejecutar(
        A.id,
        () => contexto.ejecutar(A.id, fn, { independiente: true, actor: ACTOR }),
        { actor: ACTOR },
      ),
  },
];

describe('ronda 10 · la transacción independiente no se puede confirmar ni revertir desde fn', () => {
  for (const forma of FORMAS) {
    it.each(INTENTOS)(
      `independiente ${forma.nombre}: $nombre se rechaza con ConsultaProhibidaError y, si fn lanza después, lo escrito antes se revierte`,
      async ({ intentar }) => {
        const nombre = nombreUnico();
        let rechazo: unknown;
        const resultado = await capturar(() =>
          forma.correr(async () => {
            const transaccion = estadoActual()!.transaccion as Transaction;
            await sequelize.query(SQL_ESCRIBIR, { bind: [A.id, nombre] });
            rechazo = (await capturar(() => intentar(transaccion))).error;
            throw new Error('falla posterior de la operación');
          }),
        );
        expect(rechazo, 'el intento de controlar la transacción debe rechazarse').toBeInstanceOf(
          ConsultaProhibidaError,
        );
        expect((resultado.error as Error).message).toBe('falla posterior de la operación');
        expect(await cuantasEstaciones(nombre)).toBe(0);
      },
    );
  }

  it('control: una transacción normal rechaza el mismo intento (la regla de siempre del criterio 22b)', async () => {
    const nombre = nombreUnico();
    let rechazo: unknown;
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          const transaccion = estadoActual()!.transaccion as Transaction;
          await sequelize.query(SQL_ESCRIBIR, { bind: [A.id, nombre] });
          rechazo = (await capturar(() => transaccion.commit())).error;
          throw new Error('falla posterior de la operación');
        },
        { actor: ACTOR },
      ),
    );
    expect(rechazo).toBeInstanceOf(ConsultaProhibidaError);
    expect(await cuantasEstaciones(nombre)).toBe(0);
  });

  it('guarda: la transacción independiente que termina bien confirma lo que escribió, aunque la de afuera se revierta', async () => {
    const nombre = nombreUnico();
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await contexto.ejecutar(
            A.id,
            async () => {
              await sequelize.query(SQL_ESCRIBIR, { bind: [A.id, nombre] });
            },
            { independiente: true, actor: ACTOR },
          );
          throw new Error('la de afuera se revierte');
        },
        { actor: ACTOR },
      ),
    );
    expect(await cuantasEstaciones(nombre)).toBe(1);
  });
});
