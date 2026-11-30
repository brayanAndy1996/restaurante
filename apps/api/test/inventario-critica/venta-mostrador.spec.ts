// spec: 007-inventario (pruebas protegidas)
//
// P2 · Criterio 18 (ruta crítica): la venta de mostrador (006, criterio 80) descuenta igual que un envío, porque es el
// mismo envío. Con un faltante responde 422 `STOCK_INSUFICIENTE` y no queda nada: ni orden, ni comprobante, ni número
// de llamado, ni número de serie, ni trabajos de impresión, ni movimientos, ni agotados, ni eventos. Con stock, deja el
// movimiento VENTA con el envío de la venta y como autor al Cajero.
// Usa el escenario de caja de 006 (empresas A y B, cajas y series, turnos) con el puerto real instalado.
// Hoy falla: el puerto real lanza "No implementado" y las tablas de inventario no existen.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  abrirTurno,
  api,
  cerrarAdmin,
  crearEscenario,
  efectivo,
  escribir,
  esperarError,
  exigirEstado,
  filas,
  ultimoNumero as ultimoNumeroDeSerie,
  type AppP5,
  type Escenario,
  type Libre,
  type Res,
} from '../caja-critica/fabrica-caja';
import { InventarioObservador } from '../salon-critica/fabrica-p2';
import { arrancarInventario, type AppInventario } from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 600_000 });

let app: AppInventario;
let ctx: AppP5;
let esc: Escenario;
const A = () => esc.A;
let tokenCajero: string;
let empanada: string;
let turnoCajero: Promise<string> | undefined;

beforeAll(async () => {
  app = await arrancarInventario({ puerto: 'real', poolMax: 8 });
  // El escenario de caja de 006 espera la forma de su propia aplicación; el inventario observador no se instala.
  ctx = Object.assign(app, {
    inventario: new InventarioObservador(app.publicador),
    url: '',
  }) as unknown as AppP5;
  esc = await crearEscenario(ctx);
  tokenCajero = A().token.cajero!;
  // Una porción vendible por sí sola, para vender en el mostrador sin tocar la carta de 006.
  const familia = await api(ctx, A().token.admin, 'post', '/carta/familias', {
    nombre: 'Mostrador',
  });
  exigirEstado(familia, 201, 'Crear la familia (003)');
  const producto = await api(ctx, A().token.admin, 'post', '/carta/productos', {
    tipo: 'SIMPLE',
    nombre: 'Empanada del día',
    familiaId: familia.body.id,
    precio: '5.00',
    estacionId: A().carta.estacionCocinaId,
    tipoControlStock: 'PORCIONES',
  });
  exigirEstado(producto, 201, 'Crear la Empanada del día (003)');
  empanada = producto.body.id as string;
});
afterAll(async () => {
  await app?.cerrar();
  await cerrarAdmin();
});

const turno = () =>
  (turnoCajero ??= (async () => abrirTurno(ctx, tokenCajero, (await A().cajas()).S1!.caja1))());

function cuerpoVenta(turnoId: string, productoId: string, cantidad: number): Libre {
  const total = (5 * cantidad).toFixed(2);
  return {
    id: randomUUID(),
    turnoId,
    lineas: [{ productoId, modificadorIds: [], cantidad }],
    total,
    comprobante: { tipo: 'BOLETA', formato: 'DETALLADO' },
    pagos: [efectivo(total, total)],
    redondeo: '0.00',
  };
}

const vender = (cuerpo: Libre): Promise<Res> =>
  escribir(ctx, tokenCajero, 'post', '/ventas-mostrador', cuerpo);

async function cuenta(sql: string, parametros: unknown[]): Promise<number> {
  return Number((await filas<{ n: string }>(sql, parametros))[0]!.n);
}

/** Lo que dejan las ventas y el inventario en S1: para comprobar que un rechazo no dejó nada. */
async function huella() {
  const s = A().S1;
  const n = (sql: string) => cuenta(sql, [s]);
  return {
    ordenes: await n(
      `SELECT count(*) AS n FROM orden WHERE sucursal_id = $1 AND tipo = 'MOSTRADOR'`,
    ),
    envios: await n(
      'SELECT count(*) AS n FROM envio e JOIN orden o ON o.id = e.orden_id WHERE o.sucursal_id = $1',
    ),
    items: await n(
      'SELECT count(*) AS n FROM item i JOIN orden o ON o.id = i.orden_id WHERE o.sucursal_id = $1',
    ),
    comandas: await n('SELECT count(*) AS n FROM comanda WHERE sucursal_id = $1'),
    comprobantes: await n('SELECT count(*) AS n FROM comprobante WHERE sucursal_id = $1'),
    trabajos: await n('SELECT count(*) AS n FROM trabajo_impresion WHERE sucursal_id = $1'),
    llamado: await n(
      `SELECT coalesce((SELECT ultimo FROM contador_llamado WHERE sucursal_id = $1
                        ORDER BY dia_operativo DESC LIMIT 1), 0) AS n`,
    ),
    serie: await ultimoNumeroDeSerie((await A().cajas()).S1!.caja1, 'BOLETA'),
    movimientos: await n('SELECT count(*) AS n FROM movimiento_kardex WHERE sucursal_id = $1'),
    agotados: await n('SELECT count(*) AS n FROM producto_agotado WHERE sucursal_id = $1'),
    stock: (
      await filas<{ s: string }>(
        `SELECT coalesce(string_agg(producto_id::text || ':' || saldo::text || ':' || ultimo_numero::text, ','
                                    ORDER BY producto_id), '') AS s
           FROM stock_sucursal WHERE sucursal_id = $1`,
        [s],
      )
    )[0]!.s,
  };
}

const cargar = (productoId: string, cantidad: number): Promise<Res> =>
  escribir(ctx, A().token.cocina, 'post', '/inventario/cargas', {
    id: randomUUID(),
    lineas: [{ productoId, cantidad }],
  });

describe('criterio 18 · la venta de mostrador descuenta como un envío', () => {
  it('con un faltante (la porción nunca se cargó) responde 422 STOCK_INSUFICIENTE y no queda nada', async () => {
    const turnoId = await turno();
    const antes = await huella();
    await new Promise((r) => setTimeout(r, 50));
    app.publicador.limpiar();
    const res = await vender(cuerpoVenta(turnoId, empanada, 2));
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    expect(res.body).toEqual({
      codigo: 'STOCK_INSUFICIENTE',
      mensaje: 'No alcanza: Empanada del día (quedan 0)',
      faltantes: [{ productoId: empanada, nombre: 'Empanada del día', disponible: 0, pedido: 2 }],
    });
    expect(await huella()).toEqual(antes);
    await new Promise((r) => setTimeout(r, 80));
    expect(app.publicador.eventos()).toEqual([]);
  });

  it('con stock vende, deja el VENTA del envío de la venta a nombre del Cajero y un faltante posterior se rechaza sin tocar el saldo', async () => {
    const turnoId = await turno();
    exigirEstado(await cargar(empanada, 5), 201, 'Cargar 5 Empanadas (007, criterio 31)');
    const res = await vender(cuerpoVenta(turnoId, empanada, 2));
    exigirEstado(res, 201, 'Vender 2 Empanadas');
    const { venta, envio } = res.body;
    const movimientos = await filas(
      `SELECT numero, tipo, cantidad, saldo, origen, origen_id, creado_por_usuario_id
         FROM movimiento_kardex WHERE sucursal_id = $1 AND producto_id = $2 ORDER BY numero`,
      [A().S1, empanada],
    );
    expect(movimientos.map((m) => [m.numero, m.tipo, m.cantidad, m.saldo])).toEqual([
      [1, 'CARGA', 5, 5],
      [2, 'VENTA', -2, 3],
    ]);
    expect(movimientos[1]).toMatchObject({
      origen: 'ENVIO',
      origen_id: envio.id,
      creado_por_usuario_id: A().personas.cajero!.id,
    });
    expect(envio.ordenId).toBe(venta.ordenId);

    const antes = await huella();
    const rechazo = await vender(cuerpoVenta(turnoId, empanada, 4));
    esperarError(rechazo, 422, 'STOCK_INSUFICIENTE');
    expect(rechazo.body.faltantes).toEqual([
      { productoId: empanada, nombre: 'Empanada del día', disponible: 3, pedido: 4 },
    ]);
    expect(await huella()).toEqual(antes);
  });

  it('con unidades que bloquean (regla de la sucursal) la Gaseosa sin stock también se rechaza en el mostrador', async () => {
    const turnoId = await turno();
    const regla = await api(ctx, A().token.admin, 'patch', `/sucursales/${A().S1}/inventario`, {
      bloquearUnidadesSinStock: true,
    });
    exigirEstado(regla, 200, 'Bloquear las unidades sin stock (007, criterio 1)');
    try {
      const antes = await huella();
      const res = await vender(cuerpoVenta(turnoId, A().carta.gaseosa, 1));
      esperarError(res, 422, 'STOCK_INSUFICIENTE');
      expect(res.body.faltantes).toEqual([
        { productoId: A().carta.gaseosa, nombre: 'Gaseosa 1 L', disponible: 0, pedido: 1 },
      ]);
      expect(await huella()).toEqual(antes);
    } finally {
      exigirEstado(
        await api(ctx, A().token.admin, 'patch', `/sucursales/${A().S1}/inventario`, {
          bloquearUnidadesSinStock: false,
        }),
        200,
        'Volver a avisar',
      );
    }
  });
});
