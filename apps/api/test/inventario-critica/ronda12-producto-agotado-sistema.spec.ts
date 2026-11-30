// spec: 007-inventario (pruebas protegidas)
//
// Seguimiento de la ronda 12 de ataque adversarial contra 7a (ruta crítica P4, trazabilidad de autor): la corrección de la ronda
// 12 dejó la fila de AUDITORÍA `marcar_agotado` a nombre del sistema cuando el agotado lo causa un cierre registrado en línea, pero
// la fila de `producto_agotado` misma seguía a nombre de la persona que disparó la operación: la auditoría decía "sistema" y la
// fila decía "el Supervisor". Plan, "Decisiones tras la ronda 12" (fila de seguimiento): `producto_agotado.creado_por_*` y
// `actualizado_por_*` también quedan a nombre del sistema (`sistema:cierre-porciones`, sin usuario, equipo ni superadministrador)
// cuando el agotado lo causa un cierre; si lo causa directamente una venta, un ajuste o una merma de una persona, siguen a nombre
// de esa persona.
// Los mismos escenarios de `ronda12-atribucion-agotado.spec.ts` (ajuste sin diferencia con el cierre vencido; anulación con
// "merma" de 51 productos, por encima del tope de 50) y las guardas.
// Hoy falla: la fila de `producto_agotado` del cierre en línea queda a nombre del Supervisor.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  ajustarOk,
  anularOrdenOk,
  arrancarInventario,
  cargarOk,
  crearMundo,
  enviarOk,
  fallasDelKardex,
  ordenNueva,
  SISTEMA_CIERRE,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let admin: Client;
let ctx: AppInventario;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

async function irA(iso: string): Promise<void> {
  ctx.reloj.fijar(iso);
  await A().refrescarSesiones();
}

const porcion = () => simpleDeRonda4(A(), { seVendeSolo: true, tipoControlStock: 'PORCIONES' });

/** La fila de `producto_agotado` de un producto en S1, con sus columnas de trazabilidad. */
async function filaAgotado(productoId: string): Promise<Libre> {
  const { rows } = await admin.query(
    `SELECT creado_por_usuario_id, creado_por_equipo_id, creado_por_superadministrador_id, creado_por_sistema,
            actualizado_por_usuario_id, actualizado_por_equipo_id, actualizado_por_superadministrador_id,
            actualizado_por_sistema
       FROM producto_agotado WHERE sucursal_id = $1 AND producto_id = $2`,
    [A().S1, productoId],
  );
  expect(rows, `fila de producto_agotado de ${productoId}`).toHaveLength(1);
  return rows[0] as Libre;
}

const aNombreDelSistema = {
  creado_por_sistema: SISTEMA_CIERRE,
  creado_por_usuario_id: null,
  creado_por_equipo_id: null,
  creado_por_superadministrador_id: null,
  actualizado_por_sistema: SISTEMA_CIERRE,
  actualizado_por_usuario_id: null,
  actualizado_por_equipo_id: null,
  actualizado_por_superadministrador_id: null,
};

describe('seguimiento de la ronda 12 · producto_agotado del cierre en línea queda a nombre del sistema', () => {
  it('un ajuste sin diferencia sobre un producto con el cierre vencido: su fila de producto_agotado es del sistema', async () => {
    await irA('2026-11-03T10:00:00-05:00');
    const p = await porcion();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);
    await irA('2026-11-04T05:10:00-05:00');
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]);

    expect(await agotadoDe(admin, A().S1, p)).toEqual({ hasta: 'REACTIVAR', origen: 'SIN_STOCK' });
    expect(await filaAgotado(p)).toMatchObject(aNombreDelSistema);
  });

  it('una anulación con "merma" de 51 productos con el cierre vencido (el cierre en línea): las 51 filas de producto_agotado son del sistema', async () => {
    await irA('2026-11-05T10:00:00-05:00');
    const ids: string[] = [];
    for (let i = 0; i < 51; i++) ids.push(await porcion());
    for (let desde = 0; desde < ids.length; desde += 50) {
      await cargarOk(
        ctx,
        A().t.cocina,
        ids.slice(desde, desde + 50).map((productoId) => ({ productoId, cantidad: 3 })),
      );
    }
    const ordenId = await ordenNueva(A());
    for (let desde = 0; desde < ids.length; desde += 50) {
      await enviarOk(
        A(),
        ids
          .slice(desde, desde + 50)
          .map((productoId) => ({ productoId, modificadorIds: [], cantidad: 1 })),
        { ordenId },
      );
    }
    await irA('2026-11-06T05:10:00-05:00');
    await anularOrdenOk(ctx, A().t.supervisor, ordenId, 'MERMA');

    for (const id of ids) expect(await filaAgotado(id), id).toMatchObject(aNombreDelSistema);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('un ajuste de dos líneas: la fila del producto con el cierre vencido es del sistema y la del que baja a 0 por la diferencia, del Supervisor', async () => {
    await irA('2026-11-07T10:00:00-05:00');
    const conCierre = await porcion();
    const porDiferencia = await porcion();
    await cargarOk(ctx, A().t.cocina, [{ productoId: conCierre, cantidad: 5 }]);
    await irA('2026-11-08T05:05:00-05:00');
    await cargarOk(ctx, A().t.cocina, [{ productoId: porDiferencia, cantidad: 4 }]);
    await irA('2026-11-08T05:10:00-05:00');
    await ajustarOk(ctx, A().t.supervisor, [
      { productoId: conCierre, cantidadContada: 0 },
      { productoId: porDiferencia, cantidadContada: 0 },
    ]);

    expect(await filaAgotado(conCierre)).toMatchObject(aNombreDelSistema);
    const persona = await filaAgotado(porDiferencia);
    expect(persona).toMatchObject({
      creado_por_usuario_id: A().personas.supervisor.id,
      creado_por_sistema: null,
      actualizado_por_usuario_id: A().personas.supervisor.id,
      actualizado_por_sistema: null,
    });
  });

  it('guarda: un ajuste que deja un producto en 0 por su propia diferencia (sin cierre) deja su producto_agotado a nombre del Supervisor', async () => {
    await irA('2026-11-09T10:00:00-05:00');
    const p = await porcion();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 4 }]);
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]);

    expect(await filaAgotado(p)).toMatchObject({
      creado_por_usuario_id: A().personas.supervisor.id,
      creado_por_sistema: null,
      creado_por_equipo_id: null,
      creado_por_superadministrador_id: null,
    });
  });
});
