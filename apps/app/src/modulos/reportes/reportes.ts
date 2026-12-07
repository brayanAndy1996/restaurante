import {
  reporteControlSchema,
  sucursalRespuestaSchema,
  reporteMozosSchema,
  reporteProductosSchema,
  reporteTurnosSchema,
  reporteVentasSchema,
  type EventoDeControl,
  type ReporteControl,
  type ReporteMozos,
  type ReporteProductos,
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
import { comoDecimal } from '../../lib/monto';

/**
 * Reportes de ventas y de control (historia 009, criterios 46 a 51): las consultas, lo que viaja en la dirección y lo
 * que se dice en palabras de cada cosa. Todo monto llega de la API como texto con 2 decimales y así se muestra: aquí no
 * se recalcula ninguno (solo el porcentaje y el largo de las barras, que no son dinero, y se sacan con `decimal.js`).
 */

export const SECCIONES_DE_REPORTE = ['resumen', 'turnos', 'productos', 'mozos', 'control'] as const;
export type SeccionDeReporte = (typeof SECCIONES_DE_REPORTE)[number];

/** Las cuatro vistas de "Ventas"; la quinta sección es "Control". */
export type SeccionDeVentas = Exclude<SeccionDeReporte, 'control'>;

export const esSeccionDeVentas = (seccion: SeccionDeReporte): seccion is SeccionDeVentas =>
  seccion !== 'control';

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
