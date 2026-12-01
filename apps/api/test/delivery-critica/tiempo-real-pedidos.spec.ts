// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P1 y P2 (parte 5) · Los eventos del pedido por el transporte real (Socket.IO con el adaptador de PostgreSQL), criterios
// 30, 45, 48, 57, 75 y 85 en lo que toca a las salas:
// - `pedido.nuevo` `{ ordenId, numero, tipo }` al crear un pedido web llega en menos de 1 segundo a los equipos
//   conectados de la sucursal del pedido y nunca a los de otra sucursal, al Administrador sin sucursal activa ni a los de
//   otra empresa;
// - `pedido.cambio` `{ ordenId, estado }` al confirmar y al rechazar, con la misma regla;
// - pesan menos de 4 KB y no llevan datos personales; una réplica o un rechazo no publican nada.
// Hoy las rutas públicas responden 401 y las de la PWA lanzan "No implementado": las pruebas fallan por eso.
import {
  eventoPedidoCambioDatosSchema,
  eventoPedidoNuevoDatosSchema,
} from '@restaurante/contratos';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ClienteTiempoReal } from '../soporte';
import {
  arrancarDelivery,
  clienteNuevo,
  confirmarOk,
  crearOk,
  cuerpoW2,
  enviarPedido,
  esperarError,
  exigirEstado,
  prepararMundo,
  rechazarOk,
  s1,
  sesionContrasena,
  ventanaNueva,
  type AppInventario,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let mundoPendiente: Promise<MundoDelivery> | undefined;
const mundo = (): Promise<MundoDelivery> => (mundoPendiente ??= prepararMundo(ctx));
const abiertos: ClienteTiempoReal[] = [];

beforeAll(async () => {
  ctx = await arrancarDelivery({ poolMax: 5, tiempoReal: true });
});

afterEach(() => {
  for (const c of abiertos.splice(0)) c.cerrar();
});

afterAll(async () => {
  for (const c of abiertos.splice(0)) c.cerrar();
  await mundoPendiente?.then((w) => w.cierres.cerrarTodo()).catch(() => undefined);
  await ctx?.cerrar();
});

type Quien =
  | 'A.cajeroS1'
  | 'A.mozoS1'
  | 'A.adminS1'
  | 'A.cajeroS2'
  | 'A.adminSin'
  | 'B.cajeroS1'
  | 'B.adminSin';
const DE_S1_DE_A: Quien[] = ['A.cajeroS1', 'A.mozoS1', 'A.adminS1'];
const TODOS: Quien[] = [...DE_S1_DE_A, 'A.cajeroS2', 'A.adminSin', 'B.cajeroS1', 'B.adminSin'];

async function conectarTodos(w: MundoDelivery): Promise<Record<Quien, ClienteTiempoReal>> {
  await w.B.base.refrescarSesiones();
  const tokens: Record<Quien, string> = {
    'A.cajeroS1': w.A.base.t.cajero,
    'A.mozoS1': w.A.base.t.mozo,
    'A.adminS1': w.A.base.t.adminS1,
    'A.cajeroS2': await sesionContrasena(ctx, w.A.base.personas.cajero, w.A.base.S2),
    'A.adminSin': w.A.base.t.admin,
    'B.cajeroS1': w.B.base.t.cajero,
    'B.adminSin': w.B.base.t.admin,
  };
  const clientes = {} as Record<Quien, ClienteTiempoReal>;
  for (const quien of TODOS) {
    const c = await ClienteTiempoReal.conectar(ctx.app, { token: tokens[quien] });
    abiertos.push(c);
    clientes[quien] = c;
  }
  return clientes;
}

/** Quién recibe el evento (en menos de un segundo) y quién no (durante 700 ms). */
async function exigirReparto(
  clientes: Record<Quien, ClienteTiempoReal>,
  nombre: string,
  reciben: Quien[],
): Promise<unknown[]> {
  const fallos: string[] = [];
  const recibidos: unknown[] = [];
  await Promise.all(
    TODOS.map(async (quien) => {
      const c = clientes[quien];
      if (reciben.includes(quien)) {
        try {
          recibidos.push(await c.esperarEvento(nombre, 1000));
          await c.noRecibe(nombre, 300);
        } catch (error) {
          fallos.push(`${quien} debía recibir ${nombre}: ${(error as Error).message}`);
        }
      } else {
        try {
          await c.noRecibe(nombre, 700);
        } catch (error) {
          fallos.push(`${quien} no debía recibir ${nombre}: ${(error as Error).message}`);
        }
      }
    }),
  );
  expect(fallos).toEqual([]);
  return recibidos;
}

const limpiar = (clientes: Record<Quien, ClienteTiempoReal>) =>
  Object.values(clientes).forEach((c) => c.limpiar());

describe('criterios 30 y 75 · pedido.nuevo solo llega a la sala de la sucursal del pedido', () => {
  it('lo reciben los equipos de S1 de A en menos de 1 segundo con { ordenId, numero, tipo } y nadie más', async () => {
    const w = await mundo();
    await ventanaNueva(w);
    const clientes = await conectarTodos(w);
    limpiar(clientes);
    const p = await crearOk(ctx, s1(w.A), cuerpoW2(w.A));
    const recibidos = await exigirReparto(clientes, 'pedido.nuevo', DE_S1_DE_A);
    for (const datos of recibidos) {
      expect(eventoPedidoNuevoDatosSchema.parse(datos)).toEqual({
        ordenId: p.id,
        numero: p.numero,
        tipo: 'PARA_LLEVAR',
      });
      expect(Buffer.byteLength(JSON.stringify(datos))).toBeLessThan(4096);
      expect(JSON.stringify(datos)).not.toContain('Juan');
    }
  });

  it('una réplica y un rechazo no publican nada', async () => {
    const w = await mundo();
    await ventanaNueva(w);
    const clientes = await conectarTodos(w);
    const cuerpo = cuerpoW2(w.A);
    const cliente = clienteNuevo(ctx);
    await crearOk(ctx, s1(w.A), cuerpo, cliente);
    // El `pedido.nuevo` de la creación sale después de confirmar la transacción: se espera a que llegue y se
    // consume antes de limpiar; si no, llega después de limpiar y se confunde con uno de la réplica.
    await exigirReparto(clientes, 'pedido.nuevo', DE_S1_DE_A);
    limpiar(clientes);
    exigirEstado(await enviarPedido(ctx, s1(w.A), cuerpo, cliente), 201, 'réplica');
    esperarError(
      await enviarPedido(ctx, s1(w.A), cuerpoW2(w.A, { consentimiento: false })),
      422,
      'CONSENTIMIENTO_REQUERIDO',
    );
    for (const quien of TODOS) await clientes[quien].noRecibe('pedido.nuevo', 400);
  });
});

describe('criterios 45, 48, 57 y 75 · pedido.cambio solo llega a la sala de la sucursal del pedido', () => {
  it('confirmar publica pedido.cambio con ABIERTA (y los eventos de cocina y de la orden de 004) solo en S1 de A', async () => {
    const w = await mundo();
    await ventanaNueva(w);
    const p = await crearOk(ctx, s1(w.A), cuerpoW2(w.A));
    const clientes = await conectarTodos(w);
    limpiar(clientes);
    await confirmarOk(ctx, w.A.base.t.cajero, p.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    const recibidos = await exigirReparto(clientes, 'pedido.cambio', DE_S1_DE_A);
    for (const datos of recibidos) {
      expect(eventoPedidoCambioDatosSchema.parse(datos)).toEqual({
        ordenId: p.id,
        estado: 'ABIERTA',
      });
    }
    await exigirReparto(clientes, 'orden.cambio', DE_S1_DE_A);
  });

  it('rechazar publica pedido.cambio con RECHAZADA solo en S1 de A', async () => {
    const w = await mundo();
    await ventanaNueva(w);
    const p = await crearOk(ctx, s1(w.A), cuerpoW2(w.A));
    const clientes = await conectarTodos(w);
    limpiar(clientes);
    await rechazarOk(ctx, w.A.base.t.cajero, p.id, 'Pedido falso');
    const recibidos = await exigirReparto(clientes, 'pedido.cambio', DE_S1_DE_A);
    for (const datos of recibidos) {
      expect(eventoPedidoCambioDatosSchema.parse(datos)).toEqual({
        ordenId: p.id,
        estado: 'RECHAZADA',
      });
      expect(JSON.stringify(datos)).not.toContain('Pedido falso');
    }
  });

  it('el pedido de B llega solo a los equipos de B: A no recibe nada', async () => {
    const w = await mundo();
    await ventanaNueva(w);
    const clientes = await conectarTodos(w);
    limpiar(clientes);
    await crearOk(ctx, s1(w.B), cuerpoW2(w.B));
    await exigirReparto(clientes, 'pedido.nuevo', ['B.cajeroS1']);
  });
});
