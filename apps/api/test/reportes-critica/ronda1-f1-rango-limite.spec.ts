// spec: 009-reportes (pruebas protegidas)
//
// Ronda 1 de ataque adversarial de 9a, falla F1 (009, criterio 6): "Un rango en el futuro responde 200 con todo en
// cero". `GET /reportes/control?desde=9999-12-31&hasta=9999-12-31` respondía 500 (también con `hasta` 9999-12-29 y 30):
// ningún rango válido para el contrato puede dar 500. Aquí se pide, en las **cinco** rutas de 9a y con el Supervisor y el
// Administrador, el último tramo del calendario y se exige 200 con todo en cero.
//
// Lecturas de la especificación:
// - "Todo en cero" es: resumen con cantidad 0, `"0.00"` en todos los montos y un día en `porDia` por cada día del rango;
//   turnos sin elementos y `siguiente: null`; productos sin filas, `sinDesglose` y `icbper` en cero; mozos sin filas; control
//   con los siete tipos en cero, sin usuarios, sin eventos y `siguiente: null`.
// - El mundo trae las ventas y las anulaciones del ejemplo del día D (para que "cero" no sea por falta de datos) y el rango
//   no los toca porque está en el año 9999.
// - Las respuestas devuelven `desde` y `hasta` tal como se pidieron.
import {
  reporteControlSchema,
  reporteMozosSchema,
  reporteProductosSchema,
  reporteTurnosSchema,
  reporteVentasSchema,
} from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  cerrarAdmin,
  claveDe,
  anularItem,
  diasEntre,
  ejemplo,
  exigirEstado,
  Mundo,
  pedir,
  RUTAS_9A,
  verificarCuadreDeVentas,
  type Consulta,
  type Res,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let m: Mundo;

beforeAll(async () => {
  m = await Mundo.crear();
  await ejemplo(m);
  // Un evento de control real el día D, para que el control del rango futuro no esté vacío "por casualidad".
  const ana = await m.tok('A', 'ana', 'S1');
  const cuenta = await m.cuentaC('A', 'S1', ana);
  const clave = await claveDe(m, 'A', ana, 'carlos', 'ANULAR_ITEM_ENVIADO');
  exigirEstado(
    await anularItem(m, ana, cuenta.ordenId, cuenta.item.lomo!, { autorizacion: clave }),
    201,
    'Anular con clave (004, criterio 35)',
  );
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

const CERO = '0.00';
const TIPOS_CONTROL = [
  'ANULACION_ITEM',
  'ANULACION_ORDEN',
  'DESCUENTO',
  'DESCUENTO_QUITADO',
  'CORTESIA',
  'CORTESIA_QUITADA',
  'NOTA_CREDITO',
];

const RANGOS: Array<[string, string]> = [
  ['9999-12-31', '9999-12-31'],
  ['9999-12-30', '9999-12-30'],
  ['9999-12-29', '9999-12-29'],
  ['9999-12-27', '9999-12-31'],
  ['9999-12-20', '9999-12-30'],
];

/** Exige 200 con la ruta, el rol y el rango en el mensaje, para que una falla diga cuál fue. */
function exigir200(res: Res, contexto: string): void {
  expect(
    { contexto, estado: res.status, codigo: res.body?.codigo },
    `${contexto}: debe responder 200 y no 500`,
  ).toEqual({ contexto, estado: 200, codigo: undefined });
}

describe.each([
  ['Supervisor', 'supervisor'],
  ['Administrador', 'admin'],
] as const)('F1 · rango en el último tramo del calendario · %s', (_nombre, quien) => {
  const consultaDe = (desde: string, hasta: string): Consulta => ({ desde, hasta });

  it.each(RANGOS)(
    'resumen de %s a %s: 200, todo en cero, un día en porDia por cada día y los cuadres',
    async (desde, hasta) => {
      const res = await pedir(
        m.ctx,
        await m.tok('A', quien, 'S1'),
        RUTAS_9A.resumen,
        consultaDe(desde, hasta),
      );
      exigir200(res, `resumen ${quien} ${desde}..${hasta}`);
      const r = reporteVentasSchema.parse(res.body);
      expect(r.desde).toBe(desde);
      expect(r.hasta).toBe(hasta);
      expect(r.ventas.cantidad).toBe(0);
      expect(r.ventas.total).toBe(CERO);
      expect(r.ventas.porMedio.every((x) => x.cantidad === 0 && x.monto === CERO)).toBe(true);
      expect(r.ventas.descuentos).toBe(CERO);
      expect(r.ventas.cortesias).toBe(CERO);
      expect(r.ventas.igv).toBe(CERO);
      expect(r.ventas.icbper).toBe(CERO);
      expect(r.ventas.redondeos).toBe(CERO);
      expect(r.ventas.vueltos).toBe(CERO);
      expect(r.simulados).toEqual({ cantidad: 0, total: CERO });
      expect(r.notasCredito).toEqual({ cantidad: 0, total: CERO, devuelto: CERO });
      expect(r.ventasNetas).toBe(CERO);
      expect(r.porDia).toEqual(
        diasEntre(desde, hasta).map((dia) => ({ dia, cantidad: 0, total: CERO })),
      );
      expect(r.porSucursal.every((x) => x.cantidad === 0 && x.total === CERO)).toBe(true);
      expect(r.porTipoOrden.every((x) => x.cantidad === 0 && x.total === CERO)).toBe(true);
      expect(r.porCanal.every((x) => x.cantidad === 0 && x.total === CERO)).toBe(true);
      verificarCuadreDeVentas(r);
    },
  );

  it.each(RANGOS)('turnos de %s a %s: 200, sin turnos y sin siguiente', async (desde, hasta) => {
    const res = await pedir(
      m.ctx,
      await m.tok('A', quien, 'S1'),
      RUTAS_9A.turnos,
      consultaDe(desde, hasta),
    );
    exigir200(res, `turnos ${quien} ${desde}..${hasta}`);
    const r = reporteTurnosSchema.parse(res.body);
    expect(r.desde).toBe(desde);
    expect(r.hasta).toBe(hasta);
    expect(r.turnos).toEqual([]);
    expect(r.siguiente).toBeNull();
  });

  it.each(RANGOS)(
    'productos de %s a %s: 200, sin filas, sin desglose, icbper y total en cero (por producto y por familia)',
    async (desde, hasta) => {
      for (const agrupar of ['PRODUCTO', 'FAMILIA']) {
        const res = await pedir(m.ctx, await m.tok('A', quien, 'S1'), RUTAS_9A.productos, {
          ...consultaDe(desde, hasta),
          agrupar,
        });
        exigir200(res, `productos ${agrupar} ${quien} ${desde}..${hasta}`);
        const r = reporteProductosSchema.parse(res.body);
        expect(r.desde).toBe(desde);
        expect(r.hasta).toBe(hasta);
        expect(r.filas).toEqual([]);
        expect(r.sinDesglose).toEqual({ comprobantes: 0, importe: CERO });
        expect(r.icbper).toBe(CERO);
        expect(r.total).toBe(CERO);
      }
    },
  );

  it.each(RANGOS)('mozos de %s a %s: 200, sin filas y total en cero', async (desde, hasta) => {
    const res = await pedir(
      m.ctx,
      await m.tok('A', quien, 'S1'),
      RUTAS_9A.mozos,
      consultaDe(desde, hasta),
    );
    exigir200(res, `mozos ${quien} ${desde}..${hasta}`);
    const r = reporteMozosSchema.parse(res.body);
    expect(r.desde).toBe(desde);
    expect(r.hasta).toBe(hasta);
    expect(r.filas).toEqual([]);
    expect(r.total).toBe(CERO);
  });

  it.each(RANGOS)(
    'control de %s a %s: 200, los siete tipos en cero, sin usuarios ni eventos y sin siguiente',
    async (desde, hasta) => {
      const res = await pedir(
        m.ctx,
        await m.tok('A', quien, 'S1'),
        RUTAS_9A.control,
        consultaDe(desde, hasta),
      );
      exigir200(res, `control ${quien} ${desde}..${hasta}`);
      const r = reporteControlSchema.parse(res.body);
      expect(r.desde).toBe(desde);
      expect(r.hasta).toBe(hasta);
      expect(r.totales).toEqual(TIPOS_CONTROL.map((tipo) => ({ tipo, cantidad: 0, monto: CERO })));
      expect(r.usuarios).toEqual([]);
      expect(r.eventos).toEqual([]);
      expect(r.siguiente).toBeNull();
    },
  );

  it('el control con filtros (tipo y usuarioId) en el último día del calendario también responde 200 vacío', async () => {
    const res = await pedir(m.ctx, await m.tok('A', quien, 'S1'), RUTAS_9A.control, {
      desde: '9999-12-31',
      hasta: '9999-12-31',
      tipo: ['DESCUENTO', 'ANULACION_ITEM'],
      usuarioId: m.persona('A', 'ana').id,
    });
    exigir200(res, `control filtrado ${quien} 9999-12-31`);
    const r = reporteControlSchema.parse(res.body);
    expect(r.eventos).toEqual([]);
    expect(r.siguiente).toBeNull();
    expect(r.totales.every((t) => t.cantidad === 0 && t.monto === CERO)).toBe(true);
  });
});

describe('F1 · el Administrador con una sucursal pedida', () => {
  it.each(Object.entries(RUTAS_9A))(
    '%s con sucursalId de S2 en el último día del calendario: 200',
    async (_ruta, ruta) => {
      const res = await pedir(m.ctx, await m.tok('A', 'admin', 'S1'), ruta, {
        desde: '9999-12-31',
        hasta: '9999-12-31',
        sucursalId: m.A.S2,
      });
      exigir200(res, `${ruta} admin S2 9999-12-31`);
      expect(res.body.sucursales).toEqual([{ id: m.A.S2, nombre: expect.any(String) }]);
    },
  );
});
