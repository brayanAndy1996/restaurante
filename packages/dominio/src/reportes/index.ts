// Entrada `@restaurante/dominio/reportes` (historia 009): la PWA la carga bajo demanda desde la pantalla de Reportes.
export {
  MAXIMO_DIAS_REPORTE,
  PERIODOS_RAPIDOS,
  diasDelRango,
  periodosRapidos,
  sumarDias,
  validarRango,
} from './rango';
export type {
  ErrorDeRango,
  PeriodoRapido,
  PeriodoRapidoCalculado,
  ResultadoDeRango,
} from './rango';
export { intervaloDeDiasOperativos } from './instantes';
export {
  ACCIONES_DE_CONTROL,
  CAMPO_DE_MONTO_POR_ACCION,
  TIPOS_EVENTO_CONTROL,
  TIPO_NOTA_CAMBIO_A_FACTURA,
  accionDeTipo,
  accionesDeTipos,
  cantidadDeDetalle,
  descripcionDeDetalle,
  esAccionDeControl,
  esCambioAFactura,
  montoDeDetalle,
  tipoDeAccion,
} from './control';
export type { AccionDeControl, TipoEventoControl } from './control';
export { combinarVentas, sumarMontosPorClave } from './cuadre';
export type {
  MontoPorClave,
  ResumenDeVentas,
  TotalPorCanal,
  TotalPorDia,
  TotalPorTipoOrden,
  VentasDelResumen,
  VentasPorMedio,
  VentasPorTipo,
} from './cuadre';
export {
  CAMPOS_DE_MONTO_DE_EXPORTACION,
  ResumenDeExportacion,
  esNotaDeCredito,
  montoDeExportacion,
} from './exportacion';
export type {
  CampoDeMontoDeExportacion,
  FilaDeResumenDeExportacion,
  MontosDeExportacion,
} from './exportacion';
