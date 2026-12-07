import type {
  EventoDeControl,
  ReporteControl,
  ReporteMozos,
  ReporteProductos,
  ReporteTurnos,
  ReporteVentas,
  SesionRespuesta,
  TurnoDeReporte,
} from '@restaurante/contratos';
import type { Modulo } from '@restaurante/dominio';
import { ID, sesionDe } from './ayudas';
import { sesionDeRol, uuid } from './ayudas-salon';

// Datos de ejemplo de 009 (turno T1 de S1 del día D, con las cinco boletas del ejemplo de 006) para las pruebas de la
// pantalla de Reportes. Las cifras son las de `spec.md`.

export const MODULOS_CON_REPORTES: Modulo[] = ['SALON', 'COCINA', 'CAJA', 'REPORTES'];
export const HOY = '2026-12-07';
export const GENERADO = '2026-12-07T15:40:00.000Z';

export const S1 = { id: ID.sucursalA, nombre: 'Miraflores' };
export const S2 = { id: ID.sucursalB, nombre: 'Surco' };

export const supervisor = (modulos: Modulo[] = MODULOS_CON_REPORTES): SesionRespuesta =>
  sesionDeRol('SUPERVISOR', { modulos });

/** Administrador de dos sucursales (S1 activa). */
export const administrador = (modulos: Modulo[] = MODULOS_CON_REPORTES): SesionRespuesta =>
  sesionDe({
    ...sesionDeRol('ADMINISTRADOR', { modulos }),
    sucursales: [
      { ...S1, rol: 'ADMINISTRADOR' },
      { ...S2, rol: 'ADMINISTRADOR' },
    ],
  });

/** Respuesta de `GET /sucursales/:id` con la hora de corte dada. */
export const sucursalConCorte = (horaCorte = '05:00') => ({
  id: S1.id,
  empresaId: ID.empresa,
  emisorId: '99999999-9999-4999-8999-999999999999',
  nombre: S1.nombre,
  codigoEstablecimiento: '0001',
  direccion: 'Av. Larco 100',
  horario: [],
  whatsapp: null,
  horaCorte,
  creadoEn: '2026-10-01T00:00:00.000Z',
  actualizadoEn: '2026-10-01T00:00:00.000Z',
});

export const MEDIOS = ['EFECTIVO', 'TARJETA_CREDITO', 'TARJETA_DEBITO', 'YAPE', 'PLIN'] as const;

/** El resumen de S1 el día D: igual al X de T1 (criterio 13). */
export function resumenDeT1(extra: Partial<ReporteVentas> = {}): ReporteVentas {
  return {
    generadoEn: GENERADO,
    desde: HOY,
    hasta: HOY,
    sucursales: [S1],
    sucursalesSinModulo: [],
    ventas: {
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
    },
    simulados: { cantidad: 0, total: '0.00' },
    notasCredito: { cantidad: 0, total: '0.00', devuelto: '0.00' },
    ventasNetas: '310.14',
    porDia: [{ dia: HOY, cantidad: 5, total: '310.14' }],
    porSucursal: [
      { sucursalId: S1.id, nombre: S1.nombre, cantidad: 5, total: '310.14', notasCredito: '0.00' },
    ],
    porTipoOrden: [
      { tipo: 'MESA', cantidad: 4, total: '276.80' },
      { tipo: 'MOSTRADOR', cantidad: 1, total: '33.34' },
      { tipo: 'PARA_LLEVAR', cantidad: 0, total: '0.00' },
      { tipo: 'DELIVERY', cantidad: 0, total: '0.00' },
    ],
    porCanal: [
      { canal: 'SALON', cantidad: 5, total: '310.14' },
      { canal: 'WEB', cantidad: 0, total: '0.00' },
      { canal: 'TELEFONO', cantidad: 0, total: '0.00' },
    ],
    ...extra,
  };
}

/** El consolidado del día D: S1 con T1 y S2 con T2, una nota de crédito y dos comprobantes simulados. */
export function consolidadoDelDia(): ReporteVentas {
  return resumenDeT1({
    sucursales: [S1, S2],
    ventas: {
      ...resumenDeT1().ventas,
      total: '379.34',
      cantidad: 6,
      porTipo: [{ tipo: 'BOLETA', cantidad: 6, total: '379.34' }],
      porMedio: [
        { medio: 'EFECTIVO', cantidad: 3, monto: '171.70' },
        { medio: 'TARJETA_CREDITO', cantidad: 1, monto: '69.20' },
        { medio: 'TARJETA_DEBITO', cantidad: 1, monto: '40.00' },
        { medio: 'YAPE', cantidad: 1, monto: '29.20' },
        { medio: 'PLIN', cantidad: 1, monto: '69.20' },
      ],
      vueltos: '48.30',
    },
    simulados: { cantidad: 2, total: '138.40' },
    notasCredito: { cantidad: 1, total: '28.00', devuelto: '28.00' },
    ventasNetas: '351.34',
    porDia: [{ dia: HOY, cantidad: 6, total: '379.34' }],
    porSucursal: [
      { sucursalId: S1.id, nombre: S1.nombre, cantidad: 5, total: '310.14', notasCredito: '28.00' },
      { sucursalId: S2.id, nombre: S2.nombre, cantidad: 1, total: '69.20', notasCredito: '0.00' },
    ],
  });
}

export function resumenVacio(): ReporteVentas {
  return resumenDeT1({
    ventas: {
      total: '0.00',
      cantidad: 0,
      porTipo: [],
      porMedio: MEDIOS.map((medio) => ({ medio, cantidad: 0, monto: '0.00' })),
      descuentos: '0.00',
      cortesias: '0.00',
      igv: '0.00',
      icbper: '0.00',
      redondeos: '0.00',
      vueltos: '0.00',
    },
    ventasNetas: '0.00',
    porDia: [{ dia: HOY, cantidad: 0, total: '0.00' }],
    porSucursal: [
      { sucursalId: S1.id, nombre: S1.nombre, cantidad: 0, total: '0.00', notasCredito: '0.00' },
    ],
    porTipoOrden: [
      { tipo: 'MESA', cantidad: 0, total: '0.00' },
      { tipo: 'MOSTRADOR', cantidad: 0, total: '0.00' },
      { tipo: 'PARA_LLEVAR', cantidad: 0, total: '0.00' },
      { tipo: 'DELIVERY', cantidad: 0, total: '0.00' },
    ],
    porCanal: [
      { canal: 'SALON', cantidad: 0, total: '0.00' },
      { canal: 'WEB', cantidad: 0, total: '0.00' },
      { canal: 'TELEFONO', cantidad: 0, total: '0.00' },
    ],
  });
}

// --- Turnos -----------------------------------------------------------------------------------------------------------

export function turnoDeReporte(n: number, extra: Partial<TurnoDeReporte> = {}): TurnoDeReporte {
  return {
    id: uuid(300 + n),
    sucursal: S1,
    caja: { id: uuid(100 + n), nombre: `Caja ${n}` },
    responsable: { id: uuid(400 + n), nombre: 'Marta Pérez' },
    diaOperativo: HOY,
    estado: 'CERRADO',
    abiertoEn: '2026-12-07T13:00:00.000Z',
    cerradoEn: '2026-12-07T21:00:00.000Z',
    cerradoPor: { id: uuid(400 + n), nombre: 'Marta Pérez' },
    ventas: {
      total: '310.14',
      cantidad: 5,
      porMedio: resumenDeT1().ventas.porMedio,
      redondeos: '0.04',
      vueltos: '47.50',
    },
    notasCredito: { cantidad: 0, total: '0.00', devuelto: '0.00' },
    diferencias: [
      { medio: 'EFECTIVO', diferencia: '0.00' },
      { medio: 'YAPE', diferencia: '0.00' },
    ],
    ...extra,
  };
}

export function reporteDeTurnos(
  turnos: TurnoDeReporte[],
  extra: Partial<ReporteTurnos> = {},
): ReporteTurnos {
  return {
    generadoEn: GENERADO,
    desde: HOY,
    hasta: HOY,
    sucursales: [S1],
    sucursalesSinModulo: [],
    turnos,
    siguiente: null,
    ...extra,
  };
}

// --- Productos y mozos -----------------------------------------------------------------------------------------------

export function reporteDeProductos(extra: Partial<ReporteProductos> = {}): ReporteProductos {
  return {
    generadoEn: GENERADO,
    desde: HOY,
    hasta: HOY,
    sucursales: [S1],
    sucursalesSinModulo: [],
    agrupar: 'PRODUCTO',
    filas: [
      {
        id: uuid(601),
        nombre: 'Lomo saltado',
        familia: { id: uuid(701), nombre: 'Fondos' },
        cantidad: 4,
        cantidadCortesia: 1,
        importe: '112.00',
      },
      {
        id: uuid(602),
        nombre: 'Gaseosa 1 L',
        familia: { id: uuid(702), nombre: 'Bebidas' },
        cantidad: 2,
        cantidadCortesia: 0,
        importe: '18.00',
      },
    ],
    sinDesglose: { comprobantes: 1, importe: '8.00' },
    icbper: '2.00',
    total: '140.00',
    ...extra,
  };
}

export function reporteDeMozos(extra: Partial<ReporteMozos> = {}): ReporteMozos {
  return {
    generadoEn: GENERADO,
    desde: HOY,
    hasta: HOY,
    sucursales: [S1],
    sucursalesSinModulo: [],
    filas: [
      { mozo: { id: uuid(801), nombre: 'Ana' }, ordenes: 3, comprobantes: 3, total: '207.60' },
      { mozo: { id: uuid(802), nombre: 'Luis' }, ordenes: 1, comprobantes: 1, total: '69.20' },
      { mozo: null, ordenes: 1, comprobantes: 1, total: '33.34' },
    ],
    total: '310.14',
    ...extra,
  };
}

// --- Control ---------------------------------------------------------------------------------------------------------

export const ANA = { id: uuid(801), nombre: 'Ana' };
export const CARLOS = { id: uuid(803), nombre: 'Carlos' };

export function eventoDeControl(n: number, extra: Partial<EventoDeControl> = {}): EventoDeControl {
  return {
    id: uuid(900 + n),
    tipo: 'ANULACION_ITEM',
    ocurridoEn: '2026-12-07T15:10:00.000Z',
    sucursal: S1,
    solicitante: { tipo: 'PERSONA', id: ANA.id, nombre: ANA.nombre },
    autorizadoPor: CARLOS,
    conClave: true,
    motivo: 'Cliente se retiró',
    descripcion: 'Lomo saltado',
    cantidad: 1,
    monto: '28.00',
    destinoStock: 'MERMA',
    mesas: [],
    ordenId: uuid(950),
    equipo: { id: uuid(960), nombre: 'Chrome · Android' },
    ...extra,
  };
}

export function reporteDeControl(
  eventos: EventoDeControl[],
  extra: Partial<ReporteControl> = {},
): ReporteControl {
  return {
    generadoEn: GENERADO,
    desde: HOY,
    hasta: HOY,
    sucursales: [S1],
    sucursalesSinModulo: [],
    totales: [
      { tipo: 'ANULACION_ITEM', cantidad: 2, monto: '56.00' },
      { tipo: 'ANULACION_ORDEN', cantidad: 0, monto: '0.00' },
      { tipo: 'DESCUENTO', cantidad: 1, monto: '10.00' },
      { tipo: 'DESCUENTO_QUITADO', cantidad: 0, monto: '0.00' },
      { tipo: 'CORTESIA', cantidad: 0, monto: '0.00' },
      { tipo: 'CORTESIA_QUITADA', cantidad: 0, monto: '0.00' },
      { tipo: 'NOTA_CREDITO', cantidad: 0, monto: '0.00' },
    ],
    usuarios: [ANA, CARLOS],
    eventos,
    siguiente: null,
    ...extra,
  };
}
