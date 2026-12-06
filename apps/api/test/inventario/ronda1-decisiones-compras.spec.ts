// Historia 007, entrega 7b, ronda 1 de ataque adversarial (no protegida): lo que las pruebas protegidas
// `compras-ronda1-*` dejan sin decidir y el desarrollador eligió.
// - F3: si un producto con promedio pasa a `PORCIONES` y vuelve a `UNIDADES`, el promedio no se inventa: lo que se guardó
//   mientras era una porción es `null` y el primer ingreso lo fija (criterio 67); si no hubo ninguna escritura mientras
//   tanto, conserva el que tenía.
// - C2: anular un ingreso con un producto que hoy es `SIN_CONTROL` procede (saldo negativo posible, al costo de su línea).
// - F6: un `SIN_CONTROL` que se ajusta a 0 sigue sin figurar bajo mínimo ni avisar `inventario.alerta`.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  ajustarOk,
  arrancarInventario,
  cargarOk,
  conEventos,
  crearMundo,
  fallasDelKardex,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from '../inventario-critica/fabrica-inventario';
import {
  alertasCrudo,
  anularIngresoCrudo,
  fijarMinimoOk,
  ingresarOk,
  kardexConCostos,
  proveedorOk,
  stockConCostos,
  stockDeSucursal,
} from '../inventario-critica/fabrica-compras';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 600_000 });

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

async function productoNuevo(): Promise<string> {
  return (
    await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Decision ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
      }),
    )
  ).id;
}

const cambiarTipo = (p: string, tipoControlStock: string) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, { tipoControlStock });

describe('F3: la vuelta de PORCIONES a UNIDADES (criterios 67 y 79)', () => {
  it('con una escritura mientras era una porción, el promedio guardado es null y el primer ingreso lo fija', async () => {
    const p = await productoNuevo();
    await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 10, costoTotal: '25.00' },
    ]);
    await cambiarTipo(p, 'PORCIONES');
    await cargarOk(ctx, A().t.cocina, [{ productoId: p, cantidad: 5 }]);
    expect(await stockConCostos(admin, A().S1, p)).toMatchObject({
      saldo: 15,
      costo_promedio: null,
    });

    await cambiarTipo(p, 'UNIDADES');
    // Sin promedio, el primer ingreso lo fija al costo unitario de la línea, sea cual sea el saldo.
    await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 5, costoTotal: '20.00' },
    ]);
    expect(await stockConCostos(admin, A().S1, p)).toMatchObject({
      saldo: 20,
      costo_promedio: '4.000000',
    });
    const kardex = await kardexConCostos(admin, A().S1, p);
    expect(kardex.map((m) => [m.tipo, m.costo_promedio])).toEqual([
      ['INGRESO', '2.500000'],
      ['CARGA', null],
      ['INGRESO', '4.000000'],
    ]);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('sin ninguna escritura mientras era una porción, el promedio guardado se conserva al volver', async () => {
    const p = await productoNuevo();
    await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 10, costoTotal: '25.00' },
    ]);
    await cambiarTipo(p, 'PORCIONES');
    await cambiarTipo(p, 'UNIDADES');
    expect(await stockConCostos(admin, A().S1, p)).toMatchObject({
      saldo: 10,
      costo_promedio: '2.500000',
    });
  });
});

describe('C2: anular un ingreso con un producto que hoy es SIN_CONTROL procede (criterio 82)', () => {
  it('sale al costo de su línea, el saldo puede quedar negativo y el kardex cuadra', async () => {
    const p = await productoNuevo();
    const ingreso = await ingresarOk(ctx, A().t.cajero, proveedorId, [
      { productoId: p, cantidad: 10, costoTotal: '25.00' },
    ]);
    await cambiarTipo(p, 'SIN_CONTROL');
    const res = await anularIngresoCrudo(ctx, A().t.supervisor, ingreso.id as string, 'Error');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await stockConCostos(admin, A().S1, p)).toMatchObject({ saldo: 0 });
    const kardex = await kardexConCostos(admin, A().S1, p);
    expect(kardex[kardex.length - 1]).toMatchObject({
      tipo: 'ANULACION_INGRESO',
      cantidad: -10,
      costo_unitario: '2.500000',
      costo_total: '25.00',
    });
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});

describe('F6: un SIN_CONTROL nunca avisa ni figura bajo mínimo', () => {
  it('un ajuste a 0 de un SIN_CONTROL con mínimo no publica inventario.alerta ni lo deja en las alertas ni bajo mínimo', async () => {
    const p = await productoNuevo();
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 8 }]);
    await fijarMinimoOk(ctx, A().t.supervisor, p, 5);
    await cambiarTipo(p, 'SIN_CONTROL');

    const { eventos } = await conEventos(ctx, () =>
      ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]),
    );
    expect(eventos.filter((ev) => ev.nombre === 'inventario.alerta')).toEqual([]);
    const alertas = await alertasCrudo(ctx, A().t.supervisor);
    expect((alertas.body.alertas as Libre[]).some((x) => x.productoId === p)).toBe(false);
    const stock = await stockDeSucursal(ctx, A().t.supervisor);
    const fila = (stock.productos as Libre[]).find((x) => x.productoId === p);
    if (fila !== undefined) expect(fila.bajoMinimo).toBe(false);
  });
});
