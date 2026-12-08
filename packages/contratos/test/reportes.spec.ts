import { describe, expect, it } from 'vitest';
import {
  MAXIMO_DIAS_REPORTE,
  controlReporteEntradaSchema,
  eventoDeControlSchema,
  montoDeReporteSchema,
  productosReporteEntradaSchema,
  rangoReporteEntradaSchema,
  reporteControlSchema,
  reporteMozosSchema,
  reporteProductosSchema,
  reporteTurnosSchema,
  reporteVentasSchema,
  turnosReporteEntradaSchema,
} from '../src';

// Esquemas de los reportes de 9a (historia 009, criterios 6, 11, 21, 25, 30 y 33): formato de los datos, no reglas de negocio.

const ID_1 = '11111111-1111-1111-1111-111111111111';
const ID_2 = '22222222-2222-2222-2222-222222222222';
const AHORA = '2026-12-03T15:00:00.000Z';

const encabezado = {
  generadoEn: AHORA,
  desde: '2026-12-03',
  hasta: '2026-12-03',
  sucursales: [{ id: ID_1, nombre: 'Miraflores' }],
  sucursalesSinModulo: [],
};

describe('rangoReporteEntrada (criterio 6)', () => {
  it('todo opcional: sin parámetros vale (el día operativo actual lo pone el servicio)', () => {
    expect(rangoReporteEntradaSchema.safeParse({}).success).toBe(true);
    expect(rangoReporteEntradaSchema.safeParse({ desde: '2026-12-03' }).success).toBe(true);
  });

  it('acepta el rango, un día y el máximo de 93 días', () => {
    expect(MAXIMO_DIAS_REPORTE).toBe(93);
    for (const entrada of [
      { desde: '2026-12-03', hasta: '2026-12-03' },
      { desde: '2026-12-01', hasta: '2026-12-31', sucursalId: ID_1 },
      { desde: '2026-09-01', hasta: '2026-12-02' },
    ]) {
      expect(rangoReporteEntradaSchema.safeParse(entrada).success, JSON.stringify(entrada)).toBe(
        true,
      );
    }
  });

  it('rechaza un rango invertido, de 94 días, fechas inválidas y sucursalId que no es UUID', () => {
    for (const malo of [
      { desde: '2026-12-04', hasta: '2026-12-03' },
      { desde: '2026-09-01', hasta: '2026-12-03' },
      { desde: '2026-02-30', hasta: '2026-03-01' },
      { desde: '03/12/2026' },
      { hasta: '' },
      { sucursalId: 'no-uuid' },
    ]) {
      expect(rangoReporteEntradaSchema.safeParse(malo).success, JSON.stringify(malo)).toBe(false);
    }
  });

  it('el error de rango apunta al campo', () => {
    const r = rangoReporteEntradaSchema.safeParse({ desde: '2026-12-04', hasta: '2026-12-03' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.path[0])).toEqual(['hasta']);
  });

  it('es estricto: un parámetro desconocido o empresaId es inválido', () => {
    for (const malo of [
      { empresaId: ID_1 },
      { desde: '2026-12-03', otro: 'x' },
      { cursor: 'abc' },
    ]) {
      expect(rangoReporteEntradaSchema.safeParse(malo).success, JSON.stringify(malo)).toBe(false);
    }
  });
});

describe('turnosReporteEntrada (criterio 21)', () => {
  it('suma el cursor opaco y lo exige no vacío', () => {
    expect(turnosReporteEntradaSchema.safeParse({ cursor: 'abc.def' }).success).toBe(true);
    expect(turnosReporteEntradaSchema.safeParse({ cursor: '' }).success).toBe(false);
    expect(turnosReporteEntradaSchema.safeParse({ agrupar: 'PRODUCTO' }).success).toBe(false);
  });

  it('también valida el rango', () => {
    expect(
      turnosReporteEntradaSchema.safeParse({ desde: '2026-12-04', hasta: '2026-12-03' }).success,
    ).toBe(false);
  });
});

describe('productosReporteEntrada (criterio 25)', () => {
  it('agrupar vale PRODUCTO por defecto y acepta FAMILIA', () => {
    expect(productosReporteEntradaSchema.parse({}).agrupar).toBe('PRODUCTO');
    expect(productosReporteEntradaSchema.parse({ agrupar: 'FAMILIA' }).agrupar).toBe('FAMILIA');
    expect(productosReporteEntradaSchema.safeParse({ agrupar: 'MOZO' }).success).toBe(false);
  });
});

describe('controlReporteEntrada (criterios 33 y 38)', () => {
  it('tipo acepta uno (texto) o varios (repetido) y entrega siempre una lista', () => {
    expect(controlReporteEntradaSchema.parse({ tipo: 'DESCUENTO' }).tipo).toEqual(['DESCUENTO']);
    expect(controlReporteEntradaSchema.parse({ tipo: ['DESCUENTO', 'NOTA_CREDITO'] }).tipo).toEqual(
      ['DESCUENTO', 'NOTA_CREDITO'],
    );
    expect(controlReporteEntradaSchema.parse({}).tipo).toBeUndefined();
  });

  it('rechaza un tipo desconocido, una lista vacía y un usuarioId que no es UUID', () => {
    for (const malo of [
      { tipo: 'OTRO' },
      { tipo: [] },
      { tipo: ['DESCUENTO', 'OTRO'] },
      { usuarioId: '123' },
    ]) {
      expect(controlReporteEntradaSchema.safeParse(malo).success, JSON.stringify(malo)).toBe(false);
    }
    expect(controlReporteEntradaSchema.safeParse({ usuarioId: ID_2, cursor: 'x' }).success).toBe(
      true,
    );
  });
});

describe('montoDeReporte', () => {
  it('texto con 2 decimales, con signo si es negativo', () => {
    for (const bueno of ['0.00', '310.14', '-28.00', '99999999.99']) {
      expect(montoDeReporteSchema.safeParse(bueno).success, bueno).toBe(true);
    }
    for (const malo of ['310', '310.1', '310.123', '1e3', 310.14, '', '--1.00']) {
      expect(montoDeReporteSchema.safeParse(malo).success, String(malo)).toBe(false);
    }
  });
});

const ventas = {
  total: '310.14',
  cantidad: 5,
  porTipo: [{ tipo: 'BOLETA', cantidad: 5, total: '310.14' }],
  porMedio: [{ medio: 'EFECTIVO', cantidad: 2, monto: '102.50' }],
  descuentos: '0.00',
  cortesias: '0.00',
  igv: '44.84',
  icbper: '4.00',
  redondeos: '0.04',
  vueltos: '47.50',
};

describe('reporteVentas (criterio 11)', () => {
  const respuesta = {
    ...encabezado,
    ventas,
    simulados: { cantidad: 0, total: '0.00' },
    notasCredito: { cantidad: 1, total: '28.00', devuelto: '28.00' },
    ventasNetas: '282.14',
    porDia: [{ dia: '2026-12-03', cantidad: 5, total: '310.14' }],
    porSucursal: [
      {
        sucursalId: ID_1,
        nombre: 'Miraflores',
        cantidad: 5,
        total: '310.14',
        notasCredito: '28.00',
      },
    ],
    porTipoOrden: [{ tipo: 'MESA', cantidad: 4, total: '276.80' }],
    porCanal: [{ canal: 'SALON', cantidad: 5, total: '310.14' }],
  };

  it('acepta la forma del ejemplo y ventas netas negativas', () => {
    expect(reporteVentasSchema.safeParse(respuesta).success).toBe(true);
    expect(reporteVentasSchema.safeParse({ ...respuesta, ventasNetas: '-10.00' }).success).toBe(
      true,
    );
  });

  it('rechaza un medio o un tipo desconocidos, montos con coma flotante y campos que faltan', () => {
    const conMedio = {
      ...respuesta,
      ventas: { ...ventas, porMedio: [{ medio: 'CHEQUE', cantidad: 1, monto: '1.00' }] },
    };
    expect(reporteVentasSchema.safeParse(conMedio).success).toBe(false);
    expect(
      reporteVentasSchema.safeParse({ ...respuesta, ventas: { ...ventas, total: 310.14 } }).success,
    ).toBe(false);
    const { ventasNetas: _quitado, ...sinNetas } = respuesta;
    expect(reporteVentasSchema.safeParse(sinNetas).success).toBe(false);
  });
});

describe('reporteTurnos (criterio 21)', () => {
  const turno = {
    id: ID_1,
    sucursal: { id: ID_1, nombre: 'Miraflores' },
    caja: { id: ID_2, nombre: 'Caja 1' },
    responsable: { id: ID_2, nombre: 'Rosa' },
    diaOperativo: '2026-12-03',
    estado: 'CERRADO',
    abiertoEn: AHORA,
    cerradoEn: AHORA,
    cerradoPor: { id: ID_2, nombre: 'Rosa' },
    ventas: { total: '310.14', cantidad: 5, porMedio: [], redondeos: '0.04', vueltos: '47.50' },
    notasCredito: { cantidad: 0, total: '0.00', devuelto: '0.00' },
    diferencias: [{ medio: 'EFECTIVO', diferencia: '-0.50' }],
  };

  it('acepta un turno cerrado con diferencias y uno abierto sin ellas', () => {
    expect(
      reporteTurnosSchema.safeParse({ ...encabezado, turnos: [turno], siguiente: 'abc' }).success,
    ).toBe(true);
    const abierto = {
      ...turno,
      estado: 'ABIERTO',
      cerradoEn: null,
      cerradoPor: null,
      diferencias: null,
    };
    expect(
      reporteTurnosSchema.safeParse({ ...encabezado, turnos: [abierto], siguiente: null }).success,
    ).toBe(true);
  });

  it('una página trae a lo más 50 turnos', () => {
    expect(
      reporteTurnosSchema.safeParse({
        ...encabezado,
        turnos: Array.from({ length: 51 }, () => turno),
        siguiente: null,
      }).success,
    ).toBe(false);
  });
});

describe('reporteProductos y reporteMozos (criterios 25 y 30)', () => {
  it('productos: filas por producto con familia, o por familia con familia null', () => {
    const base = {
      ...encabezado,
      sinDesglose: { comprobantes: 0, importe: '0.00' },
      icbper: '2.00',
      total: '138.40',
    };
    const fila = {
      id: ID_1,
      nombre: 'Lomo saltado',
      cantidad: 4,
      cantidadCortesia: 0,
      importe: '112.00',
    };
    expect(
      reporteProductosSchema.safeParse({
        ...base,
        agrupar: 'PRODUCTO',
        filas: [{ ...fila, familia: { id: ID_2, nombre: 'Fondos' } }],
      }).success,
    ).toBe(true);
    expect(
      reporteProductosSchema.safeParse({
        ...base,
        agrupar: 'FAMILIA',
        filas: [{ ...fila, familia: null }],
      }).success,
    ).toBe(true);
    expect(reporteProductosSchema.safeParse({ ...base, agrupar: 'MOZO', filas: [] }).success).toBe(
      false,
    );
  });

  it('mozos: la fila "Sin mozo" tiene mozo null', () => {
    const respuesta = {
      ...encabezado,
      filas: [
        { mozo: { id: ID_1, nombre: 'Ana' }, ordenes: 3, comprobantes: 3, total: '207.60' },
        { mozo: null, ordenes: 1, comprobantes: 1, total: '33.34' },
      ],
      total: '240.94',
    };
    expect(reporteMozosSchema.safeParse(respuesta).success).toBe(true);
    expect(
      reporteMozosSchema.safeParse({
        ...respuesta,
        filas: [{ mozo: { id: 'x', nombre: 'A' }, ordenes: 1, comprobantes: 1, total: '1.00' }],
      }).success,
    ).toBe(false);
  });
});

describe('reporteControl y eventoDeControl (criterio 33)', () => {
  const evento = {
    id: ID_1,
    tipo: 'ANULACION_ITEM',
    ocurridoEn: AHORA,
    sucursal: { id: ID_1, nombre: 'Miraflores' },
    solicitante: { tipo: 'PERSONA', id: ID_2, nombre: 'Ana' },
    autorizadoPor: { id: ID_1, nombre: 'Carlos' },
    conClave: true,
    motivo: 'Cliente se retiró',
    descripcion: 'Lomo saltado',
    cantidad: 1,
    monto: '28.00',
    destinoStock: 'MERMA',
    mesas: [],
    ordenId: ID_2,
    equipo: { id: ID_2, nombre: 'Tablet 1' },
  };

  it('acepta el ejemplo de Ana y Carlos', () => {
    expect(eventoDeControlSchema.safeParse(evento).success).toBe(true);
  });

  it('el solicitante puede ser SOPORTE o SISTEMA (sin id) y no hay otro tipo', () => {
    expect(
      eventoDeControlSchema.safeParse({ ...evento, solicitante: { tipo: 'SOPORTE' } }).success,
    ).toBe(true);
    expect(
      eventoDeControlSchema.safeParse({ ...evento, solicitante: { tipo: 'SISTEMA' } }).success,
    ).toBe(true);
    expect(
      eventoDeControlSchema.safeParse({ ...evento, solicitante: { tipo: 'ROBOT' } }).success,
    ).toBe(false);
    expect(
      eventoDeControlSchema.safeParse({
        ...evento,
        solicitante: { tipo: 'PERSONA', nombre: 'Ana' },
      }).success,
    ).toBe(false);
  });

  it('sin clave, una fila vieja sin monto y sin equipo', () => {
    const sinClave = {
      ...evento,
      autorizadoPor: null,
      conClave: false,
      monto: null,
      equipo: null,
      destinoStock: null,
    };
    expect(eventoDeControlSchema.safeParse(sinClave).success).toBe(true);
    expect(eventoDeControlSchema.safeParse({ ...evento, tipo: 'DEVOLUCION' }).success).toBe(false);
  });

  it('la respuesta lleva totales, usuarios, eventos y siguiente', () => {
    const respuesta = {
      ...encabezado,
      totales: [{ tipo: 'ANULACION_ITEM', cantidad: 1, monto: '28.00' }],
      usuarios: [{ id: ID_2, nombre: 'Ana' }],
      eventos: [evento],
      siguiente: null,
    };
    expect(reporteControlSchema.safeParse(respuesta).success).toBe(true);
    expect(reporteControlSchema.safeParse({ ...respuesta, siguiente: undefined }).success).toBe(
      false,
    );
  });
});
