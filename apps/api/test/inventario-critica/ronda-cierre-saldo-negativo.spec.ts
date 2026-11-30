// spec: 007-inventario (pruebas protegidas)
//
// Cierre pendiente de una porción con saldo NEGATIVO (criterios 13, 35, 36 y 46 y plan, "Decisión del orquestador sobre el cierre
// con saldo negativo"). Un producto `UNIDADES` se vende de más (criterio 13: avisa y queda negativo, sin bloqueo) y después un
// `PATCH` lo pasa a `PORCIONES` (ronda 1: sin merma retroactiva, el saldo negativo se conserva tal cual). Cuando pasa la hora de
// corte y algo dispara el cierre pendiente de esa fila (otra operación o el barrido), el cierre NUNCA es una `MERMA` (no hay nada
// que mermar y mermar de más profundizaría la deuda): queda como "pasar el saldo al día nuevo", sin ningún movimiento de
// `CIERRE_DIA`, sin error, con el saldo real (negativo) intacto en `stock_sucursal` y visible tal cual en `GET /inventario/stock`.
//
// Una fila de porciones solo tiene un cierre que calcular si guarda un día de saldo, y una fila que viene de `UNIDADES` no lo tiene
// hasta que una operación la toca como porción. Por eso la preparación hace una carga chica el mismo día del `PATCH` (el saldo
// sigue negativo): es lo que deja la fila con su día de saldo y, al pasar la hora de corte, con un cierre pendiente real.
//
// Protege contra una regresión futura: no es una funcionalidad nueva.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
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
  cargarCrudo,
  cargarOk,
  crearMundo,
  enviarOk,
  exigirEstado,
  fallasDelKardex,
  filaDeStock,
  fijarSaldos,
  kardexDe,
  llamar,
  saldoDe,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
let worker: WorkerEnvios;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

const DIA_1 = '2026-06-08';
const DIA_2 = '2026-06-09';

/** Mueve el reloj de la API (y el del worker, que es el mismo) y vuelve a abrir las sesiones. */
async function irA(iso: string): Promise<void> {
  ctx.reloj.fijar(iso);
  await A().refrescarSesiones();
}

beforeAll(async () => {
  admin = await abrirCliente('admin');
  // Una fecha propia: otros archivos comparten la base y no deben entrar en el barrido de esta empresa.
  ctx = await arrancarInventario({
    puerto: 'real',
    poolMax: 6,
    inicio: `${DIA_1}T10:00:00-05:00`,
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
  await worker?.cerrar();
  await ctx?.cerrar();
  await admin?.end();
});

interface Preparado {
  id: string;
  /** Saldo negativo con el que queda la fila (y que debe seguir igual después de un cierre que no hace nada). */
  saldo: number;
  /** Cuántos movimientos tiene el kardex antes de disparar el cierre. */
  movimientos: number;
}

/**
 * Un producto `UNIDADES` vendido hasta quedar en negativo, ya `PORCIONES` y con un cierre pendiente vencido: el día 1 se ajusta a 2,
 * se envían 5 (queda en -3, con aviso), el `PATCH` lo pasa a `PORCIONES` (sigue en -3, sin merma ni cierre) y una carga de 1 el
 * mismo día lo deja en -2 con su día de saldo. El reloj queda pasada la hora de corte del día 2.
 */
async function porcionEnNegativoConCierreVencido(): Promise<Preparado> {
  await irA(`${DIA_1}T10:00:00-05:00`);
  const p = await crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(c(), {
      nombre: `Negativo ${randomUUID().slice(0, 8)}`,
      precio: '3.00',
      tipoControlStock: 'UNIDADES',
    }),
  );
  await fijarSaldos(A(), { [p.id]: 2 });
  await enviarOk(A(), [{ productoId: p.id, modificadorIds: [], cantidad: 5 }]);
  expect(await saldoDe(admin, A().S1, p.id), 'vendido de más como UNIDADES').toBe(-3);

  await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p.id}`, {
    tipoControlStock: 'PORCIONES',
  });
  expect(await saldoDe(admin, A().S1, p.id), 'el PATCH conserva el saldo negativo').toBe(-3);

  await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 1 }]);
  expect(await saldoDe(admin, A().S1, p.id)).toBe(-2);
  expect(
    (await filaDeStock(admin, A().S1, p.id))?.dia_saldo,
    'como porción guarda el día de su saldo',
  ).toBe(DIA_1);

  await irA(`${DIA_2}T05:10:00-05:00`);
  const kardex = await kardexDe(admin, A().S1, p.id);
  expect(kardex.filter((f) => f.origen === 'CIERRE_DIA')).toEqual([]);
  return { id: p.id, saldo: -2, movimientos: kardex.length };
}

/** `GET /inventario/stock` del Supervisor: el saldo vigente que ve quien consulta. */
async function saldoVisible(id: string): Promise<number | undefined> {
  const res = await llamar(ctx, A().t.supervisor, { metodo: 'get', ruta: '/inventario/stock' });
  exigirEstado(res, 200, 'GET /inventario/stock');
  return (res.body.productos as { productoId: string; saldo: number }[]).find(
    (f) => f.productoId === id,
  )?.saldo;
}

/** Lo que debe cumplirse después de que el cierre pendiente se disparó, sea cual sea el camino. */
async function exigirCierreSinMerma(id: string, saldo: number, movimientosEsperados: number) {
  // Ningún movimiento de cierre: ni merma ni de otro tipo con ese origen.
  const kardex = await kardexDe(admin, A().S1, id);
  expect(kardex.filter((f) => f.origen === 'CIERRE_DIA')).toEqual([]);
  expect(kardex).toHaveLength(movimientosEsperados);
  // El saldo real, negativo, no se recortó a 0 ni se alteró; el día del saldo pasó al día nuevo (ya no hay cierre vencido).
  expect(await saldoDe(admin, A().S1, id)).toBe(saldo);
  expect((await filaDeStock(admin, A().S1, id))?.dia_saldo).toBe(DIA_2);
  // Quien consulta ve el valor negativo real, sin recortar.
  expect(await saldoVisible(id)).toBe(saldo);
  expect(await agotadoDe(admin, A().S1, id)).toBeNull();
  expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
}

describe('cierre pendiente de una porción con saldo negativo (UNIDADES vendido de más y luego PORCIONES)', () => {
  it('lo dispara otra operación sobre el mismo producto: no hay error, no hay merma de cierre y el saldo negativo sigue siendo real', async () => {
    const { id, saldo, movimientos } = await porcionEnNegativoConCierreVencido();

    // Una carga de 1 después de la hora de corte: con el saldo recortado a 0 daría 1; con el real da -1.
    const res = await cargarCrudo(ctx, A().t.cocina, [{ productoId: id, cantidad: 1 }]);
    expect(res.status, res.text).toBe(201);

    // Solo el movimiento de la carga: sin cierre.
    await exigirCierreSinMerma(id, saldo + 1, movimientos + 1);
    const carga = (await kardexDe(admin, A().S1, id)).at(-1)!;
    expect([carga.tipo, carga.cantidad, carga.saldo, carga.origen]).toEqual([
      'CARGA',
      1,
      saldo + 1,
      'CARGA',
    ]);

    // Ya no queda nada vencido: el barrido siguiente no encuentra nada que cerrar ni cambia la fila.
    const fila = await filaDeStock(admin, A().S1, id);
    expect(await worker.cierrePorciones.barrer()).toMatchObject({ cierres: 0 });
    await asentar();
    expect(await filaDeStock(admin, A().S1, id)).toEqual(fila);
    expect(await kardexDe(admin, A().S1, id)).toHaveLength(movimientos + 1);
  });

  it('lo dispara el barrido (CierrePorciones.barrer): no falla, no inserta movimientos y deja el saldo negativo intacto', async () => {
    const { id, saldo, movimientos } = await porcionEnNegativoConCierreVencido();
    const advertencias = vi.spyOn(Logger.prototype, 'warn');
    try {
      const vuelta = await worker.cierrePorciones.barrer();
      await asentar();
      // Sin merma que contar y sin ninguna empresa fallida.
      expect(vuelta).toEqual({ empresas: 1, cierres: 0 });
      const fallos = advertencias.mock.calls.filter((llamada) =>
        String(llamada[0]).includes('inventario.cierre_fallido'),
      );
      expect(fallos).toEqual([]);
    } finally {
      advertencias.mockRestore();
    }

    await exigirCierreSinMerma(id, saldo, movimientos);

    // Una segunda vuelta no vuelve a intentar nada: la fila queda exactamente igual.
    const fila = await filaDeStock(admin, A().S1, id);
    expect(await worker.cierrePorciones.barrer()).toEqual({ empresas: 1, cierres: 0 });
    await asentar();
    expect(await filaDeStock(admin, A().S1, id)).toEqual(fila);
    expect(await kardexDe(admin, A().S1, id)).toHaveLength(movimientos);
  });
});
