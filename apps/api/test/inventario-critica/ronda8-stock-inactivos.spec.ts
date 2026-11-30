// spec: 007-inventario (pruebas protegidas)
//
// Ronda 8 de ataque adversarial contra 7a (ruta crítica P4), falla 2 (criterios 36 y 46): `GET /inventario/stock` incluye los
// productos inactivos "con saldo distinto de 0", y `saldo` es el vigente. Plan, "Decisiones tras la ronda 8": el filtro se aplica
// sobre el saldo vigente (con el cierre pendiente aplicado) y no sobre el guardado, así que la lista no depende de si el barrido
// ya corrió (criterio 36: "el resultado es el mismo sin importar quién lo registre ni cuándo").
// Caso: una porción con la carga del día anterior que después se da de baja (inactiva). Pasada la hora de corte, con destino de
// sobrantes `MERMA` su saldo vigente es 0 aunque el guardado siga siendo 4: no se lista, antes y después del barrido. Con destino
// `DIA_SIGUIENTE`, o un producto por unidades (que no cierra), el saldo vigente sigue siendo el guardado y sí se lista.
// Hoy falla: antes del barrido la lista incluye la porción inactiva (con `saldo` 0), y después del barrido ya no.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearWorker, type WorkerEnvios } from '../../src/crear-worker';
import { EmpresasConsulta } from '../../src/modulos/plataforma';
import { modificarEnCarta } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  asentar,
  cargarOk,
  crearMundo,
  exigirEstado,
  fijarSaldos,
  llamar,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
let worker: WorkerEnvios;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  // Una fecha propia: otros archivos comparten la base y su stock queda fuera del barrido de esta empresa.
  ctx = await arrancarInventario({
    puerto: 'real',
    poolMax: 5,
    inicio: '2026-07-06T10:00:00-05:00',
  });
  mundo = await crearMundo(ctx);
  worker = await crearWorker({
    reloj: ctx.reloj,
    publicadorEventos: ctx.publicador,
    inventario: 'real',
  });
  vi.spyOn(worker.contexto.get(EmpresasConsulta), 'ids').mockResolvedValue([A().empresaId]);
});
afterAll(async () => {
  await worker?.cerrar();
  await ctx?.cerrar();
  await admin?.end();
});

async function listado(): Promise<{ productoId: string; saldo: number; activo: boolean }[]> {
  const res = await llamar(ctx, A().t.supervisor, { metodo: 'get', ruta: '/inventario/stock' });
  exigirEstado(res, 200, 'GET /inventario/stock');
  return res.body.productos as { productoId: string; saldo: number; activo: boolean }[];
}

const darDeBaja = (id: string) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${id}`, { activo: false });

describe('falla 2 · GET /inventario/stock decide por el saldo vigente a los productos inactivos', () => {
  it('una porción inactiva con la MERMA del cierre pendiente (vigente 0) no se lista, ni antes ni después del barrido', async () => {
    const p = await simpleDeRonda4(A(), { tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 4 }]);
    await darDeBaja(p);
    // Un día después de la hora de corte, sin barrido: el cierre está pendiente, no escrito.
    ctx.reloj.fijar('2026-07-07T05:30:00-05:00');
    await A().refrescarSesiones();
    const sinBarrido = (await listado()).map((x) => x.productoId);
    expect(sinBarrido).not.toContain(p);

    await worker.cierrePorciones.barrer();
    await asentar();
    expect((await listado()).map((x) => x.productoId)).not.toContain(p);
  });

  it('guarda: con destino DIA_SIGUIENTE el saldo vigente es el guardado y la porción inactiva sí se lista, con o sin barrido', async () => {
    ctx.reloj.fijar('2026-07-08T10:00:00-05:00');
    await A().refrescarSesiones();
    const p = await simpleDeRonda4(A(), {
      tipoControlStock: 'PORCIONES',
      destinoSobrantes: 'DIA_SIGUIENTE',
    });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 4 }]);
    await darDeBaja(p);
    ctx.reloj.fijar('2026-07-09T05:30:00-05:00');
    await A().refrescarSesiones();
    expect((await listado()).find((x) => x.productoId === p)).toMatchObject({
      saldo: 4,
      activo: false,
    });
    await worker.cierrePorciones.barrer();
    await asentar();
    expect((await listado()).find((x) => x.productoId === p)).toMatchObject({
      saldo: 4,
      activo: false,
    });
  });

  it('guarda: un producto por unidades inactivo con saldo se lista (las unidades no se cierran)', async () => {
    const p = await simpleDeRonda4(A(), { tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p]: 5 });
    await darDeBaja(p);
    expect((await listado()).find((x) => x.productoId === p)).toMatchObject({
      saldo: 5,
      activo: false,
    });
  });
});
