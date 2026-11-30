// spec: 007-inventario (pruebas protegidas)
//
// Ronda 6 de ataque adversarial contra 7a (ruta crítica de aislamiento entre empresas, criterio 21 y 59): los candados consultivos
// de producto y de grupo de modificadores del `PATCH` de carta deben llevar la empresa en su clave. Plan, "Decisiones tras la
// ronda 6": sin la empresa, una empresa puede quedar esperando a la transacción de otra con solo conocer un id (la carta web
// expone los ids de los productos): una fuga de información (por el tiempo de espera) y de recursos, aunque nunca de datos.
//
// Reproducción determinista: la empresa B hace un `PATCH` de uno de sus productos (o de un grupo) y queda esperando, con su
// candado consultivo tomado, porque otro cliente retiene `FOR KEY SHARE` la fila. Mientras tanto la empresa A hace un `PATCH` con
// el MISMO id, que para A no existe: debe responder 404 casi de inmediato, sin esperar a la transacción de B (que se libera
// mucho después). Cuando se libera la fila, el `PATCH` de B sigue su curso normal (200).
// Hoy falla: el candado consultivo es el mismo para las dos empresas, así que A espera a que B termine antes de recibir el 404.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  crearMundo,
  esperarError,
  llamar,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
  type Res,
} from './fabrica-inventario';
import { dormir, patchProducto, simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

/** Cuánto retiene la prueba la fila de B desde que arranca la petición de A: A no debe tardar nada parecido. */
const RETENCION_MS = 4000;
/** Cota de la respuesta de A: muy por debajo de la retención (con la espera por el candado de B tardaría ~4 s). */
const COTA_MS = 1500;

let ctx: AppInventario;
let retiene: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const B = (): MundoEmpresa => mundo.B!;

beforeAll(async () => {
  retiene = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 6 });
  mundo = await crearMundo(ctx, { conB: true });
});
afterAll(async () => {
  await retiene?.query('ROLLBACK').catch(() => undefined);
  await ctx?.cerrar();
  await retiene?.end();
});

/**
 * B queda esperando (con su candado consultivo) porque `retiene` tiene `FOR KEY SHARE` la fila `tabla.id`; A hace su `PATCH`
 * con el mismo id y se mide cuánto tarda; después se suelta la fila y se espera el `PATCH` de B.
 */
async function parDeEmpresas(
  tabla: 'producto' | 'grupo_modificadores',
  id: string,
  deB: () => Promise<Res>,
  deA: () => Promise<Res>,
): Promise<{ a: Res; tardoA: number; b: Res }> {
  await retiene.query('BEGIN');
  await retiene.query(`SELECT id FROM ${tabla} WHERE id = $1 FOR KEY SHARE`, [id]);
  try {
    const peticionB = deB();
    await dormir(1000);
    const liberacion = setTimeout(() => {
      void retiene.query('ROLLBACK').catch(() => undefined);
    }, RETENCION_MS);
    const inicio = Date.now();
    const a = await deA();
    const tardoA = Date.now() - inicio;
    clearTimeout(liberacion);
    await retiene.query('ROLLBACK').catch(() => undefined);
    const b = await peticionB;
    return { a, tardoA, b };
  } finally {
    await retiene.query('ROLLBACK').catch(() => undefined);
  }
}

describe('ronda 6 · los candados consultivos de carta no hacen esperar a una empresa por otra', () => {
  it('un PATCH de producto de B retenido no hace esperar al PATCH de A con el mismo id: 404 casi de inmediato, y B termina bien (200)', async () => {
    const productoDeB = await simpleDeRonda4(B());
    const { a, tardoA, b } = await parDeEmpresas(
      'producto',
      productoDeB,
      () => patchProducto(B(), productoDeB, { precio: '9.00' }),
      () => patchProducto(A(), productoDeB, { precio: '9.00' }),
    );
    esperarError(a, 404, 'NO_ENCONTRADO');
    expect(tardoA, `A tardó ${tardoA} ms en recibir el 404`).toBeLessThan(COTA_MS);
    expect(b.status, `PATCH de B: ${b.text}`).toBe(200);
  });

  it('un PATCH de grupo de B retenido no hace esperar al PATCH de A con el mismo id de grupo: 404 casi de inmediato, y B termina bien (200)', async () => {
    const grupoDeB = (
      await crearEnCarta(ctx, B().t.admin, '/carta/grupos-modificadores', {
        nombre: `Grupo R6 ${randomUUID().slice(0, 8)}`,
        seleccion: 'UNICA',
        obligatorio: false,
        modificadores: [{ nombre: 'Opción', precioExtra: '0.00' }],
      })
    ).id;
    const { a, tardoA, b } = await parDeEmpresas(
      'grupo_modificadores',
      grupoDeB,
      () =>
        llamar(ctx, B().t.admin, {
          metodo: 'patch',
          ruta: `/carta/grupos-modificadores/${grupoDeB}`,
          cuerpo: { nombre: `Grupo B ${randomUUID().slice(0, 8)}` },
        }).then((r) => r),
      () =>
        llamar(ctx, A().t.admin, {
          metodo: 'patch',
          ruta: `/carta/grupos-modificadores/${grupoDeB}`,
          cuerpo: { nombre: `Grupo A ${randomUUID().slice(0, 8)}` },
        }).then((r) => r),
    );
    esperarError(a, 404, 'NO_ENCONTRADO');
    expect(tardoA, `A tardó ${tardoA} ms en recibir el 404`).toBeLessThan(COTA_MS);
    expect(b.status, `PATCH de B: ${b.text}`).toBe(200);
  });
});
