import { describe, expect, it } from 'vitest';
import {
  CODIGOS_ERROR,
  ORIGENES_MERMA,
  comprobantesReporteEntradaSchema,
  exportacionEntradaSchema,
  kardexReporteEntradaSchema,
  mermasReporteEntradaSchema,
  mesDeReporteSchema,
  reporteComprobantesSchema,
  reporteMermasSchema,
  reporteStockSchema,
  stockReporteEntradaSchema,
} from '../src';

// Esquemas de los reportes de 9b (historia 009, criterios 54, 57, 60 y 65): formato de los datos, no reglas de negocio.

const ID_1 = '11111111-1111-1111-1111-111111111111';
const ID_2 = '22222222-2222-2222-2222-222222222222';
const AHORA = '2026-12-03T15:00:00.000Z';

const encabezado = {
  generadoEn: AHORA,
  desde: '2026-12-01',
  hasta: '2026-12-03',
  sucursales: [{ id: ID_1, nombre: 'Miraflores' }],
  sucursalesSinModulo: [],
};

describe('EXPORTACION_DEMASIADO_GRANDE (criterio 70)', () => {
  it('está entre los códigos de error, una sola vez', () => {
    expect(CODIGOS_ERROR as readonly string[]).toContain('EXPORTACION_DEMASIADO_GRANDE');
    expect(new Set(CODIGOS_ERROR).size).toBe(CODIGOS_ERROR.length);
  });
});

describe('mesDeReporte (criterios 60 y 65)', () => {
  it('acepta AAAA-MM de 01 a 12', () => {
    for (const bueno of ['2026-01', '2026-12', '2000-06', '9999-12']) {
      expect(mesDeReporteSchema.safeParse(bueno).success, bueno).toBe(true);
    }
  });

  it('rechaza meses inexistentes, otros formatos y años anteriores a 2000', () => {
    for (const malo of [
      '2026-00',
      '2026-13',
      '2026-1',
      '2026-12-01',
      '202612',
      '12-2026',
      '1999-12',
      '0000-01',
      '',
      ' 2026-12',
    ]) {
      expect(mesDeReporteSchema.safeParse(malo).success, malo).toBe(false);
    }
    expect(mesDeReporteSchema.safeParse(202612).success).toBe(false);
  });
});

describe('entradas de 9b (estrictas, sin empresaId)', () => {
  it('stock: control, buscar y sucursalId opcionales', () => {
    expect(stockReporteEntradaSchema.safeParse({}).success).toBe(true);
    expect(
      stockReporteEntradaSchema.safeParse({
        control: 'PORCIONES',
        buscar: 'lomo',
        sucursalId: ID_1,
      }).success,
    ).toBe(true);
    expect(stockReporteEntradaSchema.safeParse({ control: 'SIN_CONTROL' }).success).toBe(false);
    expect(stockReporteEntradaSchema.safeParse({ sucursalId: 'no-uuid' }).success).toBe(false);
    expect(stockReporteEntradaSchema.safeParse({ empresaId: ID_1 }).success).toBe(false);
  });

  it('kardex: los filtros de 007 con sus topes más sucursalId, con el límite por defecto', () => {
    const vacia = kardexReporteEntradaSchema.parse({});
    expect(vacia.limite).toBe(50);
    expect(vacia.sucursalId).toBeUndefined();
    const completa = kardexReporteEntradaSchema.parse({
      sucursalId: ID_1,
      desde: '2026-12-01',
      hasta: '2026-12-03',
      antesDe: '120',
      limite: '200',
    });
    expect(completa).toMatchObject({ sucursalId: ID_1, antesDe: 120, limite: 200 });
    for (const malo of [{ limite: '201' }, { antesDe: '0' }, { sucursalId: 'x' }, { otro: '1' }]) {
      expect(kardexReporteEntradaSchema.safeParse(malo).success, JSON.stringify(malo)).toBe(false);
    }
  });

  it('mermas: rango con máximo de 93 días, origen y cursor', () => {
    expect(mermasReporteEntradaSchema.safeParse({}).success).toBe(true);
    expect(
      mermasReporteEntradaSchema.safeParse({
        desde: '2026-12-01',
        hasta: '2026-12-03',
        sucursalId: ID_2,
        origen: 'CIERRE_DIA',
        cursor: 'abc',
      }).success,
    ).toBe(true);
    for (const origen of ORIGENES_MERMA) {
      expect(mermasReporteEntradaSchema.safeParse({ origen }).success, origen).toBe(true);
    }
    for (const malo of [
      { desde: '2026-12-04', hasta: '2026-12-03' },
      { desde: '2026-09-01', hasta: '2026-12-03' },
      { origen: 'VENTA' },
      { origen: 'ENVIO' },
      { cursor: '' },
      { limite: '10' },
    ]) {
      expect(mermasReporteEntradaSchema.safeParse(malo).success, JSON.stringify(malo)).toBe(false);
    }
  });

  it('comprobantes: el mes es opcional (por defecto el actual) y la sucursal también', () => {
    expect(comprobantesReporteEntradaSchema.safeParse({}).success).toBe(true);
    expect(
      comprobantesReporteEntradaSchema.safeParse({ mes: '2026-12', sucursalId: ID_1 }).success,
    ).toBe(true);
    for (const malo of [{ mes: '2026-13' }, { mes: '2026-12-01' }, { desde: '2026-12-01' }]) {
      expect(comprobantesReporteEntradaSchema.safeParse(malo).success, JSON.stringify(malo)).toBe(
        false,
      );
    }
  });

  it('exportación: el mes es obligatorio', () => {
    expect(exportacionEntradaSchema.safeParse({ mes: '2026-11' }).success).toBe(true);
    expect(exportacionEntradaSchema.safeParse({ mes: '2026-11', sucursalId: ID_1 }).success).toBe(
      true,
    );
    for (const malo of [{}, { sucursalId: ID_1 }, { mes: '2026-00' }, { mes: '2026-11', x: 1 }]) {
      expect(exportacionEntradaSchema.safeParse(malo).success, JSON.stringify(malo)).toBe(false);
    }
  });
});

describe('reporteStock (criterios 54 y 55)', () => {
  const stockSucursal = {
    sucursalId: ID_1,
    diaOperativo: '2026-12-03',
    productos: [
      {
        productoId: ID_2,
        nombre: 'Gaseosa',
        familia: { id: ID_1, nombre: 'Bebidas' },
        tipoControlStock: 'UNIDADES',
        activo: true,
        saldo: 12,
        costoPromedio: '1.500000',
        valorizado: '18.00',
        stockMinimo: 5,
        bajoMinimo: false,
        ultimoMovimientoEn: AHORA,
      },
    ],
    totalValorizado: '18.00',
  };

  it('acepta las sucursales con la forma de 007 y el total general', () => {
    expect(
      reporteStockSchema.safeParse({
        generadoEn: AHORA,
        sucursales: [stockSucursal],
        sucursalesSinModulo: [{ id: ID_2, nombre: 'San Isidro' }],
        totalValorizado: '18.00',
      }).success,
    ).toBe(true);
  });

  it('sin sucursales también vale; el total es texto con 2 decimales', () => {
    const vacio = {
      generadoEn: AHORA,
      sucursales: [],
      sucursalesSinModulo: [],
      totalValorizado: '0.00',
    };
    expect(reporteStockSchema.safeParse(vacio).success).toBe(true);
    for (const malo of ['0', '18.5', 18, '']) {
      expect(reporteStockSchema.safeParse({ ...vacio, totalValorizado: malo }).success).toBe(false);
    }
  });
});

describe('reporteMermas (criterios 57 a 59)', () => {
  const merma = {
    sucursal: { id: ID_1, nombre: 'Miraflores' },
    fecha: AHORA,
    diaOperativo: '2026-12-02',
    pendiente: false,
    producto: { id: ID_2, nombre: 'Gaseosa', familia: { id: ID_1, nombre: 'Bebidas' } },
    cantidad: 3,
    origen: 'MERMA',
    motivo: 'Botella rota',
    costoTotal: '4.50',
    autor: { tipo: 'PERSONA', id: ID_1, nombre: 'Ana' },
  };
  const respuesta = {
    ...encabezado,
    totales: [{ origen: 'MERMA', movimientos: 1, cantidad: 3, costo: '4.50', sinCosto: 0 }],
    mermas: [merma],
    siguiente: null,
  };

  it('acepta una merma manual con costo y un cierre pendiente del sistema sin costo', () => {
    expect(reporteMermasSchema.safeParse(respuesta).success).toBe(true);
    expect(
      reporteMermasSchema.safeParse({
        ...respuesta,
        totales: [
          { origen: 'CIERRE_DIA', movimientos: 1, cantidad: 4, costo: '0.00', sinCosto: 1 },
        ],
        mermas: [
          {
            ...merma,
            pendiente: true,
            origen: 'CIERRE_DIA',
            cantidad: 4,
            costoTotal: null,
            motivo: 'Sobrantes del día 2026-12-02',
            autor: { tipo: 'SISTEMA' },
          },
        ],
        siguiente: 'cursor',
      }).success,
    ).toBe(true);
  });

  it('rechaza un origen que no es merma, una cantidad negativa, una página de más de 50 y un costo sin 2 decimales', () => {
    const con = (cambio: object) => reporteMermasSchema.safeParse({ ...respuesta, ...cambio });
    expect(con({ mermas: [{ ...merma, origen: 'ENVIO' }] }).success).toBe(false);
    expect(con({ mermas: [{ ...merma, cantidad: -3 }] }).success).toBe(false);
    expect(con({ mermas: [{ ...merma, costoTotal: '4.5' }] }).success).toBe(false);
    expect(con({ mermas: Array.from({ length: 51 }, () => merma) }).success).toBe(false);
    expect(
      con({
        totales: [{ origen: 'MERMA', movimientos: 1, cantidad: 3, costo: '4.5', sinCosto: 0 }],
      }).success,
    ).toBe(false);
    expect(con({ mermas: [{ ...merma, autor: { tipo: 'SOPORTE' } }] }).success).toBe(false);
  });
});

describe('reporteComprobantes (criterios 60 a 62)', () => {
  const porEstado = { POR_ENVIAR: 1, ENVIADO: 0, ACEPTADO: 10, RECHAZADO: 1, ANULADO: 0 };
  const sucursal = {
    sucursal: { id: ID_1, nombre: 'Miraflores' },
    porEstado,
    porTipo: [
      { tipo: 'BOLETA', cantidad: 10, total: '620.00' },
      { tipo: 'NOTA_CREDITO_BOLETA', cantidad: 1, total: '28.00' },
      { tipo: 'FACTURA', cantidad: 1, total: '118.00' },
    ],
    simulados: 2,
    alertas: 1,
    cuota: { plan: { id: ID_2, nombre: 'Básico' }, cuota: 500, emitidos: 12, excedente: 0 },
  };
  const respuesta = {
    generadoEn: AHORA,
    mes: '2026-12',
    sucursales: [sucursal],
    sucursalesSinModulo: [],
    totales: { porEstado, cantidad: 12 },
  };

  it('acepta el estado del mes con la cuota, también sin cuota', () => {
    expect(reporteComprobantesSchema.safeParse(respuesta).success).toBe(true);
    expect(
      reporteComprobantesSchema.safeParse({
        ...respuesta,
        sucursales: [{ ...sucursal, cuota: { ...sucursal.cuota, cuota: null } }],
      }).success,
    ).toBe(true);
  });

  it('lleva las sucursales sin el módulo con su id y nombre, y las exige (criterio 5)', () => {
    expect(
      reporteComprobantesSchema.safeParse({
        ...respuesta,
        sucursalesSinModulo: [{ id: ID_1, nombre: 'San Isidro' }],
      }).success,
    ).toBe(true);
    const { sucursalesSinModulo: _quitado, ...sin } = respuesta;
    expect(reporteComprobantesSchema.safeParse(sin).success).toBe(false);
    expect(
      reporteComprobantesSchema.safeParse({
        ...respuesta,
        sucursalesSinModulo: [{ id: 'no-uuid', nombre: 'X' }],
      }).success,
    ).toBe(false);
  });

  it('exige los cinco estados y rechaza tipos o montos mal formados', () => {
    const { ANULADO: _anulado, ...incompleto } = porEstado;
    expect(
      reporteComprobantesSchema.safeParse({
        ...respuesta,
        totales: { ...respuesta.totales, porEstado: incompleto },
      }).success,
    ).toBe(false);
    expect(
      reporteComprobantesSchema.safeParse({
        ...respuesta,
        sucursales: [{ ...sucursal, porTipo: [{ tipo: 'TICKET', cantidad: 1, total: '1.00' }] }],
      }).success,
    ).toBe(false);
    expect(
      reporteComprobantesSchema.safeParse({
        ...respuesta,
        sucursales: [{ ...sucursal, porTipo: [{ tipo: 'BOLETA', cantidad: 1, total: '1' }] }],
      }).success,
    ).toBe(false);
    expect(reporteComprobantesSchema.safeParse({ ...respuesta, mes: '2026-13' }).success).toBe(
      false,
    );
  });
});
