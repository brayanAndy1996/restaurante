// spec: 007-inventario (pruebas protegidas)
//
// Ronda 5 de ataque adversarial contra 7a (ruta crítica P2), abrazo mortal de tres transacciones (criterio 21). Plan, "Decisiones
// tras la ronda 5": cualquier operación que necesite candados sobre `producto` y sobre modificadores o grupos de modificadores
// toma primero los de `producto` (ascendente por id, con el conjunto que conoce el cuerpo de la petición) y solo después los de
// modificadores y grupos. El `PATCH /carta/grupos-modificadores/:id` lo seguía al revés (el grupo y sus modificadores `FOR
// UPDATE` y después los productos ligados `FOR SHARE`); el armado del menú del día ya lo sigue bien.
//
// El ciclo, con M un menú del día por porciones y X el producto que liga una de sus opciones, con id menor que M:
// 1. un envío (o una anulación con "vuelve") que agota (o reactiva) X toma `FOR NO KEY UPDATE` sobre X y espera lo mismo sobre
//    M, que tiene el armado;
// 2. el armado del menú del día (`PUT /carta/sucursal/menu-del-dia/:id`) toma M y espera `FOR SHARE` sobre los modificadores,
//    que tiene el `PATCH` del grupo;
// 3. el `PATCH` del grupo tiene el grupo y sus modificadores y espera `FOR SHARE` sobre X, que tiene el envío.
//
// Reproducción determinista: un cliente aparte retiene `FOR UPDATE` un producto L0 de id menor que X, que el `PATCH` del grupo
// pide primero (le agrega una opción ligada a L0 y otra a X), así que queda esperando; entra el armado y queda esperando; entra
// el envío (o la anulación), agota (o reactiva) X y espera a M. Al soltar L0, las tres terminan bien (201, 200 y 200) y ninguna
// conexión de esta prueba recibe un `40P01` (medido como en las rondas 1 y 4, observando `Query.prototype.handleError` de `pg`).
// Hoy falla: el `PATCH` del grupo pide X cuando ya lo tiene el envío: abrazo mortal (`40P01`, que sale como 409).
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearEnCarta } from '../salon-critica/fabrica-p2';
import { anularItem } from '../salon-critica/fabrica-p3';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  crearMundo,
  enviarCrudo,
  enviarOk,
  exigirEstado,
  fallasDelKardex,
  fijarSaldos,
  llamar,
  ordenNueva,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
  type Res,
} from './fabrica-inventario';
import { dormir, retenerProducto, simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let retiene: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

/** `Query` de `pg` (la misma clase que usan Sequelize y los clientes de la prueba: un solo `pg` en el árbol). */
const Query = createRequire(__filename)('pg/lib/query') as {
  prototype: { handleError: (error: { code?: string }, conexion: unknown) => void };
};
const SQLSTATE_ABRAZO_MORTAL = '40P01';
const espiaErrores = vi.spyOn(Query.prototype, 'handleError');
/** Cuántos `40P01` recibieron las conexiones de este proceso desde el último `mockClear`. */
const abrazosPropios = (): number =>
  espiaErrores.mock.calls.filter(([error]) => error?.code === SQLSTATE_ABRAZO_MORTAL).length;

beforeEach(() => {
  espiaErrores.mockClear();
});

beforeAll(async () => {
  admin = await abrirCliente('admin');
  retiene = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 8 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await retiene?.query('ROLLBACK').catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await retiene?.end();
});

interface Escenario {
  /** El menú del día por porciones. */
  m: string;
  /** El producto que liga la opción 1 del menú: por porciones y con id menor que M. */
  x: string;
  /** Un producto de id menor que X, que retiene la prueba y que el `PATCH` del grupo pide primero. */
  l0: string;
  grupoId: string;
  opcion1: string;
  opcion2: string;
  productoOpcion2: string;
}

/** Un menú M con un grupo de dos opciones (la 1 liga X), con L0 < X < M, X y M con saldo 1 y el menú armado para hoy. */
async function armarEscenario(): Promise<Escenario> {
  const porcion = () => simpleDeRonda4(A(), { seVendeSolo: false, tipoControlStock: 'PORCIONES' });
  // Cinco candidatos: el menor es L0 y el segundo, X (así L0 < X siempre y M > X con buena probabilidad).
  const candidatos: string[] = [];
  for (let i = 0; i < 5; i++) candidatos.push(await porcion());
  candidatos.sort();
  const [l0, x] = candidatos as [string, string];
  const productoOpcion2 = await simpleDeRonda4(A(), { seVendeSolo: false });
  const grupo = await crearEnCarta(ctx, A().t.admin, '/carta/grupos-modificadores', {
    nombre: `Grupo menú R5 ${randomUUID().slice(0, 8)}`,
    seleccion: 'UNICA',
    obligatorio: true,
    modificadores: [
      { nombre: 'Opción 1', precioExtra: '0.00', productoId: x },
      { nombre: 'Opción 2', precioExtra: '0.00', productoId: productoOpcion2 },
    ],
  });
  const opcion1 = grupo.modificadores!.find((o) => o.nombre === 'Opción 1')!.id;
  const opcion2 = grupo.modificadores!.find((o) => o.nombre === 'Opción 2')!.id;
  let m: string | null = null;
  for (let intento = 0; intento < 60 && m === null; intento++) {
    const menu = await crearEnCarta(ctx, A().t.admin, '/carta/productos', {
      tipo: 'MENU_DEL_DIA',
      nombre: `Menú R5 ${randomUUID().slice(0, 8)}`,
      familiaId: A().carta.familiaId,
      precio: '12.00',
      tipoControlStock: 'PORCIONES',
      gruposModificadores: [grupo.id],
    });
    if (menu.id > x) m = menu.id;
  }
  if (m === null) throw new Error('No se logró un menú con id mayor que el de X');
  const armar = await llamar(ctx, A().t.adminS1, {
    metodo: 'put',
    ruta: `/carta/sucursal/menu-del-dia/${m}`,
    cuerpo: { opciones: [opcion1, opcion2] },
  });
  exigirEstado(armar, 200, 'armar el menú del día');
  await fijarSaldos(A(), { [m]: 1, [x]: 1 });
  return { m, x, l0, grupoId: grupo.id, opcion1, opcion2, productoOpcion2 };
}

/** El `PATCH` del grupo: agrega una opción ligada a L0 y otra ligada a X. Arranca de inmediato. */
const patchDelGrupo = (e: Escenario): Promise<Res> =>
  llamar(ctx, A().t.admin, {
    metodo: 'patch',
    ruta: `/carta/grupos-modificadores/${e.grupoId}`,
    cuerpo: {
      modificadores: [
        { id: e.opcion1, nombre: 'Opción 1', precioExtra: '0.00', productoId: e.x },
        { id: e.opcion2, nombre: 'Opción 2', precioExtra: '0.00', productoId: e.productoOpcion2 },
        { nombre: 'Extra A', precioExtra: '0.00', productoId: e.l0 },
        { nombre: 'Extra B', precioExtra: '0.00', productoId: e.x },
      ],
    },
  }).then((r) => r);

/** El armado del menú del día con las mismas opciones. Arranca de inmediato. */
const armarElMenu = (e: Escenario): Promise<Res> =>
  llamar(ctx, A().t.adminS1, {
    metodo: 'put',
    ruta: `/carta/sucursal/menu-del-dia/${e.m}`,
    cuerpo: { opciones: [e.opcion1, e.opcion2] },
  }).then((r) => r);

/**
 * Las tres operaciones en el orden que las hace competir: el `PATCH` del grupo (espera a L0), el armado (espera los
 * modificadores) y la operación de stock (`alStock`, que agota o reactiva X y espera a M). Después se suelta L0.
 */
async function ciclo(
  e: Escenario,
  alStock: () => Promise<Res>,
): Promise<{ grupo: Res; armado: Res; stock: Res }> {
  await retenerProducto(retiene, e.l0);
  try {
    const grupo = patchDelGrupo(e);
    await dormir(1500);
    const armado = armarElMenu(e);
    await dormir(1500);
    const stock = alStock();
    await dormir(3000);
    await retiene.query('COMMIT');
    const [g, a, s] = await Promise.all([grupo, armado, stock]);
    return { grupo: g, armado: a, stock: s };
  } finally {
    await retiene.query('ROLLBACK').catch(() => undefined);
  }
}

describe('ronda 5 · el PATCH de un grupo, el armado del menú del día y el stock no se abrazan', () => {
  it('un envío que agota X y M, el armado del menú y el PATCH del grupo que liga X terminan los tres (201, 200 y 200), sin ningún 40P01', async () => {
    const e = await armarEscenario();
    const ordenId = await ordenNueva(A());
    const { grupo, armado, stock } = await ciclo(e, () =>
      enviarCrudo(A(), [{ productoId: e.m, modificadorIds: [e.opcion1], cantidad: 1 }], {
        ordenId,
      }),
    );
    expect(abrazosPropios(), 'abrazos mortales (40P01) de esta prueba').toBe(0);
    expect(stock.status, `envío: ${stock.text}`).toBe(201);
    expect(armado.status, `armado: ${armado.text}`).toBe(200);
    expect(grupo.status, `PATCH del grupo: ${grupo.text}`).toBe(200);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('una anulación con "vuelve" que reactiva X y M, el armado del menú y el PATCH del grupo que liga X terminan los tres (201, 200 y 200), sin ningún 40P01', async () => {
    const e = await armarEscenario();
    // Primero se vende lo último: X y M quedan en 0 y agotados por el sistema.
    const enviado = await enviarOk(A(), [
      { productoId: e.m, modificadorIds: [e.opcion1], cantidad: 1 },
    ]);
    const { grupo, armado, stock } = await ciclo(e, () =>
      anularItem(ctx, A().t.supervisor, enviado.ordenId, enviado.items[0]!.id, {
        id: randomUUID(),
        cantidad: 1,
        motivo: 'No lo quiso',
        destinoStock: 'VUELVE',
      }).then((r) => r),
    );
    expect(abrazosPropios(), 'abrazos mortales (40P01) de esta prueba').toBe(0);
    expect(stock.status, `anulación: ${stock.text}`).toBe(201);
    expect(armado.status, `armado: ${armado.text}`).toBe(200);
    expect(grupo.status, `PATCH del grupo: ${grupo.text}`).toBe(200);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
