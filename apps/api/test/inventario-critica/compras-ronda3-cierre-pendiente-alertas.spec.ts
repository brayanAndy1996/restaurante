// spec: 007-inventario (pruebas protegidas)
//
// Ronda 3 de ataque adversarial contra 7b, fallas R3-F2 y R3-F1 (criterios 36, 87, 88 y 89). El saldo vigente de un producto
// por porciones con un cierre `MERMA` pendiente (pasó la hora de corte y nadie lo registró) ya tiene el cierre aplicado:
// `GET /inventario/stock` muestra saldo 0 y `bajoMinimo`, y `GET /inventario/alertas` lo lista. El aviso `inventario.alerta`
// se mide con ese mismo saldo vigente, no con el saldo guardado, así que el estado "antes" de una operación es "bajo mínimo".
// - R3-F2: una carga que lo deja sobre el mínimo, o quitar el mínimo, lo saca de las alertas y publica exactamente un
//   `bajoMinimo: false` en la sala de la sucursal. Se admite que antes salga un `true` por el cierre que la propia operación
//   registra (`[false]` o `[true, false]`), pero no ningún aviso ni que el último sea `true`. Control: si el barrido ya había
//   registrado el cierre, la misma carga publica exactamente `[false]`.
// - R3-F1: un `PATCH /carta/productos/:id` que cambia `tipoControlStock` y `destinoSobrantes` a la vez saca al producto de las
//   alertas (con `SIN_CONTROL` nunca está bajo mínimo) y publica exactamente un `false`. De este caso solo se afirman los
//   eventos y la coherencia entre `GET alertas`, `stock.bajoMinimo` y el último evento; qué destino gobierna el cierre
//   pendiente cuando el destino cambia en el mismo `PATCH` (y por tanto el saldo final) es comportamiento de 7a que no se
//   decide aquí.
// Hoy falla: la operación no publica nada y el producto desaparece de la lista de alertas.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearWorker, type WorkerEnvios } from '../../src/crear-worker';
import { EmpresasConsulta } from '../../src/modulos/plataforma';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import {
  arrancarInventario,
  cargarOk,
  conEventos,
  crearMundo,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { alertasCrudo, fijarMinimoOk, stockDeSucursal } from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let mundo: Mundo;
let worker: WorkerEnvios;
const A = (): MundoEmpresa => mundo.A;

// El reloj arranca el 3 de noviembre a las 10:00; "el día siguiente" lo pasa a las 10:00 del día que sigue (ya pasó la hora de
// corte y nadie corrió el barrido).
let dia = 3;
async function diaSiguiente(): Promise<void> {
  dia += 1;
  ctx.reloj.fijar(`2026-11-${String(dia).padStart(2, '0')}T10:00:00-05:00`);
  await A().refrescarSesiones();
}

beforeAll(async () => {
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 8 });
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
  await worker?.cerrar();
  await ctx?.cerrar();
});

const salaS1 = () => ({ tipo: 'sucursal', sucursalId: A().S1 });

/** Los avisos de alerta de un producto, en el orden en que se publicaron. */
const avisosDe = (
  eventos: { nombre: string; datos: Libre; sala?: unknown; empresaId?: string }[],
  p: string,
) => eventos.filter((ev) => ev.nombre === 'inventario.alerta' && ev.datos.productoId === p);
const valoresDe = (eventos: Parameters<typeof avisosDe>[0], p: string): boolean[] =>
  avisosDe(eventos, p).map((ev) => ev.datos.bajoMinimo as boolean);

async function enAlertas(p: string): Promise<Libre | undefined> {
  const res = await alertasCrudo(ctx, A().t.supervisor);
  expect(res.status).toBe(200);
  return (res.body.alertas as Libre[]).find((x) => x.productoId === p);
}

async function filaDeStock(p: string): Promise<Libre | undefined> {
  const stock = await stockDeSucursal(ctx, A().t.supervisor);
  return (stock.productos as Libre[]).find((x) => x.productoId === p);
}

/**
 * Un producto por porciones con destino `MERMA`, 20 cargadas, mínimo 10, y el reloj a las 10:00 del día siguiente sin que
 * corra el barrido: el cierre `MERMA` queda pendiente, el saldo vigente es 0 y el producto figura en las alertas.
 */
async function conCierrePendiente(): Promise<string> {
  const p = (
    await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Cierre pendiente ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'PORCIONES',
        destinoSobrantes: 'MERMA',
      }),
    )
  ).id;
  await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 20 }]);
  await fijarMinimoOk(ctx, A().t.supervisor, p, 10);
  await diaSiguiente();
  // El punto de partida: el cierre pendiente ya cuenta en el stock y en las alertas.
  expect(await filaDeStock(p)).toMatchObject({ saldo: 0, stockMinimo: 10, bajoMinimo: true });
  expect(await enAlertas(p)).toMatchObject({ productoId: p, saldo: 0, stockMinimo: 10 });
  return p;
}

/** Los avisos admitidos cuando la operación registra el cierre y saca al producto de las alertas: `[false]` o `[true, false]`. */
function exigirSalidaDeAlertas(eventos: Parameters<typeof avisosDe>[0], p: string): void {
  const valores = valoresDe(eventos, p);
  expect(
    [[false], [true, false]],
    `avisos publicados: ${JSON.stringify(valores)} (se esperaba [false] o [true, false])`,
  ).toContainEqual(valores);
  const avisos = avisosDe(eventos, p);
  const ultimo = avisos[avisos.length - 1]!;
  expect(ultimo.datos).toEqual({ sucursalId: A().S1, productoId: p, bajoMinimo: false });
  expect(ultimo.sala).toEqual(salaS1());
  expect(ultimo.empresaId).toBe(A().empresaId);
}

describe('R3-F2: una operación que registra un cierre pendiente y deja al producto fuera del mínimo publica false (criterios 36 y 89)', () => {
  it('una carga de 30: un aviso false (con o sin un true previo); la lista, el stock y el último aviso coinciden', async () => {
    const p = await conCierrePendiente();

    const { eventos } = await conEventos(ctx, () =>
      cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 30 }]),
    );

    exigirSalidaDeAlertas(eventos, p);
    expect(await enAlertas(p)).toBeUndefined();
    expect(await filaDeStock(p)).toMatchObject({ saldo: 30, bajoMinimo: false });
  });

  it('quitar el mínimo (null): un aviso false (con o sin un true previo); la lista, el stock y el último aviso coinciden', async () => {
    const p = await conCierrePendiente();

    const { eventos } = await conEventos(ctx, () => fijarMinimoOk(ctx, A().t.supervisor, p, null));

    exigirSalidaDeAlertas(eventos, p);
    expect(await enAlertas(p)).toBeUndefined();
    const fila = await filaDeStock(p);
    if (fila !== undefined) {
      expect(fila.bajoMinimo).toBe(false);
      expect(fila.stockMinimo).toBeNull();
    }
  });

  it('control: si el barrido ya registró el cierre, la misma carga publica exactamente [false]', async () => {
    const p = await conCierrePendiente();
    await worker.cierrePorciones.barrer();
    expect(await enAlertas(p)).toBeDefined();

    const { eventos } = await conEventos(ctx, () =>
      cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 30 }]),
    );

    expect(valoresDe(eventos, p)).toEqual([false]);
    expect(await enAlertas(p)).toBeUndefined();
    expect(await filaDeStock(p)).toMatchObject({ saldo: 30, bajoMinimo: false });
  });

  it('control: si el barrido ya registró el cierre, quitar el mínimo publica exactamente [false]', async () => {
    const p = await conCierrePendiente();
    await worker.cierrePorciones.barrer();
    expect(await enAlertas(p)).toBeDefined();

    const { eventos } = await conEventos(ctx, () => fijarMinimoOk(ctx, A().t.supervisor, p, null));

    expect(valoresDe(eventos, p)).toEqual([false]);
    expect(await enAlertas(p)).toBeUndefined();
  });
});

const patchCarta = (p: string, cuerpo: Libre) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, cuerpo);

describe('R3-F1: un PATCH de tipo y destino a la vez que saca al producto de las alertas publica false (criterio 89)', () => {
  it('{ SIN_CONTROL, DIA_SIGUIENTE }: exactamente un aviso false; ya no está en las alertas ni bajo mínimo', async () => {
    const p = await conCierrePendiente();

    const { eventos, resultado } = await conEventos(ctx, () =>
      patchCarta(p, { tipoControlStock: 'SIN_CONTROL', destinoSobrantes: 'DIA_SIGUIENTE' }),
    );

    expect(resultado.status).toBe(200);
    // Con SIN_CONTROL nunca está bajo mínimo, sea cual sea el destino que gobierne el cierre pendiente.
    expect(await enAlertas(p)).toBeUndefined();
    expect(valoresDe(eventos, p).filter((valor) => !valor)).toHaveLength(1);
    const avisos = avisosDe(eventos, p);
    expect(avisos[avisos.length - 1]!.datos).toEqual({
      sucursalId: A().S1,
      productoId: p,
      bajoMinimo: false,
    });
    expect(avisos[avisos.length - 1]!.sala).toEqual(salaS1());
    const fila = await filaDeStock(p);
    if (fila !== undefined) expect(fila.bajoMinimo).toBe(false);
  });

  it('{ UNIDADES, DIA_SIGUIENTE }: lo que dice la lista, el stock y el último aviso es lo mismo, y si salió de las alertas hubo exactamente un false', async () => {
    const p = await conCierrePendiente();

    const { eventos, resultado } = await conEventos(ctx, () =>
      patchCarta(p, { tipoControlStock: 'UNIDADES', destinoSobrantes: 'DIA_SIGUIENTE' }),
    );

    expect(resultado.status).toBe(200);
    const sigueEnLista = (await enAlertas(p)) !== undefined;
    const valores = valoresDe(eventos, p);
    const fila = await filaDeStock(p);
    if (fila !== undefined) expect(fila.bajoMinimo).toBe(sigueEnLista);
    if (sigueEnLista) {
      // Antes ya estaba bajo mínimo: no hace falta ningún aviso, pero si lo hay el último no puede decir lo contrario.
      if (valores.length > 0) expect(valores[valores.length - 1]).toBe(true);
    } else {
      // Figuraba en las alertas antes del PATCH y ya no figura: exactamente un false, y es el último.
      expect(valores.filter((valor) => !valor)).toHaveLength(1);
      expect(valores[valores.length - 1]).toBe(false);
      const avisos = avisosDe(eventos, p);
      expect(avisos[avisos.length - 1]!.datos).toEqual({
        sucursalId: A().S1,
        productoId: p,
        bajoMinimo: false,
      });
      expect(avisos[avisos.length - 1]!.sala).toEqual(salaS1());
    }
  });

  it('control: el PATCH de solo { SIN_CONTROL } publica exactamente [false]', async () => {
    const p = await conCierrePendiente();

    const { eventos } = await conEventos(ctx, () =>
      patchCarta(p, { tipoControlStock: 'SIN_CONTROL' }),
    );

    expect(valoresDe(eventos, p)).toEqual([false]);
    expect(await enAlertas(p)).toBeUndefined();
  });
});
