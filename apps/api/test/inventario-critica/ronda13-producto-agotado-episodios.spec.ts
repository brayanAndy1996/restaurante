// spec: 007-inventario (pruebas protegidas)
//
// Ronda 13 de ataque adversarial contra 7a (ruta crítica P4, trazabilidad de autor), reflejo de la falla de la ronda 12. Plan,
// "Decisiones tras la ronda 13": en `producto_agotado` cada escritura (`INSERT` o `UPDATE`) deja `creado_por_*` IGUAL a
// `actualizado_por_*` de esa misma escritura, sea el actor el sistema o una persona: cada agotado es un episodio nuevo (agotar,
// vencer o reactivar, agotar de nuevo), no la edición continua de un mismo hecho. Antes, una fila que el sistema había agotado y se
// reutilizaba después para el agotado de una persona (por un agotado manual de Cocina o por una venta) conservaba el
// `creado_por_sistema` del episodio anterior.
// - Sistema → persona: un cierre en línea agota la porción (fila del sistema); Cocina la marca agotada a mano (la fila pasa a
//   Cocina); al día siguiente ese agotado vence, se carga y se vende todo y el agotado por stock lo causa el Mozo (la fila pasa al
//   Mozo, con `causado_por_sistema` nulo): en cada paso `creado_por_*` es igual a `actualizado_por_*` y refleja a la persona.
// - Persona → sistema: un agotado manual vencido y un cierre en línea que vuelve a agotar la porción: la fila queda del sistema.
// - Guarda: el sistema desde cero (sin fila previa) sigue quedando del sistema, con `causado_por_sistema`.
// Hoy falla el primer caso: la fila reutilizada conserva el `creado_por_sistema` del episodio anterior.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { agotar } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  ajustarOk,
  arrancarInventario,
  cargarOk,
  crearMundo,
  enviarOk,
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

async function filaAgotado(productoId: string): Promise<Libre> {
  const { rows } = await admin.query(
    `SELECT hasta, origen, creado_por_usuario_id, creado_por_equipo_id, creado_por_superadministrador_id,
            creado_por_sistema, actualizado_por_usuario_id, actualizado_por_equipo_id,
            actualizado_por_superadministrador_id, actualizado_por_sistema, causado_por_sistema
       FROM producto_agotado WHERE sucursal_id = $1 AND producto_id = $2`,
    [A().S1, productoId],
  );
  expect(rows, `fila de producto_agotado de ${productoId}`).toHaveLength(1);
  return rows[0] as Libre;
}

/** `creado_por_*` es igual a `actualizado_por_*`, y los dos son el actor dado. */
function delActor(fila: Libre, actor: { usuario: string | null; sistema: string | null }) {
  expect(fila).toMatchObject({
    creado_por_usuario_id: actor.usuario,
    creado_por_sistema: actor.sistema,
    creado_por_equipo_id: null,
    creado_por_superadministrador_id: null,
    actualizado_por_usuario_id: actor.usuario,
    actualizado_por_sistema: actor.sistema,
    actualizado_por_equipo_id: null,
    actualizado_por_superadministrador_id: null,
  });
}

const delSistema = { usuario: null, sistema: SISTEMA_CIERRE };

describe('ronda 13 · producto_agotado: creado_por y actualizado_por reflejan siempre el agotado actual', () => {
  it('sistema → persona: la fila que agotó el cierre pasa a Cocina por el agotado manual y al Mozo por el agotado de una venta', async () => {
    await irA('2026-11-03T10:00:00-05:00');
    const p = await porcion();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);

    // El cierre en línea (un ajuste sin diferencia del Supervisor) agota la porción: la fila es del sistema.
    await irA('2026-11-04T05:10:00-05:00');
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]);
    let fila = await filaAgotado(p);
    delActor(fila, delSistema);
    expect(fila.causado_por_sistema).toBe(SISTEMA_CIERRE);

    // Cocina la marca agotada a mano: la misma fila pasa a ser de Cocina, entera.
    await agotar(ctx, A().t.cocina, p);
    fila = await filaAgotado(p);
    expect(fila.origen).toBe('MANUAL');
    delActor(fila, { usuario: A().personas.cocina.id, sistema: null });
    expect(fila.causado_por_sistema).toBeNull();

    // Al día siguiente el agotado manual venció (la fila sigue ahí): se carga y el Mozo vende todo.
    await irA('2026-11-05T10:00:00-05:00');
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 3 }]);
    await enviarOk(A(), [{ productoId: p, modificadorIds: [], cantidad: 3 }]);
    expect(await agotadoDe(admin, A().S1, p)).toEqual({ hasta: 'REACTIVAR', origen: 'SIN_STOCK' });
    fila = await filaAgotado(p);
    delActor(fila, { usuario: A().personas.mozo.id, sistema: null });
    expect(fila.causado_por_sistema).toBeNull();
  });

  it('persona → sistema: un agotado manual vencido y un cierre en línea que vuelve a agotar la porción dejan la fila del sistema', async () => {
    await irA('2026-11-06T10:00:00-05:00');
    const p = await porcion();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);
    await agotar(ctx, A().t.cocina, p);
    delActor(await filaAgotado(p), { usuario: A().personas.cocina.id, sistema: null });

    // Al día siguiente el agotado manual venció y el cierre del día 6 deja la porción en 0 y la agota por el sistema.
    await irA('2026-11-07T05:10:00-05:00');
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]);
    expect(await agotadoDe(admin, A().S1, p)).toEqual({ hasta: 'REACTIVAR', origen: 'SIN_STOCK' });
    const fila = await filaAgotado(p);
    delActor(fila, delSistema);
    expect(fila.causado_por_sistema).toBe(SISTEMA_CIERRE);
  });

  it('guarda: el sistema desde cero (sin fila previa) deja la fila del sistema, con causado_por_sistema', async () => {
    await irA('2026-11-08T10:00:00-05:00');
    const p = await porcion();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);
    await irA('2026-11-09T05:10:00-05:00');
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]);
    const fila = await filaAgotado(p);
    delActor(fila, delSistema);
    expect(fila.causado_por_sistema).toBe(SISTEMA_CIERRE);
  });
});
