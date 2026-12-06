// spec: 007-inventario (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 7b, falla R2-F2 (criterios 87 a 89). Un `PATCH /carta/productos/:id` de
// `tipoControlStock` puede sacar a un producto de las alertas (pasa a `SIN_CONTROL`: nunca está bajo mínimo) o devolverlo
// a ellas (recupera el control con un saldo menor que su mínimo). Decisión del orquestador: después de confirmar se
// publica `inventario.alerta` `{ sucursalId, productoId, bajoMinimo }` (`false` al salir, `true` al volver) en la sala de
// cada sucursal afectada, una vez por cruce y solo en sucursales con el módulo `INVENTARIO`. Un `PATCH` que no cambia el
// estado de bajo mínimo, o que se rechaza, no publica nada. La lista de alertas y `stock.bajoMinimo` quedan coherentes con
// el último aviso.
// Hoy falla: la lista de alertas pasa de 1 a 0 y a 1 sin publicar ningún `inventario.alerta`.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearPersona } from '../carta-critica/fabrica-permisos-carta';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import {
  ajustarOk,
  arrancarInventario,
  cambiarPlan,
  conEventos,
  crearMundo,
  llamar,
  sesionContrasena,
  TODOS_LOS_MODULOS,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import {
  alertasCrudo,
  fijarMinimoOk,
  ingresarOk,
  proveedorOk,
  stockDeSucursal,
} from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let mundo: Mundo;
let proveedorId: string;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  proveedorId = (await proveedorOk(ctx, A().t.cajero)).id as string;
});
afterAll(async () => {
  await ctx?.cerrar();
});

async function productoNuevo(tipoControlStock = 'UNIDADES'): Promise<string> {
  return (
    await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Cruce ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock,
      }),
    )
  ).id;
}

/** Un producto por unidades con el saldo y el mínimo dados, en la sucursal del token. */
async function productoConSaldo(saldo: number, minimo: number | null, token = A().t.supervisor) {
  const p = await productoNuevo();
  await ingresarOk(ctx, token, proveedorId, [
    { productoId: p, cantidad: saldo, costoTotal: `${saldo}.00` },
  ]);
  if (minimo !== null) await fijarMinimoOk(ctx, token, p, minimo);
  return p;
}

const patchTipo = (p: string, t: string) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, { tipoControlStock: t });

const avisosDe = (
  eventos: { nombre: string; datos: Libre; sala?: unknown; empresaId?: string }[],
  p: string,
) => eventos.filter((ev) => ev.nombre === 'inventario.alerta' && ev.datos.productoId === p);

async function enAlertas(p: string, token = A().t.supervisor): Promise<Libre | undefined> {
  const res = await alertasCrudo(ctx, token);
  expect(res.status).toBe(200);
  return (res.body.alertas as Libre[]).find((x) => x.productoId === p);
}

async function filaDeStock(p: string, token = A().t.supervisor): Promise<Libre | undefined> {
  const stock = await stockDeSucursal(ctx, token);
  return (stock.productos as Libre[]).find((x) => x.productoId === p);
}

const salaS1 = () => ({ tipo: 'sucursal', sucursalId: A().S1 });

describe('R2-F2: pasar a SIN_CONTROL o recuperar el control publica el cruce (criterios 87 a 89)', () => {
  it('UNIDADES bajo mínimo -> SIN_CONTROL: un aviso bajoMinimo false en la sala de la sucursal; la lista y el stock lo reflejan', async () => {
    const p = await productoConSaldo(5, 10);
    expect(await enAlertas(p)).toBeDefined();

    const { eventos } = await conEventos(ctx, () => patchTipo(p, 'SIN_CONTROL'));

    const avisos = avisosDe(eventos, p);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.datos).toEqual({ sucursalId: A().S1, productoId: p, bajoMinimo: false });
    expect(avisos[0]!.sala).toEqual(salaS1());
    expect(avisos[0]!.empresaId).toBe(A().empresaId);
    expect(await enAlertas(p)).toBeUndefined();
    const fila = await filaDeStock(p);
    if (fila !== undefined) expect(fila.bajoMinimo).toBe(false);
  });

  it('SIN_CONTROL -> UNIDADES con saldo menor que el mínimo: un aviso bajoMinimo true; la lista y el stock lo reflejan', async () => {
    const p = await productoConSaldo(5, 10);
    await patchTipo(p, 'SIN_CONTROL');

    const { eventos } = await conEventos(ctx, () => patchTipo(p, 'UNIDADES'));

    const avisos = avisosDe(eventos, p);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.datos).toEqual({ sucursalId: A().S1, productoId: p, bajoMinimo: true });
    expect(avisos[0]!.sala).toEqual(salaS1());
    expect(await enAlertas(p)).toMatchObject({ productoId: p, saldo: 5, stockMinimo: 10 });
    expect(await filaDeStock(p)).toMatchObject({ saldo: 5, stockMinimo: 10, bajoMinimo: true });
  });

  it('el ida y vuelta completo publica exactamente [false, true] y la lista termina como el último aviso', async () => {
    const p = await productoConSaldo(5, 10);
    const { eventos } = await conEventos(ctx, async () => {
      await patchTipo(p, 'SIN_CONTROL');
      await patchTipo(p, 'UNIDADES');
    });
    expect(avisosDe(eventos, p).map((ev) => ev.datos.bajoMinimo)).toEqual([false, true]);
    expect(await enAlertas(p)).toBeDefined();
  });

  it('SIN_CONTROL con fila: un ajuste a 0 deja un mínimo latente; al recuperar el control (saldo 0 < mínimo) avisa true', async () => {
    const p = await productoConSaldo(20, 10);
    await patchTipo(p, 'SIN_CONTROL');
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 0 }]);
    expect(await enAlertas(p)).toBeUndefined();

    const { eventos } = await conEventos(ctx, () => patchTipo(p, 'UNIDADES'));

    const avisos = avisosDe(eventos, p);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.datos).toEqual({ sucursalId: A().S1, productoId: p, bajoMinimo: true });
    expect(await enAlertas(p)).toMatchObject({ productoId: p, saldo: 0, stockMinimo: 10 });
    expect(await filaDeStock(p)).toMatchObject({ saldo: 0, bajoMinimo: true });
  });

  it('PORCIONES -> SIN_CONTROL con un producto bajo mínimo: un aviso false y sale de las alertas', async () => {
    const p = await productoConSaldo(5, 10);
    await patchTipo(p, 'PORCIONES');
    expect(await enAlertas(p)).toBeDefined();

    const { eventos } = await conEventos(ctx, () => patchTipo(p, 'SIN_CONTROL'));

    expect(avisosDe(eventos, p).map((ev) => ev.datos)).toEqual([
      { sucursalId: A().S1, productoId: p, bajoMinimo: false },
    ]);
    expect(await enAlertas(p)).toBeUndefined();
  });
});

describe('R2-F2: lo que no cruza no avisa', () => {
  it('UNIDADES <-> PORCIONES con el mismo saldo y mínimo, bajo mínimo: no publica nada y sigue en las alertas', async () => {
    const p = await productoConSaldo(5, 10);
    const { eventos } = await conEventos(ctx, async () => {
      await patchTipo(p, 'PORCIONES');
      await patchTipo(p, 'UNIDADES');
    });
    expect(avisosDe(eventos, p)).toEqual([]);
    expect(await enAlertas(p)).toMatchObject({ productoId: p, saldo: 5, stockMinimo: 10 });
  });

  it('un producto que no estaba bajo mínimo (saldo 20, mínimo 10) pasa a SIN_CONTROL y vuelve sin avisar', async () => {
    const p = await productoConSaldo(20, 10);
    const { eventos } = await conEventos(ctx, async () => {
      await patchTipo(p, 'SIN_CONTROL');
      await patchTipo(p, 'UNIDADES');
    });
    expect(avisosDe(eventos, p)).toEqual([]);
    expect(await enAlertas(p)).toBeUndefined();
    expect(await filaDeStock(p)).toMatchObject({ bajoMinimo: false });
  });

  it('un producto sin mínimo (saldo 5) pasa a SIN_CONTROL y vuelve sin avisar', async () => {
    const p = await productoConSaldo(5, null);
    const { eventos } = await conEventos(ctx, async () => {
      await patchTipo(p, 'SIN_CONTROL');
      await patchTipo(p, 'UNIDADES');
    });
    expect(avisosDe(eventos, p)).toEqual([]);
    expect(await enAlertas(p)).toBeUndefined();
  });

  it('un PATCH rechazado (400) que pedía pasar a SIN_CONTROL no publica nada y el producto sigue en las alertas', async () => {
    const p = await productoConSaldo(5, 10);
    const { resultado, eventos } = await conEventos(ctx, () =>
      llamar(ctx, A().t.admin, {
        metodo: 'patch',
        ruta: `/carta/productos/${p}`,
        cuerpo: { tipoControlStock: 'SIN_CONTROL', precio: 'no-es-un-monto' },
      }),
    );
    expect(resultado.status).toBe(400);
    expect(avisosDe(eventos, p)).toEqual([]);
    expect(await enAlertas(p)).toBeDefined();
    expect(await filaDeStock(p)).toMatchObject({ tipoControlStock: 'UNIDADES', bajoMinimo: true });
  });

  it('un PATCH a un producto inexistente (404) no publica ningún aviso', async () => {
    const { resultado, eventos } = await conEventos(ctx, () =>
      llamar(ctx, A().t.admin, {
        metodo: 'patch',
        ruta: `/carta/productos/${randomUUID()}`,
        cuerpo: { tipoControlStock: 'SIN_CONTROL' },
      }),
    );
    expect(resultado.status).toBe(404);
    expect(eventos.filter((ev) => ev.nombre === 'inventario.alerta')).toEqual([]);
  });
});

describe('R2-F2: una vez por cruce y por sucursal con el módulo INVENTARIO', () => {
  let supervisorS2: string;
  beforeAll(async () => {
    const persona = await crearPersona(ctx, mundo.e.A.tokenAdmin, [
      { sucursalId: A().S1, rol: 'SUPERVISOR' },
      { sucursalId: A().S2, rol: 'SUPERVISOR' },
    ]);
    supervisorS2 = await sesionContrasena(ctx, persona, A().S2);
  });

  it('con el producto bajo mínimo en dos sucursales con el módulo: un aviso por sucursal, cada uno en su sala, al salir y al volver', async () => {
    const p = await productoConSaldo(5, 10);
    await ingresarOk(ctx, supervisorS2, proveedorId, [
      { productoId: p, cantidad: 4, costoTotal: '4.00' },
    ]);
    await fijarMinimoOk(ctx, supervisorS2, p, 10);

    for (const [destino, bajoMinimo] of [
      ['SIN_CONTROL', false],
      ['UNIDADES', true],
    ] as const) {
      const { eventos } = await conEventos(ctx, () => patchTipo(p, destino));
      const avisos = avisosDe(eventos, p);
      expect(avisos, destino).toHaveLength(2);
      const porSucursal = new Map(avisos.map((ev) => [ev.datos.sucursalId as string, ev]));
      expect([...porSucursal.keys()].sort(), destino).toEqual([A().S1, A().S2].sort());
      for (const [sucursalId, ev] of porSucursal) {
        expect(ev.datos, destino).toEqual({ sucursalId, productoId: p, bajoMinimo });
        expect(ev.sala, destino).toEqual({ tipo: 'sucursal', sucursalId });
      }
    }
    expect(await enAlertas(p, supervisorS2)).toMatchObject({ saldo: 4, stockMinimo: 10 });
    expect(await enAlertas(p)).toMatchObject({ saldo: 5, stockMinimo: 10 });
  });

  it('una sucursal sin el módulo INVENTARIO no recibe el aviso; la que lo tiene sí', async () => {
    const p = await productoConSaldo(5, 10);
    await ingresarOk(ctx, supervisorS2, proveedorId, [
      { productoId: p, cantidad: 4, costoTotal: '4.00' },
    ]);
    await fijarMinimoOk(ctx, supervisorS2, p, 10);

    await cambiarPlan(
      mundo,
      'A',
      A().S2,
      TODOS_LOS_MODULOS.filter((m) => m !== 'INVENTARIO'),
    );
    try {
      for (const [destino, bajoMinimo] of [
        ['SIN_CONTROL', false],
        ['UNIDADES', true],
      ] as const) {
        const { eventos } = await conEventos(ctx, () => patchTipo(p, destino));
        expect(
          avisosDe(eventos, p).map((ev) => ev.datos),
          destino,
        ).toEqual([{ sucursalId: A().S1, productoId: p, bajoMinimo }]);
      }
    } finally {
      await cambiarPlan(mundo, 'A', A().S2, TODOS_LOS_MODULOS);
    }
  });
});
