import {
  ORIGENES_MERMA,
  kardexRespuestaSchema,
  reporteComprobantesSchema,
  reporteControlSchema,
  reporteMermasSchema,
  reporteMozosSchema,
  reporteProductosSchema,
  reporteStockSchema,
  reporteTurnosSchema,
  reporteVentasSchema,
  sucursalRespuestaSchema,
  type ComprobantesDeSucursal,
  type EventoDeControl,
  type KardexRespuesta,
  type OrigenMerma,
  type PanelItem,
  type ReporteComprobantes,
  type ReporteControl,
  type ReporteMermas,
  type ReporteMozos,
  type ReporteProductos,
  type ReporteStock,
  type ReporteTurnos,
  type ReporteVentas,
  type TurnoDeReporte,
} from '@restaurante/contratos';
import {
  periodosRapidos,
  validarRango,
  type TipoEventoControl,
} from '@restaurante/dominio/reportes';
import type { MedioPago } from '@restaurante/dominio';
import Decimal from 'decimal.js';
import { api } from '../../lib/api';
import { diaDeLima, nombreDelMes } from '../../lib/formato';
import { comoDecimal } from '../../lib/monto';
import { FILTROS_VACIOS, direccionDeFiltros } from '../facturacion/facturacion';
import { RUTA_PANEL_EN_AJUSTES, RUTA_PANEL_EN_CAJA } from '../facturacion/rutas';
import { MOVIMIENTOS_POR_PAGINA } from '../inventario/inventario';

/**
 * Reportes de ventas y de control (historia 009, criterios 46 a 51): las consultas, lo que viaja en la dirección y lo
 * que se dice en palabras de cada cosa. Todo monto llega de la API como texto con 2 decimales y así se muestra: aquí no
 * se recalcula ninguno (solo el porcentaje y el largo de las barras, que no son dinero, y se sacan con `decimal.js`).
 */

/** Las vistas de cada grupo: Ventas (cuatro), Control, Inventario (stock, mermas y, al tocar un producto, su kardex) y Comprobantes. */
export const SECCIONES_DE_VENTAS = ['resumen', 'turnos', 'productos', 'mozos'] as const;
export const SECCIONES_DE_INVENTARIO = ['stock', 'mermas', 'kardex'] as const;
export const SECCIONES_DE_REPORTE = [
  ...SECCIONES_DE_VENTAS,
  'control',
  ...SECCIONES_DE_INVENTARIO,
  'comprobantes',
] as const;
export type SeccionDeReporte = (typeof SECCIONES_DE_REPORTE)[number];

export type SeccionDeVentas = (typeof SECCIONES_DE_VENTAS)[number];
export type SeccionDeInventario = (typeof SECCIONES_DE_INVENTARIO)[number];
/** Las dos listas de Inventario que se eligen arriba; el kardex se abre desde una fila. */
export type VistaDeInventario = Exclude<SeccionDeInventario, 'kardex'>;

export type GrupoDeReporte = 'ventas' | 'control' | 'inventario' | 'comprobantes';

export const esSeccionDeVentas = (seccion: SeccionDeReporte): seccion is SeccionDeVentas =>
  (SECCIONES_DE_VENTAS as readonly string[]).includes(seccion);

export const esSeccionDeInventario = (seccion: SeccionDeReporte): seccion is SeccionDeInventario =>
  (SECCIONES_DE_INVENTARIO as readonly string[]).includes(seccion);

/** A qué grupo de arriba (Ventas, Control, Inventario o Comprobantes) pertenece una sección. */
export function grupoDe(seccion: SeccionDeReporte): GrupoDeReporte {
  if (esSeccionDeVentas(seccion)) return 'ventas';
  if (esSeccionDeInventario(seccion)) return 'inventario';
  return seccion === 'comprobantes' ? 'comprobantes' : 'control';
}

/** La sección que pide la dirección (`?ver=`); una desconocida cae en "Resumen". */
export function seccionPedida(valor: string | null): SeccionDeReporte {
  return SECCIONES_DE_REPORTE.find((s) => s === valor) ?? 'resumen';
}

export type AgruparProductos = 'PRODUCTO' | 'FAMILIA';

// --- Claves ---------------------------------------------------------------------------------------------------------

/** Todo lo de reportes cuelga de `['reportes']`. Nada se guarda en el equipo: viven en memoria mientras la pantalla está abierta. */
export const CLAVES_REPORTES = {
  todos: ['reportes'] as const,
  resumen: (alcance: string, f: FiltrosDeReporte) =>
    ['reportes', alcance, 'resumen', f.desde, f.hasta, f.sucursalId ?? 'todas'] as const,
  turnos: (alcance: string, f: FiltrosDeReporte) =>
    ['reportes', alcance, 'turnos', f.desde, f.hasta, f.sucursalId ?? 'todas'] as const,
  productos: (alcance: string, f: FiltrosDeReporte, agrupar: AgruparProductos) =>
    ['reportes', alcance, 'productos', f.desde, f.hasta, f.sucursalId ?? 'todas', agrupar] as const,
  mozos: (alcance: string, f: FiltrosDeReporte) =>
    ['reportes', alcance, 'mozos', f.desde, f.hasta, f.sucursalId ?? 'todas'] as const,
  stock: (alcance: string, sucursalId: string | null, control: ControlDeStockReporte) =>
    ['reportes', alcance, 'stock', sucursalId ?? 'todas', control] as const,
  kardex: (alcance: string, sucursalId: string | null, productoId: string) =>
    ['reportes', alcance, 'kardex', sucursalId ?? 'activa', productoId] as const,
  mermas: (alcance: string, f: FiltrosDeReporte, origen: OrigenMerma | null) =>
    [
      'reportes',
      alcance,
      'mermas',
      f.desde,
      f.hasta,
      f.sucursalId ?? 'todas',
      origen ?? 'todos',
    ] as const,
  comprobantes: (alcance: string, mes: string, sucursalId: string | null) =>
    ['reportes', alcance, 'comprobantes', mes, sucursalId ?? 'todas'] as const,
  control: (alcance: string, f: FiltrosDeReporte, c: FiltrosDeControl) =>
    [
      'reportes',
      alcance,
      'control',
      f.desde,
      f.hasta,
      f.sucursalId ?? 'todas',
      c.usuarioId ?? 'todos',
      [...c.tipos].sort().join(','),
    ] as const,
};

// --- Filtros (viven en la dirección: `?desde&hasta&sucursal`) ---------------------------------------------------------

export interface FiltrosDeReporte {
  /** Día operativo `AAAA-MM-DD`. */
  desde: string;
  hasta: string;
  /** Solo el Administrador elige: `null` es el consolidado de todas sus sucursales (el Supervisor nunca manda `sucursalId`). */
  sucursalId: string | null;
}

export interface FiltrosDeControl {
  usuarioId: string | null;
  /** Vacío: todos los tipos. */
  tipos: readonly TipoEventoControl[];
}

const ES_DIA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Los filtros de la dirección. Sin fechas (o con una sola), el rango es el día operativo actual; una fecha que no tiene
 * forma de día se descarta. Una sucursal que no es de las que puede elegir esta persona (o cualquiera, si es Supervisor)
 * se descarta: el reporte es el consolidado (Administrador) o el de la sucursal activa (Supervisor).
 */
export function filtrosDeLaDireccion(
  parametros: URLSearchParams,
  hoy: string,
  sucursalesElegibles: readonly string[],
): FiltrosDeReporte {
  const esDia = (v: string | null): v is string => v !== null && ES_DIA.test(v);
  const desde = parametros.get('desde');
  const hasta = parametros.get('hasta');
  const sucursal = parametros.get('sucursal');
  return {
    desde: esDia(desde) ? desde : esDia(hasta) ? hasta : hoy,
    hasta: esDia(hasta) ? hasta : esDia(desde) ? desde : hoy,
    sucursalId: sucursal !== null && sucursalesElegibles.includes(sucursal) ? sucursal : null,
  };
}

export type PeriodoElegido =
  'HOY' | 'AYER' | 'ESTA_SEMANA' | 'ESTE_MES' | 'MES_ANTERIOR' | 'PERSONALIZADO';

/** El periodo rápido al que corresponde el rango, o `PERSONALIZADO` si no es ninguno. */
export function periodoDe(
  filtros: Pick<FiltrosDeReporte, 'desde' | 'hasta'>,
  hoy: string,
): PeriodoElegido {
  const coincide = periodosRapidos(hoy).find(
    (p) => p.desde === filtros.desde && p.hasta === filtros.hasta,
  );
  return coincide?.clave ?? 'PERSONALIZADO';
}

/**
 * Ayuda bajo «Notas de crédito» y «Ventas netas» del Resumen (009, criterio 85): la nota de un cambio de boleta a
 * factura no devuelve dinero, así que ni se cuenta como nota de crédito ni baja las ventas netas.
 */
export const AYUDA_DE_NOTAS_DE_CREDITO =
  'No incluye los cambios de boleta a factura: no devuelven dinero';

export const OPCIONES_DE_PERIODO: readonly { valor: PeriodoElegido; etiqueta: string }[] = [
  { valor: 'HOY', etiqueta: 'Hoy' },
  { valor: 'AYER', etiqueta: 'Ayer' },
  { valor: 'ESTA_SEMANA', etiqueta: 'Esta semana' },
  { valor: 'ESTE_MES', etiqueta: 'Este mes' },
  { valor: 'MES_ANTERIOR', etiqueta: 'Mes anterior' },
  { valor: 'PERSONALIZADO', etiqueta: 'Personalizado' },
];

/** El rango de un periodo rápido a partir de `hoy`. */
export function rangoDePeriodo(
  periodo: Exclude<PeriodoElegido, 'PERSONALIZADO'>,
  hoy: string,
): { desde: string; hasta: string } {
  const p = periodosRapidos(hoy).find((x) => x.clave === periodo);
  return p ? { desde: p.desde, hasta: p.hasta } : { desde: hoy, hasta: hoy };
}

/** Errores del rango por campo, con las palabras de `packages/dominio` (el rango no pasa de 93 días). */
export function erroresDeRango(desde: string, hasta: string): { desde?: string; hasta?: string } {
  const resultado = validarRango(desde, hasta);
  if (resultado.valido) return {};
  const errores: { desde?: string; hasta?: string } = {};
  for (const e of resultado.errores) errores[e.campo] ??= e.mensaje;
  return errores;
}

/** Copia de la dirección con los cambios aplicados (`null` quita el parámetro; un arreglo lo repite). */
export function conCambios(
  parametros: URLSearchParams,
  cambios: Record<string, string | readonly string[] | null>,
): URLSearchParams {
  const nuevos = new URLSearchParams(parametros);
  for (const [clave, valor] of Object.entries(cambios)) {
    nuevos.delete(clave);
    if (valor === null) continue;
    if (typeof valor === 'string') nuevos.set(clave, valor);
    else for (const v of valor) nuevos.append(clave, v);
  }
  return nuevos;
}

// --- Consultas ------------------------------------------------------------------------------------------------------

/**
 * `GET /sucursales/:id`: la hora de corte de la sucursal activa, de la que sale "hoy" (el día operativo). Es un dato de
 * apoyo: sin reintentos, para no demorar el reporte si no llega (entonces "hoy" es el día de Lima).
 */
export const consultarCorteDeSucursal = (sucursalId: string, senal?: AbortSignal) =>
  api.get(`/sucursales/${sucursalId}`, {
    esquema: sucursalRespuestaSchema,
    reintentos: 0,
    ...(senal ? { senal } : {}),
  });

function consultaDe(f: FiltrosDeReporte, extra: Record<string, string | null | undefined> = {}) {
  const parametros = new URLSearchParams({ desde: f.desde, hasta: f.hasta });
  if (f.sucursalId) parametros.set('sucursalId', f.sucursalId);
  for (const [clave, valor] of Object.entries(extra)) if (valor) parametros.set(clave, valor);
  return parametros;
}

/** `GET /reportes/ventas/resumen` (criterio 11). */
export const consultarResumen = (
  f: FiltrosDeReporte,
  senal?: AbortSignal,
): Promise<ReporteVentas> =>
  api.get(`/reportes/ventas/resumen?${consultaDe(f)}`, {
    esquema: reporteVentasSchema,
    ...(senal ? { senal } : {}),
  });

/** `GET /reportes/ventas/turnos` (criterio 21): `cursor` pide la página que sigue. */
export const consultarTurnos = (
  f: FiltrosDeReporte,
  cursor: string | null,
  senal?: AbortSignal,
): Promise<ReporteTurnos> =>
  api.get(`/reportes/ventas/turnos?${consultaDe(f, { cursor })}`, {
    esquema: reporteTurnosSchema,
    ...(senal ? { senal } : {}),
  });

/** `GET /reportes/ventas/productos` (criterio 25). */
export const consultarProductos = (
  f: FiltrosDeReporte,
  agrupar: AgruparProductos,
  senal?: AbortSignal,
): Promise<ReporteProductos> =>
  api.get(`/reportes/ventas/productos?${consultaDe(f, { agrupar })}`, {
    esquema: reporteProductosSchema,
    ...(senal ? { senal } : {}),
  });

/** `GET /reportes/ventas/mozos` (criterio 30). */
export const consultarMozos = (f: FiltrosDeReporte, senal?: AbortSignal): Promise<ReporteMozos> =>
  api.get(`/reportes/ventas/mozos?${consultaDe(f)}`, {
    esquema: reporteMozosSchema,
    ...(senal ? { senal } : {}),
  });

/** `GET /reportes/control` (criterio 33): `tipo` se repite una vez por cada tipo elegido. */
export const consultarControl = (
  f: FiltrosDeReporte,
  c: FiltrosDeControl,
  cursor: string | null,
  senal?: AbortSignal,
): Promise<ReporteControl> => {
  const parametros = consultaDe(f, { usuarioId: c.usuarioId, cursor });
  for (const tipo of c.tipos) parametros.append('tipo', tipo);
  return api.get(`/reportes/control?${parametros}`, {
    esquema: reporteControlSchema,
    ...(senal ? { senal } : {}),
  });
};

// --- Palabras --------------------------------------------------------------------------------------------------------

export const NOMBRE_DE_TIPO_ORDEN = {
  MESA: 'Mesa',
  MOSTRADOR: 'Mostrador',
  PARA_LLEVAR: 'Para llevar',
  DELIVERY: 'Delivery',
} as const;

export const NOMBRE_DE_CANAL = {
  SALON: 'Salón',
  WEB: 'Carta web',
  TELEFONO: 'Teléfono',
} as const;

/** Los tipos de comprobante de un resumen de ventas (las notas de crédito van aparte). */
export const NOMBRE_DE_TIPO_COMPROBANTE: Record<string, string> = {
  BOLETA: 'Boletas',
  FACTURA: 'Facturas',
};

export const NOMBRE_DE_TIPO_EVENTO: Record<TipoEventoControl, string> = {
  ANULACION_ITEM: 'Ítems anulados',
  ANULACION_ORDEN: 'Órdenes anuladas',
  DESCUENTO: 'Descuentos',
  DESCUENTO_QUITADO: 'Descuentos quitados',
  CORTESIA: 'Cortesías',
  CORTESIA_QUITADA: 'Cortesías quitadas',
  NOTA_CREDITO: 'Notas de crédito',
};

/** En singular, para la etiqueta de cada evento de la lista. */
export const ETIQUETA_DE_TIPO_EVENTO: Record<TipoEventoControl, string> = {
  ANULACION_ITEM: 'Ítem anulado',
  ANULACION_ORDEN: 'Orden anulada',
  DESCUENTO: 'Descuento',
  DESCUENTO_QUITADO: 'Descuento quitado',
  CORTESIA: 'Cortesía',
  CORTESIA_QUITADA: 'Cortesía quitada',
  NOTA_CREDITO: 'Nota de crédito',
};

export const textoDeDestinoDeStock = (destino: 'VUELVE' | 'MERMA' | null): string | null =>
  destino === 'VUELVE' ? 'El stock vuelve' : destino === 'MERMA' ? 'Se registra como merma' : null;

/** "3 comprobantes", "1 comprobante". */
export const plural = (cantidad: number, uno: string, varios: string): string =>
  cantidad === 1 ? `1 ${uno}` : `${cantidad} ${varios}`;

/**
 * Lo vendido de un producto en palabras (criterio 49): "4 vendidos", "4 vendidos · 1 cortesía" o, si solo salió de
 * cortesía, "2 cortesías". La cortesía no cuenta como vendida, así que nunca se mezcla con la cantidad.
 */
export const textoDeCantidad = (cantidad: number, cortesia: number): string => {
  const vendidos = plural(cantidad, 'vendido', 'vendidos');
  if (cortesia <= 0) return vendidos;
  const cortesias = plural(cortesia, 'cortesía', 'cortesías');
  return cantidad > 0 ? `${vendidos} · ${cortesias}` : cortesias;
};

/** "mié 03/12" a partir de "2026-12-03" (sin pasar por la zona horaria de la persona). */
export function etiquetaDeDia(dia: string): string {
  const [anio, mes, diaDelMes] = dia.split('-').map(Number);
  if (!anio || !mes || !diaDelMes) return dia;
  const fecha = new Date(Date.UTC(anio, mes - 1, diaDelMes, 12));
  const semana = new Intl.DateTimeFormat('es-PE', { weekday: 'short', timeZone: 'UTC' })
    .format(fecha)
    .replace('.', '');
  return `${semana} ${String(diaDelMes).padStart(2, '0')}/${String(mes).padStart(2, '0')}`;
}

/** Quién pidió la acción, dicho con palabras. */
export function textoDeSolicitante(evento: Pick<EventoDeControl, 'solicitante'>): string {
  const { solicitante } = evento;
  if (solicitante.tipo === 'PERSONA') return solicitante.nombre;
  return solicitante.tipo === 'SOPORTE' ? 'Soporte de la plataforma' : 'El sistema';
}

/** Quién autorizó: la persona que dio su clave, o "Con su rol" si quien pidió lo hizo con el permiso de su rol. */
export function textoDeAutorizador(evento: Pick<EventoDeControl, 'autorizadoPor'>): string {
  return evento.autorizadoPor ? evento.autorizadoPor.nombre : 'Con su rol';
}

/** "1 × Lomo saltado" o solo la descripción si no hay cantidad. */
export function textoDeQueEs(evento: Pick<EventoDeControl, 'descripcion' | 'cantidad'>): string {
  const descripcion = evento.descripcion ?? '';
  if (evento.cantidad !== null && descripcion !== '') return `${evento.cantidad} × ${descripcion}`;
  return descripcion;
}

/** El turno cerrado tiene alguna diferencia de arqueo distinta de cero. */
export function turnoConDiferencias(turno: Pick<TurnoDeReporte, 'diferencias'>): boolean {
  return (turno.diferencias ?? []).some((d) => !(comoDecimal(d.diferencia)?.isZero() ?? true));
}

/** Los medios de un turno con algún pago, para contarlos en una línea. */
export const mediosConPagos = <T extends { medio: MedioPago; monto: string }>(
  porMedio: readonly T[],
) => porMedio.filter((m) => !(comoDecimal(m.monto)?.isZero() ?? true));

// --- Porcentajes y barras (no son dinero: se muestran, no se cobran) --------------------------------------------------

/** La suma de unos montos en texto (solo para sacar porcentajes: el monto que se muestra es siempre el de la API). */
export function sumaDeMontos(montos: readonly string[]): string {
  let suma = new Decimal(0);
  for (const m of montos) suma = suma.plus(comoDecimal(m) ?? 0);
  return suma.toFixed(2);
}

/** Qué parte del total es `parte`, de 0 a 100 redondeado; `null` si el total es cero o no es un número. */
export function porcentajeDe(parte: string, total: string): number | null {
  const p = comoDecimal(parte);
  const t = comoDecimal(total);
  if (p === null || t === null || t.isZero()) return null;
  return p.div(t).times(100).toDecimalPlaces(0).toNumber();
}

/** "42 %", "menos de 1 %" (cuando hay algo pero redondea a cero) o "0 %". */
export function textoDePorcentaje(parte: string, total: string): string {
  const n = porcentajeDe(parte, total);
  if (n === null) return '0\u00a0%';
  if (n === 0 && !(comoDecimal(parte)?.isZero() ?? true)) return 'menos de 1\u00a0%';
  return `${n}\u00a0%`;
}

/** El largo de cada barra (0 a 100) respecto de la mayor del grupo. */
export function largosDeBarras(montos: readonly string[]): number[] {
  const decimales = montos.map((m) => comoDecimal(m));
  let mayor = comoDecimal('0');
  for (const d of decimales) if (d !== null && mayor !== null && d.greaterThan(mayor)) mayor = d;
  if (mayor === null || mayor.isZero()) return montos.map(() => 0);
  const techo = mayor;
  return decimales.map((d) =>
    d === null || d.isNegative() ? 0 : d.div(techo).times(100).toDecimalPlaces(1).toNumber(),
  );
}

// =====================================================================================================================
// Entrega 9b: inventario (stock, kardex y mermas) y comprobantes del mes (criterios 74 y 75)
// =====================================================================================================================

// --- Inventario -------------------------------------------------------------------------------------------------------

export type ControlDeStockReporte = 'todos' | 'UNIDADES' | 'PORCIONES';

/** El control de stock que pide la dirección (`?control=`); lo desconocido es "Todos". */
export function controlPedido(valor: string | null): ControlDeStockReporte {
  return valor === 'UNIDADES' || valor === 'PORCIONES' ? valor : 'todos';
}

/** El origen de merma que pide la dirección (`?origen=`); `null` son todos. */
export function origenPedido(valor: string | null): OrigenMerma | null {
  return ORIGENES_MERMA.find((o) => o === valor) ?? null;
}

/** `GET /reportes/inventario/stock` (criterio 54): `sucursalId` solo lo manda el Administrador; `null` es todas sus sucursales. */
export const consultarStockReporte = (
  sucursalId: string | null,
  control: ControlDeStockReporte,
  senal?: AbortSignal,
): Promise<ReporteStock> => {
  const parametros = new URLSearchParams();
  if (sucursalId) parametros.set('sucursalId', sucursalId);
  if (control !== 'todos') parametros.set('control', control);
  const consulta = parametros.toString();
  return api.get(`/reportes/inventario/stock${consulta ? `?${consulta}` : ''}`, {
    esquema: reporteStockSchema,
    ...(senal ? { senal } : {}),
  });
};

/**
 * `GET /reportes/inventario/kardex/:productoId` (criterio 56): lo mismo que el kardex de Inventario, de la sucursal que
 * pide el Administrador (la activa si no pide ninguna; el Supervisor nunca manda `sucursalId`). `antesDe` pide la página
 * que sigue.
 */
export const consultarKardexReporte = (
  productoId: string,
  sucursalId: string | null,
  antesDe: number | null,
  senal?: AbortSignal,
): Promise<KardexRespuesta> => {
  const parametros = new URLSearchParams({ limite: String(MOVIMIENTOS_POR_PAGINA) });
  if (sucursalId) parametros.set('sucursalId', sucursalId);
  if (antesDe) parametros.set('antesDe', String(antesDe));
  return api.get(`/reportes/inventario/kardex/${productoId}?${parametros}`, {
    esquema: kardexRespuestaSchema,
    ...(senal ? { senal } : {}),
  });
};

/** `GET /reportes/inventario/mermas` (criterio 57): 50 por página; `cursor` pide la que sigue. */
export const consultarMermas = (
  f: FiltrosDeReporte,
  origen: OrigenMerma | null,
  cursor: string | null,
  senal?: AbortSignal,
): Promise<ReporteMermas> =>
  api.get(`/reportes/inventario/mermas?${consultaDe(f, { origen, cursor })}`, {
    esquema: reporteMermasSchema,
    ...(senal ? { senal } : {}),
  });

/** De dónde viene una merma, en palabras (criterio 57). */
export const ETIQUETA_DE_ORIGEN_DE_MERMA: Record<OrigenMerma, string> = {
  MERMA: 'Merma manual',
  ANULACION: 'Ítem anulado',
  CIERRE_DIA: 'Cierre del día',
};

/** Una cantidad de unidades o porciones: "1 unidad o porción", "12 unidades o porciones". */
export const textoDeUnidades = (cantidad: number): string =>
  plural(cantidad, 'unidad o porción', 'unidades o porciones');

/**
 * Los totales por origen siempre con los tres orígenes (también los que están en cero), en el orden de `ORIGENES_MERMA`;
 * si se filtra por uno, solo ese: los otros no están en cero, no se pidieron.
 */
export function totalesDeMermas(
  totales: ReporteMermas['totales'],
  origen: OrigenMerma | null,
): ReporteMermas['totales'] {
  return ORIGENES_MERMA.filter((o) => origen === null || o === origen).map(
    (o) =>
      totales.find((t) => t.origen === o) ?? {
        origen: o,
        movimientos: 0,
        cantidad: 0,
        costo: '0.00',
        sinCosto: 0,
      },
  );
}

/** El nombre de una sucursal por su id, con el de la activa como respaldo (el stock trae solo el id). */
export function nombreDeSucursal(
  id: string,
  sucursales: readonly { id: string; nombre: string }[],
  activa: { id: string; nombre: string } | null,
): string {
  return (
    sucursales.find((s) => s.id === id)?.nombre ?? (activa?.id === id ? activa.nombre : 'Sucursal')
  );
}

/** Cuántos productos de una sucursal no tienen stock (saldo en cero o negativo). */
export const productosSinStock = (productos: ReporteStock['sucursales'][number]['productos']) =>
  productos.filter((p) => p.saldo <= 0).length;

// --- Comprobantes del mes ---------------------------------------------------------------------------------------------

const ES_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

/** El mes de Lima de un instante, `AAAA-MM` (el mes de la fecha de emisión, criterio 61). */
export const mesDeLima = (ahora: Date): string => diaDeLima(ahora).slice(0, 7);

/** El mes que pide la dirección (`?mes=`); sin él, o con uno que no existe (antes del 2000 o mal escrito), el mes actual. */
export function mesPedido(valor: string | null, mesActual: string): string {
  return valor !== null && ES_MES.test(valor) && Number(valor.slice(0, 4)) >= 2000
    ? valor
    : mesActual;
}

/** El mes anterior a `AAAA-MM`. */
function mesAnterior(mes: string): string {
  const [anio = 0, numero = 1] = mes.split('-').map(Number);
  return numero === 1 ? `${anio - 1}-12` : `${anio}-${String(numero - 1).padStart(2, '0')}`;
}

const conMayuscula = (texto: string) => texto.charAt(0).toLocaleUpperCase('es-PE') + texto.slice(1);

/** "Diciembre de 2026". */
export const etiquetaDeMes = (mes: string): string => conMayuscula(nombreDelMes(mes));

/**
 * Los meses para elegir: el actual y los 23 anteriores, del más nuevo al más viejo. Si la dirección trae uno fuera de esa
 * lista (un enlace compartido de hace años), se agrega para que el selector diga lo que se está viendo.
 */
export function opcionesDeMes(
  mesActual: string,
  elegido: string,
  cuantos = 24,
): { valor: string; etiqueta: string }[] {
  const meses: string[] = [];
  let mes = mesActual;
  for (let i = 0; i < cuantos; i++) {
    meses.push(mes);
    mes = mesAnterior(mes);
  }
  if (!meses.includes(elegido)) {
    meses.push(elegido);
    meses.sort().reverse();
  }
  return meses.map((valor) => ({ valor, etiqueta: etiquetaDeMes(valor) }));
}

/** El primero y el último día del mes (`AAAA-MM`), para abrir el panel de comprobantes en ese mes. */
export function rangoDeMes(mes: string): { desde: string; hasta: string } {
  const [anio = 0, numero = 1] = mes.split('-').map(Number);
  const ultimo = new Date(Date.UTC(anio, numero, 0)).getUTCDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimo).padStart(2, '0')}` };
}

/** `GET /reportes/comprobantes` (criterio 60). */
export const consultarComprobantes = (
  mes: string,
  sucursalId: string | null,
  senal?: AbortSignal,
): Promise<ReporteComprobantes> => {
  const parametros = new URLSearchParams({ mes });
  if (sucursalId) parametros.set('sucursalId', sucursalId);
  return api.get(`/reportes/comprobantes?${parametros}`, {
    esquema: reporteComprobantesSchema,
    ...(senal ? { senal } : {}),
  });
};

/** "1,200", "312": un conteo con coma de miles, como los montos. */
export const cantidadConMiles = (n: number): string =>
  String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * La cuota del plan dicha con palabras (criterio 75): "312 de 500 comprobantes del plan" y, si se pasó, "Excedente: 12".
 * Un plan sin cuota solo cuenta lo emitido. La cuota no bloquea la emisión: el excedente se avisa, no se impide.
 */
export function textoDeCuota(cuota: ComprobantesDeSucursal['cuota']): {
  principal: string;
  excedente: string | null;
  plan: string;
  /** La línea de ayuda del plan: "Tu plan: Plan Local", o "Sin plan asignado" si la sucursal no tiene suscripción. */
  lineaDelPlan: string;
} {
  const emitidos = cantidadConMiles(cuota.emitidos);
  // Sin suscripción la API manda el plan con el nombre vacío: se dice, no se deja "Tu plan: " en blanco.
  const nombrePlan = cuota.plan.nombre.trim();
  const plan =
    nombrePlan === ''
      ? 'Sin plan asignado'
      : cuota.cuota === null
        ? `${nombrePlan} (sin cuota)`
        : nombrePlan;
  return {
    principal:
      cuota.cuota === null
        ? `${emitidos} ${cuota.emitidos === 1 ? 'comprobante emitido' : 'comprobantes emitidos'}`
        : `${emitidos} de ${cantidadConMiles(cuota.cuota)} comprobantes del plan`,
    excedente: cuota.excedente > 0 ? `Excedente: ${cantidadConMiles(cuota.excedente)}` : null,
    plan,
    lineaDelPlan: nombrePlan === '' ? plan : `Tu plan: ${plan}`,
  };
}

/** Qué parte de la cuota se usó, de 0 a 100 (la barra no pasa de lleno aunque haya excedente); `null` sin cuota. */
export function usoDeLaCuota(cuota: ComprobantesDeSucursal['cuota']): number | null {
  if (cuota.cuota === null || cuota.cuota === 0) return null;
  return Math.min(100, Math.round((cuota.emitidos / cuota.cuota) * 100));
}

/**
 * La dirección del panel de comprobantes de 006 (criterio 64) para un estado (o los que tienen alerta) de un mes y una
 * sucursal: el Administrador lo abre en Ajustes, con la sucursal elegida; el Supervisor, en Caja, que ya es la suya.
 */
export function direccionDelPanel(
  quien: { esAdministrador: boolean },
  {
    mes,
    estado,
    alerta,
    sucursalId,
  }: {
    mes: string;
    estado?: PanelItem['estado'];
    alerta?: boolean;
    sucursalId?: string | null;
  },
): string {
  const { desde, hasta } = rangoDeMes(mes);
  const filtros = {
    ...FILTROS_VACIOS,
    desde,
    hasta,
    ...(estado ? { estado } : {}),
    ...(alerta ? { alerta: true } : {}),
    ...(quien.esAdministrador && sucursalId ? { sucursalId } : {}),
  };
  const base = quien.esAdministrador ? RUTA_PANEL_EN_AJUSTES : RUTA_PANEL_EN_CAJA;
  return `${base}?${direccionDeFiltros(filtros)}`;
}
