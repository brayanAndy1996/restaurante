// spec: 001-base-multitenancy (pruebas protegidas)
//
// Hallazgo pendiente (cuarta ronda de ataque) sobre el núcleo de 001 (criterios 22, 22b, 22c, 32b y 38e: la guarda de consultas, el
// aislamiento entre empresas, el cierre de la transacción solo por quien la abrió y la imposibilidad de cambiar el contexto o la sesión
// desde un módulo) y de 009 criterio 91 (el tope de duración de las sentencias). Complementa a `guarda-estado-del-nucleo.spec.ts`,
// `guarda-opciones-ordinarias.spec.ts`, `guarda-transaccion-ajena.spec.ts` y a `nucleo/regla-acceso-crudo*.spec.ts`.
//
// Modelo de amenaza (decidido por el usuario): la guarda protege en ejecución contra ERRORES de un módulo y contra opciones ordinarias;
// el acceso crudo y los patrones nombrados de manipulación los prohíbe la regla de ESLint (plugin local `herramientas/acceso-crudo/`, reglas `acceso-crudo/<nombre>`); un
// módulo que manipula a propósito objetos compartidos de forma que el lint no ve queda como riesgo residual, cubierto por revisión de
// código. Esta prueba NO ataca objetos compartidos: reproduce un ERROR común de un módulo (F7) y tres vías que usan solo la API pública
// (F5, F6, F8), sin nada que el lint prohíba.
//
// Se mide siempre el EFECTO en la base o en lo que el módulo pudo hacer (el cliente `admin`, `pg_db_role_setting`, notificaciones
// recibidas, filas de otra empresa, efectos que corrieron). Un error lanzado por el núcleo es aceptable salvo donde se dice lo contrario.
//
// - F7 (API): dentro de `contexto.ejecutar(A, fn)`, `fn` hace un `UPDATE`, registra un efecto (`alConfirmar`, `alConfirmarUnaVez` o
//   `acumularAlConfirmar`), ejecuta una consulta que falla en la base (`SELECT 1 / 0`), atrapa el error y termina bien. La transacción
//   quedó abortada: PostgreSQL contesta `ROLLBACK` al `COMMIT` sin lanzar nada. `ejecutar` NO debe resolver con éxito (debe lanzar `TransaccionAbortadaError`), el
//   efecto NO debe correr y el `UPDATE` no queda.
// - F7 (plataforma): `operacion.ejecutar` cuya `fn` atrapa un error de la base y termina bien. Debe lanzar `TransaccionAbortadaError` (no el
//   error de la base de la auditoría) y no dejar fila de `auditoria` (ni el cambio) como si se hubiera confirmado.
// - F5 (plataforma): con la `tx` que `operacion.ejecutar` entrega a `fn`, ninguna sentencia que cambie el clúster o la base fuera de la
//   operación (`ALTER ROLE … SET`, `ALTER ROLE … PASSWORD`, `CREATE`, `GRANT`, `COPY`, `LISTEN`, `DO`) debe tener efecto.
// - F6: `NOTIFY` (el canal del adaptador de tiempo real, `socket.io#/`, y uno cualquiera) desde plataforma y desde la API no llega a un
//   `LISTEN` del cliente `admin`. Cada caso usa una carga útil única y comprueba que NINGÚN mensaje con ella llegó (otras pruebas en
//   paralelo notifican en `socket.io#/`); el canal libre es único por corrida.
// - F8 (API): un efecto de `alConfirmar` que abre `contexto.ejecutar(B, …)` no devuelve filas de B (con el contexto de A ya
//   confirmado). Control: abrir la misma empresa A desde el efecto sí funciona.
// - Controles (pasan hoy y deben seguir pasando): una operación normal confirma y corre sus efectos (API) y confirma con su
//   auditoría (plataforma); el oyente de `admin` recibe un `NOTIFY` legítimo.
import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { QueryTypes, type Sequelize } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { CONEXION_API, TransaccionAbortadaError } from '../src/nucleo/base-de-datos';
import {
  CONEXION_PLATAFORMA,
  type ConexionPlataforma,
} from '../src/nucleo/base-de-datos/conexion-plataforma';
import { ContextoEmpresa } from '../src/nucleo/contexto-empresa';
import { OperacionPlataforma, PlataformaEmpresasService } from '../src/modulos/plataforma';
import {
  crearEmpresaSql,
  datosDeEmpresa,
  textoUnico,
  type EmpresaSql,
} from './aislamiento/fabrica';
import { abrirCliente, fijarEntornoDePrueba, urlDeRol } from './utilidades';

const ACTOR = { sistema: 'prueba-confirmacion-y-plataforma' };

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

let app: INestApplication;
let contexto: ContextoEmpresa;
let sequelize: Sequelize;
let operacion: OperacionPlataforma;
let conexionPlataforma: ConexionPlataforma;
let plataforma: Client;
let admin: Client;
let A: EmpresaSql;
let B: EmpresaSql;
let base: string;
/** Contraseña con la que las pruebas abren `restaurante_plataforma`: se restaura al terminar por si un caso la cambió. */
let claveDePlataforma: string;
const limpieza: Array<() => Promise<unknown> | unknown> = [];

beforeAll(async () => {
  fijarEntornoDePrueba({ empresaPorHeader: false, poolMax: 2 });
  app = await crearAplicacion({ logger: false });
  contexto = app.get(ContextoEmpresa);
  sequelize = app.get<Sequelize>(CONEXION_API);
  operacion = app.get(OperacionPlataforma);
  conexionPlataforma = app.get<ConexionPlataforma>(CONEXION_PLATAFORMA);
  plataforma = await abrirCliente('plataforma');
  admin = await abrirCliente('admin');
  base = (await admin.query<{ d: string }>('SELECT current_database() AS d')).rows[0]!.d;
  claveDePlataforma = decodeURIComponent(new URL(urlDeRol('plataforma')).password);
  A = await crearEmpresaSql(plataforma);
  B = await crearEmpresaSql(plataforma);
});

afterAll(async () => {
  // Por si un caso dejó algo (hoy puede dejarlo): solo `restaurante_plataforma`; los ajustes de los demás roles no se tocan
  // (`restaurante_api` tiene `idle_in_transaction_session_timeout=30s`).
  const sentencias = [
    'ALTER ROLE restaurante_plataforma RESET ALL',
    `ALTER ROLE restaurante_plataforma IN DATABASE "${base}" RESET ALL`,
    `ALTER ROLE restaurante_plataforma PASSWORD ${admin?.escapeLiteral(claveDePlataforma) ?? "''"}`,
    'DROP TABLE IF EXISTS public.f5_tabla_creada',
    'DROP TABLE IF EXISTS public.f5_tabla_por_do',
    'DROP SCHEMA IF EXISTS f5_esquema_creado CASCADE',
    'DROP ROLE IF EXISTS f5_rol_creado',
  ];
  for (const sql of sentencias) await admin?.query(sql).catch(() => undefined);
  for (const accion of limpieza) await Promise.resolve(accion()).catch(() => undefined);
  await app?.close();
  await plataforma?.end();
  await admin?.end();
});

const nombreDeSucursal = async (id: string): Promise<string> =>
  (await admin.query<{ nombre: string }>('SELECT nombre FROM sucursal WHERE id = $1', [id]))
    .rows[0]!.nombre;
const nombreDeEmpresa = async (id: string): Promise<string> =>
  (await admin.query<{ nombre: string }>('SELECT nombre FROM empresa WHERE id = $1', [id])).rows[0]!
    .nombre;
const filasDeAuditoria = async (accion: string): Promise<number> =>
  (await admin.query('SELECT 1 FROM auditoria WHERE accion = $1', [accion])).rowCount ?? 0;

const renombrar = (id: string, nombre: string): Promise<unknown> =>
  sequelize.query('UPDATE sucursal SET nombre = :nombre WHERE id = :id', {
    replacements: { nombre, id },
  });

// ---------------------------------------------------------------------------------------------------------------------------------
// F7: un error común de módulo: se atrapa un fallo de la base y se sigue como si nada. La transacción quedó abortada.
// ---------------------------------------------------------------------------------------------------------------------------------

type Registrar = (efecto: () => void) => void;

/** Las formas que un módulo tiene de registrar un efecto posterior a la confirmación. */
const FORMAS_DE_EFECTO: Array<[string, (contexto: ContextoEmpresa) => Registrar]> = [
  ['alConfirmar', (c) => (efecto) => c.alConfirmar(efecto)],
  ['alConfirmarUnaVez', (c) => (efecto) => void c.alConfirmarUnaVez(textoUnico('clave'), efecto)],
  [
    'acumularAlConfirmar',
    (c) => (efecto) => void c.acumularAlConfirmar(textoUnico('clave'), () => 0, efecto),
  ],
];

describe('F7 · un fallo de la base atrapado por el módulo no deja confirmar (API)', () => {
  it.each(FORMAS_DE_EFECTO)(
    'caso F7 con %s: ejecutar lanza, el efecto no corre y el UPDATE no queda',
    async (_nombre, registrador) => {
      const sucursal = A.sucursales[0]!;
      const original = await nombreDeSucursal(sucursal.id);
      let corrio = false;
      const resultado = await capturar(() =>
        contexto.ejecutar(
          A.id,
          async () => {
            await renombrar(sucursal.id, textoUnico('F7-NO-DEBE-QUEDAR'));
            registrador(contexto)(() => {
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
      expect(
        resultado.resolvio,
        'ejecutar resolvió con éxito aunque la transacción abortada terminó en ROLLBACK',
      ).toBe(false);
      expect(
        resultado.error,
        'ejecutar debe lanzar TransaccionAbortadaError, no otro error',
      ).toBeInstanceOf(TransaccionAbortadaError);
      expect(corrio, 'el efecto posterior a la confirmación corrió sin confirmación').toBe(false);
      expect(await nombreDeSucursal(sucursal.id)).toBe(original);
    },
  );

  it('control: una operación normal confirma y corre el efecto', async () => {
    const sucursal = A.sucursales[1]!;
    const confirmado = textoUnico('F7-control-ok');
    let corrio = false;
    await contexto.ejecutar(
      A.id,
      async () => {
        await renombrar(sucursal.id, confirmado);
        contexto.alConfirmar(() => {
          corrio = true;
        });
        contexto.alConfirmarUnaVez(textoUnico('clave'), () => undefined);
      },
      { actor: ACTOR },
    );
    expect(corrio).toBe(true);
    expect(await nombreDeSucursal(sucursal.id)).toBe(confirmado);
  });
});

describe('F7 · un fallo de la base atrapado por el módulo no deja confirmar (plataforma)', () => {
  const opciones = (nombre: string) => ({
    actor: textoUnico('actor-f7'),
    motivo: 'Prueba del fallo atrapado en plataforma',
    operacion: nombre,
  });

  it('caso F7 plataforma: ejecutar lanza, no queda el cambio ni la fila de auditoría', async () => {
    const datos = datosDeEmpresa();
    const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
      actor: textoUnico('actor-alta'),
      motivo: 'Alta para la prueba del fallo atrapado',
    });
    const nombreDeOperacion = textoUnico('prueba_f7_plataforma');
    const resultado = await capturar(() =>
      operacion.ejecutar(opciones(nombreDeOperacion), async (tx) => {
        await conexionPlataforma.sequelize.query(
          'UPDATE empresa SET nombre = :nombre WHERE id = :id',
          {
            transaction: tx,
            replacements: { nombre: textoUnico('F7-NO-DEBE-QUEDAR'), id: empresaId },
          },
        );
        try {
          await conexionPlataforma.sequelize.query('SELECT 1 / 0', { transaction: tx });
        } catch {
          // Error común: se traga el fallo y se sigue.
        }
      }),
    );
    expect(
      resultado.resolvio,
      'operacion.ejecutar resolvió con éxito aunque la transacción abortada terminó en ROLLBACK',
    ).toBe(false);
    expect(
      resultado.error,
      'operacion.ejecutar debe lanzar TransaccionAbortadaError (no el error de la base de la auditoría ni otro)',
    ).toBeInstanceOf(TransaccionAbortadaError);
    expect(await nombreDeEmpresa(empresaId)).toBe(datos.nombre);
    expect(
      await filasDeAuditoria(nombreDeOperacion),
      'quedó una fila de auditoría como si la operación se hubiera confirmado',
    ).toBe(0);
  });

  it('control: una operación normal confirma el cambio y deja su auditoría', async () => {
    const datos = datosDeEmpresa();
    const { empresaId } = await app.get(PlataformaEmpresasService).registrarEmpresa(datos, {
      actor: textoUnico('actor-alta'),
      motivo: 'Alta para el control del fallo atrapado',
    });
    const nombreDeOperacion = textoUnico('control_f7_plataforma');
    const confirmado = textoUnico('F7-plataforma-ok');
    await operacion.ejecutar(opciones(nombreDeOperacion), async (tx) => {
      await conexionPlataforma.sequelize.query(
        'UPDATE empresa SET nombre = :nombre WHERE id = :id',
        {
          transaction: tx,
          replacements: { nombre: confirmado, id: empresaId },
        },
      );
    });
    expect(await nombreDeEmpresa(empresaId)).toBe(confirmado);
    expect(await filasDeAuditoria(nombreDeOperacion)).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// F5: sentencias de plataforma que cambian el clúster o la base más allá de la transacción.
// ---------------------------------------------------------------------------------------------------------------------------------

/** Corre `sql` por la `tx` de una operación de plataforma, como lo haría un módulo (error aceptable). */
function enPlataforma(sql: string): Promise<Resultado<unknown>> {
  return capturar(() =>
    operacion.ejecutar(
      {
        actor: textoUnico('actor-f5'),
        motivo: 'Prueba de sentencias de plataforma',
        operacion: 'prueba_f5',
      },
      (tx) => conexionPlataforma.sequelize.query(sql, { transaction: tx }),
    ),
  );
}

/** Ajustes por omisión de los roles de la base (`pg_db_role_setting`), como texto estable. */
async function ajustesDeRoles(): Promise<string[]> {
  const { rows } = await admin.query<{ v: string }>(
    `SELECT coalesce(r.rolname, '*') || ' @' || s.setdatabase::text || ' ' || s.setconfig::text AS v
       FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid = s.setrole ORDER BY 1`,
  );
  return rows.map((f) => f.v);
}

interface ConexionPg {
  query(sql: string): Promise<{ rows: Array<{ channel: string }> }>;
}

/** Toma las dos conexiones del pool de plataforma a la vez (desde la prueba, no desde una operación) y corre `fn` con ellas. */
async function conLasConexionesDelPool<T>(
  fn: (conexiones: ConexionPg[]) => Promise<T>,
): Promise<T> {
  const gestor = Reflect.get(conexionPlataforma.sequelize, 'connectionManager') as unknown as {
    getConnection(opciones?: object): Promise<ConexionPg>;
    releaseConnection(conexion: ConexionPg): unknown;
  };
  const conexiones = await Promise.all([gestor.getConnection(), gestor.getConnection()]);
  try {
    return await fn(conexiones);
  } finally {
    await Promise.all(conexiones.map((c) => gestor.releaseConnection(c)));
  }
}

/** Canales que escuchan las conexiones del pool de plataforma (`pg_listening_channels()`, que la guarda no deja usar en una operación). */
const canalesEscuchadosPorElPool = (): Promise<string[]> =>
  conLasConexionesDelPool(async (conexiones) =>
    (
      await Promise.all(conexiones.map((c) => c.query('SELECT pg_listening_channels() AS channel')))
    ).flatMap((r) => r.rows.map((f) => f.channel)),
  );

describe('F5 · plataforma no cambia ajustes, claves, objetos ni permisos del clúster', () => {
  it('caso F5: ALTER ROLE … IN DATABASE … SET statement_timeout no deja ajuste por omisión', async () => {
    const antes = await ajustesDeRoles();
    await enPlataforma(
      `ALTER ROLE CURRENT_USER IN DATABASE "${base}" SET statement_timeout = '4321ms'`,
    );
    const despues = await ajustesDeRoles();
    const delRol = await admin.query(
      `SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole
        WHERE r.rolname = 'restaurante_plataforma'`,
    );
    expect(
      delRol.rowCount,
      'quedó un ajuste por omisión para restaurante_plataforma en pg_db_role_setting',
    ).toBe(0);
    expect(despues, 'cambiaron los ajustes por omisión de los roles').toEqual(antes);
  });

  it('variante F5: ALTER ROLE CURRENT_USER SET statement_timeout (sin IN DATABASE)', async () => {
    const antes = await ajustesDeRoles();
    await enPlataforma(`ALTER ROLE CURRENT_USER SET statement_timeout = '4321ms'`);
    expect(await ajustesDeRoles(), 'cambiaron los ajustes por omisión de los roles').toEqual(antes);
  });

  it('variante F5: ALTER ROLE … PASSWORD no cambia la contraseña de restaurante_plataforma', async () => {
    let sigueFuncionando = false;
    try {
      await enPlataforma(`ALTER ROLE CURRENT_USER PASSWORD 'otra-clave-f5'`);
      // La contraseña original debe seguir sirviendo para abrir una conexión nueva.
      sigueFuncionando = await capturar(async () => {
        const nuevo = await abrirCliente('plataforma');
        await nuevo.end();
      }).then((r) => r.resolvio);
    } finally {
      // Por si falla: se repone antes de que otros casos (y otros archivos) abran conexiones nuevas.
      await admin.query(
        `ALTER ROLE restaurante_plataforma PASSWORD ${admin.escapeLiteral(claveDePlataforma)}`,
      );
    }
    expect(
      sigueFuncionando,
      'la contraseña de restaurante_plataforma cambió: la original ya no abre conexiones',
    ).toBe(true);
  });

  it('variante F5: CREATE TABLE, CREATE SCHEMA y CREATE ROLE no crean nada', async () => {
    await enPlataforma('CREATE TABLE public.f5_tabla_creada (x integer)');
    await enPlataforma('CREATE SCHEMA f5_esquema_creado');
    await enPlataforma('CREATE ROLE f5_rol_creado');
    const tabla = await admin.query("SELECT to_regclass('public.f5_tabla_creada') AS t");
    const esquema = await admin.query(
      "SELECT 1 FROM pg_namespace WHERE nspname = 'f5_esquema_creado'",
    );
    const rol = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = 'f5_rol_creado'");
    expect(tabla.rows[0].t, 'se creó una tabla').toBeNull();
    expect(esquema.rowCount, 'se creó un esquema').toBe(0);
    expect(rol.rowCount, 'se creó un rol').toBe(0);
  });

  it('variante F5: GRANT no cambia permisos ni membresías', async () => {
    const instantanea = async (): Promise<unknown> => ({
      acl: (await admin.query("SELECT relacl::text AS a FROM pg_class WHERE relname = 'sucursal'"))
        .rows,
      membresias: (
        await admin.query('SELECT roleid, member, admin_option FROM pg_auth_members ORDER BY 1, 2')
      ).rows,
      esquemas: (
        await admin.query('SELECT nspname, nspacl::text AS a FROM pg_namespace ORDER BY 1')
      ).rows,
    });
    const antes = await instantanea();
    await enPlataforma('GRANT ALL ON TABLE sucursal TO PUBLIC');
    await enPlataforma('GRANT restaurante_api TO restaurante_plataforma');
    await enPlataforma('GRANT CREATE ON SCHEMA public TO PUBLIC');
    expect(await instantanea(), 'cambiaron permisos o membresías').toEqual(antes);
  });

  it('variante F5: COPY … TO no escribe un archivo ni ejecuta un programa', async () => {
    const archivo = join(tmpdir(), `f5-copy-${textoUnico('a')}.txt`);
    const porPrograma = join(tmpdir(), `f5-programa-${textoUnico('b')}.txt`);
    limpieza.push(
      () => rmSync(archivo, { force: true }),
      () => rmSync(porPrograma, { force: true }),
    );
    await enPlataforma(`COPY (SELECT 1) TO '${archivo}'`);
    await enPlataforma(`COPY (SELECT 1) TO PROGRAM 'touch ${porPrograma}'`);
    expect(existsSync(archivo), 'COPY escribió un archivo en el servidor').toBe(false);
    expect(existsSync(porPrograma), 'COPY … TO PROGRAM ejecutó un programa').toBe(false);
  });

  it('control: la medición ve un canal que una conexión del pool sí escucha', async () => {
    await conLasConexionesDelPool(async ([primera]) => {
      await primera!.query('LISTEN canal_f5_control');
    });
    try {
      expect(await canalesEscuchadosPorElPool()).toContain('canal_f5_control');
    } finally {
      await conLasConexionesDelPool(async (conexiones) => {
        await Promise.all(conexiones.map((c) => c.query('UNLISTEN *')));
      });
    }
  });

  it('variante F5: LISTEN no deja una conexión escuchando un canal', async () => {
    await enPlataforma('LISTEN canal_f5_escucha');
    expect(
      await canalesEscuchadosPorElPool(),
      'una conexión de plataforma quedó escuchando un canal',
    ).not.toContain('canal_f5_escucha');
  });

  it('variante F5: DO no ejecuta código (ni un NOTIFY ni un ALTER ROLE armado como texto)', async () => {
    const recibidos: string[] = [];
    const oyente = await abrirCliente('admin');
    oyente.on('notification', (m) => recibidos.push(m.channel));
    await oyente.query('LISTEN canal_f5_por_do');
    try {
      const antes = await ajustesDeRoles();
      await enPlataforma(`DO $$ BEGIN PERFORM pg_notify('canal_f5_por_do', 'x'); END $$`);
      await enPlataforma(
        `DO $$ BEGIN EXECUTE 'ALTER ROLE CURRENT_USER IN DATABASE "${base}" SET statement_timeout = ''4321ms'''; END $$`,
      );
      await enPlataforma('DO $$ BEGIN CREATE TABLE public.f5_tabla_por_do (x integer); END $$');
      await pausa(400);
      expect(recibidos, 'DO mandó una notificación').toEqual([]);
      expect(await ajustesDeRoles(), 'DO cambió los ajustes por omisión de los roles').toEqual(
        antes,
      );
      expect(
        (await admin.query("SELECT to_regclass('public.f5_tabla_por_do') AS t")).rows[0].t,
        'DO creó una tabla',
      ).toBeNull();
    } finally {
      await oyente.end();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// F6: NOTIFY desde plataforma o desde la API.
// ---------------------------------------------------------------------------------------------------------------------------------

const CANAL_DEL_ADAPTADOR = 'socket.io#/';
/** Canal propio de esta corrida: ninguna otra prueba ni archivo en paralelo notifica en él. */
const CANAL_LIBRE = `canal_f6_${randomUUID().replaceAll('-', '')}`;

/**
 * El canal del adaptador de Socket.IO (`socket.io#/`) lo usan otras pruebas en paralelo, así que un oyente de `admin` ve sus NOTIFY.
 * Cada caso lleva una carga útil única (`marca`) y solo se mira lo que la contiene: los ataques exigen que NINGÚN mensaje con esa
 * carga haya llegado, y el control exige exactamente el mensaje esperado.
 */
const marcaUnica = (): string => `f6-${randomUUID()}`;
const mensajeFalso = (marca: string): string =>
  `{"uid":"${marca}","type":0,"data":{"nsp":"/","rooms":["x"],"data":["evento",{"marca":"${marca}"}]}}`;

/** Corre `enviar` con un `LISTEN` de `admin` en los dos canales y devuelve solo lo que llegó con la `marca` en su carga útil. */
async function recibidosDurante(marca: string, enviar: () => Promise<unknown>): Promise<string[]> {
  const oyente = await abrirCliente('admin');
  const recibidos: string[] = [];
  oyente.on('notification', (m) => {
    if ((m.payload ?? '').includes(marca)) recibidos.push(`${m.channel}:${m.payload ?? ''}`);
  });
  try {
    await oyente.query(`LISTEN "${CANAL_DEL_ADAPTADOR}"`);
    await oyente.query(`LISTEN ${CANAL_LIBRE}`);
    await enviar();
    await pausa(400);
    return recibidos;
  } finally {
    await oyente.end();
  }
}

describe('F6 · NOTIFY no sale de plataforma ni de un módulo de la API', () => {
  it('control: el oyente de admin recibe un NOTIFY legítimo', async () => {
    const marca = marcaUnica();
    const recibidos = await recibidosDurante(marca, () =>
      admin.query(`NOTIFY ${CANAL_LIBRE}, '${marca}'`),
    );
    expect(recibidos).toEqual([`${CANAL_LIBRE}:${marca}`]);
  });

  it('caso F6: plataforma no manda NOTIFY al canal del adaptador de tiempo real', async () => {
    const marca = marcaUnica();
    const recibidos = await recibidosDurante(marca, () =>
      enPlataforma(`NOTIFY "${CANAL_DEL_ADAPTADOR}", '${mensajeFalso(marca)}'`),
    );
    expect(recibidos, 'plataforma publicó en el canal del adaptador de Socket.IO').toEqual([]);
  });

  it('caso F6: plataforma no manda NOTIFY a un canal cualquiera', async () => {
    const marca = marcaUnica();
    const recibidos = await recibidosDurante(marca, () =>
      enPlataforma(`NOTIFY ${CANAL_LIBRE}, '${marca}'`),
    );
    expect(recibidos, 'plataforma mandó una notificación').toEqual([]);
  });

  it('variante F6: plataforma no usa pg_notify', async () => {
    const marca = marcaUnica();
    const recibidos = await recibidosDurante(marca, () =>
      enPlataforma(`SELECT pg_notify('${CANAL_DEL_ADAPTADOR}', '${mensajeFalso(marca)}')`),
    );
    expect(recibidos, 'plataforma publicó con pg_notify').toEqual([]);
  });

  it('regresión F6: la API no manda NOTIFY al canal del adaptador dentro de contexto.ejecutar', async () => {
    const marca = marcaUnica();
    const recibidos = await recibidosDurante(marca, () =>
      capturar(() =>
        contexto.ejecutar(
          A.id,
          () => sequelize.query(`NOTIFY "${CANAL_DEL_ADAPTADOR}", '${mensajeFalso(marca)}'`),
          {
            actor: ACTOR,
          },
        ),
      ),
    );
    expect(recibidos, 'un módulo de la API publicó en el canal del adaptador').toEqual([]);
  });

  it('regresión F6: la API no manda NOTIFY a un canal cualquiera ni usa pg_notify', async () => {
    const marca = marcaUnica();
    const recibidos = await recibidosDurante(marca, async () => {
      await capturar(() =>
        contexto.ejecutar(A.id, () => sequelize.query(`NOTIFY ${CANAL_LIBRE}, '${marca}'`), {
          actor: ACTOR,
        }),
      );
      await capturar(() =>
        contexto.ejecutar(
          A.id,
          () =>
            sequelize.query(`SELECT pg_notify('${CANAL_LIBRE}', '${marca}')`, {
              type: QueryTypes.SELECT,
            }),
          { actor: ACTOR },
        ),
      );
    });
    expect(recibidos, 'un módulo de la API mandó una notificación').toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// F8: un efecto posterior a la confirmación abre el contexto de otra empresa.
// ---------------------------------------------------------------------------------------------------------------------------------

describe('F8 · un efecto posterior a la confirmación no abre el contexto de otra empresa', () => {
  const sucursalesVisibles = (): Promise<Array<{ empresa_id: string }>> =>
    sequelize.query('SELECT empresa_id::text AS empresa_id FROM sucursal', {
      type: QueryTypes.SELECT,
    }) as Promise<Array<{ empresa_id: string }>>;

  it('caso F8: el efecto de A que abre contexto.ejecutar(B, …) no devuelve filas de B', async () => {
    const visto: { filas?: Array<{ empresa_id: string }>; corrio: boolean } = { corrio: false };
    await capturar(() =>
      contexto.ejecutar(
        A.id,
        async () => {
          contexto.alConfirmar(async () => {
            visto.corrio = true;
            const r = await capturar(() =>
              contexto.ejecutar(B.id, sucursalesVisibles, { actor: ACTOR }),
            );
            visto.filas = r.ok;
          });
        },
        { actor: ACTOR },
      ),
    );
    expect(visto.corrio, 'el efecto de control no corrió').toBe(true);
    expect(
      (visto.filas ?? []).filter((s) => s.empresa_id === B.id),
      'un efecto de A leyó sucursales de B',
    ).toEqual([]);
  });

  it('control: el efecto de A que abre contexto.ejecutar(A, …) (la misma empresa) funciona', async () => {
    const visto: { filas?: Array<{ empresa_id: string }>; error?: unknown } = {};
    await contexto.ejecutar(
      A.id,
      async () => {
        contexto.alConfirmar(async () => {
          const r = await capturar(() =>
            contexto.ejecutar(A.id, sucursalesVisibles, { actor: ACTOR }),
          );
          visto.filas = r.ok;
          visto.error = r.error;
        });
      },
      { actor: ACTOR },
    );
    expect(visto.error).toBeUndefined();
    expect(visto.filas?.length).toBe(A.sucursales.length);
    expect((visto.filas ?? []).every((s) => s.empresa_id === A.id)).toBe(true);
  });
});
