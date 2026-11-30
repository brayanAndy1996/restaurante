// spec: 007-inventario (pruebas protegidas)
//
// Ronda 12 de ataque adversarial contra 7a (ruta crítica P4, auditoría y trazabilidad de autor), criterios 36, 56 y 57: el
// agotado automático (`marcar_agotado`) se audita con el actor del movimiento que CAUSÓ la transición a 0 dentro del lote que
// registra `MovimientosDeStock`. Plan, "Decisiones tras la ronda 12": si la causó un `CIERRE_DIA`, el actor es el sistema
// (`sistema:cierre-porciones`), sin sesión, aunque el cierre se registre en línea dentro de la transacción de una persona (junto a
// su ajuste, o porque la operación superó el tope de 50 productos y el cierre no pudo resolverse aparte); si la causó una venta,
// un ajuste, una merma o una devolución, es el actor real de esa operación. El mismo cierre no se ve distinto en la auditoría
// según quién lo registre (criterio 36).
// - Un ajuste por conteo sin diferencia para un producto con el cierre vencido: el cierre se registra en línea y su agotado es del
//   sistema, con `sesion_id` nulo, no del Supervisor que hizo el ajuste.
// - Una anulación con "merma" de más de 50 productos con el cierre vencido (el cierre en línea): la transición a 0 de cada uno es
//   del cierre (la devolución y la merma de la anulación se compensan), así que los 51 `marcar_agotado` son del sistema.
// - Un ajuste con dos líneas, una con el cierre vencido y otra que baja a 0 por la diferencia del conteo: la primera es del
//   sistema y la segunda del Supervisor.
// - Guarda: un ajuste que deja un producto en 0 por su propia diferencia (sin cierre) sigue auditado al Supervisor.
// Hoy fallan los tres primeros: el agotado del cierre en línea queda a nombre del Supervisor y con su sesión.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  ajustarOk,
  anularOrdenOk,
  arrancarInventario,
  auditoriaDe,
  cargarOk,
  crearMundo,
  enviarOk,
  fallasDelKardex,
  kardexDe,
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

/** Las filas `marcar_agotado` de los productos dados, por producto. */
async function marcasDe(ids: string[]): Promise<Map<string, Libre>> {
  const filas = (await auditoriaDe(admin, A().empresaId, 'marcar_agotado')).filter((f) =>
    ids.includes(String(f.entidad_id)),
  );
  const porProducto = new Map<string, Libre>();
  for (const f of filas) {
    expect(
      porProducto.has(String(f.entidad_id)),
      `una sola fila por producto ${f.entidad_id}`,
    ).toBe(false);
    porProducto.set(String(f.entidad_id), f);
  }
  return porProducto;
}

const delSistema = {
  actor_sistema: SISTEMA_CIERRE,
  actor_usuario_id: null,
  sesion_id: null,
};

describe('ronda 12 · el agotado del cierre registrado en línea se audita al sistema, sin sesión', () => {
  it('un ajuste sin diferencia sobre un producto con el cierre vencido: su marcar_agotado es del sistema y no del Supervisor', async () => {
    await irA('2026-11-03T10:00:00-05:00');
    const p = await porcion();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);
    await irA('2026-11-04T05:10:00-05:00');

    // Con el cierre aplicado la porción vale 0: contarla en 0 no cambia nada, pero el cierre se registra en línea.
    const operacion = await ajustarOk(ctx, A().t.supervisor, [
      { productoId: p, cantidadContada: 0 },
    ]);
    expect(operacion.lineas).toEqual([
      expect.objectContaining({ productoId: p, cantidad: 0, saldoAntes: 0, saldoDespues: 0 }),
    ]);
    expect((await kardexDe(admin, A().S1, p)).map((f) => [f.tipo, f.cantidad, f.origen])).toEqual([
      ['CARGA', 5, 'CARGA'],
      ['MERMA', -5, 'CIERRE_DIA'],
    ]);
    expect(await agotadoDe(admin, A().S1, p)).toEqual({ hasta: 'REACTIVAR', origen: 'SIN_STOCK' });
    expect((await marcasDe([p])).get(p)).toMatchObject(delSistema);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('una anulación con "merma" de 51 productos con el cierre vencido (el cierre en línea): los 51 marcar_agotado son del sistema', async () => {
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

    // Cada producto terminó en 0 (cierre de 2, devolución de 1 y merma de 1) y quedó agotado por el sistema.
    const marcas = await marcasDe(ids);
    expect(marcas.size).toBe(51);
    for (const id of ids) {
      expect(await agotadoDe(admin, A().S1, id), id).toEqual({
        hasta: 'REACTIVAR',
        origen: 'SIN_STOCK',
      });
      expect(marcas.get(id), id).toMatchObject(delSistema);
    }
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('un ajuste de dos líneas: la del cierre vencido se audita al sistema y la que baja a 0 por la diferencia del conteo, al Supervisor', async () => {
    await irA('2026-11-07T10:00:00-05:00');
    const conCierre = await porcion();
    const porDiferencia = await porcion();
    await cargarOk(ctx, A().t.cocina, [{ productoId: conCierre, cantidad: 5 }]);
    // La segunda se carga ya en el día nuevo (después de la hora de corte): no tiene cierre pendiente.
    await irA('2026-11-08T05:05:00-05:00');
    await cargarOk(ctx, A().t.cocina, [{ productoId: porDiferencia, cantidad: 4 }]);
    await irA('2026-11-08T05:10:00-05:00');
    await ajustarOk(ctx, A().t.supervisor, [
      { productoId: conCierre, cantidadContada: 0 },
      { productoId: porDiferencia, cantidadContada: 0 },
    ]);

    const marcas = await marcasDe([conCierre, porDiferencia]);
    expect(marcas.get(conCierre)).toMatchObject(delSistema);
    expect(marcas.get(porDiferencia)).toMatchObject({
      actor_usuario_id: A().personas.supervisor.id,
      actor_sistema: null,
    });
    expect(marcas.get(porDiferencia)!.sesion_id).not.toBeNull();
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('guarda: un ajuste que deja un producto en 0 por su propia diferencia (sin cierre) sigue auditado al Supervisor, con su sesión', async () => {
    await irA('2026-11-09T10:00:00-05:00');
    const p = await porcion();
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 4 }]);
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]);

    const fila = (await marcasDe([p])).get(p)!;
    expect(fila).toMatchObject({
      actor_usuario_id: A().personas.supervisor.id,
      actor_sistema: null,
    });
    expect(fila.sesion_id).not.toBeNull();
    expect(await agotadoDe(admin, A().S1, p)).toEqual({ hasta: 'REACTIVAR', origen: 'SIN_STOCK' });
  });
});
