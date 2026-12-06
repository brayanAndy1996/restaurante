// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7b, decisión del usuario sobre C2: criterios 73 y 82 (ruta crítica: stock e
// ingresos). Anular un ingreso cuyo producto hoy es por `PORCIONES` se rechaza con 409 `CONFLICTO` (el estado actual del
// producto impide la anulación) y sin ningún cambio: el ingreso sigue sin anular, la huella de stock, kardex y auditoría
// es igual, no hay eventos y las porciones no quedan en negativo. Vale también si el ingreso tiene varias líneas y solo
// una es de un producto que hoy es `PORCIONES` (todo o nada). Si el producto vuelve a `UNIDADES`, la anulación procede
// (200). No se afirma nada sobre productos que pasaron a `SIN_CONTROL` (sin decidir).
// Hoy falla: la anulación responde 200 y el saldo del producto por porciones queda en −8.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  auditoriaDe,
  conEventos,
  crearMundo,
  esperarError,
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
        nombre: `Porcion ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    )
  ).id;
}

const cambiarTipo = (p: string, tipoControlStock: string) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, { tipoControlStock });

/** Las porciones disponibles que `GET /inventario/porciones` muestra para el producto (`undefined` si no lo lista). */
async function disponibleEnPorciones(p: string): Promise<number | undefined> {
  const res = await llamar(ctx, A().t.cocina, { metodo: 'get', ruta: '/inventario/porciones' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const fila = (res.body.productos as Libre[]).find((x) => x.productoId === p);
  return fila === undefined ? undefined : (fila.disponible as number);
}

/** Exige 409 `CONFLICTO` y que no cambió nada: ni huella, ni kardex, ni auditoría, ni eventos, ni el ingreso. */
async function exigirRechazoSinCambios(ingresoId: string, productos: string[]) {
  const huellaAntes = await huellaCompras(admin, A().empresaId);
  const kardexAntes = await Promise.all(productos.map((p) => kardexConCostos(admin, A().S1, p)));
  const auditoriaAntes = (await auditoriaDe(admin, A().empresaId, 'anular_ingreso')).length;

  const { resultado: res, eventos } = await conEventos(ctx, () =>
    anularIngresoCrudo(ctx, A().t.supervisor, ingresoId, 'Error de digitación'),
  );
  esperarError(res, 409, 'CONFLICTO');

  expect(await huellaCompras(admin, A().empresaId)).toEqual(huellaAntes);
  expect(await Promise.all(productos.map((p) => kardexConCostos(admin, A().S1, p)))).toEqual(
    kardexAntes,
  );
  expect((await auditoriaDe(admin, A().empresaId, 'anular_ingreso')).length).toBe(auditoriaAntes);
  expect(eventos).toEqual([]);
  const visto = await obtenerIngresoCrudo(ctx, A().t.supervisor, ingresoId);
  expect(visto.status).toBe(200);
  expect(visto.body.anulacion).toBeNull();
  await cuadra();
}

describe('C2: anular un ingreso con un producto que hoy es por porciones se rechaza (criterios 73 y 82)', () => {
  it('ingreso de 10, merma de 8 y el producto pasa a PORCIONES: la anulación responde 409 CONFLICTO sin cambios y el saldo no queda en negativo', async () => {
    const p = await productoNuevo();
    const ingreso = await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 10, costoTotal: '20.00' },
    ]);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 8 }]);
    await cambiarTipo(p, 'PORCIONES');
    const saldoAntes = (await stockConCostos(admin, A().S1, p))?.saldo as number;
    expect(saldoAntes).toBe(2);

    await exigirRechazoSinCambios(ingreso.id as string, [p]);

    expect((await stockConCostos(admin, A().S1, p))?.saldo).toBe(saldoAntes);
    const disponible = await disponibleEnPorciones(p);
    if (disponible !== undefined) expect(disponible).toBeGreaterThanOrEqual(0);
  });

  it('el rechazo es repetible: otro intento responde lo mismo y sigue sin cambiar nada', async () => {
    const p = await productoNuevo();
    const ingreso = await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 10, costoTotal: '20.00' },
    ]);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 8 }]);
    await cambiarTipo(p, 'PORCIONES');
    await exigirRechazoSinCambios(ingreso.id as string, [p]);
    await exigirRechazoSinCambios(ingreso.id as string, [p]);
  });

  it('un ingreso de varias líneas con solo una de un producto que hoy es PORCIONES: 409 y no se anula nada (todo o nada)', async () => {
    const porUnidades = await productoNuevo();
    const porPorciones = await productoNuevo();
    const ingreso = await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: porUnidades, cantidad: 6, costoTotal: '12.00' },
      { productoId: porPorciones, cantidad: 10, costoTotal: '20.00' },
    ]);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: porPorciones, cantidad: 8 }]);
    await cambiarTipo(porPorciones, 'PORCIONES');

    await exigirRechazoSinCambios(ingreso.id as string, [porUnidades, porPorciones]);

    expect((await stockConCostos(admin, A().S1, porUnidades))?.saldo).toBe(6);
    expect((await stockConCostos(admin, A().S1, porPorciones))?.saldo).toBe(2);
  });

  it('si el producto vuelve a UNIDADES, la anulación procede (200) y el saldo refleja lo vendido', async () => {
    const p = await productoNuevo();
    const ingreso = await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 10, costoTotal: '20.00' },
    ]);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 8 }]);
    await cambiarTipo(p, 'PORCIONES');
    await exigirRechazoSinCambios(ingreso.id as string, [p]);

    await cambiarTipo(p, 'UNIDADES');
    const res = await anularIngresoCrudo(
      ctx,
      A().t.supervisor,
      ingreso.id as string,
      'Error de digitación',
    );
    expect({ status: res.status, codigo: res.body?.codigo }).toEqual({
      status: 200,
      codigo: undefined,
    });
    expect(res.body.anulacion).toMatchObject({ motivo: 'Error de digitación' });
    expect((await stockConCostos(admin, A().S1, p))?.saldo).toBe(-8);
    await cuadra();
  });

  it('control: con el producto todavía por UNIDADES, anular el ingreso sigue respondiendo 200 (pasa hoy)', async () => {
    const p = await productoNuevo();
    const ingreso = await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 10, costoTotal: '20.00' },
    ]);
    const res = await anularIngresoCrudo(ctx, A().t.supervisor, ingreso.id as string);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await stockConCostos(admin, A().S1, p))?.saldo).toBe(0);
  });
});
