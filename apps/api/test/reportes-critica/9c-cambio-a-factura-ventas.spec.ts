// spec: 009-reportes (pruebas protegidas)
//
// P3c · El cambio de boleta a factura no afecta las ventas netas (ruta crítica), 009 criterios 78 a 82 (entrega 9c):
// `GET /reportes/ventas/resumen` (por sucursal y consolidado), y lo que no debe cambiar: `ventas`, `porTipo`, `porDia`,
// `porTipoOrden`, `porCanal`, productos, mozos, el X de T1 y la lista de turnos.
//
// - 78: es nota «del cambio» la que modifica un documento que tiene una factura de cambio (la que emitió el cambio y su
//   reemisión); no lo son las notas emitidas sobre la factura del cambio ni las de otra boleta.
// - 79: la respuesta entera del resumen de S1 es igual antes y después del cambio (salvo `generadoEn`); con la devolución de 1
//   Lomo del criterio 16, `notasCredito { 1, "28.00", "28.00" }` y `ventasNetas "282.14"`; consolidado `ventasNetas "351.34"`,
//   suma exacta de sucursales; un cambio emitido el día D+1 sobre una boleta del día D no cambia ni D ni D+1.
// - 80: `ventas`, `porTipo` (sin `FACTURA`), `porDia`, `porTipoOrden`, `porCanal`, productos y mozos no cambian; una devolución
//   sobre la factura del cambio sí cuenta (`notasCredito { 2, "56.00", "56.00" }`, `ventasNetas "254.14"`).
// - 81: la nota del cambio no cuenta en ningún estado (rechazada sin reemisión, rechazada y reemitida, aceptada), tampoco con la
//   factura del cambio rechazada y reemitida ni con un cambio sobre la reemisión de una boleta rechazada: en cada paso `ventas`
//   y `notasCredito` son los de antes del cambio.
// - 82: el X de T1 (`ventas`, `notasCredito`, `esperado`) y su fila de `GET /reportes/ventas/turnos` son iguales antes y después
//   del cambio, y la fila sigue igual al X.
// - Propiedad (78 a 80): con ventas al azar en S1 y S3, algunas cambiadas a factura y algunas con devoluciones o anulaciones
//   (sobre boletas y sobre facturas de cambio), `notasCredito` es la suma de las notas que no son del cambio (calculada con lo
//   que respondieron las rutas de 006) y `ventasNetas` = `ventas.total` − `notasCredito.total`.
//
// Lecturas de la especificación:
// - Todo se hace por las rutas de la API (cobros, `POST /notas-credito`, rechazos del PSE de prueba y reemisiones); nada por SQL.
// - Los números de documento (`BC01-…`, `F001-…`) no se fijan: salen de las respuestas de las rutas.
// - El cambio del ejemplo es sobre la boleta de tarjeta de crédito de T1 (`"69.20"`); la devolución del criterio 16 es la de 1
//   Lomo (`"28.00"` en efectivo) sobre la primera boleta de T1.
// - El orden de los bloques importa (comparten el ejemplo de S1): primero el cambio solo (79, 80 y 82), luego la devolución del
//   criterio 16, luego la devolución sobre la factura del cambio; S3 sirve a las secuencias de 78 y 81 y a la propiedad; el
//   cambio del día D+1 mueve el reloj y va al final.
// Hoy falla porque `notasCredito` y `ventasNetas` cuentan la nota del cambio (`cantidad` 1 y total `"69.20"`, `ventasNetas`
// `"240.94"`).
import { randomUUID } from 'node:crypto';
import {
  reporteMozosSchema,
  reporteProductosSchema,
  reporteTurnosSchema,
  reporteVentasSchema,
  type ReporteMozos,
  type ReporteProductos,
  type ReporteTurnos,
  type ReporteVentas,
} from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  aleatorio,
  api,
  cadena,
  centimos,
  CLIENTE_RUC,
  cerrarAdmin,
  DIA,
  DIA_D,
  ejemplo,
  emitirNota,
  entre,
  escribir,
  exigirEstado,
  leer,
  montoDe,
  Mundo,
  pedir,
  posicionDe,
  procesar,
  RUTAS_9A,
  sumarMontos,
  type Consulta,
  type Ejemplo,
  type Libre,
  type NombreLinea,
  type Sucursal,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

let m: Mundo;
let ej: Ejemplo;
let turnoS1: string;
let turnoS3: string;
/** La nota y la factura del cambio del ejemplo (sobre la boleta de tarjeta de T1), hechas en el primer bloque. */
let cambioT1: { nota: Libre; factura: Libre };

beforeAll(async () => {
  m = await Mundo.crear();
  ej = await ejemplo(m);
  turnoS1 = await m.abrirTurnoDe('A', 'cajero2', 'S1', 'caja2');
  turnoS3 = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

const SIN_NOTAS = { cantidad: 0, total: '0.00', devuelto: '0.00' };

async function ver(
  quien: string,
  sucursal: Sucursal,
  consulta: Consulta = DIA,
): Promise<ReporteVentas> {
  const res = await pedir(m.ctx, await m.tok('A', quien, sucursal), RUTAS_9A.resumen, consulta);
  return leer(res, reporteVentasSchema, `GET ${RUTAS_9A.resumen}${cadena(consulta)}`);
}
const verS1 = (consulta: Consulta = DIA) => ver('supervisor', 'S1', consulta);
const verS3 = (consulta: Consulta = DIA) => ver('supervisorS3', 'S3', consulta);
const verAdmin = (consulta: Consulta = DIA) => ver('admin', 'S1', consulta);

/** La respuesta sin el instante en que se generó, para comparar dos respuestas. */
const sinInstante = <T extends { generadoEn: string }>(r: T): T => ({ ...r, generadoEn: '' });

async function productosS1(): Promise<ReporteProductos> {
  const res = await pedir(m.ctx, await m.tok('A', 'supervisor', 'S1'), RUTAS_9A.productos, DIA);
  return leer(res, reporteProductosSchema, 'GET /reportes/ventas/productos');
}
async function mozosS1(): Promise<ReporteMozos> {
  const res = await pedir(m.ctx, await m.tok('A', 'supervisor', 'S1'), RUTAS_9A.mozos, DIA);
  return leer(res, reporteMozosSchema, 'GET /reportes/ventas/mozos');
}
async function turnosS1(): Promise<ReporteTurnos> {
  const res = await pedir(m.ctx, await m.tok('A', 'supervisor', 'S1'), RUTAS_9A.turnos, DIA);
  return leer(res, reporteTurnosSchema, 'GET /reportes/ventas/turnos');
}

/** Lo que el consolidado debe sumar: cada campo de notas y ventas netas es la suma exacta de las sucursales (criterio 17). */
async function exigirSumaDeSucursales(c: ReporteVentas, consulta: Consulta = DIA): Promise<void> {
  const partes = await Promise.all(
    c.sucursales.map((s) => verAdmin({ ...consulta, sucursalId: s.id })),
  );
  expect(partes).toHaveLength(c.sucursales.length);
  expect(c.ventas.total).toBe(sumarMontos(partes.map((p) => p.ventas.total)));
  expect(c.notasCredito.cantidad).toBe(partes.reduce((s, p) => s + p.notasCredito.cantidad, 0));
  expect(c.notasCredito.total).toBe(sumarMontos(partes.map((p) => p.notasCredito.total)));
  expect(c.notasCredito.devuelto).toBe(sumarMontos(partes.map((p) => p.notasCredito.devuelto)));
  expect(c.ventasNetas).toBe(sumarMontos(partes.map((p) => p.ventasNetas)));
  expect(c.ventasNetas).toBe(montoDe(centimos(c.ventas.total) - centimos(c.notasCredito.total)));
  expect(sumarMontos(c.porSucursal.map((x) => x.notasCredito))).toBe(c.notasCredito.total);
}

/** `ventas`, `notasCredito` y `ventasNetas` de dos respuestas son iguales (criterio 81). */
function exigirIgualesAlBase(r: ReporteVentas, base: ReporteVentas, paso: string): void {
  expect(r.ventas, `ventas · ${paso}`).toEqual(base.ventas);
  expect(r.notasCredito, `notasCredito · ${paso}`).toEqual(base.notasCredito);
  expect(r.ventasNetas, `ventasNetas · ${paso}`).toBe(base.ventasNetas);
}

/** El detalle de un comprobante (`GET /facturacion/comprobantes/:id`) visto por el Supervisor de S1. */
async function detalleDe(token: string, id: string): Promise<Libre> {
  const res = await api(m.ctx, token, 'get', `/facturacion/comprobantes/${id}`);
  exigirEstado(res, 200, 'Detalle del comprobante (006)');
  return res.body as Libre;
}

/** Cambia la boleta por una factura (006, criterio 151); exige que el original esté aceptado. Devuelve la nota y la factura. */
async function cambiarAFactura(
  token: string,
  comprobanteId: string,
  total: string,
  motivo = 'El cliente pidió factura',
): Promise<{ nota: Libre; factura: Libre }> {
  await procesar(m.ctx, m.A.id, comprobanteId);
  const r = await emitirNota(m.ctx, token, {
    comprobanteId,
    tipo: 'CAMBIO_A_FACTURA',
    motivo,
    total,
    cliente: CLIENTE_RUC,
  });
  return { nota: r.nota as Libre, factura: r.factura as Libre };
}

/** La devolución de 1 Lomo (`"28.00"` en efectivo) sobre el comprobante (que debe estar aceptado). Devuelve el cuerpo de la nota. */
async function devolverUnLomo(
  token: string,
  comprobanteId: string,
  turnoId: string,
): Promise<Libre> {
  await procesar(m.ctx, m.A.id, comprobanteId);
  const detalle = await detalleDe(token, comprobanteId);
  return emitirNota(m.ctx, token, {
    comprobanteId,
    tipo: 'DEVOLUCION',
    motivo: 'El lomo llegó frío',
    total: '28.00',
    lineas: [{ posicion: posicionDe(detalle, /Lomo/), cantidad: 1 }],
    devolucion: { turnoId, pagos: [{ medio: 'EFECTIVO', monto: '28.00' }], redondeo: '0.00' },
  });
}

/** La anulación completa del comprobante aceptado. Devuelve el cuerpo de la nota. */
async function anular(token: string, comprobanteId: string, total: string): Promise<Libre> {
  await procesar(m.ctx, m.A.id, comprobanteId);
  return emitirNota(m.ctx, token, {
    comprobanteId,
    tipo: 'ANULACION',
    motivo: 'Error al cobrar',
    total,
  });
}

const totalDeNota = (cuerpo: Libre): string => (cuerpo.nota as Libre).totales.total as string;

const reemitir = async (token: string, id: string, cuerpo: Libre): Promise<Libre> => {
  const res = await escribir(
    m.ctx,
    token,
    'post',
    `/facturacion/comprobantes/${id}/reemision`,
    cuerpo,
    {
      'Idempotency-Key': randomUUID(),
    },
  );
  exigirEstado(res, 201, 'Reemitir (006, criterio 134)');
  return res.body.comprobante as Libre;
};

const rechazar = (numero: string, mensaje = 'Rechazo de prueba'): void => {
  m.ctx.pse.reglas.rechazarNumero(numero, { codigo: '2800', mensaje });
};

// ------------------------------------------------------------------------------------------------
// Criterios 79, 80 y 82 · el ejemplo de S1: el cambio solo
// ------------------------------------------------------------------------------------------------

interface Instantanea {
  s1: ReporteVentas;
  admin: ReporteVentas;
  productos: ReporteProductos;
  mozos: ReporteMozos;
  turnos: ReporteTurnos;
  x: Awaited<ReturnType<Mundo['reporteDeTurno']>>;
}

async function instantanea(): Promise<Instantanea> {
  return {
    s1: await verS1(),
    admin: await verAdmin(),
    productos: await productosS1(),
    mozos: await mozosS1(),
    turnos: await turnosS1(),
    x: await m.reporteDeTurno(await m.tok('A', 'cajero', 'S1'), ej.t1),
  };
}

describe('criterios 79, 80 y 82 · el cambio de la boleta de tarjeta de T1 no cambia nada de lo que se vende', () => {
  let antes: Instantanea;
  let despues: Instantanea;
  let cambio: { nota: Libre; factura: Libre };

  beforeAll(async () => {
    antes = await instantanea();
    cambio = await cambiarAFactura(
      await m.tok('A', 'supervisor', 'S1'),
      ej.comprobantesT1[2]!,
      '69.20',
    );
    despues = await instantanea();
    cambioT1 = cambio;
  });

  it('el punto de partida es el del ejemplo: S1 con 310.14, sin notas de crédito; el consolidado con 379.34', () => {
    expect(antes.s1.ventas.total).toBe('310.14');
    expect(antes.s1.notasCredito).toEqual(SIN_NOTAS);
    expect(antes.s1.ventasNetas).toBe('310.14');
    expect(antes.admin.ventas.total).toBe('379.34');
    expect(antes.admin.notasCredito).toEqual(SIN_NOTAS);
  });

  it('el cambio emite una nota de anulación de la boleta y una factura sin cobro, que no son ventas', () => {
    expect(cambio.nota.afectaA).toMatchObject({ id: ej.comprobantesT1[2] });
    expect(cambio.factura).toMatchObject({
      tipo: 'FACTURA',
      origen: 'CAMBIO_A_FACTURA',
      cobroId: null,
      reemplazaA: { id: ej.comprobantesT1[2] },
    });
  });

  it('criterio 79: la respuesta entera del resumen de S1 es igual antes y después del cambio, salvo generadoEn', () => {
    expect(sinInstante(despues.s1)).toEqual(sinInstante(antes.s1));
    expect(despues.s1.notasCredito).toEqual({ cantidad: 0, total: '0.00', devuelto: '0.00' });
    expect(despues.s1.ventas.total).toBe('310.14');
    expect(despues.s1.ventasNetas).toBe('310.14');
    expect(despues.s1.porSucursal.find((x) => x.sucursalId === m.A.S1)?.notasCredito).toBe('0.00');
  });

  it('criterio 79: el consolidado del Administrador es igual y sigue siendo la suma exacta de las sucursales', async () => {
    expect(sinInstante(despues.admin)).toEqual(sinInstante(antes.admin));
    expect(despues.admin.ventasNetas).toBe('379.34');
    await exigirSumaDeSucursales(despues.admin);
  });

  it('criterio 80: ventas (con porTipo sin FACTURA), porDia, porTipoOrden, porCanal, productos y mozos no cambian', () => {
    expect(despues.s1.ventas).toEqual(antes.s1.ventas);
    expect(despues.s1.ventas.porTipo.map((x) => x.tipo)).toEqual(['BOLETA']);
    expect(despues.s1.ventas.cantidad).toBe(5);
    expect(despues.s1.porDia).toEqual(antes.s1.porDia);
    expect(despues.s1.porTipoOrden).toEqual(antes.s1.porTipoOrden);
    expect(despues.s1.porCanal).toEqual(antes.s1.porCanal);
    expect(despues.s1.simulados).toEqual(antes.s1.simulados);
    expect(sinInstante(despues.productos)).toEqual(sinInstante(antes.productos));
    expect(sinInstante(despues.mozos)).toEqual(sinInstante(antes.mozos));
  });

  it('criterio 82: el X de T1 (ventas, notasCredito y esperado) es el mismo antes y después del cambio', () => {
    expect(despues.x.ventas).toEqual(antes.x.ventas);
    expect(despues.x.notasCredito ?? SIN_NOTAS).toEqual(antes.x.notasCredito ?? SIN_NOTAS);
    expect(despues.x.esperado).toEqual(antes.x.esperado);
  });

  it('criterio 82: la fila de T1 en la lista de turnos es la misma antes y después, e igual al X', () => {
    const filaAntes = antes.turnos.turnos.find((t) => t.id === ej.t1);
    const filaDespues = despues.turnos.turnos.find((t) => t.id === ej.t1);
    expect(filaAntes).toBeDefined();
    expect(filaDespues).toEqual(filaAntes);
    expect(filaDespues!.notasCredito).toEqual(despues.x.notasCredito ?? SIN_NOTAS);
    expect(filaDespues!.ventas.total).toBe(despues.x.ventas.total);
    expect(filaDespues!.ventas.cantidad).toBe(despues.x.ventas.cantidad);
    expect(filaDespues!.ventas.porMedio).toEqual(despues.x.ventas.porMedio);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 79 · con la devolución del criterio 16 encima del cambio
// ------------------------------------------------------------------------------------------------

describe('criterio 79 · el cambio y la devolución de 1 Lomo', () => {
  it('S1: notasCredito { 1, "28.00", "28.00" } y ventasNetas "282.14", con el cambio hecho; el consolidado, 351.34 y suma de sucursales', async () => {
    const antes = await verS1();
    await devolverUnLomo(await m.tok('A', 'supervisor', 'S1'), ej.comprobantesT1[0]!, ej.t1);
    const r = await verS1();
    expect(r.ventas).toEqual(antes.ventas);
    expect(r.notasCredito).toEqual({ cantidad: 1, total: '28.00', devuelto: '28.00' });
    expect(r.ventasNetas).toBe('282.14');
    expect(r.porSucursal.find((x) => x.sucursalId === m.A.S1)?.notasCredito).toBe('28.00');

    const consolidado = await verAdmin();
    expect(consolidado.ventas.total).toBe('379.34');
    expect(consolidado.notasCredito.total).toBe('28.00');
    expect(consolidado.ventasNetas).toBe('351.34');
    await exigirSumaDeSucursales(consolidado);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 80 · una nota sobre la factura del cambio sí cuenta
// ------------------------------------------------------------------------------------------------

describe('criterio 80 · una devolución sobre la factura del cambio cuenta como cualquier otra', () => {
  it('con otra devolución de 1 Lomo, ahora sobre la factura del cambio: notasCredito { 2, "56.00", "56.00" } y ventasNetas "254.14"', async () => {
    const supervisor = await m.tok('A', 'supervisor', 'S1');
    const antes = await verS1();
    // La factura del cambio del primer bloque (sobre la boleta de tarjeta de T1), emitida y aceptada por el simulador.
    await devolverUnLomo(supervisor, cambioT1.factura.id as string, ej.t1);
    const r = await verS1();
    expect(r.ventas).toEqual(antes.ventas);
    expect(r.ventas.porTipo.map((x) => x.tipo)).toEqual(['BOLETA']);
    expect(r.notasCredito).toEqual({ cantidad: 2, total: '56.00', devuelto: '56.00' });
    expect(r.ventasNetas).toBe('254.14');
    const consolidado = await verAdmin();
    expect(consolidado.notasCredito.total).toBe('56.00');
    expect(consolidado.ventasNetas).toBe('323.34');
    await exigirSumaDeSucursales(consolidado);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterios 78 y 81 · en S3: qué nota es del cambio y qué pasa con los rechazos y las reemisiones
// ------------------------------------------------------------------------------------------------

describe('criterios 78 y 81 · S3: la nota del cambio no cuenta en ningún estado', () => {
  const mozoS3 = () => m.tok('A', 'supervisorS3', 'S3');
  const cajeroS3 = () => m.tok('A', 'cajeroS3', 'S3');
  const supervisorS3 = () => m.tok('A', 'supervisorS3', 'S3');

  /** Una boleta de S3 con las líneas dadas, cobrada en efectivo (aún sin aceptar). */
  async function unCobro(lineas: Array<[NombreLinea, number]> = [['lomo', 1]]) {
    const cuenta = await m.cuenta('A', 'S3', await mozoS3(), lineas);
    const r = await m.cobrarParte(cuenta, await cajeroS3(), turnoS3, { pagos: 'EFECTIVO' });
    return { ...r, numero: (r.cuerpo.comprobante as Libre).numero as string };
  }

  it('78: la nota de otra boleta sí cuenta y la del cambio no, en el mismo día y sucursal', async () => {
    const base = await verS3();
    const p = await unCobro();
    const q = await unCobro();
    const supervisor = await supervisorS3();
    await cambiarAFactura(supervisor, p.comprobanteId, p.total);
    await anular(supervisor, q.comprobanteId, q.total);
    const r = await verS3();
    expect(r.ventas.cantidad).toBe(base.ventas.cantidad + 2);
    expect(r.notasCredito).toEqual({
      cantidad: base.notasCredito.cantidad + 1,
      total: sumarMontos([base.notasCredito.total, q.total]),
      devuelto: base.notasCredito.devuelto,
    });
    expect(r.ventasNetas).toBe(montoDe(centimos(r.ventas.total) - centimos(r.notasCredito.total)));
  });

  it('78: una nota emitida sobre la factura del cambio no es del cambio y cuenta; la nota del cambio, no', async () => {
    const supervisor = await supervisorS3();
    const c = await unCobro();
    const base = await verS3();
    const { factura } = await cambiarAFactura(supervisor, c.comprobanteId, c.total);
    exigirIgualesAlBase(await verS3(), base, 'tras el cambio');
    const nota = await anular(supervisor, factura.id as string, factura.totales.total as string);
    const r = await verS3();
    expect(r.ventas).toEqual(base.ventas);
    expect(r.notasCredito).toEqual({
      cantidad: base.notasCredito.cantidad + 1,
      total: sumarMontos([base.notasCredito.total, totalDeNota(nota)]),
      devuelto: base.notasCredito.devuelto,
    });
    expect(totalDeNota(nota)).toBe(c.total);
  });

  it('81: nota del cambio RECHAZADA y sin reemisión: ventas y notasCredito iguales a los de antes del cambio', async () => {
    const c = await unCobro();
    const base = await verS3();
    await procesar(m.ctx, m.A.id, c.comprobanteId);
    const r = await emitirNota(m.ctx, await supervisorS3(), {
      comprobanteId: c.comprobanteId,
      tipo: 'CAMBIO_A_FACTURA',
      motivo: 'El cliente pidió factura',
      total: c.total,
      cliente: CLIENTE_RUC,
    });
    const nota = r.nota as Libre;
    exigirIgualesAlBase(await verS3(), base, 'con la nota por enviar');
    rechazar(nota.numero as string);
    await procesar(m.ctx, m.A.id, nota.id as string);
    exigirIgualesAlBase(await verS3(), base, 'con la nota rechazada');
    // La factura del cambio también se acepta y nada cambia.
    await procesar(m.ctx, m.A.id, (r.factura as Libre).id as string);
    exigirIgualesAlBase(await verS3(), base, 'con la factura aceptada');
  });

  it('81: nota del cambio RECHAZADA y REEMITIDA: ni la rechazada ni su reemisión cuentan, en ningún paso', async () => {
    const supervisor = await supervisorS3();
    const c = await unCobro();
    const base = await verS3();
    await procesar(m.ctx, m.A.id, c.comprobanteId);
    const r = await emitirNota(m.ctx, supervisor, {
      comprobanteId: c.comprobanteId,
      tipo: 'CAMBIO_A_FACTURA',
      motivo: 'El cliente pidió factura',
      total: c.total,
      cliente: CLIENTE_RUC,
    });
    const nota = r.nota as Libre;
    rechazar(nota.numero as string, 'Rechazo de la nota del cambio');
    await procesar(m.ctx, m.A.id, nota.id as string);
    exigirIgualesAlBase(await verS3(), base, 'con la nota rechazada');

    const reemision = await reemitir(supervisor, nota.id as string, {
      tipo: 'NOTA_CREDITO_BOLETA',
    });
    exigirIgualesAlBase(await verS3(), base, 'con la reemisión por enviar');
    await procesar(m.ctx, m.A.id, reemision.id as string);
    exigirIgualesAlBase(await verS3(), base, 'con la reemisión aceptada');
    await procesar(m.ctx, m.A.id, (r.factura as Libre).id as string);
    exigirIgualesAlBase(await verS3(), base, 'con la factura aceptada');
  });

  it('81: factura del cambio RECHAZADA y REEMITIDA: la nota sigue sin contar y ni la factura ni su reemisión son ventas', async () => {
    const supervisor = await supervisorS3();
    const c = await unCobro();
    const base = await verS3();
    await procesar(m.ctx, m.A.id, c.comprobanteId);
    const r = await emitirNota(m.ctx, supervisor, {
      comprobanteId: c.comprobanteId,
      tipo: 'CAMBIO_A_FACTURA',
      motivo: 'El cliente pidió factura',
      total: c.total,
      cliente: CLIENTE_RUC,
    });
    const nota = r.nota as Libre;
    const factura = r.factura as Libre;
    rechazar(factura.numero as string, 'Rechazo de la factura del cambio');
    await procesar(m.ctx, m.A.id, factura.id as string);
    await procesar(m.ctx, m.A.id, nota.id as string);
    exigirIgualesAlBase(await verS3(), base, 'con la factura rechazada y la nota aceptada');

    const reemision = await reemitir(supervisor, factura.id as string, {
      tipo: 'FACTURA',
      cliente: CLIENTE_RUC,
    });
    exigirIgualesAlBase(await verS3(), base, 'con la reemisión de la factura por enviar');
    await procesar(m.ctx, m.A.id, reemision.id as string);
    exigirIgualesAlBase(await verS3(), base, 'con la reemisión de la factura aceptada');
    expect((await verS3()).ventas.porTipo.map((x) => x.tipo)).not.toContain('FACTURA');
  });

  it('81: cambio sobre la REEMISIÓN de una boleta rechazada: la nota es del cambio, y la venta sigue siendo la boleta original, una vez', async () => {
    const supervisor = await supervisorS3();
    const antes = await verS3();
    const z = await unCobro();
    rechazar(z.numero, 'Rechazo de la boleta');
    await procesar(m.ctx, m.A.id, z.comprobanteId);
    const reemision = await reemitir(supervisor, z.comprobanteId, { tipo: 'BOLETA' });
    await procesar(m.ctx, m.A.id, reemision.id as string);
    const base = await verS3();
    expect(base.ventas.cantidad, 'la boleta rechazada y su reemisión son una sola venta').toBe(
      antes.ventas.cantidad + 1,
    );
    expect(base.ventas.total).toBe(sumarMontos([antes.ventas.total, z.total]));
    expect(base.notasCredito).toEqual(antes.notasCredito);

    const { nota, factura } = await cambiarAFactura(supervisor, reemision.id as string, z.total);
    exigirIgualesAlBase(await verS3(), base, 'con el cambio por enviar');
    await procesar(m.ctx, m.A.id, nota.id as string);
    await procesar(m.ctx, m.A.id, factura.id as string);
    exigirIgualesAlBase(await verS3(), base, 'con el cambio aceptado');
  });
});

// ------------------------------------------------------------------------------------------------
// Propiedad · ventas al azar en S1 y S3 con cambios, devoluciones y anulaciones
// ------------------------------------------------------------------------------------------------

describe('criterios 78 a 80 · propiedad con ventas al azar en S1 y S3', () => {
  interface Efecto {
    ventas: number;
    vendido: bigint;
    notas: number;
    total: bigint;
    devuelto: bigint;
  }
  const vacio = (): Efecto => ({ ventas: 0, vendido: 0n, notas: 0, total: 0n, devuelto: 0n });

  it('notasCredito es la suma de las notas que no son del cambio y ventasNetas = ventas.total − notasCredito.total, por sucursal y consolidado', async () => {
    const rng = aleatorio(9378);
    const gente: Record<
      'S1' | 'S3',
      { mozo: string; cajero: string; supervisor: string; turno: string }
    > = {
      S1: { mozo: 'ana', cajero: 'cajero2', supervisor: 'supervisor', turno: turnoS1 },
      S3: { mozo: 'supervisorS3', cajero: 'cajeroS3', supervisor: 'supervisorS3', turno: turnoS3 },
    };
    const antes = { S1: await verS1(), S3: await verS3(), admin: await verAdmin() };
    const efecto: Record<'S1' | 'S3', Efecto> = { S1: vacio(), S3: vacio() };
    const escenarios: string[] = [];

    for (let i = 0; i < 14; i++) {
      const s: 'S1' | 'S3' = rng() < 0.5 ? 'S1' : 'S3';
      const g = gente[s];
      const supervisor = await m.tok('A', g.supervisor, s);
      const lineas: Array<[NombreLinea, number]> = [['lomo', entre(rng, 1, 3)]];
      if (rng() < 0.5) lineas.push(['gaseosa', 1]);
      const cuenta = await m.cuenta('A', s, await m.tok('A', g.mozo, s), lineas);
      const venta = await m.cobrarParte(cuenta, await m.tok('A', g.cajero, s), g.turno, {
        pagos: 'EFECTIVO',
      });
      const e = efecto[s];
      e.ventas += 1;
      e.vendido += centimos(venta.total);
      const contar = (cuerpo: Libre) => {
        e.notas += 1;
        e.total += centimos(totalDeNota(cuerpo));
        e.devuelto += centimos((cuerpo.devolucion as Libre | null)?.total ?? '0.00');
      };
      const que = Math.floor(rng() * 6);
      escenarios.push(`${s}:${que}`);
      if (que === 1) {
        await cambiarAFactura(supervisor, venta.comprobanteId, venta.total);
      } else if (que === 2) {
        contar(await devolverUnLomo(supervisor, venta.comprobanteId, g.turno));
      } else if (que === 3) {
        contar(await anular(supervisor, venta.comprobanteId, venta.total));
      } else if (que === 4) {
        const { factura } = await cambiarAFactura(supervisor, venta.comprobanteId, venta.total);
        contar(await devolverUnLomo(supervisor, factura.id as string, g.turno));
      } else if (que === 5) {
        const { factura } = await cambiarAFactura(supervisor, venta.comprobanteId, venta.total);
        contar(await anular(supervisor, factura.id as string, factura.totales.total as string));
      }
    }
    // Con la semilla fija, los seis escenarios aparecen en alguna sucursal (la prueba no sería nada sin cambios ni notas).
    expect(new Set(escenarios.map((x) => x.split(':')[1])).size).toBeGreaterThanOrEqual(5);

    const despues = { S1: await verS1(), S3: await verS3(), admin: await verAdmin() };
    for (const s of ['S1', 'S3'] as const) {
      const a = antes[s];
      const d = despues[s];
      const e = efecto[s];
      expect(d.ventas.cantidad, `${s}: ventas`).toBe(a.ventas.cantidad + e.ventas);
      expect(d.ventas.total, `${s}: total vendido`).toBe(
        montoDe(centimos(a.ventas.total) + e.vendido),
      );
      expect(d.notasCredito, `${s}: notasCredito`).toEqual({
        cantidad: a.notasCredito.cantidad + e.notas,
        total: montoDe(centimos(a.notasCredito.total) + e.total),
        devuelto: montoDe(centimos(a.notasCredito.devuelto) + e.devuelto),
      });
      expect(d.ventasNetas, `${s}: ventasNetas`).toBe(
        montoDe(centimos(d.ventas.total) - centimos(d.notasCredito.total)),
      );
      expect(
        d.ventas.porTipo.map((x) => x.tipo),
        `${s}: porTipo`,
      ).not.toContain('FACTURA');
    }
    const a = antes.admin;
    const d = despues.admin;
    const nuevas = {
      notas: efecto.S1.notas + efecto.S3.notas,
      total: efecto.S1.total + efecto.S3.total,
    };
    expect(d.notasCredito.cantidad).toBe(a.notasCredito.cantidad + nuevas.notas);
    expect(d.notasCredito.total).toBe(montoDe(centimos(a.notasCredito.total) + nuevas.total));
    expect(d.ventasNetas).toBe(montoDe(centimos(d.ventas.total) - centimos(d.notasCredito.total)));
    await exigirSumaDeSucursales(d);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 79 · el cambio el día D+1 sobre una boleta del día D (mueve el reloj: va al final)
// ------------------------------------------------------------------------------------------------

describe('criterio 79 · un cambio emitido el día D+1 sobre una boleta del día D', () => {
  it('no cambia la respuesta del día D+1 ni la del día D', async () => {
    const D1 = { desde: '2026-12-04', hasta: '2026-12-04' };
    await m.en('2026-12-04T12:00:00-05:00');
    const antesD = await verS1(DIA);
    const antesD1 = await verS1(D1);
    const antesAdminD1 = await verAdmin(D1);
    expect(antesD.ventas.porTipo.map((x) => x.tipo)).toEqual(['BOLETA']);
    expect(antesD1.ventas.cantidad).toBe(0);

    const supervisor = await m.tok('A', 'supervisor', 'S1');
    await cambiarAFactura(supervisor, ej.comprobantesT1[3]!, '69.20');

    const despuesD1 = await verS1(D1);
    expect(sinInstante(despuesD1)).toEqual(sinInstante(antesD1));
    expect(despuesD1.notasCredito).toEqual(SIN_NOTAS);
    expect(despuesD1.ventasNetas).toBe('0.00');
    expect(sinInstante(await verS1(DIA))).toEqual(sinInstante(antesD));
    expect(sinInstante(await verAdmin(D1))).toEqual(sinInstante(antesAdminD1));
    expect(DIA_D).toBe(DIA.desde);
  });
});
