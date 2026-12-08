import {
  MAXIMO_DIAS_REPORTE,
  TIPOS_EVENTO_CONTROL,
  validarRango,
} from '@restaurante/dominio/reportes';
import { z } from 'zod';
import { estadoTurnoSchema, medioPagoSchema } from './caja';
import { tipoComprobanteSchema, tipoDocumentoElectronicoSchema } from './comprobantes';
import { fechaSchema, uuidSchema } from './comunes';
import {
  autorMovimientoSchema,
  kardexConsultaSchema,
  stockConsultaSchema,
  stockSucursalRespuestaSchema,
} from './inventario';
import { canalOrdenSchema, destinoStockSchema, tipoOrdenSchema } from './salon';

/**
 * Contratos de los reportes (historia 009). Entrega 9a: ventas (resumen, turnos, productos y mozos) y control. Entrega 9b
 * (al final del archivo): stock, kardex y mermas, estado de los comprobantes con la cuota y exportación a Excel. Las
 * entradas son estrictas (un parámetro desconocido es 400 `DATOS_INVALIDOS`) y ninguna acepta `empresaId`. Los montos de
 * las respuestas viajan como texto con 2 decimales (pueden ser negativos: ventas netas y diferencias de arqueo) y salen
 * de sumas en `NUMERIC`, nunca de números de coma flotante. Los ids son UUID en minúsculas.
 */

export { MAXIMO_DIAS_REPORTE };

/** Elementos por página de las listas de los reportes (turnos, eventos de control). */
export const LIMITE_PAGINA_REPORTE = 50;

const instanteSchema = z.iso.datetime();

/** Monto de una respuesta: texto con exactamente 2 decimales, con signo si es negativo. */
export const montoDeReporteSchema = z
  .string()
  .regex(/^-?\d{1,14}\.\d{2}$/, 'Monto con 2 decimales');

const cantidadSchema = z.number().int().min(0);
const personaDeReporteSchema = z.object({ id: uuidSchema, nombre: z.string() });
const sucursalDeReporteSchema = z.object({ id: uuidSchema, nombre: z.string() });

/** Cursor opaco y firmado de una lista: lo entrega la API en `siguiente` y se devuelve tal cual. */
export const cursorDeReporteSchema = z.string().min(1).max(500);

export const tipoEventoControlSchema = z.enum(TIPOS_EVENTO_CONTROL);
export const agrupacionDeProductosSchema = z.enum(['PRODUCTO', 'FAMILIA']);

// ---------------------------------------------------------------------------------------------------
// Entradas (query)
// ---------------------------------------------------------------------------------------------------

/**
 * Rango de días operativos (criterio 6). `desde` y `hasta` son opcionales: sin ellos, el día operativo actual de la
 * sucursal activa (lo resuelve la API con su hora de corte). Si vienen los dos, `desde` no puede ser posterior a `hasta`
 * ni pasar de `MAXIMO_DIAS_REPORTE` días; el servicio repite la validación con los valores por defecto ya aplicados.
 * `sucursalId` solo lo usa el Administrador (criterios 4 y 5).
 */
const rangoBase = {
  desde: fechaSchema.optional(),
  hasta: fechaSchema.optional(),
  sucursalId: uuidSchema.optional(),
};

function refinarRango(valor: { desde?: string; hasta?: string }, ctx: z.RefinementCtx): void {
  if (valor.desde === undefined || valor.hasta === undefined) return;
  const resultado = validarRango(valor.desde, valor.hasta);
  if (resultado.valido) return;
  for (const error of resultado.errores) {
    ctx.addIssue({ code: 'custom', message: error.mensaje, path: [error.campo] });
  }
}

/** `GET /reportes/ventas/resumen` y `GET /reportes/ventas/mozos`. */
export const rangoReporteEntradaSchema = z.strictObject(rangoBase).superRefine(refinarRango);

/** `GET /reportes/ventas/turnos`: el rango más el `cursor` de la página siguiente. */
export const turnosReporteEntradaSchema = z
  .strictObject({ ...rangoBase, cursor: cursorDeReporteSchema.optional() })
  .superRefine(refinarRango);

/** `GET /reportes/ventas/productos`: el rango más `agrupar` (`PRODUCTO` por defecto). */
export const productosReporteEntradaSchema = z
  .strictObject({ ...rangoBase, agrupar: agrupacionDeProductosSchema.default('PRODUCTO') })
  .superRefine(refinarRango);

/** `GET /reportes/control`: el rango más `usuarioId`, `tipo` (repetible) y `cursor`. */
export const controlReporteEntradaSchema = z
  .strictObject({
    ...rangoBase,
    usuarioId: uuidSchema.optional(),
    tipo: z.preprocess(
      (valor) => (valor === undefined ? undefined : Array.isArray(valor) ? valor : [valor]),
      z.array(tipoEventoControlSchema).min(1).max(TIPOS_EVENTO_CONTROL.length).optional(),
    ),
    cursor: cursorDeReporteSchema.optional(),
  })
  .superRefine(refinarRango);

// ---------------------------------------------------------------------------------------------------
// Respuestas
// ---------------------------------------------------------------------------------------------------

/** Lo que traen todas las respuestas: cuándo se generó, el rango y las sucursales incluidas o dejadas fuera por el plan. */
const encabezadoDeReporte = {
  generadoEn: instanteSchema,
  desde: fechaSchema,
  hasta: fechaSchema,
  sucursales: z.array(sucursalDeReporteSchema),
  sucursalesSinModulo: z.array(sucursalDeReporteSchema),
};

const ventasDeReporteSchema = z.object({
  total: montoDeReporteSchema,
  cantidad: cantidadSchema,
  porTipo: z.array(
    z.object({
      tipo: tipoComprobanteSchema,
      cantidad: cantidadSchema,
      total: montoDeReporteSchema,
    }),
  ),
  porMedio: z.array(
    z.object({ medio: medioPagoSchema, cantidad: cantidadSchema, monto: montoDeReporteSchema }),
  ),
  descuentos: montoDeReporteSchema,
  cortesias: montoDeReporteSchema,
  igv: montoDeReporteSchema,
  icbper: montoDeReporteSchema,
  redondeos: montoDeReporteSchema,
  vueltos: montoDeReporteSchema,
});

const notasCreditoDeReporteSchema = z.object({
  cantidad: cantidadSchema,
  total: montoDeReporteSchema,
  devuelto: montoDeReporteSchema,
});

/** `GET /reportes/ventas/resumen` (criterio 11). */
export const reporteVentasSchema = z.object({
  ...encabezadoDeReporte,
  ventas: ventasDeReporteSchema,
  simulados: z.object({ cantidad: cantidadSchema, total: montoDeReporteSchema }),
  notasCredito: notasCreditoDeReporteSchema,
  ventasNetas: montoDeReporteSchema,
  porDia: z.array(
    z.object({ dia: fechaSchema, cantidad: cantidadSchema, total: montoDeReporteSchema }),
  ),
  porSucursal: z.array(
    z.object({
      sucursalId: uuidSchema,
      nombre: z.string(),
      cantidad: cantidadSchema,
      total: montoDeReporteSchema,
      notasCredito: montoDeReporteSchema,
    }),
  ),
  porTipoOrden: z.array(
    z.object({ tipo: tipoOrdenSchema, cantidad: cantidadSchema, total: montoDeReporteSchema }),
  ),
  porCanal: z.array(
    z.object({ canal: canalOrdenSchema, cantidad: cantidadSchema, total: montoDeReporteSchema }),
  ),
});

/** Un turno de la lista (criterio 21): sus cifras son las del X o la Z de `GET /turnos/:id/reporte`. */
export const turnoDeReporteSchema = z.object({
  id: uuidSchema,
  sucursal: sucursalDeReporteSchema,
  caja: z.object({ id: uuidSchema, nombre: z.string() }),
  responsable: personaDeReporteSchema,
  diaOperativo: fechaSchema,
  estado: estadoTurnoSchema,
  abiertoEn: instanteSchema,
  cerradoEn: instanteSchema.nullable(),
  cerradoPor: personaDeReporteSchema.nullable(),
  ventas: z.object({
    total: montoDeReporteSchema,
    cantidad: cantidadSchema,
    porMedio: z.array(
      z.object({ medio: medioPagoSchema, cantidad: cantidadSchema, monto: montoDeReporteSchema }),
    ),
    redondeos: montoDeReporteSchema,
    vueltos: montoDeReporteSchema,
  }),
  notasCredito: notasCreditoDeReporteSchema,
  /** `null` en un turno abierto; en uno cerrado, la diferencia guardada de cada medio con conteo. */
  diferencias: z
    .array(z.object({ medio: medioPagoSchema, diferencia: montoDeReporteSchema }))
    .nullable(),
});

/** `GET /reportes/ventas/turnos` (criterio 21). */
export const reporteTurnosSchema = z.object({
  ...encabezadoDeReporte,
  turnos: z.array(turnoDeReporteSchema).max(LIMITE_PAGINA_REPORTE),
  siguiente: cursorDeReporteSchema.nullable(),
});

/** `GET /reportes/ventas/productos` (criterio 25). Con `agrupar=FAMILIA`, `id` y `nombre` son de la familia y `familia` es `null`. */
export const reporteProductosSchema = z.object({
  ...encabezadoDeReporte,
  agrupar: agrupacionDeProductosSchema,
  filas: z.array(
    z.object({
      id: uuidSchema,
      nombre: z.string(),
      familia: z.object({ id: uuidSchema, nombre: z.string() }).nullable(),
      cantidad: cantidadSchema,
      cantidadCortesia: cantidadSchema,
      importe: montoDeReporteSchema,
    }),
  ),
  sinDesglose: z.object({ comprobantes: cantidadSchema, importe: montoDeReporteSchema }),
  icbper: montoDeReporteSchema,
  total: montoDeReporteSchema,
});

/** `GET /reportes/ventas/mozos` (criterio 30). `mozo: null` es la fila "Sin mozo". */
export const reporteMozosSchema = z.object({
  ...encabezadoDeReporte,
  filas: z.array(
    z.object({
      mozo: personaDeReporteSchema.nullable(),
      ordenes: cantidadSchema,
      comprobantes: cantidadSchema,
      total: montoDeReporteSchema,
    }),
  ),
  total: montoDeReporteSchema,
});

/** Quién pidió la acción (criterio 35): una persona, una sesión de soporte o el sistema. */
export const solicitanteDeEventoSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('PERSONA'), id: uuidSchema, nombre: z.string() }),
  z.object({ tipo: z.literal('SOPORTE') }),
  z.object({ tipo: z.literal('SISTEMA') }),
]);

/** Un evento del reporte de control (criterio 33): sale de la fila de auditoría, sin recalcular nada. */
export const eventoDeControlSchema = z.object({
  id: uuidSchema,
  tipo: tipoEventoControlSchema,
  ocurridoEn: instanteSchema,
  sucursal: sucursalDeReporteSchema,
  solicitante: solicitanteDeEventoSchema,
  autorizadoPor: personaDeReporteSchema.nullable(),
  /** `true` si la acción se hizo con la clave de un supervisor (la fila trae `autorizacion_id`). */
  conClave: z.boolean(),
  motivo: z.string().nullable(),
  descripcion: z.string().nullable(),
  cantidad: z.number().int().nullable(),
  /** El monto guardado en el `detalle` de la auditoría; `null` en una fila vieja que no lo trae. */
  monto: montoDeReporteSchema.nullable(),
  /** Solo en anulaciones de ítems; `null` en los demás. */
  destinoStock: destinoStockSchema.nullable(),
  /** Las mesas de la orden anulada (`[]` en los demás eventos). */
  mesas: z.array(personaDeReporteSchema),
  ordenId: uuidSchema.nullable(),
  equipo: z.object({ id: uuidSchema, nombre: z.string() }).nullable(),
});

/** `GET /reportes/control` (criterio 33). `totales` trae los siete tipos y cubre todos los eventos del filtro. */
export const reporteControlSchema = z.object({
  ...encabezadoDeReporte,
  totales: z.array(
    z.object({
      tipo: tipoEventoControlSchema,
      cantidad: cantidadSchema,
      monto: montoDeReporteSchema,
    }),
  ),
  usuarios: z.array(personaDeReporteSchema),
  eventos: z.array(eventoDeControlSchema).max(LIMITE_PAGINA_REPORTE),
  siguiente: cursorDeReporteSchema.nullable(),
});

// ===================================================================================================
// Entrega 9b: stock, kardex, mermas, estado de los comprobantes y exportación a Excel
// ===================================================================================================

/** Orígenes de una merma (007): la manual, la de anular un ítem con destino merma y el cierre del día de porciones. */
export const ORIGENES_MERMA = ['MERMA', 'ANULACION', 'CIERRE_DIA'] as const;
export const origenMermaSchema = z.enum(ORIGENES_MERMA);

/**
 * Monto de una respuesta de inventario: texto con 2 decimales y hasta 26 enteros (`movimiento_kardex.costo_total` es
 * `NUMERIC(28, 2)`). Los costos de stock pueden ser mucho más grandes que un monto de venta.
 */
export const montoAnchoDeReporteSchema = z
  .string()
  .regex(/^-?\d{1,26}\.\d{2}$/, 'Monto con 2 decimales');

/**
 * Mes `AAAA-MM` (mes de Lima, criterios 60 y 65): mes de 01 a 12 y año desde 2000. Un mes inexistente es 400
 * `DATOS_INVALIDOS`, nunca 500.
 */
export const mesDeReporteSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Debe tener formato AAAA-MM')
  .refine((texto) => Number(texto.slice(0, 4)) >= 2000, 'El mes no existe');

// ---- Entradas (query) ---------------------------------------------------------------------------

/** `GET /reportes/inventario/stock` (criterio 54): los filtros de 007 más la sucursal que elige el Administrador. */
export const stockReporteEntradaSchema = stockConsultaSchema.extend({
  sucursalId: uuidSchema.optional(),
});

/**
 * `GET /reportes/inventario/kardex/:productoId` (criterio 56): los filtros del kardex de 007 (`desde`, `hasta`,
 * `antesDe`, `limite`) más la sucursal que elige el Administrador.
 */
export const kardexReporteEntradaSchema = kardexConsultaSchema.extend({
  sucursalId: uuidSchema.optional(),
});

/** `GET /reportes/inventario/mermas` (criterio 57): el rango, `origen` y el `cursor` de la página siguiente. */
export const mermasReporteEntradaSchema = z
  .strictObject({
    ...rangoBase,
    origen: origenMermaSchema.optional(),
    cursor: cursorDeReporteSchema.optional(),
  })
  .superRefine(refinarRango);

/** `GET /reportes/comprobantes` (criterio 60): `mes` por defecto el mes de Lima actual. */
export const comprobantesReporteEntradaSchema = z.strictObject({
  mes: mesDeReporteSchema.optional(),
  sucursalId: uuidSchema.optional(),
});

/** `GET /reportes/comprobantes/exportacion` (criterio 65): el mes es obligatorio. */
export const exportacionEntradaSchema = z.strictObject({
  mes: mesDeReporteSchema,
  sucursalId: uuidSchema.optional(),
});

// ---- Respuestas ---------------------------------------------------------------------------------

/**
 * `GET /reportes/inventario/stock` (criterios 54 y 55): `sucursales[i]` es, campo por campo, la respuesta de
 * `GET /inventario/stock` de 007 para esa sucursal; `totalValorizado` es la suma de las sucursales. Las del alcance sin
 * el módulo `INVENTARIO` salen en `sucursalesSinModulo`.
 */
export const reporteStockSchema = z.object({
  generadoEn: instanteSchema,
  sucursales: z.array(stockSucursalRespuestaSchema),
  sucursalesSinModulo: z.array(sucursalDeReporteSchema),
  totalValorizado: montoAnchoDeReporteSchema,
});

/** El total de mermas de un origen (criterios 57 y 59); `costo` no suma los movimientos sin costo, que van en `sinCosto`. */
export const totalDeMermasSchema = z.object({
  origen: origenMermaSchema,
  movimientos: cantidadSchema,
  cantidad: cantidadSchema,
  costo: montoAnchoDeReporteSchema,
  sinCosto: cantidadSchema,
});

/** Una merma del reporte (criterio 57): `cantidad` en positivo; `costoTotal` es `null` en una porción o sin costo. */
export const mermaDeReporteSchema = z.object({
  sucursal: sucursalDeReporteSchema,
  fecha: instanteSchema,
  diaOperativo: fechaSchema,
  /** `true` solo en un cierre del día que ya corresponde y todavía no se registró (criterio 58). */
  pendiente: z.boolean(),
  producto: z.object({
    id: uuidSchema,
    nombre: z.string(),
    familia: z.object({ id: uuidSchema, nombre: z.string() }),
  }),
  cantidad: z.number().int().min(0),
  origen: origenMermaSchema,
  motivo: z.string().nullable(),
  costoTotal: montoAnchoDeReporteSchema.nullable(),
  autor: autorMovimientoSchema,
});

/** `GET /reportes/inventario/mermas` (criterio 57): 50 por página, del más nuevo al más antiguo. */
export const reporteMermasSchema = z.object({
  ...encabezadoDeReporte,
  totales: z.array(totalDeMermasSchema).max(ORIGENES_MERMA.length),
  mermas: z.array(mermaDeReporteSchema).max(LIMITE_PAGINA_REPORTE),
  siguiente: cursorDeReporteSchema.nullable(),
});

/** Cantidad de comprobantes por estado (los cinco siempre presentes, criterio 60). */
export const porEstadoDeComprobantesSchema = z.object({
  POR_ENVIAR: cantidadSchema,
  ENVIADO: cantidadSchema,
  ACEPTADO: cantidadSchema,
  RECHAZADO: cantidadSchema,
  ANULADO: cantidadSchema,
});

/** Estado del mes de una sucursal y su cuota (criterios 60 a 62). */
export const comprobantesDeSucursalSchema = z.object({
  sucursal: sucursalDeReporteSchema,
  porEstado: porEstadoDeComprobantesSchema,
  porTipo: z.array(
    z.object({
      tipo: tipoDocumentoElectronicoSchema,
      cantidad: cantidadSchema,
      total: montoDeReporteSchema,
    }),
  ),
  /** Cuántos de los comprobantes del mes son simulados (ya contados en `porEstado` y `porTipo`). */
  simulados: cantidadSchema,
  /** Comprobantes del mes con alerta vigente según la regla del panel de 006. */
  alertas: cantidadSchema,
  cuota: z.object({
    plan: z.object({ id: uuidSchema, nombre: z.string() }),
    /** `null` si el plan no define cuota (entonces `excedente` es 0). */
    cuota: z.number().int().min(0).nullable(),
    emitidos: cantidadSchema,
    excedente: cantidadSchema,
  }),
});

/**
 * `GET /reportes/comprobantes` (criterios 5 y 60). Las sucursales del alcance sin el módulo `REPORTES` salen en
 * `sucursalesSinModulo` (la misma forma que en los demás reportes).
 */
export const reporteComprobantesSchema = z.object({
  generadoEn: instanteSchema,
  mes: mesDeReporteSchema,
  sucursales: z.array(comprobantesDeSucursalSchema),
  sucursalesSinModulo: z.array(sucursalDeReporteSchema),
  totales: z.object({ porEstado: porEstadoDeComprobantesSchema, cantidad: cantidadSchema }),
});

export type StockReporteEntrada = z.input<typeof stockReporteEntradaSchema>;
export type KardexReporteEntrada = z.input<typeof kardexReporteEntradaSchema>;
export type KardexReporteEntradaValidada = z.output<typeof kardexReporteEntradaSchema>;
export type MermasReporteEntrada = z.input<typeof mermasReporteEntradaSchema>;
export type MermasReporteEntradaValidada = z.output<typeof mermasReporteEntradaSchema>;
export type ComprobantesReporteEntrada = z.input<typeof comprobantesReporteEntradaSchema>;
export type ComprobantesReporteEntradaValidada = z.output<typeof comprobantesReporteEntradaSchema>;
export type ExportacionEntrada = z.input<typeof exportacionEntradaSchema>;
export type ExportacionEntradaValidada = z.output<typeof exportacionEntradaSchema>;
export type OrigenMerma = z.infer<typeof origenMermaSchema>;
export type ReporteStock = z.infer<typeof reporteStockSchema>;
export type TotalDeMermas = z.infer<typeof totalDeMermasSchema>;
export type MermaDeReporte = z.infer<typeof mermaDeReporteSchema>;
export type ReporteMermas = z.infer<typeof reporteMermasSchema>;
export type PorEstadoDeComprobantes = z.infer<typeof porEstadoDeComprobantesSchema>;
export type ComprobantesDeSucursal = z.infer<typeof comprobantesDeSucursalSchema>;
export type ReporteComprobantes = z.infer<typeof reporteComprobantesSchema>;

export type RangoReporteEntrada = z.input<typeof rangoReporteEntradaSchema>;
export type RangoReporteEntradaValidada = z.output<typeof rangoReporteEntradaSchema>;
export type TurnosReporteEntrada = z.input<typeof turnosReporteEntradaSchema>;
export type TurnosReporteEntradaValidada = z.output<typeof turnosReporteEntradaSchema>;
export type ProductosReporteEntrada = z.input<typeof productosReporteEntradaSchema>;
export type ProductosReporteEntradaValidada = z.output<typeof productosReporteEntradaSchema>;
export type ControlReporteEntrada = z.input<typeof controlReporteEntradaSchema>;
export type ControlReporteEntradaValidada = z.output<typeof controlReporteEntradaSchema>;
export type ReporteVentas = z.infer<typeof reporteVentasSchema>;
export type TurnoDeReporte = z.infer<typeof turnoDeReporteSchema>;
export type ReporteTurnos = z.infer<typeof reporteTurnosSchema>;
export type ReporteProductos = z.infer<typeof reporteProductosSchema>;
export type ReporteMozos = z.infer<typeof reporteMozosSchema>;
export type EventoDeControl = z.infer<typeof eventoDeControlSchema>;
export type ReporteControl = z.infer<typeof reporteControlSchema>;
