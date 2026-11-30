// spec: 007-inventario (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 7a (ruta crítica P2), falla 1 con el barrido (criterios 35, 36, 37 y 16): el barrido del
// cierre (`CierrePorciones.barrer()`) y el `PATCH` de `tipoControlStock` de un producto con un cierre pendiente. Plan,
// "Decisiones tras la ronda 2": el barrido toma el mismo candado `FOR KEY SHARE` sobre `producto` que las demás operaciones, y el
// `PATCH` registra primero el cierre pendiente (con su movimiento y fecha reales) y solo entonces limpia el día del saldo.
// El resultado debe ser el mismo sin importar quién llegue primero (criterio 36: "el resultado es el mismo sin importar quién lo
// registre ni cuándo"): el saldo del día anterior se mermea una sola vez (MERMA de `CIERRE_DIA` a la hora de corte), el saldo
// queda en 0, el producto, ya UNIDADES, no queda agotado por el sistema y la fila no guarda día de saldo.
// - Pares en serie, en los dos órdenes (barrido y después `PATCH`, y al revés): el mismo estado final.
// - A la vez, con un bloqueo artificial determinista: un cliente aparte retiene la fila de la empresa, así que el barrido, que
//   ya leyó el tipo vigente (porción) y retiene la fila de stock, queda esperando su primera escritura; entonces entra el
//   `PATCH` a UNIDADES y al soltar la fila los dos terminan. Mismo estado final.
// Hoy fallan: el `PATCH` limpia el día del saldo sin registrar el cierre (el saldo reaparece completo) y el barrido que ya
// leyó el tipo viejo deja un agotado `SIN_STOCK` huérfano.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearWorker, type WorkerEnvios } from '../../src/crear-worker';
import { EmpresasConsulta } from '../../src/modulos/plataforma';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  asentar,
  cargarOk,
  crearMundo,
  fallasDelKardex,
  filaDeStock,
  kardexDe,
  llamar,
  saldoDe,
  SISTEMA_CIERRE,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let externo: Client;
let mundo: Mundo;
let worker: WorkerEnvios;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

const dormir = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

/** Mueve el reloj de la API (y el del worker, que es el mismo) y vuelve a abrir las sesiones. */
async function irA(iso: string): Promise<void> {
  ctx.reloj.fijar(iso);
  await A().refrescarSesiones();
}

beforeAll(async () => {
  admin = await abrirCliente('admin');
  externo = await abrirCliente('admin');
  // Una fecha propia: otros archivos comparten la base y no deben entrar en el barrido de esta empresa.
  ctx = await arrancarInventario({
    puerto: 'real',
    poolMax: 6,
    inicio: '2026-05-04T10:00:00-05:00',
  });
  mundo = await crearMundo(ctx);
  worker = await crearWorker({
    reloj: ctx.reloj,
    publicadorEventos: ctx.publicador,
    inventario: 'real',
  });
  // El barrido solo recorre la empresa de esta prueba.
  vi.spyOn(worker.contexto.get(EmpresasConsulta), 'ids').mockResolvedValue([A().empresaId]);
});
afterAll(async () => {
  await externo?.query('ROLLBACK').catch(() => undefined);
  await worker?.cerrar();
  await ctx?.cerrar();
  await admin?.end();
  await externo?.end();
});

/** Una porción con `cantidad` cargada el día 4 de mayo; el reloj queda después de la hora de corte del día 5. */
async function porcionConCierrePendiente(cantidad: number): Promise<string> {
  await irA('2026-05-04T10:00:00-05:00');
  const p = await crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(c(), {
      nombre: `Barrido ${randomUUID().slice(0, 8)}`,
      precio: '3.00',
      tipoControlStock: 'PORCIONES',
    }),
  );
  await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad }]);
  await irA('2026-05-05T05:10:00-05:00');
  return p.id;
}

const patchAUnidades = (id: string) =>
  llamar(ctx, A().t.admin, {
    metodo: 'patch',
    ruta: `/carta/productos/${id}`,
    cuerpo: { tipoControlStock: 'UNIDADES' },
  }).then((r) => r);

/** El estado final que no debe depender de quién gane. */
async function esperarEstadoFinal(id: string, cantidad: number): Promise<void> {
  expect(await saldoDe(admin, A().S1, id)).toBe(0);
  const cierres = (await kardexDe(admin, A().S1, id)).filter((f) => f.origen === 'CIERRE_DIA');
  expect(cierres).toHaveLength(1);
  expect(cierres[0]).toMatchObject({
    tipo: 'MERMA',
    cantidad: -cantidad,
    saldo: 0,
    dia_operativo: '2026-05-04',
    dia_cerrado: '2026-05-04',
    creado_por_sistema: SISTEMA_CIERRE,
  });
  expect(cierres[0]!.fecha.toISOString()).toBe(new Date('2026-05-05T05:00:00-05:00').toISOString());
  // Ya es UNIDADES: las unidades no se agotan solas y no guardan día de saldo.
  expect(await agotadoDe(admin, A().S1, id)).toBeNull();
  expect((await filaDeStock(admin, A().S1, id))?.dia_saldo).toBeNull();
  expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
}

describe('falla 1 · el barrido y el PATCH de tipoControlStock con un cierre pendiente dan el mismo resultado', () => {
  it('el barrido primero y el PATCH después: una sola MERMA de cierre, saldo 0, sin agotado huérfano ni día de saldo', async () => {
    const id = await porcionConCierrePendiente(6);
    await worker.cierrePorciones.barrer();
    await asentar();
    const res = await patchAUnidades(id);
    expect(res.status, res.text).toBe(200);
    await esperarEstadoFinal(id, 6);
  });

  it('el PATCH primero y el barrido después: el mismo estado final (el PATCH registra el cierre que ya correspondía)', async () => {
    const id = await porcionConCierrePendiente(5);
    const res = await patchAUnidades(id);
    expect(res.status, res.text).toBe(200);
    await worker.cierrePorciones.barrer();
    await asentar();
    await esperarEstadoFinal(id, 5);
  });

  it('el barrido y el PATCH a la vez, con el barrido esperando su primera escritura: el mismo estado final', async () => {
    const id = await porcionConCierrePendiente(4);
    await externo.query('BEGIN');
    await externo.query('SELECT id FROM empresa WHERE id = $1 FOR UPDATE', [A().empresaId]);
    try {
      // El barrido toma la fila de stock vencida, lee el tipo vigente (porción) y espera para escribir el cierre.
      const barrido = worker.cierrePorciones.barrer();
      barrido.catch(() => undefined);
      await dormir(1500);
      const patch = patchAUnidades(id);
      await dormir(1500);
      await externo.query('ROLLBACK');
      const [, res] = await Promise.all([barrido, patch]);
      expect(res.status, res.text).toBe(200);
    } finally {
      await externo.query('ROLLBACK').catch(() => undefined);
    }
    await asentar();
    await esperarEstadoFinal(id, 4);
  });

  it('un producto que sigue siendo PORCIONES se cierra igual con el barrido (el PATCH de otro campo no cambia nada)', async () => {
    const id = await porcionConCierrePendiente(3);
    await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${id}`, { precio: '4.00' });
    await worker.cierrePorciones.barrer();
    await asentar();
    expect(await saldoDe(admin, A().S1, id)).toBe(0);
    const cierres = (await kardexDe(admin, A().S1, id)).filter((f) => f.origen === 'CIERRE_DIA');
    expect(cierres.map((f) => [f.tipo, f.cantidad, f.saldo])).toEqual([['MERMA', -3, 0]]);
    // Sigue siendo una porción: el cierre la deja agotada por el sistema (criterio 35).
    expect(await agotadoDe(admin, A().S1, id)).toEqual({ hasta: 'REACTIVAR', origen: 'SIN_STOCK' });
  });
});
