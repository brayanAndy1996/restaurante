// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7b, decisiones del usuario sobre F1/C1: criterios 69 y 82 (ruta crítica: costo
// promedio y anulación de ingresos).
// - C1 (se mantiene la fórmula del criterio 69): anular un ingreso cuyas unidades ya salieron sigue la fórmula tal cual,
//   aunque el promedio quede muy por encima de toda compra. Ingreso A de 10 por "10.00"; salen las 10; ingreso B de 11
//   por "110.00"; anular A responde 200, deja saldo 1 y promedio "100.000000", y registra un `ANULACION_INGRESO` de −10
//   al costo unitario de la línea ("1.000000", total "10.00"). Es una prueba de regresión que fija la decisión.
// - F1 (la anulación nunca responde 500): un producto con un ingreso X de 1 por "0.00" ya vendido y dos ingresos de 1 por
//   "99999999.99" da, por la fórmula, un promedio de "199999999.980000", que no cabe en `numeric(14,6)`. La anulación no
//   responde 500 ni deja a X imposible de anular: o bien 200 con el promedio exacto de la fórmula, o bien 422
//   `CANTIDAD_FUERA_DE_RANGO` sin ningún cambio y repetible. En cualquier caso `GET /inventario/stock` y el kardex del
//   producto responden 200.
// Hoy F1 falla: 500 `ERROR_INTERNO` en cada intento.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  auditoriaDe,
  conEventos,
  crearMundo,
  fallasDelKardex,
  llamar,
  mermarOk,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  anularIngresoCrudo,
  huellaCompras,
  ingresarOk,
  kardexConCostos,
  obtenerIngresoCrudo,
  proveedorOk,
  stockConCostos,
  stockDeSucursal,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
let proveedorId: string;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  proveedorId = (await proveedorOk(ctx, A().t.cajero)).id as string;
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

const cuadra = async () => expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

async function productoNuevo(): Promise<string> {
  return (
    await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Costo ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    )
  ).id;
}

describe('C1: se mantiene la fórmula del criterio 69 al anular un ingreso ya vendido (criterios 69 y 82)', () => {
  it('ingreso A de 10 por "10.00", salen las 10, ingreso B de 11 por "110.00": anular A deja saldo 1 y promedio "100.000000"', async () => {
    const p = await productoNuevo();
    const a = await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 10, costoTotal: '10.00' },
    ]);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 10 }]);
    await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 11, costoTotal: '110.00' },
    ]);
    expect(await stockConCostos(admin, A().S1, p)).toMatchObject({
      saldo: 11,
      costo_promedio: '10.000000',
    });

    const res = await anularIngresoCrudo(ctx, A().t.supervisor, a.id as string, 'Mal digitado');
    expect({ status: res.status, codigo: res.body?.codigo }).toEqual({
      status: 200,
      codigo: undefined,
    });
    expect(res.body.anulacion).toMatchObject({ motivo: 'Mal digitado' });

    expect(await stockConCostos(admin, A().S1, p)).toMatchObject({
      saldo: 1,
      costo_promedio: '100.000000',
    });
    const kardex = await kardexConCostos(admin, A().S1, p);
    const anulacion = kardex[kardex.length - 1]!;
    expect(anulacion).toMatchObject({
      tipo: 'ANULACION_INGRESO',
      origen: 'ANULACION_INGRESO',
      origen_id: a.id,
      cantidad: -10,
      saldo: 1,
      costo_unitario: '1.000000',
      costo_total: '10.00',
      costo_promedio: '100.000000',
    });
    await cuadra();
  });
});

describe('F1: la anulación nunca responde 500 cuando el promedio es enorme (criterios 69 y 82)', () => {
  /** X de 1 por "0.00", ya vendido; Y1 y Y2 de 1 por "99999999.99" cada uno (saldo 2, promedio "99999999.990000"). */
  async function escenario() {
    const p = await productoNuevo();
    const x = await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 1, costoTotal: '0.00' },
    ]);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 1 }]);
    await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 1, costoTotal: '99999999.99' },
    ]);
    await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 1, costoTotal: '99999999.99' },
    ]);
    expect(await stockConCostos(admin, A().S1, p)).toMatchObject({
      saldo: 2,
      costo_promedio: '99999999.990000',
    });
    return { p, ingresoId: x.id as string };
  }

  it('anular X responde 200 con el promedio exacto de la fórmula, o 422 CANTIDAD_FUERA_DE_RANGO sin cambios y repetible; nunca 500', async () => {
    const { p, ingresoId } = await escenario();
    const huellaAntes = await huellaCompras(admin, A().empresaId);
    const kardexAntes = await kardexConCostos(admin, A().S1, p);
    const auditoriaAntes = (await auditoriaDe(admin, A().empresaId, 'anular_ingreso')).length;

    const { resultado: res, eventos } = await conEventos(ctx, () =>
      anularIngresoCrudo(ctx, A().t.supervisor, ingresoId, 'Costo mal digitado'),
    );
    expect(res.status, JSON.stringify(res.body)).not.toBe(500);
    expect([200, 422], JSON.stringify(res.body)).toContain(res.status);

    if (res.status === 200) {
      // (a) El promedio exacto de la fórmula: (2 × 99999999.99 − 0.00) / (2 − 1).
      expect(res.body.anulacion).toMatchObject({ motivo: 'Costo mal digitado' });
      expect(await stockConCostos(admin, A().S1, p)).toMatchObject({
        saldo: 1,
        costo_promedio: '199999999.980000',
      });
      const kardex = await kardexConCostos(admin, A().S1, p);
      expect(kardex).toHaveLength(kardexAntes.length + 1);
      expect(kardex[kardex.length - 1]).toMatchObject({
        tipo: 'ANULACION_INGRESO',
        origen: 'ANULACION_INGRESO',
        origen_id: ingresoId,
        cantidad: -1,
        saldo: 1,
        costo_unitario: '0.000000',
        costo_total: '0.00',
        costo_promedio: '199999999.980000',
      });
      const filas = (await auditoriaDe(admin, A().empresaId, 'anular_ingreso')).filter(
        (f) => f.entidad_id === ingresoId,
      );
      expect(filas).toHaveLength(1);
      expect((await auditoriaDe(admin, A().empresaId, 'anular_ingreso')).length).toBe(
        auditoriaAntes + 1,
      );
      const visto = await obtenerIngresoCrudo(ctx, A().t.supervisor, ingresoId);
      expect(visto.status).toBe(200);
      expect(visto.body.anulacion).toMatchObject({ motivo: 'Costo mal digitado' });
    } else {
      // (b) Rechazo limpio: sin ningún cambio y repetible.
      expect(res.body).toMatchObject({ codigo: 'CANTIDAD_FUERA_DE_RANGO' });
      expect(await huellaCompras(admin, A().empresaId)).toEqual(huellaAntes);
      expect(await kardexConCostos(admin, A().S1, p)).toEqual(kardexAntes);
      expect(eventos).toEqual([]);
      const visto = await obtenerIngresoCrudo(ctx, A().t.supervisor, ingresoId);
      expect(visto.status).toBe(200);
      expect(visto.body.anulacion).toBeNull();
      const otra = await anularIngresoCrudo(ctx, A().t.supervisor, ingresoId, 'Costo mal digitado');
      expect({ status: otra.status, codigo: otra.body?.codigo }).toEqual({
        status: 422,
        codigo: 'CANTIDAD_FUERA_DE_RANGO',
      });
      expect(await huellaCompras(admin, A().empresaId)).toEqual(huellaAntes);
    }
    await cuadra();
  });

  it('tras el intento, el stock de la sucursal y el kardex del producto responden 200', async () => {
    const { p, ingresoId } = await escenario();
    const res = await anularIngresoCrudo(ctx, A().t.supervisor, ingresoId, 'Costo mal digitado');
    expect(res.status, JSON.stringify(res.body)).not.toBe(500);

    const stock = await stockDeSucursal(ctx, A().t.supervisor);
    expect((stock.productos as Libre[]).some((f) => f.productoId === p)).toBe(true);
    const kardex = await llamar(ctx, A().t.supervisor, {
      metodo: 'get',
      ruta: `/inventario/productos/${p}/kardex`,
    });
    expect(kardex.status, JSON.stringify(kardex.body)).toBe(200);
    await cuadra();
  });
});
