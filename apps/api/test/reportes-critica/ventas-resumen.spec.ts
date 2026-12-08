// spec: 009-reportes (pruebas protegidas)
//
// P3a · Resumen de ventas (ruta crítica), 009 criterios 11 a 20: `GET /reportes/ventas/resumen`.
//
// - 11: la forma del reporte (`reporteVentasSchema`), el rango y las sucursales incluidas.
// - 12: qué cuenta como venta (reemisión, nota de crédito, cambio a factura, anulado, simulados).
// - 13: cada campo de `ventas` es el del X de 006 (T1 del ejemplo: 310.14, 5 comprobantes).
// - 14: cuadre por medio de pago y por tipo (ejemplo y propiedad con cobros al azar en S3).
// - 15: desgloses (día, sucursal, tipo de orden, canal) con sus ceros y cuadrados.
// - 16: notas de crédito, devuelto y ventas netas (ejemplo literal "282.14").
// - 17: consolidado = suma de sucursales (ejemplo "379.34" y propiedad).
// - 18: día operativo guardado y cambio de hora de corte.
// - 19: 20 cobros simultáneos con 20 resúmenes.
// - 20: turno abierto y cierre Z.
//
// Lecturas de la especificación:
// - `simulados` cuenta los comprobantes del conjunto de ventas emitidos con el PSE del emisor en modo `SIMULADO`: el
//   emisor E1 (S1 y S3) lo tiene en `SIMULADO` y E2 (S2) no tiene modo configurado, así que en el ejemplo S1 tiene 5
//   simulados y S2 ninguno.
// - El consolidado del Administrador incluye todas las sucursales de su alcance (también S3 y S4, sin ventas en el
//   ejemplo): los ejemplos del consolidado se piden antes de cualquier venta en S3 y se buscan las filas de S1 y S2 en
//   `porSucursal` por su id.
// - Corrección (9a, revisión de defectos de prueba): el ICBPER del consolidado del ejemplo (criterio 17) es "5.00", no
//   "6.00". T1 trae "4.00" (cuatro cuentas C con 2 bolsas de "0.50" cada una; la boleta de mostrador no lleva bolsa, X de
//   006 en "Datos de ejemplo"), T2 es una sola cuenta C con "1.00" (el criterio 26 confirma "1.00" por cuenta C): 4.00 +
//   1.00 = 5.00. El "6.00" no salía de ningún dato de la especificación.
// - Actualización (9c, T40): en el caso «criterio 12: un cambio a factura crea una nota y una factura de cambio que no son
//   ventas», la nota del cambio ya no cuenta en `notasCredito` (criterio 79 de 9c): el caso exige `notasCredito` y
//   `ventasNetas` iguales a los de antes del cambio, en lugar de `cantidad + 1`. Lo demás del caso no cambia.
// - El orden de `porSucursal` no se exige (solo que estén todas las sucursales incluidas, también sin ventas).
// - Las pruebas que cambian el ejemplo de S1 y S2 (la nota de crédito de 1 Lomo, el cierre Z) vienen después de las que lo
//   leen intacto; la prueba del día operativo, que mueve el reloj de la API, va al final.
import { randomUUID } from 'node:crypto';
import { reporteVentasSchema, type ReporteVentas } from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  aleatorio,
  api,
  cadena,
  centimos,
  CLIENTE_RUC,
  cerrarAdmin,
  cerrarTurnoCrudo,
  conteo,
  DIA,
  DIA_D,
  diasEntre,
  ejemplo,
  emitirNota,
  exigirEstado,
  filas,
  HORA_D,
  leer,
  MEDIOS,
  montoDe,
  Mundo,
  pedir,
  posicionDe,
  procesar,
  RUTAS_9A,
  sumarMontos,
  ventaAlAzar,
  verificarCuadreDeVentas,
  type Consulta,
  type Ejemplo,
  type Libre,
  type NombreLinea,
  type Sucursal,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let m: Mundo;
let ej: Ejemplo;

beforeAll(async () => {
  m = await Mundo.crear();
  ej = await ejemplo(m);
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

async function ver(
  quien: string,
  sucursal: Sucursal,
  consulta: Consulta = DIA,
): Promise<ReporteVentas> {
  const res = await pedir(m.ctx, await m.tok('A', quien, sucursal), RUTAS_9A.resumen, consulta);
  return leer(res, reporteVentasSchema, `GET ${RUTAS_9A.resumen}${cadena(consulta)}`);
}
const verS1 = (consulta: Consulta = DIA) => ver('supervisor', 'S1', consulta);
const verS2 = (consulta: Consulta = DIA) => ver('supervisorS2', 'S2', consulta);
const verS3 = (consulta: Consulta = DIA) => ver('supervisorS3', 'S3', consulta);
const verAdmin = (consulta: Consulta = DIA) => ver('admin', 'S1', consulta);

/** El reporte sin el instante en que se generó, para comparar dos respuestas. */
const sinInstante = (r: ReporteVentas) => ({ ...r, generadoEn: '' });

/** Lo que cada fila de un desglose suma sobre las partes (por una clave). */
function sumaPorClave<T extends { cantidad: number; total: string }>(
  partes: ReadonlyArray<readonly T[]>,
  clave: (x: T) => string,
  cual: string,
): { cantidad: number; total: string } {
  const filas = partes.flatMap((p) => p.filter((x) => clave(x) === cual));
  return {
    cantidad: filas.reduce((s, x) => s + x.cantidad, 0),
    total: sumarMontos(filas.map((x) => x.total)),
  };
}

/** El consolidado es, campo por campo, la suma exacta de lo mismo pedido por sucursal (criterio 17). */
function verificarConsolidado(c: ReporteVentas, partes: ReporteVentas[]): void {
  const suma = (f: (r: ReporteVentas) => string) => sumarMontos(partes.map(f));
  const cuenta = (f: (r: ReporteVentas) => number) => partes.reduce((s, r) => s + f(r), 0);
  for (const campo of [
    'total',
    'descuentos',
    'cortesias',
    'igv',
    'icbper',
    'redondeos',
    'vueltos',
  ] as const) {
    expect(c.ventas[campo], `ventas.${campo}`).toBe(suma((r) => r.ventas[campo]));
  }
  expect(c.ventas.cantidad).toBe(cuenta((r) => r.ventas.cantidad));
  c.ventas.porMedio.forEach((fila, i) => {
    expect(fila.cantidad, `porMedio ${fila.medio}`).toBe(
      cuenta((r) => r.ventas.porMedio[i]!.cantidad),
    );
    expect(fila.monto, `porMedio ${fila.medio}`).toBe(suma((r) => r.ventas.porMedio[i]!.monto));
  });
  const tipos = new Set(partes.flatMap((r) => r.ventas.porTipo.map((x) => x.tipo)));
  expect(c.ventas.porTipo.map((x) => x.tipo).sort()).toEqual([...tipos].sort());
  for (const fila of c.ventas.porTipo) {
    expect({ cantidad: fila.cantidad, total: fila.total }, `porTipo ${fila.tipo}`).toEqual(
      sumaPorClave(
        partes.map((r) => r.ventas.porTipo),
        (x) => x.tipo,
        fila.tipo,
      ),
    );
  }
  expect(c.simulados.cantidad).toBe(cuenta((r) => r.simulados.cantidad));
  expect(c.simulados.total).toBe(suma((r) => r.simulados.total));
  expect(c.notasCredito.cantidad).toBe(cuenta((r) => r.notasCredito.cantidad));
  expect(c.notasCredito.total).toBe(suma((r) => r.notasCredito.total));
  expect(c.notasCredito.devuelto).toBe(suma((r) => r.notasCredito.devuelto));
  expect(c.ventasNetas).toBe(suma((r) => r.ventasNetas));
  for (const fila of c.porDia) {
    expect({ cantidad: fila.cantidad, total: fila.total }, `porDia ${fila.dia}`).toEqual(
      sumaPorClave(
        partes.map((r) => r.porDia),
        (x) => x.dia,
        fila.dia,
      ),
    );
  }
  for (const fila of c.porTipoOrden) {
    expect({ cantidad: fila.cantidad, total: fila.total }, `porTipoOrden ${fila.tipo}`).toEqual(
      sumaPorClave(
        partes.map((r) => r.porTipoOrden),
        (x) => x.tipo,
        fila.tipo,
      ),
    );
  }
  for (const fila of c.porCanal) {
    expect({ cantidad: fila.cantidad, total: fila.total }, `porCanal ${fila.canal}`).toEqual(
      sumaPorClave(
        partes.map((r) => r.porCanal),
        (x) => x.canal,
        fila.canal,
      ),
    );
  }
}

// ------------------------------------------------------------------------------------------------
// Criterio 11 · forma
// ------------------------------------------------------------------------------------------------

describe('criterio 11 · forma del resumen', () => {
  it('el Supervisor recibe reporteVentas del día D de su sucursal, con el rango, las sucursales y el instante de la API', async () => {
    const r = await verS1();
    expect(Object.keys(r).sort()).toEqual(
      [
        'generadoEn',
        'desde',
        'hasta',
        'sucursales',
        'sucursalesSinModulo',
        'ventas',
        'simulados',
        'notasCredito',
        'ventasNetas',
        'porDia',
        'porSucursal',
        'porTipoOrden',
        'porCanal',
      ].sort(),
    );
    expect(Object.keys(r.ventas).sort()).toEqual(
      [
        'total',
        'cantidad',
        'porTipo',
        'porMedio',
        'descuentos',
        'cortesias',
        'igv',
        'icbper',
        'redondeos',
        'vueltos',
      ].sort(),
    );
    expect(r.desde).toBe(DIA_D);
    expect(r.hasta).toBe(DIA_D);
    expect(r.sucursales.map((s) => s.id)).toEqual([m.A.S1]);
    expect(r.sucursalesSinModulo).toEqual([]);
    expect(Date.parse(r.generadoEn)).toBe(Date.parse(HORA_D));
  });
});

// ------------------------------------------------------------------------------------------------
// Criterios 13, 14 y 15 · el ejemplo de T1
// ------------------------------------------------------------------------------------------------

describe('criterio 13 · misma definición que el X (T1 del ejemplo)', () => {
  it('el día D de S1 trae exactamente los ventas y porMedio del X de T1', async () => {
    const r = await verS1();
    expect(r.ventas).toEqual({
      total: '310.14',
      cantidad: 5,
      porTipo: [{ tipo: 'BOLETA', cantidad: 5, total: '310.14' }],
      porMedio: [
        { medio: 'EFECTIVO', cantidad: 2, monto: '102.50' },
        { medio: 'TARJETA_CREDITO', cantidad: 1, monto: '69.20' },
        { medio: 'TARJETA_DEBITO', cantidad: 1, monto: '40.00' },
        { medio: 'YAPE', cantidad: 1, monto: '29.20' },
        { medio: 'PLIN', cantidad: 1, monto: '69.20' },
      ],
      descuentos: '0.00',
      cortesias: '0.00',
      igv: '44.84',
      icbper: '4.00',
      redondeos: '0.04',
      vueltos: '47.50',
    });
    const x = await m.reporteDeTurno(await m.tok('A', 'cajero', 'S1'), ej.t1);
    expect(r.ventas).toEqual(x.ventas);
  });

  it('el mismo rango pedido por el Administrador con sucursalId de S1 da lo mismo y no cambia su sucursal activa', async () => {
    const s1 = await verS1();
    const admin = await verAdmin({ ...DIA, sucursalId: m.A.S1 });
    expect(sinInstante(admin)).toEqual(sinInstante(s1));
  });
});

describe('criterios 14 y 15 · cuadre y desgloses del ejemplo', () => {
  it('Σ porMedio + redondeos = total (310.10 + 0.04 = 310.14) y todos los desgloses suman el total', async () => {
    const r = await verS1();
    expect(sumarMontos(r.ventas.porMedio.map((x) => x.monto))).toBe('310.10');
    expect(r.ventas.redondeos).toBe('0.04');
    verificarCuadreDeVentas(r);
  });

  it('porTipoOrden: MESA 4 por 276.80 y MOSTRADOR 1 por 33.34, con PARA_LLEVAR y DELIVERY en cero; porCanal: SALON 5 por 310.14 y los demás en cero', async () => {
    const r = await verS1();
    expect(r.porTipoOrden).toEqual([
      { tipo: 'MESA', cantidad: 4, total: '276.80' },
      { tipo: 'MOSTRADOR', cantidad: 1, total: '33.34' },
      { tipo: 'PARA_LLEVAR', cantidad: 0, total: '0.00' },
      { tipo: 'DELIVERY', cantidad: 0, total: '0.00' },
    ]);
    expect(r.porCanal).toEqual([
      { canal: 'SALON', cantidad: 5, total: '310.14' },
      { canal: 'WEB', cantidad: 0, total: '0.00' },
      { canal: 'TELEFONO', cantidad: 0, total: '0.00' },
    ]);
  });

  it('porDia trae cada día del rango, también los vacíos; porSucursal trae la sucursal con sus ventas y sus notas', async () => {
    const r = await verS1({ desde: '2026-12-01', hasta: '2026-12-05' });
    expect(r.porDia).toEqual([
      { dia: '2026-12-01', cantidad: 0, total: '0.00' },
      { dia: '2026-12-02', cantidad: 0, total: '0.00' },
      { dia: '2026-12-03', cantidad: 5, total: '310.14' },
      { dia: '2026-12-04', cantidad: 0, total: '0.00' },
      { dia: '2026-12-05', cantidad: 0, total: '0.00' },
    ]);
    expect(r.porSucursal).toHaveLength(1);
    expect(r.porSucursal[0]).toMatchObject({
      sucursalId: m.A.S1,
      cantidad: 5,
      total: '310.14',
      notasCredito: '0.00',
    });
    verificarCuadreDeVentas(r);
  });

  it('un rango sin ventas trae todo en cero y los desgloses completos', async () => {
    const r = await verS1({ desde: '2026-11-01', hasta: '2026-11-03' });
    expect(r.ventas.total).toBe('0.00');
    expect(r.ventas.cantidad).toBe(0);
    expect(r.ventas.porTipo).toEqual([]);
    expect(r.porDia.map((x) => x.dia)).toEqual(diasEntre('2026-11-01', '2026-11-03'));
    expect(r.porDia.every((x) => x.cantidad === 0 && x.total === '0.00')).toBe(true);
    expect(r.ventasNetas).toBe('0.00');
    verificarCuadreDeVentas(r);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 12 · simulados (ejemplo)
// ------------------------------------------------------------------------------------------------

describe('criterio 12 · simulados', () => {
  it('S1 (emisor en modo simulado) cuenta sus 5 comprobantes como simulados y S2 (sin modo) ninguno; ya están dentro de ventas', async () => {
    const s1 = await verS1();
    expect(s1.simulados).toEqual({ cantidad: 5, total: '310.14' });
    expect(s1.ventas.total).toBe('310.14');
    const s2 = await verS2();
    expect(s2.simulados).toEqual({ cantidad: 0, total: '0.00' });
    expect(s2.ventas.total).toBe('69.20');
    const todo = await verAdmin();
    expect(todo.simulados).toEqual({ cantidad: 5, total: '310.14' });
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 17 · el consolidado del ejemplo
// ------------------------------------------------------------------------------------------------

describe('criterio 17 · consolidado del ejemplo (S1 + S2)', () => {
  it('el Administrador sin sucursalId recibe 379.34, 6 comprobantes, EFECTIVO 3 por 171.70 y vueltos 48.30, con S1 y S2 en porSucursal', async () => {
    const r = await verAdmin();
    expect(r.ventas.total).toBe('379.34');
    expect(r.ventas.cantidad).toBe(6);
    expect(r.ventas.porMedio[0]).toEqual({ medio: 'EFECTIVO', cantidad: 3, monto: '171.70' });
    expect(r.ventas.vueltos).toBe('48.30');
    expect(r.ventas.redondeos).toBe('0.04');
    expect(r.ventas.icbper).toBe('5.00');
    const ids = r.sucursales.map((s) => s.id);
    expect(ids).toContain(m.A.S1);
    expect(ids).toContain(m.A.S2);
    const s1 = r.porSucursal.find((x) => x.sucursalId === m.A.S1);
    const s2 = r.porSucursal.find((x) => x.sucursalId === m.A.S2);
    expect(s1).toMatchObject({ cantidad: 5, total: '310.14' });
    expect(s2).toMatchObject({ cantidad: 1, total: '69.20' });
    for (const otra of r.porSucursal.filter(
      (x) => x.sucursalId !== m.A.S1 && x.sucursalId !== m.A.S2,
    )) {
      expect(otra).toMatchObject({ cantidad: 0, total: '0.00' });
    }
    verificarCuadreDeVentas(r);
  });

  it('cada campo del consolidado es la suma exacta de lo mismo pedido con sucursalId de cada sucursal', async () => {
    const r = await verAdmin();
    const partes = await Promise.all(
      r.sucursales.map((s) => verAdmin({ ...DIA, sucursalId: s.id })),
    );
    expect(partes).toHaveLength(r.sucursales.length);
    verificarConsolidado(r, partes);
  });

  it('S2 por separado: 69.20, 1 comprobante, EFECTIVO 1 por 69.20 y vuelto 0.80', async () => {
    const r = await verAdmin({ ...DIA, sucursalId: m.A.S2 });
    expect(r.ventas).toMatchObject({ total: '69.20', cantidad: 1, vueltos: '0.80' });
    expect(r.ventas.porMedio[0]).toEqual({ medio: 'EFECTIVO', cantidad: 1, monto: '69.20' });
    expect(r.sucursales.map((s) => s.id)).toEqual([m.A.S2]);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 16 · nota de crédito sobre el ejemplo, y cierre de T1 (criterio 20)
// ------------------------------------------------------------------------------------------------

describe('criterio 16 · notas de crédito y ventas netas (ejemplo)', () => {
  it('una nota de crédito de 1 Lomo (28.00) devuelta en efectivo no cambia ventas y deja notasCredito 1 por 28.00, devuelto 28.00 y ventasNetas 282.14', async () => {
    const antes = await verS1();
    const supervisor = await m.tok('A', 'supervisor', 'S1');
    // La nota de crédito solo se emite sobre un comprobante aceptado por SUNAT (006, criterio 144).
    await procesar(m.ctx, m.A.id, ej.comprobantesT1[0]!);
    const comprobante = await api(
      m.ctx,
      supervisor,
      'get',
      `/facturacion/comprobantes/${ej.comprobantesT1[0]}`,
    );
    exigirEstado(comprobante, 200, 'Detalle del comprobante (006)');
    await emitirNota(m.ctx, supervisor, {
      comprobanteId: ej.comprobantesT1[0]!,
      tipo: 'DEVOLUCION',
      motivo: 'El lomo llegó frío',
      total: '28.00',
      lineas: [{ posicion: posicionDe(comprobante.body, /Lomo/), cantidad: 1 }],
      devolucion: {
        turnoId: ej.t1,
        pagos: [{ medio: 'EFECTIVO', monto: '28.00' }],
        redondeo: '0.00',
      },
    });
    const r = await verS1();
    expect(r.ventas).toEqual(antes.ventas);
    expect(r.notasCredito).toEqual({ cantidad: 1, total: '28.00', devuelto: '28.00' });
    expect(r.ventasNetas).toBe('282.14');
    expect(r.porSucursal.find((x) => x.sucursalId === m.A.S1)?.notasCredito).toBe('28.00');
    verificarCuadreDeVentas(r);
  });
});

describe('criterio 20 · turno abierto y cierre Z', () => {
  it('cerrar el turno T1 (la Z) no cambia el resumen del día D de S1', async () => {
    const cajero = await m.tok('A', 'cajero', 'S1');
    const antes = await verS1();
    const x = await m.reporteDeTurno(cajero, ej.t1);
    const contado = Object.fromEntries(x.esperado.map((e) => [e.medio, e.monto]));
    contado.EFECTIVO = montoDe(centimos(contado.EFECTIVO!) - 250n);
    const cierre = await cerrarTurnoCrudo(
      m.ctx,
      cajero,
      ej.t1,
      conteo(contado, { EFECTIVO: 'Faltante de monedas' }),
      randomUUID(),
    );
    exigirEstado(cierre, 200, 'Cerrar el turno T1 con la Z (006, criterio 31)');
    const despues = await verS1();
    expect(sinInstante(despues)).toEqual(sinInstante(antes));
    expect(despues.ventas.total).toBe('310.14');
    expect(despues.ventas.cantidad).toBe(5);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 12, 14, 17, 19 · con S3 (y turnos propios de S1 y S2)
// ------------------------------------------------------------------------------------------------

describe('ventas al azar y qué cuenta como venta', () => {
  let turnoS3: string;
  let turnoS1: string;

  const mozoS3 = () => m.tok('A', 'supervisorS3', 'S3');
  const cajeroS3 = () => m.tok('A', 'cajeroS3', 'S3');

  /** Una boleta de S3 con las líneas dadas, cobrada en efectivo. */
  async function unCobro(lineas: Array<[NombreLinea, number]> = [['lomo', 1]]) {
    const cuenta = await m.cuenta('A', 'S3', await mozoS3(), lineas);
    const r = await m.cobrarParte(cuenta, await cajeroS3(), turnoS3, { pagos: 'EFECTIVO' });
    return {
      ...r,
      numero: (r.cuerpo.comprobante as Libre).numero as string,
      ordenId: cuenta.ordenId,
    };
  }

  const reemitir = async (id: string, cuerpo: Libre) =>
    exigirEstado(
      await api(
        m.ctx,
        await m.tok('A', 'supervisorS3', 'S3'),
        'post',
        `/facturacion/comprobantes/${id}/reemision`,
        cuerpo,
        { 'Idempotency-Key': randomUUID() },
      ),
      201,
      'Reemitir (006)',
    );

  beforeAll(async () => {
    turnoS3 = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
    turnoS1 = await m.abrirTurnoDe('A', 'cajero2', 'S1', 'caja2');
  });

  it('criterio 12: un comprobante RECHAZADO cuenta, y reemitirlo no cambia ventas ni simulados', async () => {
    const antes = await verS3();
    const c = await unCobro();
    m.ctx.pse.reglas.rechazarNumero(c.numero, { codigo: '2800', mensaje: 'Rechazo de prueba' });
    await procesar(m.ctx, m.A.id, c.comprobanteId);
    const rechazado = await verS3();
    expect(rechazado.ventas.total).toBe(sumarMontos([antes.ventas.total, c.total]));
    expect(rechazado.ventas.cantidad).toBe(antes.ventas.cantidad + 1);
    expect(rechazado.simulados.cantidad).toBe(antes.simulados.cantidad + 1);

    await reemitir(c.comprobanteId, { tipo: 'BOLETA' });
    const reemitido = await verS3();
    expect(sinInstante(reemitido)).toEqual(sinInstante(rechazado));
  });

  it('criterio 12: un comprobante ANULADO por una nota de crédito sigue en ventas y la nota va a notasCredito', async () => {
    const antes = await verS3();
    const c = await unCobro();
    const supervisor = await m.tok('A', 'supervisorS3', 'S3');
    await procesar(m.ctx, m.A.id, c.comprobanteId);
    const nota = await emitirNota(m.ctx, supervisor, {
      comprobanteId: c.comprobanteId,
      tipo: 'ANULACION',
      total: c.total,
    });
    await procesar(m.ctx, m.A.id, (nota.nota as Libre).id as string);
    const original = await api(
      m.ctx,
      supervisor,
      'get',
      `/facturacion/comprobantes/${c.comprobanteId}`,
    );
    exigirEstado(original, 200, 'Detalle del original');
    expect(original.body.estado).toBe('ANULADO');

    const r = await verS3();
    expect(r.ventas.total).toBe(sumarMontos([antes.ventas.total, c.total]));
    expect(r.ventas.cantidad).toBe(antes.ventas.cantidad + 1);
    expect(r.notasCredito.cantidad).toBe(antes.notasCredito.cantidad + 1);
    expect(r.notasCredito.total).toBe(sumarMontos([antes.notasCredito.total, c.total]));
    expect(r.ventasNetas).toBe(montoDe(centimos(r.ventas.total) - centimos(r.notasCredito.total)));
  });

  it('criterio 12: un cambio a factura crea una nota y una factura de cambio que no son ventas', async () => {
    const antes = await verS3();
    const c = await unCobro();
    const durante = await verS3();
    expect(durante.ventas.total).toBe(sumarMontos([antes.ventas.total, c.total]));
    const supervisor = await m.tok('A', 'supervisorS3', 'S3');
    await procesar(m.ctx, m.A.id, c.comprobanteId);
    await emitirNota(m.ctx, supervisor, {
      comprobanteId: c.comprobanteId,
      tipo: 'CAMBIO_A_FACTURA',
      total: c.total,
      cliente: CLIENTE_RUC,
    });
    const r = await verS3();
    expect(r.ventas).toEqual(durante.ventas);
    expect(r.simulados).toEqual(durante.simulados);
    // Actualización (9c, criterio 79): la nota del cambio no devuelve dinero y no cuenta como nota de crédito ni cambia las
    // ventas netas (hasta 9b la prueba exigía `cantidad + 1`).
    expect(r.notasCredito).toEqual(durante.notasCredito);
    expect(r.ventasNetas).toBe(durante.ventasNetas);
    expect(r.porTipoOrden).toEqual(durante.porTipoOrden);
  });

  it('criterio 16: una nota rechazada y reemitida cuenta una sola vez (la reemplazada no)', async () => {
    const c = await unCobro();
    const supervisor = await m.tok('A', 'supervisorS3', 'S3');
    await procesar(m.ctx, m.A.id, c.comprobanteId);
    const antes = await verS3();
    const nota = await emitirNota(m.ctx, supervisor, {
      comprobanteId: c.comprobanteId,
      tipo: 'ANULACION',
      total: c.total,
    });
    const datos = nota.nota as Libre;
    m.ctx.pse.reglas.rechazarNumero(datos.numero as string, {
      codigo: '2800',
      mensaje: 'Rechazo de la nota',
    });
    await procesar(m.ctx, m.A.id, datos.id as string);
    const rechazada = await verS3();
    expect(rechazada.notasCredito.cantidad).toBe(antes.notasCredito.cantidad + 1);
    expect(rechazada.notasCredito.total).toBe(sumarMontos([antes.notasCredito.total, c.total]));

    await reemitir(datos.id as string, { tipo: 'NOTA_CREDITO_BOLETA' });
    const reemitida = await verS3();
    expect(reemitida.notasCredito.cantidad).toBe(antes.notasCredito.cantidad + 1);
    expect(reemitida.notasCredito.total).toBe(sumarMontos([antes.notasCredito.total, c.total]));
    expect(reemitida.ventas).toEqual(rechazada.ventas);
  });

  it('criterios 13 y 14: con cobros al azar en S3 (medios combinados, efectivo con redondeo, partes por ítems e iguales, descuentos y cortesías) cuadra siempre y es el X del turno', async () => {
    const rng = aleatorio(9014);
    const antes = await verS3();
    const quien = { mozo: 'supervisorS3', cajero: 'cajeroS3', supervisor: 'supervisorS3' };
    let total = 0n;
    let comprobantes = 0;
    for (let i = 0; i < 12; i++) {
      const venta = await ventaAlAzar(m, 'A', 'S3', rng, quien, turnoS3);
      total += centimos(venta.total);
      comprobantes += venta.comprobantes.length;
    }
    const r = await verS3();
    verificarCuadreDeVentas(r);
    expect(r.ventas.total).toBe(montoDe(centimos(antes.ventas.total) + total));
    expect(r.ventas.cantidad).toBe(antes.ventas.cantidad + comprobantes);
    const x = await m.reporteDeTurno(await cajeroS3(), turnoS3);
    expect(r.ventas).toEqual(x.ventas);
    // Todos los medios de pago salen siempre, con su cantidad y monto.
    expect(r.ventas.porMedio.map((p) => p.medio)).toEqual([...MEDIOS]);
  });

  it('criterio 19: 20 cobros de S1 en curso mientras se piden 20 resúmenes: cada respuesta cuadra, los cobros no esperan y al terminar el resumen incluye los 20', async () => {
    const mozo = await m.tok('A', 'ana', 'S1');
    const cajero = await m.tok('A', 'cajero2', 'S1');
    const cuentas = [];
    for (let i = 0; i < 20; i++) {
      cuentas.push(
        await m.cuenta('A', 'S1', mozo, [
          ['lomo', 1],
          ['gaseosa', 1],
        ]),
      );
    }
    const antes = await verS1();
    const cobros = cuentas.map((cuenta, i) =>
      m.cobrarParte(cuenta, cajero, turnoS1, { pagos: 'AL_AZAR', rng: aleatorio(1900 + i) }),
    );
    const lecturas = Array.from({ length: 20 }, () => verS1());
    const [hechos, vistos] = await Promise.all([Promise.all(cobros), Promise.all(lecturas)]);
    expect(hechos).toHaveLength(20);
    const añadido = hechos.reduce((s, c) => s + centimos(c.total), 0n);
    for (const r of vistos) {
      verificarCuadreDeVentas(r);
      expect(r.ventas.cantidad).toBeGreaterThanOrEqual(antes.ventas.cantidad);
      expect(r.ventas.cantidad).toBeLessThanOrEqual(antes.ventas.cantidad + 20);
      expect(centimos(r.ventas.total)).toBeGreaterThanOrEqual(centimos(antes.ventas.total));
      expect(centimos(r.ventas.total)).toBeLessThanOrEqual(centimos(antes.ventas.total) + añadido);
    }
    const despues = await verS1();
    expect(despues.ventas.cantidad).toBe(antes.ventas.cantidad + 20);
    expect(despues.ventas.total).toBe(montoDe(centimos(antes.ventas.total) + añadido));
    verificarCuadreDeVentas(despues);
  });

  it('criterio 17: con ventas al azar en S1, S2 y S3 el consolidado es la suma exacta de cada sucursal', async () => {
    const rng = aleatorio(9017);
    const sup2 = { mozo: 'supervisorS2', cajero: 'supervisorS2', supervisor: 'supervisorS2' };
    const sup1 = { mozo: 'ana', cajero: 'cajero2', supervisor: 'supervisor' };
    for (let i = 0; i < 4; i++) {
      await ventaAlAzar(m, 'A', 'S1', rng, sup1, turnoS1);
      await ventaAlAzar(m, 'A', 'S2', rng, sup2, ej.t2);
    }
    const consolidado = await verAdmin();
    expect(consolidado.sucursales.map((s) => s.id)).toEqual(
      expect.arrayContaining([m.A.S1, m.A.S2, m.A.S3]),
    );
    const partes = await Promise.all(
      consolidado.sucursales.map((s) => verAdmin({ ...DIA, sucursalId: s.id })),
    );
    verificarConsolidado(consolidado, partes);
    verificarCuadreDeVentas(consolidado);
    // En un rango de varios días también.
    const ancho = { desde: '2026-12-01', hasta: '2026-12-07' };
    const todo = await verAdmin(ancho);
    verificarConsolidado(
      todo,
      await Promise.all(todo.sucursales.map((s) => verAdmin({ ...ancho, sucursalId: s.id }))),
    );
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 18 · día operativo guardado (mueve el reloj: va al final)
// ------------------------------------------------------------------------------------------------

describe('criterio 18 · día operativo guardado', () => {
  it('un cobro de S3 a las 02:00 del 4 de diciembre cuenta en el día D y no en el 4; uno a las 05:00, en el 4', async () => {
    const D = { desde: '2026-12-03', hasta: '2026-12-03' };
    const cuatro = { desde: '2026-12-04', hasta: '2026-12-04' };
    const antesD = await verS3(D);
    const antes4 = await verS3(cuatro);

    await m.en('2026-12-04T02:00:00-05:00');
    const turnoId = await turnoAbiertoDeS3();
    const madrugada = await cobroS3(turnoId);
    const trasMadrugada = await verS3(D);
    expect(trasMadrugada.ventas.total).toBe(sumarMontos([antesD.ventas.total, madrugada]));
    expect(trasMadrugada.ventas.cantidad).toBe(antesD.ventas.cantidad + 1);
    expect(sinInstante(await verS3(cuatro))).toEqual(sinInstante(antes4));

    await m.en('2026-12-04T05:00:00-05:00');
    const alCorte = await cobroS3(turnoId);
    const trasCorte4 = await verS3(cuatro);
    expect(trasCorte4.ventas.total).toBe(sumarMontos([antes4.ventas.total, alCorte]));
    expect(trasCorte4.ventas.cantidad).toBe(antes4.ventas.cantidad + 1);
    expect((await verS3(D)).ventas.total).toBe(trasMadrugada.ventas.total);
    const rango = await verS3({ desde: '2026-12-03', hasta: '2026-12-04' });
    expect(rango.porDia.map((x) => x.dia)).toEqual(['2026-12-03', '2026-12-04']);
    verificarCuadreDeVentas(rango);
  });

  it('si después se cambia la hora de corte de S3, los comprobantes ya emitidos no cambian de día', async () => {
    const D = { desde: '2026-12-03', hasta: '2026-12-03' };
    const cuatro = { desde: '2026-12-04', hasta: '2026-12-04' };
    const antesD = await verS3(D);
    const antes4 = await verS3(cuatro);
    const admin = await m.tok('A', 'admin', 'S1');
    const cambio = await api(m.ctx, admin, 'patch', `/sucursales/${m.A.S3}`, {
      horaCorte: '08:00',
    });
    exigirEstado(cambio, 200, 'Cambiar la hora de corte (002)');
    try {
      expect(sinInstante(await verS3(D))).toEqual(sinInstante(antesD));
      expect(sinInstante(await verS3(cuatro))).toEqual(sinInstante(antes4));
      // Con el corte a las 08:00, un cobro a las 05:00 del 4 es del día operativo 3.
      const turnoId = await turnoAbiertoDeS3();
      const nuevo = await cobroS3(turnoId);
      expect((await verS3(D)).ventas.total).toBe(sumarMontos([antesD.ventas.total, nuevo]));
      expect(sinInstante(await verS3(cuatro))).toEqual(sinInstante(antes4));
    } finally {
      const restaurado = await api(m.ctx, admin, 'patch', `/sucursales/${m.A.S3}`, {
        horaCorte: '05:00',
      });
      exigirEstado(restaurado, 200, 'Restaurar la hora de corte (002)');
    }
  });

  /** El turno de S3 abierto (el único), visto por el Supervisor de S3. */
  async function turnoAbiertoDeS3(): Promise<string> {
    const abiertos = await filas(
      `SELECT id FROM turno WHERE sucursal_id = $1 AND estado = 'ABIERTO' ORDER BY abierto_en`,
      [m.A.S3],
    );
    return abiertos[0]!.id as string;
  }

  /** Una boleta de S3 con 1 Lomo cobrada en efectivo; devuelve su total. */
  async function cobroS3(turnoId: string): Promise<string> {
    const cuenta = await m.cuenta('A', 'S3', await m.tok('A', 'supervisorS3', 'S3'), [['lomo', 1]]);
    const r = await m.cobrarParte(cuenta, await m.tok('A', 'cajeroS3', 'S3'), turnoId, {
      pagos: 'EFECTIVO',
    });
    return r.total;
  }
});
