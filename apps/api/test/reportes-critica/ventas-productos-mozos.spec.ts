// spec: 009-reportes (pruebas protegidas)
//
// P3a · Ventas por producto y familia y ventas por mozo (ruta crítica), 009 criterios 26, 27, 29, 31 y 32:
// `GET /reportes/ventas/productos` y `GET /reportes/ventas/mozos`.
//
// - 26: de dónde sale cada fila (líneas guardadas de los comprobantes): ejemplo de dos cuentas C en modo TOTAL (Lomo 4 por
//   112.00, Gaseosa 2 por 18.00, Mandarina 2 por 6.00, Bolsa 4 por 0.40, ICBPER 2.00, total 138.40), cortesías y
//   descuentos por ítem.
// - 27: las líneas "por consumo" de las partes iguales van a `sinDesglose` y las líneas con ítem a su producto.
// - 29: Σ filas + sinDesglose + icbper = total = `ventas.total` del resumen (ejemplo y propiedad con cobros al azar).
// - 31: atribución al mozo de la orden, "Sin mozo" para el mostrador, mesas unidas sin duplicar el comprobante.
// - 32: Σ de los mozos = total = `ventas.total`, y Σ comprobantes = `ventas.cantidad`.
//
// Lecturas de la especificación:
// - El ejemplo de productos se arma en S3 (una sucursal sin otras ventas): dos cuentas C cobradas con una sola boleta
//   cada una en efectivo. El ejemplo de mozos es el de S1 (T1 del día D) tal cual lo dice el criterio 31.
// - Con partes iguales, de las líneas del cobro solo se afirma lo que dice la especificación: `sinDesglose.comprobantes`
//   cuenta los comprobantes con alguna línea sin ítem, esas líneas no suman a ningún producto y el reporte sigue
//   cuadrando; no se afirma cuánto de la bolsa queda en cada parte.
// - Un descuento por ítem de 10 % sobre 1 Lomo deja `importe` en 25.20 (lo cobrado con IGV, ya con el descuento) y una
//   cortesía de 1 de 2 Lomos deja 1 en `cantidad`, 1 en `cantidadCortesia` y 28.00 en `importe`.
import { randomUUID } from 'node:crypto';
import {
  reporteMozosSchema,
  reporteProductosSchema,
  reporteVentasSchema,
  type ReporteMozos,
  type ReporteProductos,
} from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  aleatorio,
  centimos,
  cerrarAdmin,
  DIA,
  DIA_D,
  ejemplo,
  escribir,
  exigirEstado,
  leer,
  montoDe,
  Mundo,
  pedir,
  RUTAS_9A,
  sumarMontos,
  ventaAlAzar,
  type Consulta,
  type NombreLinea,
  type Sucursal,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let m: Mundo;
let turnoS3: string;

beforeAll(async () => {
  m = await Mundo.crear();
  await ejemplo(m);
  turnoS3 = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

async function productos(
  quien: string,
  sucursal: Sucursal,
  consulta: Consulta = DIA,
): Promise<ReporteProductos> {
  const res = await pedir(m.ctx, await m.tok('A', quien, sucursal), RUTAS_9A.productos, consulta);
  return leer(res, reporteProductosSchema, `GET ${RUTAS_9A.productos}`);
}
async function mozos(
  quien: string,
  sucursal: Sucursal,
  consulta: Consulta = DIA,
): Promise<ReporteMozos> {
  const res = await pedir(m.ctx, await m.tok('A', quien, sucursal), RUTAS_9A.mozos, consulta);
  return leer(res, reporteMozosSchema, `GET ${RUTAS_9A.mozos}`);
}
async function totalDelResumen(
  quien: string,
  sucursal: Sucursal,
  consulta: Consulta = DIA,
): Promise<{ total: string; cantidad: number }> {
  const res = await pedir(m.ctx, await m.tok('A', quien, sucursal), RUTAS_9A.resumen, consulta);
  return leer(res, reporteVentasSchema, `GET ${RUTAS_9A.resumen}`).ventas;
}
const productosS3 = (consulta: Consulta = DIA) => productos('supervisorS3', 'S3', consulta);
const mozosS3 = (consulta: Consulta = DIA) => mozos('supervisorS3', 'S3', consulta);

const fila = (r: ReporteProductos, nombre: string) => r.filas.find((f) => f.nombre === nombre);

/** Σ filas + sinDesglose + icbper = total (criterio 29). */
function cuadraProductos(r: ReporteProductos): void {
  expect(sumarMontos([...r.filas.map((f) => f.importe), r.sinDesglose.importe, r.icbper])).toBe(
    r.total,
  );
}

const cajeroS3 = () => m.tok('A', 'cajeroS3', 'S3');
const mozoS3 = () => m.tok('A', 'supervisorS3', 'S3');

/** Una cuenta de S3 con las líneas dadas, cobrada entera (modo TOTAL, en efectivo). */
async function cobroTotal(lineas: Array<[NombreLinea, number]>) {
  const cuenta = await m.cuenta('A', 'S3', await mozoS3(), lineas);
  const cobro = await m.cobrarParte(cuenta, await cajeroS3(), turnoS3, { pagos: 'EFECTIVO' });
  return { cuenta, cobro };
}

// ------------------------------------------------------------------------------------------------
// Criterio 31 y 32 · mozos, con el ejemplo de S1
// ------------------------------------------------------------------------------------------------

describe('criterios 31 y 32 · ventas por mozo (ejemplo de S1, día D)', () => {
  it('Ana 3 órdenes y 3 comprobantes por 207.60, Luis 1 y 1 por 69.20 y "Sin mozo" 1 y 1 por 33.34, en ese orden', async () => {
    const r = await mozos('supervisor', 'S1');
    expect(r.filas).toEqual([
      {
        mozo: { id: m.persona('A', 'ana').id, nombre: 'Ana' },
        ordenes: 3,
        comprobantes: 3,
        total: '207.60',
      },
      {
        mozo: { id: m.persona('A', 'luis').id, nombre: 'Luis' },
        ordenes: 1,
        comprobantes: 1,
        total: '69.20',
      },
      { mozo: null, ordenes: 1, comprobantes: 1, total: '33.34' },
    ]);
    expect(r.total).toBe('310.14');
    expect(r.desde).toBe(DIA_D);
    expect(r.hasta).toBe(DIA_D);
  });

  it('cuadra con el resumen: Σ total = total = ventas.total y Σ comprobantes = ventas.cantidad (S1, S2 y el consolidado)', async () => {
    for (const [quien, sucursal, consulta] of [
      ['supervisor', 'S1', DIA],
      ['supervisorS2', 'S2', DIA],
      ['admin', 'S1', DIA],
    ] as const) {
      const r = await mozos(quien, sucursal, consulta);
      const ventas = await totalDelResumen(quien, sucursal, consulta);
      expect(sumarMontos(r.filas.map((f) => f.total))).toBe(r.total);
      expect(r.total).toBe(ventas.total);
      expect(r.filas.reduce((s, f) => s + f.comprobantes, 0)).toBe(ventas.cantidad);
    }
  });

  it('el consolidado del Administrador (S1 + S2) suma la venta del mozo-supervisor de S2 a su fila y "Sin mozo" va al final', async () => {
    const r = await mozos('admin', 'S1');
    expect(r.total).toBe('379.34');
    const s2 = r.filas.find((f) => f.mozo?.id === m.persona('A', 'supervisorS2').id);
    expect(s2).toMatchObject({ ordenes: 1, comprobantes: 1, total: '69.20' });
    expect(r.filas.at(-1)!.mozo).toBeNull();
    const totales = r.filas.filter((f) => f.mozo !== null).map((f) => centimos(f.total));
    expect([...totales].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))).toEqual(totales);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterios 26 y 29 · productos, con el ejemplo de dos cuentas C en S3
// ------------------------------------------------------------------------------------------------

describe('criterio 26 · de dónde sale cada fila (dos cuentas C en modo TOTAL, S3)', () => {
  beforeAll(async () => {
    await cobroTotal([
      ['lomo', 2],
      ['gaseosa', 1],
      ['bolsa', 2],
      ['mandarina', 1],
    ]);
    await cobroTotal([
      ['lomo', 2],
      ['gaseosa', 1],
      ['bolsa', 2],
      ['mandarina', 1],
    ]);
  });

  it('Lomo saltado 4 por 112.00, Gaseosa 2 por 18.00, Mandarina 2 por 6.00, Bolsa 4 por 0.40, icbper 2.00 y total 138.40, ordenadas por importe', async () => {
    const r = await productosS3();
    expect(r.agrupar).toBe('PRODUCTO');
    expect(
      r.filas.map(({ nombre, cantidad, cantidadCortesia, importe }) => ({
        nombre,
        cantidad,
        cantidadCortesia,
        importe,
      })),
    ).toEqual([
      { nombre: 'Lomo saltado', cantidad: 4, cantidadCortesia: 0, importe: '112.00' },
      { nombre: 'Gaseosa 1 L', cantidad: 2, cantidadCortesia: 0, importe: '18.00' },
      { nombre: 'Mandarina', cantidad: 2, cantidadCortesia: 0, importe: '6.00' },
      { nombre: 'Bolsa plástica', cantidad: 4, cantidadCortesia: 0, importe: '0.40' },
    ]);
    expect(r.filas.every((f) => f.familia?.nombre === 'Platos')).toBe(true);
    expect(r.sinDesglose).toEqual({ comprobantes: 0, importe: '0.00' });
    expect(r.icbper).toBe('2.00');
    expect(r.total).toBe('138.40');
    cuadraProductos(r);
  });

  it('el total es el ventas.total del resumen con los mismos filtros', async () => {
    const r = await productosS3();
    const ventas = await totalDelResumen('supervisorS3', 'S3');
    expect(r.total).toBe(ventas.total);
  });

  it('agrupar=FAMILIA: una fila "Platos" con id y nombre de la familia, sin familia, y las mismas sumas que por producto', async () => {
    const porProducto = await productosS3();
    const porFamilia = await productosS3({ ...DIA, agrupar: 'FAMILIA' });
    expect(porFamilia.agrupar).toBe('FAMILIA');
    expect(porFamilia.filas).toHaveLength(1);
    expect(porFamilia.filas[0]).toMatchObject({
      nombre: 'Platos',
      familia: null,
      cantidad: 12,
      cantidadCortesia: 0,
      importe: '136.40',
    });
    expect(porFamilia.filas[0]!.id).toBe(porProducto.filas[0]!.familia!.id);
    expect(porFamilia.icbper).toBe(porProducto.icbper);
    expect(porFamilia.total).toBe(porProducto.total);
    expect(porFamilia.sinDesglose).toEqual(porProducto.sinDesglose);
  });

  it('una cortesía de 1 de 2 Lomos deja 1 en cantidad, 1 en cantidadCortesia y 28.00 de importe; un descuento de 10 % en 1 Lomo deja 25.20', async () => {
    const antes = fila(await productosS3(), 'Lomo saltado')!;
    const supervisor = await mozoS3(); // el Supervisor de S3 es quien opera el salón y puede dar cortesías
    const cuenta = await m.cuenta('A', 'S3', supervisor, [['lomo', 2]]);
    exigirEstado(
      await escribir(m.ctx, supervisor, 'post', `/cuentas/${cuenta.ordenId}/cortesias`, {
        id: randomUUID(),
        itemId: cuenta.item.lomo,
        cantidad: 1,
        motivo: 'Atención de la casa',
      }),
      201,
      'Cortesía (006, criterio 43)',
    );
    await m.cobrarParte(cuenta, await cajeroS3(), turnoS3, { pagos: 'EFECTIVO' });
    const trasCortesia = fila(await productosS3(), 'Lomo saltado')!;
    expect(trasCortesia.cantidad).toBe(antes.cantidad + 1);
    expect(trasCortesia.cantidadCortesia).toBe(antes.cantidadCortesia + 1);
    expect(trasCortesia.importe).toBe(sumarMontos([antes.importe, '28.00']));

    const conDescuento = await m.cuenta('A', 'S3', supervisor, [['lomo', 1]]);
    exigirEstado(
      await escribir(m.ctx, supervisor, 'post', `/cuentas/${conDescuento.ordenId}/descuentos`, {
        id: randomUUID(),
        itemId: conDescuento.item.lomo,
        tipo: 'PORCENTAJE',
        valor: '10.00',
        motivo: 'Cliente frecuente',
      }),
      201,
      'Descuento por ítem (006, criterio 38)',
    );
    await m.cobrarParte(conDescuento, await cajeroS3(), turnoS3, { pagos: 'EFECTIVO' });
    const trasDescuento = fila(await productosS3(), 'Lomo saltado')!;
    expect(trasDescuento.cantidad).toBe(trasCortesia.cantidad + 1);
    expect(trasDescuento.importe).toBe(sumarMontos([trasCortesia.importe, '25.20']));
    cuadraProductos(await productosS3());
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 27 · partes iguales
// ------------------------------------------------------------------------------------------------

describe('criterio 27 · partes iguales', () => {
  it('una cuenta C cobrada en 2 partes iguales suma sus líneas por consumo a sinDesglose (2 comprobantes), las bolsas van a su producto y cuadra', async () => {
    const antes = await productosS3();
    const cuenta = await m.cuentaC('A', 'S3', await mozoS3());
    const cajero = await cajeroS3();
    await m.cobrarParte(cuenta, cajero, turnoS3, {
      parte: { tipo: 'IGUALES', partesRestantes: 2 },
      formato: 'CONSUMO',
      pagos: 'EFECTIVO',
    });
    await m.cobrarParte(cuenta, cajero, turnoS3, {
      parte: { tipo: 'IGUALES', partesRestantes: 1 },
      formato: 'CONSUMO',
      pagos: 'EFECTIVO',
    });
    const r = await productosS3();
    expect(r.sinDesglose.comprobantes).toBe(antes.sinDesglose.comprobantes + 2);
    expect(centimos(r.sinDesglose.importe)).toBeGreaterThan(centimos(antes.sinDesglose.importe));
    // Lo que no tiene ítem no suma a ningún producto: Lomo, Gaseosa y Mandarina no cambian.
    for (const nombre of ['Lomo saltado', 'Gaseosa 1 L', 'Mandarina']) {
      expect(fila(r, nombre)).toEqual(fila(antes, nombre));
    }
    // Las líneas con ítem de esos mismos comprobantes (las bolsas) sí van a su producto.
    expect(fila(r, 'Bolsa plástica')!.cantidad).toBeGreaterThan(
      fila(antes, 'Bolsa plástica')!.cantidad,
    );
    cuadraProductos(r);
    const ventas = await totalDelResumen('supervisorS3', 'S3');
    expect(r.total).toBe(ventas.total);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 31 · mozos en S3 (mesas unidas) y 32
// ------------------------------------------------------------------------------------------------

describe('criterio 31 · mozos de S3, mesas unidas', () => {
  it('una cuenta de mesas unidas cuenta su comprobante una sola vez, en la orden principal', async () => {
    const antes = await mozosS3();
    const supervisor = await mozoS3();
    const cuenta = await m.cuentaC('A', 'S3', supervisor);
    const libre = await m.mesaNueva('A', 'S3');
    exigirEstado(
      await escribir(m.ctx, supervisor, 'post', `/ordenes/${cuenta.ordenId}/union`, {
        mesaIds: [libre],
      }),
      200,
      'Unir mesas (004, criterio 48)',
    );
    const cobro = await m.cobrarParte(cuenta, await cajeroS3(), turnoS3, { pagos: 'EFECTIVO' });
    const r = await mozosS3();
    const yo = m.persona('A', 'supervisorS3').id;
    const antesYo = antes.filas.find((f) => f.mozo?.id === yo)!;
    const despuesYo = r.filas.find((f) => f.mozo?.id === yo)!;
    expect(despuesYo.ordenes).toBe(antesYo.ordenes + 1);
    expect(despuesYo.comprobantes).toBe(antesYo.comprobantes + 1);
    expect(despuesYo.total).toBe(sumarMontos([antesYo.total, cobro.total]));
    expect(r.total).toBe(sumarMontos([antes.total, cobro.total]));
  });
});

// ------------------------------------------------------------------------------------------------
// Criterios 29 y 32 · propiedad con cobros al azar
// ------------------------------------------------------------------------------------------------

describe('criterios 29 y 32 · cuadre con cobros al azar', () => {
  it('con cobros TOTAL, ITEMS e IGUALES, descuentos por ítem y por cuenta y cortesías, productos y mozos cuadran con el resumen', async () => {
    const rng = aleatorio(9029);
    const quien = { mozo: 'supervisorS3', cajero: 'cajeroS3', supervisor: 'supervisorS3' };
    let agregado = 0n;
    const antes = await totalDelResumen('supervisorS3', 'S3');
    for (let i = 0; i < 10; i++) {
      agregado += centimos((await ventaAlAzar(m, 'A', 'S3', rng, quien, turnoS3)).total);
    }
    const ventas = await totalDelResumen('supervisorS3', 'S3');
    expect(ventas.total).toBe(montoDe(centimos(antes.total) + agregado));

    const r = await productosS3();
    cuadraProductos(r);
    expect(r.total).toBe(ventas.total);
    const familia = await productosS3({ ...DIA, agrupar: 'FAMILIA' });
    cuadraProductos(familia);
    expect(familia.total).toBe(ventas.total);
    expect(familia.sinDesglose).toEqual(r.sinDesglose);
    expect(familia.icbper).toBe(r.icbper);
    expect(sumarMontos(familia.filas.map((f) => f.importe))).toBe(
      sumarMontos(r.filas.map((f) => f.importe)),
    );
    expect(familia.filas.reduce((s, f) => s + f.cantidad, 0)).toBe(
      r.filas.reduce((s, f) => s + f.cantidad, 0),
    );
    expect(familia.filas.reduce((s, f) => s + f.cantidadCortesia, 0)).toBe(
      r.filas.reduce((s, f) => s + f.cantidadCortesia, 0),
    );
    // Ordenadas por importe de mayor a menor.
    const importes = r.filas.map((f) => centimos(f.importe));
    expect([...importes].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))).toEqual(importes);

    const mozosHoy = await mozosS3();
    expect(sumarMontos(mozosHoy.filas.map((f) => f.total))).toBe(mozosHoy.total);
    expect(mozosHoy.total).toBe(ventas.total);
    expect(mozosHoy.filas.reduce((s, f) => s + f.comprobantes, 0)).toBe(ventas.cantidad);
  });

  it('el consolidado del Administrador cuadra también: productos, mozos y resumen dicen el mismo total', async () => {
    const ventas = await totalDelResumen('admin', 'S1');
    const p = await productos('admin', 'S1');
    const z = await mozos('admin', 'S1');
    cuadraProductos(p);
    expect(p.total).toBe(ventas.total);
    expect(z.total).toBe(ventas.total);
    expect(z.filas.reduce((s, f) => s + f.comprobantes, 0)).toBe(ventas.cantidad);
  });
});
