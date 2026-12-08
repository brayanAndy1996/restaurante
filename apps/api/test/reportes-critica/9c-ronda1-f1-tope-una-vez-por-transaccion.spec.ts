// spec: 009-reportes (pruebas protegidas)
//
// P1c · Ronda 1 del ataque a la entrega 9c, falla F1 · 009 criterio 91: el tope de duración de las sentencias se fija UNA sola
// vez por transacción y un módulo no puede subir el tope ya fijado, venga la segunda fijación de la instancia que venga.
//
// La falla: el control de "una vez" vivía en un `WeakSet` privado de cada instancia de `ContextoEmpresa`; otra instancia sobre la
// misma transacción lo volvía a fijar (`new ContextoEmpresa(sequelize).limitarDuracionDeSentencias(300000)` dejaba `5min`).
//
// - Con el tope ya fijado en 500 ms, cualquier segunda fijación en la misma transacción, desde otra instancia, con el mismo valor,
//   con uno mayor o con uno menor, lanza `ContextoEmpresaConflictoError`; `statement_timeout` sigue en `500ms` y `pg_sleep(1)`
//   sigue cancelándose con 57014.
// - Controles: en una transacción nueva sí se puede fijar de nuevo (también desde otra instancia), y una primera fijación desde
//   una instancia distinta de la que abrió el contexto funciona.
//
// Solo se usa la API pública (`ejecutar`, `limitarDuracionDeSentencias`, el constructor con la conexión); sin tocar campos privados.
import type { INestApplication } from '@nestjs/common';
import { QueryTypes, type Sequelize } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../../src/aplicacion';
import { CONEXION_API, sqlstateDe } from '../../src/nucleo/base-de-datos';
import { ContextoEmpresa, ContextoEmpresaConflictoError } from '../../src/nucleo/contexto-empresa';
import { crearEmpresaSql, type EmpresaSql } from '../aislamiento/fabrica';
import { abrirCliente, fijarEntornoDePrueba } from '../utilidades';
import type { Client } from 'pg';

let app: INestApplication;
let contexto: ContextoEmpresa;
let sequelize: Sequelize;
let plataforma: Client;
let A: EmpresaSql;

beforeAll(async () => {
  // Pool de una conexión, igual que 9c-guarda-duracion.spec.ts.
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 1 });
  app = await crearAplicacion({ logger: false });
  contexto = app.get(ContextoEmpresa);
  sequelize = app.get<Sequelize>(CONEXION_API);
  plataforma = await abrirCliente('plataforma');
  A = await crearEmpresaSql(plataforma);
});

afterAll(async () => {
  await app?.close();
  await plataforma?.end();
});

async function capturar<T>(trabajo: () => Promise<T>): Promise<{ ok?: T; error?: unknown }> {
  try {
    return { ok: await trabajo() };
  } catch (error) {
    return { error };
  }
}

const tope = async (): Promise<string> =>
  (
    (await sequelize.query("SELECT current_setting('statement_timeout') AS v", {
      type: QueryTypes.SELECT,
    })) as Array<{ v: string }>
  )[0]!.v;

describe('criterio 91 · el tope se fija una sola vez por transacción, sin importar la instancia', () => {
  it('otra instancia de ContextoEmpresa no puede subir el tope ya fijado (500 ms a 300 000 ms)', async () => {
    const otra = new ContextoEmpresa(sequelize);
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(500);
      expect(await tope()).toBe('500ms');

      const { error } = await capturar(() => otra.limitarDuracionDeSentencias(300_000));
      expect(error, 'la segunda fijación debía rechazarse').toBeInstanceOf(
        ContextoEmpresaConflictoError,
      );
      expect(await tope()).toBe('500ms');
    });
  });

  it('otra instancia tampoco puede repetir el mismo valor ni bajarlo, y el primero sigue vigente', async () => {
    const otra = new ContextoEmpresa(sequelize);
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(500);
      for (const ms of [500, 700, 300_000, 100]) {
        const { error } = await capturar(() => otra.limitarDuracionDeSentencias(ms));
        expect(error, String(ms)).toBeInstanceOf(ContextoEmpresaConflictoError);
      }
      expect(await tope()).toBe('500ms');
    });
  });

  it('subir y bajar el valor desde instancias distintas en la misma transacción choca siempre', async () => {
    const segunda = new ContextoEmpresa(sequelize);
    const tercera = new ContextoEmpresa(sequelize);
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(500);
      for (const [instancia, ms] of [
        [segunda, 300_000],
        [tercera, 100],
        [segunda, 500],
        [contexto, 300_000],
        [tercera, 300_000],
      ] as Array<[ContextoEmpresa, number]>) {
        const { error } = await capturar(() => instancia.limitarDuracionDeSentencias(ms));
        expect(error, String(ms)).toBeInstanceOf(ContextoEmpresaConflictoError);
      }
      expect(await tope()).toBe('500ms');
    });
  });

  it('si la primera fijación vino de otra instancia, la instancia que abrió el contexto tampoco puede fijar de nuevo', async () => {
    const otra = new ContextoEmpresa(sequelize);
    await contexto.ejecutar(A.id, async () => {
      await otra.limitarDuracionDeSentencias(500);
      expect(await tope()).toBe('500ms');
      const { error } = await capturar(() => contexto.limitarDuracionDeSentencias(300_000));
      expect(error).toBeInstanceOf(ContextoEmpresaConflictoError);
      expect(await tope()).toBe('500ms');
    });
  });

  it('tras el intento desde otra instancia, pg_sleep(1) sigue cancelándose con 57014 antes de terminar', async () => {
    const otra = new ContextoEmpresa(sequelize);
    const t0 = Date.now();
    const { error } = await capturar(() =>
      contexto.ejecutar(A.id, async () => {
        await contexto.limitarDuracionDeSentencias(500);
        const intento = await capturar(() => otra.limitarDuracionDeSentencias(300_000));
        expect(intento.error).toBeInstanceOf(ContextoEmpresaConflictoError);
        expect(await tope()).toBe('500ms');
        await sequelize.query('SELECT pg_sleep(1)');
      }),
    );
    expect(error, 'la sentencia debía cancelarse').toBeDefined();
    expect(sqlstateDe(error)).toBe('57014');
    expect(Date.now() - t0, 'se cortó antes de que terminara el sleep').toBeLessThan(950);
  });
});

describe('criterio 91 · controles: lo permitido sigue funcionando', () => {
  it('en una transacción nueva se puede fijar de nuevo, también desde otra instancia', async () => {
    const otra = new ContextoEmpresa(sequelize);
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(500);
      expect(await tope()).toBe('500ms');
    });
    await contexto.ejecutar(A.id, async () => {
      await otra.limitarDuracionDeSentencias(700);
      expect(await tope()).toBe('700ms');
    });
    await contexto.ejecutar(A.id, async () => {
      await contexto.limitarDuracionDeSentencias(900);
      expect(await tope()).toBe('900ms');
    });
  });

  it('una primera fijación desde una instancia distinta de la que abrió el contexto funciona', async () => {
    const otra = new ContextoEmpresa(sequelize);
    await contexto.ejecutar(A.id, async () => {
      await expect(otra.limitarDuracionDeSentencias(500)).resolves.toBeUndefined();
      expect(await tope()).toBe('500ms');
    });
  });
});
