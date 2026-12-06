// spec: 007-inventario (pruebas protegidas)
//
// Ronda 3 de ataque adversarial contra 7b, falla R3-F3 (criterios 36, 86 y "Cambio de `tipoControlStock` con stock u
// operaciones en vuelo", punto 2). Un producto que pasa de `UNIDADES` a `PORCIONES` conserva su saldo sin día: "el primer
// movimiento después del cambio lo fija en el día operativo de ese movimiento. No hay merma retroactiva del saldo acumulado
// como unidades". Fijar, cambiar o quitar el stock mínimo no es un movimiento (no toca el saldo ni escribe en el kardex), así
// que nunca fija ni cambia el día del saldo. Dos productos con el mismo saldo y el mismo destino `MERMA`, uno con el mínimo
// tocado y el otro no, se comportan igual: al día operativo siguiente ambos siguen con su saldo, sin `MERMA` de cierre ni en
// el kardex ni después del barrido, hasta que un movimiento real (una carga) fije el día.
// Hoy falla: fijar el mínimo fija `dia_saldo` en el día del saldo; al día siguiente el producto muestra saldo 0, `bajoMinimo`
// verdadero y una `MERMA` de `CIERRE_DIA` por todo el saldo acumulado como unidades, mientras el otro conserva sus 10.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearWorker, type WorkerEnvios } from '../../src/crear-worker';
import { EmpresasConsulta } from '../../src/modulos/plataforma';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import {
  arrancarInventario,
  cargarOk,
  crearMundo,
  llamar,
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
let worker: WorkerEnvios;
let proveedorId: string;
const A = (): MundoEmpresa => mundo.A;

// El reloj arranca el 3 de noviembre a las 10:00; cada "día siguiente" lo pasa a las 10:00 del día operativo que sigue (la hora
// de corte ya pasó).
let dia = 3;
async function diaSiguiente(): Promise<void> {
  dia += 1;
  ctx.reloj.fijar(`2026-11-${String(dia).padStart(2, '0')}T10:00:00-05:00`);
  await A().refrescarSesiones();
}

beforeAll(async () => {
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 8 });
  mundo = await crearMundo(ctx);
  proveedorId = (await proveedorOk(ctx, A().t.cajero)).id as string;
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

async function productoNuevo(): Promise<string> {
  return (
    await crearEnCarta(
      ctx,
      A().t.admin,
      '/carta/productos',
      simpleNuevo(A().carta, {
        nombre: `Sin movimiento ${randomUUID().slice(0, 8)}`,
        precio: '3.00',
        tipoControlStock: 'UNIDADES',
        destinoSobrantes: 'MERMA',
      }),
    )
  ).id;
}

const pasarAPorciones = (p: string) =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p}`, { tipoControlStock: 'PORCIONES' });

interface Observado {
  saldo: number | undefined;
  bajoMinimo: boolean | undefined;
  enAlertas: boolean;
  /** Movimientos de cierre del kardex, registrados o pendientes (los que no deberían existir). */
  cierres: Libre[];
  /** El saldo del último movimiento del kardex (`null` si no tiene movimientos). */
  ultimoSaldo: number | null;
}

/** Lo que se ve por HTTP de un producto: el stock, las alertas y el kardex (con el cierre pendiente aplicado). */
async function observar(p: string): Promise<Observado> {
  const stock = await stockDeSucursal(ctx, A().t.supervisor);
  const fila = (stock.productos as Libre[]).find((x) => x.productoId === p);
  const alertas = await alertasCrudo(ctx, A().t.supervisor);
  expect(alertas.status).toBe(200);
  const kardex = await llamar(ctx, A().t.supervisor, {
    metodo: 'get',
    ruta: `/inventario/productos/${p}/kardex`,
  });
  expect(kardex.status).toBe(200);
  const movimientos = kardex.body.movimientos as Libre[];
  return {
    saldo: fila?.saldo,
    bajoMinimo: fila?.bajoMinimo,
    enAlertas: (alertas.body.alertas as Libre[]).some((a) => a.productoId === p),
    cierres: movimientos.filter((m) => m.origen.tipo === 'CIERRE_DIA'),
    ultimoSaldo: movimientos.length === 0 ? null : (movimientos[0]!.saldo as number),
  };
}

const intactoConSaldo = (saldo: number): Observado => ({
  saldo,
  bajoMinimo: false,
  enAlertas: false,
  cierres: [],
  ultimoSaldo: saldo,
});

interface Variante {
  nombre: string;
  /** El mínimo que ya tenía el producto cuando todavía iba por unidades. */
  minimoPrevio: number | null;
  tocarMinimo: (p: string) => Promise<unknown>;
}

const VARIANTES: Variante[] = [
  {
    nombre: 'fijar un mínimo que no había',
    minimoPrevio: null,
    tocarMinimo: (p) => fijarMinimoOk(ctx, A().t.supervisor, p, 3),
  },
  {
    nombre: 'cambiar el mínimo de 3 a 5',
    minimoPrevio: 3,
    tocarMinimo: (p) => fijarMinimoOk(ctx, A().t.supervisor, p, 5),
  },
  {
    nombre: 'quitar el mínimo',
    minimoPrevio: 3,
    tocarMinimo: (p) => fijarMinimoOk(ctx, A().t.supervisor, p, null),
  },
];

describe('R3-F3: tocar el mínimo no es un movimiento y no fija el día del saldo (criterios 36 y 86)', () => {
  for (const variante of VARIANTES) {
    describe(variante.nombre, () => {
      /** P (el del mínimo tocado) y Q (el testigo), con 10 unidades cada uno, ya por porciones y con el mínimo tocado en P. */
      async function parDePorciones(): Promise<{ p: string; q: string }> {
        const p = await productoNuevo();
        const q = await productoNuevo();
        await ingresarOk(ctx, A().t.cajero, proveedorId, [
          { productoId: p, cantidad: 10, costoTotal: '10.00' },
          { productoId: q, cantidad: 10, costoTotal: '10.00' },
        ]);
        if (variante.minimoPrevio !== null) {
          await fijarMinimoOk(ctx, A().t.supervisor, p, variante.minimoPrevio);
        }
        expect((await pasarAPorciones(p)).status).toBe(200);
        expect((await pasarAPorciones(q)).status).toBe(200);
        await variante.tocarMinimo(p);
        return { p, q };
      }

      it('al día siguiente P y Q siguen con 10, sin MERMA de cierre ni alerta', async () => {
        const { p, q } = await parDePorciones();
        await diaSiguiente();

        expect(await observar(q)).toEqual(intactoConSaldo(10));
        expect(await observar(p)).toEqual(intactoConSaldo(10));
      });

      it('después del barrido de cierre, P y Q siguen con 10 y el kardex no tiene MERMA de cierre', async () => {
        const { p, q } = await parDePorciones();
        await diaSiguiente();

        await worker.cierrePorciones.barrer();

        expect(await observar(q)).toEqual(intactoConSaldo(10));
        expect(await observar(p)).toEqual(intactoConSaldo(10));
      });

      it('un movimiento real (una carga) sí fija el día: ese día P y Q suman 5, y al siguiente se mermean por igual', async () => {
        const { p, q } = await parDePorciones();
        await diaSiguiente();
        await worker.cierrePorciones.barrer();

        await cargarOk(ctx, A().t.cocina, [
          { productoId: p, cantidad: 5 },
          { productoId: q, cantidad: 5 },
        ]);
        expect((await observar(q)).saldo).toBe(15);
        expect((await observar(p)).saldo).toBe(15);
        expect((await observar(p)).cierres).toEqual([]);

        // Desde que la carga fijó el día, el saldo se cierra según su destino (MERMA): los dos igual.
        await diaSiguiente();
        const vistoQ = await observar(q);
        const vistoP = await observar(p);
        expect(vistoQ.saldo).toBe(0);
        expect(vistoQ.cierres).toHaveLength(1);
        expect(vistoQ.cierres[0]).toMatchObject({ tipo: 'MERMA', cantidad: -15, saldo: 0 });
        expect(vistoP.saldo).toBe(vistoQ.saldo);
        expect(vistoP.cierres).toHaveLength(1);
        expect(vistoP.cierres[0]).toMatchObject({ tipo: 'MERMA', cantidad: -15, saldo: 0 });
      });
    });
  }
});
