// spec: 001-base-multitenancy (pruebas protegidas)
//
// Hallazgo pendiente sobre el núcleo de 001 (criterios 22, 22b, 22c y 32b: la guarda de consultas y el cierre de la transacción
// solo por quien la abrió), tras unificar las guardas en `guarda-comun.ts`.
//
// La falla: la marca de cierre propio pasó a ser una sola para las dos guardas (`estaCerrandoPropio`). Antes, la API usaba la marca
// de `cierre-propio.ts` y plataforma la suya por instancia, así que la vía de cierre de una guarda no podía cerrar la transacción de
// la otra; ahora sí, y un módulo (o un error) puede confirmar o revertir una transacción que no es de su vía:
//
// - Variante 1 (API -> plataforma): dentro de `OperacionPlataforma.ejecutar`, un `UPDATE` seguido de `confirmarPropia(tx)` (el cierre de
//   `ContextoEmpresa`) manda el `COMMIT` a la base: el `UPDATE` queda confirmado sin su fila de auditoría.
// - Variante 1b (API -> plataforma, reversión): lo mismo con `revertirPropia(tx)` dentro de `OperacionPlataforma.consultar`: el
//   `ROLLBACK` llega a la base y la transacción queda cerrada.
// - Variante 2 (plataforma -> API): dentro de `ContextoEmpresa.ejecutar`, el cierre de plataforma (`ConexionPlataforma.cierre`) sobre la
//   transacción de la API manda el `COMMIT`: el `UPDATE` queda confirmado.
//
// Decisión esperada (la de antes del refactor): el cierre propio de una guarda solo vale para las transacciones de esa guarda. Cada
// intento cruzado se rechaza con `ConsultaProhibidaError` (el mensaje de la guarda dueña de la transacción) y no llega nada a la base.
// Se comprueba el EFECTO en la base y el error esperado.
//
// - Caso V1a: el `UPDATE` de `fn` no queda confirmado si `fn` falla después del `confirmarPropia` cruzado, y el intento se rechaza.
// - Caso V1b: si `fn` sigue tras el rechazo, la operación termina bien: el `UPDATE` y su fila de auditoría quedan juntos.
// - Caso V1c: `revertirPropia` cruzado se rechaza y la transacción de la consulta sigue abierta.
// - Caso V2a: el `UPDATE` de `fn` no queda confirmado si `fn` falla después del cierre de plataforma sobre la transacción de la API, y
//   el intento se rechaza.
// - Caso V2b: tras el rechazo la transacción de la API sigue abierta y `ContextoEmpresa.ejecutar` confirma lo de `fn`.
// - Controles (pasan hoy y deben seguir pasando): el cierre propio de cada guarda sigue funcionando (plataforma confirma con su
//   auditoría, revierte si `fn` falla, la consulta se revierte; la API confirma y revierte por `ContextoEmpresa`).
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { CONEXION_API, ConsultaProhibidaError } from '../src/nucleo/base-de-datos';
import { confirmarPropia, revertirPropia } from '../src/nucleo/base-de-datos/cierre-propio';
import {
  CONEXION_PLATAFORMA,
  type ConexionPlataforma,
} from '../src/nucleo/base-de-datos/conexion-plataforma';
import { estadoActual } from '../src/nucleo/base-de-datos/estado-operacion';
import { ContextoEmpresa } from '../src/nucleo/contexto-empresa';
import { OperacionPlataforma } from '../src/modulos/plataforma';
import { crearEmpresaSql, textoUnico, type EmpresaSql } from './aislamiento/fabrica';
import { abrirCliente, fijarEntornoDePrueba } from './utilidades';

let app: INestApplication;
let contexto: ContextoEmpresa;
let sequelize: Sequelize;
let operacion: OperacionPlataforma;
let conexionPlataforma: ConexionPlataforma;
let plataforma: Client;
let admin: Client;
let A: EmpresaSql;

beforeAll(async () => {
  fijarEntornoDePrueba({ empresaPorHeader: false });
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

const ACTOR = { sistema: 'prueba-marca-de-cierre-por-guarda' };

/** Mensajes de cada guarda (el texto de su rechazo de control de transacción). */
const MENSAJE_PLATAFORMA = /Una operación de plataforma no puede confirmar, revertir ni reabrir/;
const MENSAJE_API = /Dentro de ContextoEmpresa\.ejecutar no se puede confirmar, revertir/;

class FallaDeLaPrueba extends Error {}

async function capturar<T>(trabajo: () => Promise<T>): Promise<{ ok?: T; error?: unknown }> {
  try {
    return { ok: await trabajo() };
  } catch (error) {
    return { error };
  }
}

const instanciaDe = (tx: unknown): Sequelize => (tx as { sequelize: Sequelize }).sequelize;

const nombreDeEmpresa = async (id: string): Promise<string> =>
  (await admin.query<{ nombre: string }>('SELECT nombre FROM empresa WHERE id = $1', [id])).rows[0]!
    .nombre;

const nombreDeSucursal = async (id: string): Promise<string> =>
  (await admin.query<{ nombre: string }>('SELECT nombre FROM sucursal WHERE id = $1', [id]))
    .rows[0]!.nombre;

const filasDeAuditoria = async (accion: string): Promise<number> =>
  Number(
    (
      await admin.query<{ n: string }>(
        'SELECT count(*)::text AS n FROM auditoria WHERE accion = $1',
        [accion],
      )
    ).rows[0]!.n,
  );

const actualizarEmpresa = (tx: Transaction, id: string, nombre: string): Promise<unknown> =>
  instanciaDe(tx).query('UPDATE empresa SET nombre = :nombre WHERE id = :id', {
    transaction: tx,
    replacements: { nombre, id },
  });

const opcionesDePlataforma = (accion: string) => ({
  actor: textoUnico('actor-cierre'),
  motivo: 'Prueba de la marca de cierre por guarda',
  operacion: accion,
});

/** La `Transaction` real del contexto actual de la API (la que el estado de la operación guarda para `fn`). */
function transaccionDelContexto(): Transaction {
  const transaccion = estadoActual()?.transaccion;
  expect(transaccion, 'no hay transacción en el contexto actual de la API').toBeDefined();
  return transaccion!;
}

/** Cierre de plataforma (`ConexionPlataforma.cierre`, privado): lo que su operación manda al terminar. */
const cierreDePlataforma = (tx: Transaction, como: 'commit' | 'rollback'): Promise<void> =>
  (
    conexionPlataforma as unknown as {
      cierre: (t: Transaction, c: 'commit' | 'rollback') => Promise<void>;
    }
  ).cierre(tx, como);

describe('API -> plataforma: el cierre propio de ContextoEmpresa sobre una transacción de plataforma', () => {
  it('caso V1a: confirmarPropia(tx) dentro de OperacionPlataforma.ejecutar se rechaza y no confirma el UPDATE de fn', async () => {
    const original = await nombreDeEmpresa(A.id);
    const nombreNuevo = textoUnico('Empresa-cruce-api');
    const accion = textoUnico('prueba_cruce_api');
    let intento: { error?: unknown } = {};
    await capturar(() =>
      operacion.ejecutar(opcionesDePlataforma(accion), async (tx) => {
        await actualizarEmpresa(tx, A.id, nombreNuevo);
        intento = await capturar(() => confirmarPropia(tx as unknown as Transaction));
        throw new FallaDeLaPrueba('fn falla a propósito tras el intento');
      }),
    );
    expect
      .soft(intento.error, 'el cierre cruzado no se rechazó')
      .toBeInstanceOf(ConsultaProhibidaError);
    expect.soft((intento.error as Error | undefined)?.message ?? '').toMatch(MENSAJE_PLATAFORMA);
    expect
      .soft(
        await nombreDeEmpresa(A.id),
        'el COMMIT de la vía de la API confirmó el UPDATE de una transacción de plataforma',
      )
      .toBe(original);
    expect(await filasDeAuditoria(accion)).toBe(0);
  });

  it('caso V1b: tras el rechazo, si fn sigue y termina bien, el UPDATE queda junto con su fila de auditoría', async () => {
    const nombreNuevo = textoUnico('Empresa-cruce-api-sigue');
    const accion = textoUnico('prueba_cruce_api_sigue');
    let intento: { error?: unknown } = {};
    const resultado = await capturar(() =>
      operacion.ejecutar(opcionesDePlataforma(accion), async (tx) => {
        await actualizarEmpresa(tx, A.id, nombreNuevo);
        intento = await capturar(() => confirmarPropia(tx as unknown as Transaction));
      }),
    );
    expect
      .soft(intento.error, 'el cierre cruzado no se rechazó')
      .toBeInstanceOf(ConsultaProhibidaError);
    expect(resultado.error, 'la operación debía terminar bien tras el rechazo').toBeUndefined();
    expect.soft(await nombreDeEmpresa(A.id)).toBe(nombreNuevo);
    expect
      .soft(await filasDeAuditoria(accion), 'el UPDATE quedó confirmado sin su fila de auditoría')
      .toBe(1);
  });

  it('caso V1c: revertirPropia(tx) dentro de OperacionPlataforma.consultar se rechaza y la transacción sigue abierta', async () => {
    let intento: { error?: unknown } = {};
    let despues: { ok?: unknown; error?: unknown } = {};
    await capturar(() =>
      operacion.consultar(async (tx) => {
        intento = await capturar(() => revertirPropia(tx as unknown as Transaction));
        despues = await capturar(() =>
          instanciaDe(tx).query('SELECT 1 AS uno', { transaction: tx, type: QueryTypes.SELECT }),
        );
      }),
    );
    expect
      .soft(intento.error, 'el ROLLBACK cruzado no se rechazó')
      .toBeInstanceOf(ConsultaProhibidaError);
    expect.soft((intento.error as Error | undefined)?.message ?? '').toMatch(MENSAJE_PLATAFORMA);
    expect
      .soft(
        despues.error,
        'tras el intento la transacción de la consulta quedó cerrada por el ROLLBACK cruzado',
      )
      .toBeUndefined();
    expect(despues.ok).toEqual([{ uno: 1 }]);
  });

  it('control: OperacionPlataforma confirma con su auditoría, revierte si fn falla y la consulta se revierte', async () => {
    const original = await nombreDeEmpresa(A.id);

    const confirmado = textoUnico('Empresa-control-ok');
    const accionOk = textoUnico('prueba_control_ok');
    await operacion.ejecutar(opcionesDePlataforma(accionOk), (tx) =>
      actualizarEmpresa(tx, A.id, confirmado),
    );
    expect.soft(await nombreDeEmpresa(A.id)).toBe(confirmado);
    expect(await filasDeAuditoria(accionOk)).toBe(1);

    const accionFalla = textoUnico('prueba_control_falla');
    const falla = await capturar(() =>
      operacion.ejecutar(opcionesDePlataforma(accionFalla), async (tx) => {
        await actualizarEmpresa(tx, A.id, textoUnico('Empresa-control-falla'));
        throw new FallaDeLaPrueba('falla');
      }),
    );
    expect(falla.error).toBeInstanceOf(FallaDeLaPrueba);
    expect.soft(await nombreDeEmpresa(A.id)).toBe(confirmado);
    expect(await filasDeAuditoria(accionFalla)).toBe(0);

    const lectura = await operacion.consultar((tx) =>
      instanciaDe(tx).query('SELECT nombre FROM empresa WHERE id = :id', {
        transaction: tx,
        type: QueryTypes.SELECT,
        replacements: { id: A.id },
      }),
    );
    expect(lectura).toEqual([{ nombre: confirmado }]);
    expect(original).not.toBe(confirmado);
  });
});

describe('plataforma -> API: el cierre propio de plataforma sobre una transacción de ContextoEmpresa', () => {
  const actualizarSucursal = (id: string, nombre: string): Promise<unknown> =>
    sequelize.query('UPDATE sucursal SET nombre = :nombre WHERE id = :id', {
      replacements: { nombre, id },
    });

  it('caso V2a: el cierre de plataforma sobre la transacción de la API se rechaza y no confirma el UPDATE de fn', async () => {
    const sucursal = A.sucursales[0]!;
    const original = await nombreDeSucursal(sucursal.id);
    const nombreNuevo = textoUnico('Sucursal-cruce-plataforma');
    let intento: { error?: unknown } = {};
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          const tx = transaccionDelContexto();
          await actualizarSucursal(sucursal.id, nombreNuevo);
          intento = await capturar(() => cierreDePlataforma(tx, 'commit'));
          throw new FallaDeLaPrueba('fn falla a propósito tras el intento');
        },
        { actor: ACTOR },
      ),
    );
    expect
      .soft(intento.error, 'el cierre cruzado no se rechazó')
      .toBeInstanceOf(ConsultaProhibidaError);
    expect.soft((intento.error as Error | undefined)?.message ?? '').toMatch(MENSAJE_API);
    expect
      .soft(
        await nombreDeSucursal(sucursal.id),
        'el COMMIT de la vía de plataforma confirmó el UPDATE de una transacción de la API',
      )
      .toBe(original);
  });

  it('caso V2b: tras el rechazo la transacción de la API sigue abierta y ContextoEmpresa confirma lo de fn', async () => {
    const sucursal = A.sucursales[0]!;
    const nombreNuevo = textoUnico('Sucursal-cruce-plataforma-sigue');
    let intento: { error?: unknown } = {};
    const resultado = await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          const tx = transaccionDelContexto();
          intento = await capturar(() => cierreDePlataforma(tx, 'commit'));
          await actualizarSucursal(sucursal.id, nombreNuevo);
        },
        { actor: ACTOR },
      ),
    );
    expect
      .soft(intento.error, 'el cierre cruzado no se rechazó')
      .toBeInstanceOf(ConsultaProhibidaError);
    expect(resultado.error, 'la operación debía terminar bien tras el rechazo').toBeUndefined();
    expect.soft(await nombreDeSucursal(sucursal.id)).toBe(nombreNuevo);
  });

  it('control: ContextoEmpresa confirma lo que fn escribe si termina bien y lo revierte si falla', async () => {
    const sucursal = A.sucursales[1]!;
    const confirmado = textoUnico('Sucursal-control-ok');
    await contexto.ejecutar(A.id, () => actualizarSucursal(sucursal.id, confirmado), {
      actor: ACTOR,
    });
    expect.soft(await nombreDeSucursal(sucursal.id)).toBe(confirmado);

    const falla = await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          await actualizarSucursal(sucursal.id, textoUnico('Sucursal-control-falla'));
          throw new FallaDeLaPrueba('falla');
        },
        { actor: ACTOR },
      ),
    );
    expect(falla.error).toBeInstanceOf(FallaDeLaPrueba);
    expect.soft(await nombreDeSucursal(sucursal.id)).toBe(confirmado);
  });
});
