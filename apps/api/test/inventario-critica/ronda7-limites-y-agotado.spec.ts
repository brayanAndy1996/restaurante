// spec: 007-inventario (pruebas protegidas)
//
// Ronda 7 de ataque adversarial contra 7a (ruta crítica P2). Plan, "Decisiones tras la ronda 7":
// - Falla 1 (criterios 26 y 29): anular una orden que devuelve más de 2 × `LIMITE_SALDO` de un producto responde 422
//   `CANTIDAD_FUERA_DE_RANGO` (nada guardado y la autorización consumida se devuelve), nunca un 500. La orden acumula, en
//   varios envíos, una cantidad vendida de un mismo producto por encima de 2 × 9 999 999; entre envíos un ajuste por conteo
//   vuelve a subir el saldo (un envío solo puede bajar el saldo hasta −9 999 999 en unidades sin bloqueo).
// - Falla 2 (criterios 15 y 41): el agotado automático de una porción se dispara con la transición "el saldo era distinto de 0
//   y pasa a ser 0", sin exigir que el saldo anterior fuera positivo: una porción en negativo (se vendió de más como unidades
//   y después cambió a porciones) que se ajusta a 0 queda agotada por el sistema, con su fila `marcar_agotado` y el evento
//   `carta.disponibilidad`. Un ajuste que deja el saldo en 0 viniendo de 0 no es una transición: no agota ni deja una fila nueva.
// Hoy falla: la anulación responde 500 al evaluar una entrada de más de 2 × `LIMITE_SALDO`, y la porción en negativo ajustada a
// 0 no se agota (la condición exige un saldo anterior positivo).
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, reactivar, verOrden } from '../salon-critica/fabrica-p2';
import { anularOrden, autorizacionGuardada, pedirAutorizacion } from '../salon-critica/fabrica-p3';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  ajustarOk,
  arrancarInventario,
  auditoriaDe,
  cargarOk,
  conEventos,
  crearMundo,
  enviarOk,
  esperarError,
  fallasDelKardex,
  fijarSaldos,
  huella,
  kardexDe,
  LIMITE_SALDO,
  ordenNueva,
  saldoDe,
  type AppInventario,
  type LineaCuerpo,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

let ctx: AppInventario;
let admin: Client;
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

const cuadra = async () => expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

// ===================================================================================================
// Falla 1 · devolver más de 2 × LIMITE_SALDO
// ===================================================================================================

describe('falla 1 · anular una orden que devuelve más de 2 × LIMITE_SALDO responde 422 CANTIDAD_FUERA_DE_RANGO, no 500', () => {
  it('una orden con 14 envíos de 50 líneas × 999 con 30 opciones ligadas al mismo producto: la anulación entera con "vuelve" se rechaza sin guardar nada y devuelve la autorización', async () => {
    // El producto X por unidades (sin bloqueo) y 30 opciones de un grupo que ligan a X: cada línea descuenta 30 × 999 de X.
    const x = await simpleDeRonda4(A(), { seVendeSolo: false, tipoControlStock: 'UNIDADES' });
    const grupo = await crearEnCarta(ctx, A().t.admin, '/carta/grupos-modificadores', {
      nombre: `Opciones R7 ${randomUUID().slice(0, 8)}`,
      seleccion: 'MULTIPLE',
      minimo: 0,
      maximo: 30,
      modificadores: Array.from({ length: 30 }, (_, i) => ({
        nombre: `Opción ${i + 1}`,
        precioExtra: '0.00',
        productoId: x,
      })),
    });
    const opciones = grupo.modificadores!.map((m) => m.id);
    expect(opciones).toHaveLength(30);
    const p = await simpleDeRonda4(A(), {
      precio: '0.01',
      tipoControlStock: 'SIN_CONTROL',
      gruposModificadores: [grupo.id],
    });
    const lineas: LineaCuerpo[] = Array.from({ length: 50 }, () => ({
      productoId: p,
      modificadorIds: opciones,
      cantidad: 999,
    }));

    // 14 envíos a la misma orden: 14 × 50 × 30 × 999 = 20 979 000 > 2 × 9 999 999 = 19 999 998. Un ajuste a mitad vuelve a
    // subir el saldo (siete envíos bajan el saldo de 9 999 999 a −489 501).
    const ordenId = await ordenNueva(A());
    for (let tanda = 0; tanda < 2; tanda++) {
      await fijarSaldos(A(), { [x]: LIMITE_SALDO });
      for (let i = 0; i < 7; i++) await enviarOk(A(), lineas, { ordenId });
    }
    const vendido = (await kardexDe(admin, A().S1, x))
      .filter((f) => f.tipo === 'VENTA')
      .reduce((suma, f) => suma - f.cantidad, 0);
    expect(vendido).toBe(14 * 50 * 30 * 999);
    expect(vendido).toBeGreaterThan(2 * LIMITE_SALDO);

    const mozo = A().t.mozo;
    const { autorizacionId } = await pedirAutorizacion(
      ctx,
      mozo,
      A().personas.supervisor.pin,
      'ANULAR_ORDEN',
    );
    const ordenAntes = await verOrden(ctx, mozo, ordenId);
    const saldoAntes = await saldoDe(admin, A().S1, x);
    const antes = await huella(admin, A().empresaId);
    const res = await anularOrden(
      ctx,
      mozo,
      ordenId,
      { motivo: 'Se fueron sin pedir', destinoStock: 'VUELVE' },
      { autorizacion: autorizacionId },
    );
    esperarError(res, 422, 'CANTIDAD_FUERA_DE_RANGO');
    expect(await huella(admin, A().empresaId)).toEqual(antes);
    expect(await saldoDe(admin, A().S1, x)).toBe(saldoAntes);
    expect((await kardexDe(admin, A().S1, x)).filter((f) => f.origen === 'ANULACION')).toEqual([]);
    expect((await verOrden(ctx, mozo, ordenId)).body).toEqual(ordenAntes.body);
    expect((await autorizacionGuardada(admin, autorizacionId)).usada_en).toBeNull();
    await cuadra();
  });
});

// ===================================================================================================
// Falla 2 · una porción en negativo ajustada a 0 se agota
// ===================================================================================================

describe('falla 2 · el agotado automático se dispara con la transición "distinto de 0 → 0", también desde un saldo negativo', () => {
  /** Un producto por unidades vendido de más (saldo −3) que después pasa a porciones, todavía en negativo. */
  async function porcionEnNegativo(): Promise<string> {
    const p = await simpleDeRonda4(A(), { tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p]: 2 });
    await enviarOk(A(), [{ productoId: p, modificadorIds: [], cantidad: 5 }]);
    expect(await saldoDe(admin, A().S1, p)).toBe(-3);
    await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, {
      tipoControlStock: 'PORCIONES',
    });
    expect(await agotadoDe(admin, A().S1, p)).toBeNull();
    return p;
  }

  const idsDeAuditoria = async (accion: string) =>
    new Set((await auditoriaDe(admin, A().empresaId, accion)).map((f) => String(f.id)));
  const auditoriaNueva = async (accion: string, antes: Set<string>) =>
    (await auditoriaDe(admin, A().empresaId, accion)).filter((f) => !antes.has(String(f.id)));

  it('un ajuste por conteo que lleva la porción de −3 a 0 la deja agotada por el sistema, con su marcar_agotado y el evento carta.disponibilidad', async () => {
    const p = await porcionEnNegativo();
    const filasAntes = await idsDeAuditoria('marcar_agotado');
    const { eventos } = await conEventos(ctx, () =>
      ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]),
    );

    expect(await saldoDe(admin, A().S1, p)).toBe(0);
    expect(await agotadoDe(admin, A().S1, p)).toEqual({ hasta: 'REACTIVAR', origen: 'SIN_STOCK' });
    const filas = (await auditoriaNueva('marcar_agotado', filasAntes)).filter(
      (f) => f.entidad_id === p,
    );
    expect(filas).toHaveLength(1);
    expect(JSON.stringify(filas[0]!.detalle)).toContain('SIN_STOCK');
    const disponibilidad = eventos.filter(
      (ev) => ev.nombre === 'carta.disponibilidad' && ev.datos.productoId === p,
    );
    expect(disponibilidad).toHaveLength(1);
    expect(disponibilidad[0]).toMatchObject({
      sala: { tipo: 'sucursal', sucursalId: A().S1 },
      datos: { sucursalId: A().S1, productoId: p, agotado: true, origen: 'SIN_STOCK' },
    });
    await cuadra();
  });

  it('guarda: un ajuste que deja el saldo en 0 viniendo de 0 no es una transición: no agota de nuevo ni deja una fila ni un evento', async () => {
    // Una porción con saldo positivo que se cuenta en 0: la transición de siempre (positivo → 0) la agota.
    const p = await simpleDeRonda4(A(), { tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 3 }]);
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]);
    expect(await agotadoDe(admin, A().S1, p)).toEqual({ hasta: 'REACTIVAR', origen: 'SIN_STOCK' });

    // Ya agotada: contarla otra vez en 0 no cambia nada.
    const filasAntes = await idsDeAuditoria('marcar_agotado');
    const { eventos } = await conEventos(ctx, () =>
      ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]),
    );
    expect(
      (await auditoriaNueva('marcar_agotado', filasAntes)).filter((f) => f.entidad_id === p),
    ).toEqual([]);
    expect(eventos.filter((ev) => ev.nombre === 'carta.disponibilidad')).toEqual([]);

    // Alguien la reactiva a mano con saldo 0: otro conteo en 0 tampoco la vuelve a agotar (no hay transición).
    await reactivar(ctx, A().t.cocina, p);
    expect(await agotadoDe(admin, A().S1, p)).toBeNull();
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]);
    expect(await agotadoDe(admin, A().S1, p)).toBeNull();
    expect(
      (await auditoriaNueva('marcar_agotado', filasAntes)).filter((f) => f.entidad_id === p),
    ).toEqual([]);
    await cuadra();
  });
});
