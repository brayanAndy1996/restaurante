import type {
  ComprobantesDeSucursal,
  KardexRespuesta,
  ReporteComprobantes,
  ReporteMermas,
  ReporteStock,
  StockProducto,
} from '@restaurante/contratos';
import type { Modulo } from '@restaurante/dominio';
import { GENERADO, HOY, S1, S2 } from './ayudas-reportes';
import { uuid } from './ayudas-salon';

// Datos de ejemplo de 009 9b (stock, kardex, mermas y comprobantes del mes) para las pruebas de la pantalla de Reportes.

export const MODULOS_9B: Modulo[] = [
  'SALON',
  'COCINA',
  'CAJA',
  'INVENTARIO',
  'REPORTES',
  'FACTURACION',
];

export function productoDeStock(n: number, extra: Partial<StockProducto> = {}): StockProducto {
  return {
    productoId: uuid(500 + n),
    nombre: `Producto ${n}`,
    familia: { id: uuid(700), nombre: 'Insumos' },
    tipoControlStock: 'UNIDADES',
    activo: true,
    saldo: 10,
    costoPromedio: '2.5000',
    valorizado: '25.00',
    stockMinimo: 5,
    bajoMinimo: false,
    ultimoMovimientoEn: '2026-12-06T22:10:00.000Z',
    ...extra,
  };
}

export function stockDe(
  sucursalId: string,
  productos: StockProducto[],
  totalValorizado: string,
): ReporteStock['sucursales'][number] {
  return { sucursalId, diaOperativo: HOY, productos, totalValorizado };
}

export function reporteDeStock(
  sucursales: ReporteStock['sucursales'],
  totalValorizado: string,
  sucursalesSinModulo: ReporteStock['sucursalesSinModulo'] = [],
): ReporteStock {
  return { generadoEn: GENERADO, sucursales, sucursalesSinModulo, totalValorizado };
}

export function kardexDe(
  sucursalId: string,
  extra: Partial<KardexRespuesta> = {},
): KardexRespuesta {
  return {
    producto: { id: uuid(501), nombre: 'Producto 1', tipoControlStock: 'UNIDADES' },
    sucursalId,
    saldo: 24,
    costoPromedio: '18.5000',
    valorizado: '444.00',
    movimientos: [
      {
        numero: 7,
        pendiente: false,
        fecha: '2026-12-06T21:00:00.000Z',
        diaOperativo: '2026-12-06',
        tipo: 'INGRESO',
        origen: {
          tipo: 'INGRESO',
          id: uuid(806),
          detalle: {
            proveedor: { id: uuid(900), nombre: 'Pesquera Mar Azul', ruc: '20123456789' },
            documento: { tipo: 'FACTURA', numero: 'F001-231' },
          },
        },
        cantidad: 30,
        saldo: 24,
        costoUnitario: '18.5000',
        costoTotal: '555.00',
        costoPromedio: '18.5000',
        motivo: null,
        autor: { tipo: 'PERSONA', id: uuid(401), nombre: 'Marta Pérez' },
      },
      {
        numero: null,
        pendiente: true,
        fecha: '2026-12-07T10:00:00.000Z',
        diaOperativo: '2026-12-06',
        tipo: 'MERMA',
        origen: { tipo: 'CIERRE_DIA', id: null },
        cantidad: -4,
        saldo: 20,
        costoUnitario: null,
        costoTotal: null,
        costoPromedio: null,
        motivo: null,
        autor: { tipo: 'SISTEMA' },
      },
    ],
    siguiente: null,
    ...extra,
  };
}

export function reporteDeMermas(extra: Partial<ReporteMermas> = {}): ReporteMermas {
  return {
    generadoEn: GENERADO,
    desde: HOY,
    hasta: HOY,
    sucursales: [S1],
    sucursalesSinModulo: [],
    totales: [
      { origen: 'MERMA', movimientos: 2, cantidad: 5, costo: '37.00', sinCosto: 0 },
      { origen: 'CIERRE_DIA', movimientos: 1, cantidad: 4, costo: '0.00', sinCosto: 1 },
    ],
    mermas: [
      {
        sucursal: S1,
        fecha: '2026-12-06T21:40:00.000Z',
        diaOperativo: '2026-12-06',
        pendiente: true,
        producto: {
          id: uuid(502),
          nombre: 'Chicha morada',
          familia: { id: uuid(701), nombre: 'Bebidas' },
        },
        cantidad: 4,
        origen: 'CIERRE_DIA',
        motivo: null,
        costoTotal: null,
        autor: { tipo: 'SISTEMA' },
      },
      {
        sucursal: S1,
        fecha: '2026-12-06T20:40:00.000Z',
        diaOperativo: '2026-12-06',
        pendiente: false,
        producto: {
          id: uuid(501),
          nombre: 'Corvina',
          familia: { id: uuid(700), nombre: 'Insumos' },
        },
        cantidad: 2,
        origen: 'MERMA',
        motivo: 'Vencido',
        costoTotal: '37.00',
        autor: { tipo: 'PERSONA', id: uuid(401), nombre: 'Marta Pérez' },
      },
    ],
    siguiente: null,
    ...extra,
  };
}

const sinEstados = { POR_ENVIAR: 0, ENVIADO: 0, ACEPTADO: 0, RECHAZADO: 0, ANULADO: 0 };

export function comprobantesDeSucursal(
  sucursal: { id: string; nombre: string },
  extra: Partial<ComprobantesDeSucursal> = {},
): ComprobantesDeSucursal {
  return {
    sucursal,
    porEstado: { ...sinEstados, ACEPTADO: 305, RECHAZADO: 3, POR_ENVIAR: 4 },
    porTipo: [
      { tipo: 'BOLETA', cantidad: 280, total: '14210.30' },
      { tipo: 'NOTA_CREDITO_BOLETA', cantidad: 4, total: '210.00' },
    ],
    simulados: 0,
    alertas: 3,
    cuota: {
      plan: { id: uuid(60), nombre: 'Plan Local' },
      cuota: 500,
      emitidos: 312,
      excedente: 0,
    },
    ...extra,
  };
}

export function reporteDeComprobantes(
  sucursales: ComprobantesDeSucursal[],
  mes = '2026-12',
  sucursalesSinModulo: ReporteComprobantes['sucursalesSinModulo'] = [],
): ReporteComprobantes {
  const porEstado = { ...sinEstados };
  for (const s of sucursales)
    for (const e of Object.keys(porEstado) as (keyof typeof porEstado)[])
      porEstado[e] += s.porEstado[e];
  return {
    generadoEn: GENERADO,
    mes,
    sucursales,
    sucursalesSinModulo,
    totales: { porEstado, cantidad: Object.values(porEstado).reduce((a, b) => a + b, 0) },
  };
}

export { S1, S2 };
