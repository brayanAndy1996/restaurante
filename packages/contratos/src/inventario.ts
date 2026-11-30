import {
  LIMITE_SALDO,
  ORIGENES_MOVIMIENTO,
  TIPOS_MOVIMIENTO,
  TIPOS_OPERACION_STOCK,
} from '@restaurante/dominio/inventario';
import { z } from 'zod';
import { destinoSobrantesSchema, tipoControlStockSchema } from './carta';
import { fechaSchema, motivoSchema, textoSchema, uuidSchema } from './comunes';
import { eventoDeSucursal } from './salon';

/**
 * Contratos del inventario, entrega 7a (historia 007): reglas de la sucursal, porciones del día, cargas, ajustes,
 * mermas, stock, kardex y el evento en tiempo real. Las entradas son estrictas (un campo desconocido es 400) y
 * ninguna acepta `empresaId`, `sucursalId` de la sesión, `creadoPor*` ni `actualizadoPor*`. Las cantidades son
 * enteros; los costos (columnas de 7b, `null` en 7a) viajan como texto decimal.
 */

const instanteSchema = z.iso.datetime();

/** Máximos de las operaciones de stock (criterios 31 y 39). */
export const MAXIMO_LINEAS_CARGA = 50;
export const MAXIMO_LINEAS_AJUSTE = 200;
export const MAXIMO_CANTIDAD_CARGA = 9999;
/** Límites del kardex (criterio 47). */
export const MAXIMO_LIMITE_KARDEX = 200;
export const LIMITE_KARDEX_POR_DEFECTO = 50;
/** Si una sola operación toca más productos que esto, el evento `inventario.stock` va con `productoIds: null`. */
export const MAXIMO_PRODUCTOS_EN_EVENTO_STOCK = 100;

export const tipoMovimientoSchema = z.enum(TIPOS_MOVIMIENTO);
export const origenMovimientoSchema = z.enum(ORIGENES_MOVIMIENTO);
export const tipoOperacionStockSchema = z.enum(TIPOS_OPERACION_STOCK);

/** Tipos de control que tienen stock (los `SIN_CONTROL` no). */
export const tipoControlConStockSchema = z.enum(['UNIDADES', 'PORCIONES']);

const cantidadEnteraSchema = z.number().int();
const saldoSchema = z.number().int().min(-LIMITE_SALDO).max(LIMITE_SALDO);
const personaSchema = z.object({ id: uuidSchema, nombre: z.string() });
const familiaSchema = z.object({ id: uuidSchema, nombre: z.string() });

/** Marca como repetido cada producto que ya apareció antes en `lineas` (la primera aparición no falla). */
function sinProductosRepetidos(
  lineas: readonly { productoId: string }[],
  ctx: z.RefinementCtx,
): void {
  const vistos = new Set<string>();
  lineas.forEach((linea, indice) => {
    const clave = linea.productoId.toLowerCase();
    if (vistos.has(clave)) {
      ctx.addIssue({ code: 'custom', message: 'Producto repetido', path: [indice, 'productoId'] });
    }
    vistos.add(clave);
  });
}

// ---------------------------------------------------------------------------------------------------
// Reglas de la sucursal (criterios 1 y 2)
// ---------------------------------------------------------------------------------------------------

/** `PATCH /sucursales/:sucursalId/inventario` (criterio 1). */
export const reglasInventarioEntradaSchema = z.strictObject({
  bloquearUnidadesSinStock: z.boolean(),
});

/** `GET` y `PATCH /sucursales/:sucursalId/inventario` (criterio 1). */
export const reglasInventarioRespuestaSchema = z.object({
  sucursalId: uuidSchema,
  bloquearUnidadesSinStock: z.boolean(),
});

/** `GET /inventario/reglas` (criterio 2): lo que necesita el comandero. */
export const reglasComanderoRespuestaSchema = z.object({
  sucursalId: uuidSchema,
  /** El plan de la sucursal incluye `INVENTARIO`. */
  controlActivo: z.boolean(),
  bloquearUnidadesSinStock: z.boolean(),
});

// ---------------------------------------------------------------------------------------------------
// Porciones del día y cargas (criterios 30 a 34)
// ---------------------------------------------------------------------------------------------------

/** Un producto por porciones en la lista del día (criterio 30). */
export const porcionProductoSchema = z.object({
  productoId: uuidSchema,
  nombre: z.string(),
  familia: familiaSchema,
  /** El saldo vigente (con el cierre pendiente aplicado). */
  disponible: saldoSchema,
  cargadasHoy: cantidadEnteraSchema.nonnegative(),
  vendidasHoy: cantidadEnteraSchema,
  destinoSobrantes: destinoSobrantesSchema,
  /** Tiene un agotado vigente, de cualquier origen. */
  agotado: z.boolean(),
});

/** `GET /inventario/porciones` (criterio 30). */
export const porcionesRespuestaSchema = z.object({
  sucursalId: uuidSchema,
  diaOperativo: fechaSchema,
  productos: z.array(porcionProductoSchema),
});

/** `POST /inventario/cargas` (criterio 31): de 1 a 50 líneas, sin productos repetidos, cantidad de 1 a 9999. */
export const cargaEntradaSchema = z.strictObject({
  /** Lo genera el cliente: identifica la operación y la hace idempotente (criterio 33). */
  id: uuidSchema,
  lineas: z
    .array(
      z.strictObject({
        productoId: uuidSchema,
        cantidad: z.number().int().min(1).max(MAXIMO_CANTIDAD_CARGA),
      }),
    )
    .min(1)
    .max(MAXIMO_LINEAS_CARGA)
    .superRefine(sinProductosRepetidos),
});

// ---------------------------------------------------------------------------------------------------
// Ajustes por conteo y mermas (criterios 39 a 45)
// ---------------------------------------------------------------------------------------------------

/** `POST /inventario/ajustes` (criterio 39): de 1 a 200 líneas, sin productos repetidos, contada de 0 a el límite. */
export const ajusteEntradaSchema = z.strictObject({
  id: uuidSchema,
  motivo: motivoSchema,
  lineas: z
    .array(
      z.strictObject({
        productoId: uuidSchema,
        cantidadContada: z.number().int().min(0).max(LIMITE_SALDO),
      }),
    )
    .min(1)
    .max(MAXIMO_LINEAS_AJUSTE)
    .superRefine(sinProductosRepetidos),
});

/** `POST /inventario/mermas` (criterio 40): de 1 a 200 líneas, sin productos repetidos, cantidad de 1 a el límite. */
export const mermaEntradaSchema = z.strictObject({
  id: uuidSchema,
  motivo: motivoSchema,
  lineas: z
    .array(
      z.strictObject({
        productoId: uuidSchema,
        cantidad: z.number().int().min(1).max(LIMITE_SALDO),
      }),
    )
    .min(1)
    .max(MAXIMO_LINEAS_AJUSTE)
    .superRefine(sinProductosRepetidos),
});

/** Una línea de una operación de stock ya registrada; en un ajuste, `cantidad` es la diferencia con signo. */
export const lineaOperacionStockSchema = z.object({
  productoId: uuidSchema,
  nombre: z.string(),
  cantidad: cantidadEnteraSchema,
  saldoAntes: saldoSchema,
  saldoDespues: saldoSchema,
});

/** Respuesta de una carga, un ajuste o una merma (criterios 31, 39 y 40). */
export const operacionStockRespuestaSchema = z.object({
  id: uuidSchema,
  tipo: tipoOperacionStockSchema,
  /** `null` en una carga. */
  motivo: z.string().nullable(),
  lineas: z.array(lineaOperacionStockSchema),
  registradaPor: personaSchema,
  registradaEn: instanteSchema,
});

// ---------------------------------------------------------------------------------------------------
// Stock y kardex (criterios 46 y 47)
// ---------------------------------------------------------------------------------------------------

/** `GET /inventario/stock?control=UNIDADES|PORCIONES&buscar=` (criterio 46). */
export const stockConsultaSchema = z.strictObject({
  control: tipoControlConStockSchema.optional(),
  buscar: textoSchema(100).optional(),
});

/** Un producto con control en la lista de stock de la sucursal (criterio 46). */
export const stockProductoSchema = z.object({
  productoId: uuidSchema,
  nombre: z.string(),
  familia: familiaSchema,
  /** El tipo vigente: un producto con historia que pasó a `SIN_CONTROL` sigue en la lista con su saldo. */
  tipoControlStock: tipoControlStockSchema,
  activo: z.boolean(),
  /** El saldo vigente. */
  saldo: saldoSchema,
  /** `null` en 7a (la entrega 7b lo llena). */
  costoPromedio: z.string().nullable(),
  valorizado: z.string().nullable(),
  stockMinimo: cantidadEnteraSchema.nonnegative().nullable(),
  bajoMinimo: z.boolean(),
  ultimoMovimientoEn: instanteSchema.nullable(),
});

/** `GET /inventario/stock` (criterio 46). */
export const stockSucursalRespuestaSchema = z.object({
  sucursalId: uuidSchema,
  diaOperativo: fechaSchema,
  productos: z.array(stockProductoSchema),
});

const numeroEnUrlSchema = (minimo: number, maximo: number) =>
  z
    .string()
    .regex(/^\d{1,9}$/, 'Debe ser un número entero')
    .transform(Number)
    .pipe(z.number().int().min(minimo).max(maximo));

/**
 * `GET /inventario/productos/:productoId/kardex?desde&hasta&antesDe&limite` (criterio 47). `desde` y `hasta` son días
 * operativos (inclusive); `antesDe` es un `numero` de movimiento; `limite` de 1 a 200, por defecto 50. Los números
 * llegan como texto en la URL.
 */
export const kardexConsultaSchema = z.strictObject({
  desde: fechaSchema.optional(),
  hasta: fechaSchema.optional(),
  antesDe: numeroEnUrlSchema(1, 2_000_000_000).optional(),
  limite: numeroEnUrlSchema(1, MAXIMO_LIMITE_KARDEX).default(LIMITE_KARDEX_POR_DEFECTO),
});

/** Quién hizo un movimiento: una persona o el sistema (el cierre y el barrido). */
export const autorMovimientoSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('PERSONA'), id: uuidSchema, nombre: z.string() }),
  z.object({ tipo: z.literal('SISTEMA') }),
]);

/** Un movimiento del kardex (criterio 47); los costos son `null` en 7a. */
export const movimientoKardexSchema = z.object({
  /** `null` solo en el cierre pendiente, que todavía no se registró. */
  numero: z.number().int().positive().nullable(),
  /** `true` solo en el cierre pendiente, mostrado como el movimiento que será. */
  pendiente: z.boolean(),
  fecha: instanteSchema,
  diaOperativo: fechaSchema,
  tipo: tipoMovimientoSchema,
  /** La operación que lo causó; `id` es `null` si no tiene una (el cierre del día). */
  origen: z.object({ tipo: origenMovimientoSchema, id: uuidSchema.nullable() }),
  /** Con signo: negativa si sale. */
  cantidad: cantidadEnteraSchema,
  /** El saldo después del movimiento. */
  saldo: saldoSchema,
  costoUnitario: z.string().nullable(),
  costoTotal: z.string().nullable(),
  costoPromedio: z.string().nullable(),
  motivo: z.string().nullable(),
  autor: autorMovimientoSchema,
});

/** `GET /inventario/productos/:productoId/kardex` (criterio 47): del movimiento más nuevo al más viejo. */
export const kardexRespuestaSchema = z.object({
  producto: z.object({
    id: uuidSchema,
    nombre: z.string(),
    tipoControlStock: tipoControlStockSchema,
  }),
  sucursalId: uuidSchema,
  saldo: saldoSchema,
  costoPromedio: z.string().nullable(),
  valorizado: z.string().nullable(),
  movimientos: z.array(movimientoKardexSchema),
  /** El `numero` desde el que sigue la lista (`antesDe`), o `null` si no hay más. */
  siguiente: z.number().int().positive().nullable(),
});

// ---------------------------------------------------------------------------------------------------
// Tiempo real (criterio 53)
// ---------------------------------------------------------------------------------------------------

/** Datos de `inventario.stock`: `productoIds` es `null` si cambiaron más de 100 ("vuelve a pedir todo"). */
export const eventoInventarioStockDatosSchema = z.object({
  sucursalId: uuidSchema,
  productoIds: z.array(uuidSchema).max(MAXIMO_PRODUCTOS_EN_EVENTO_STOCK).nullable(),
});

/** Evento `inventario.stock`: sala de la sucursal, solo ids. */
export const eventoInventarioStockSchema = eventoDeSucursal(
  'inventario.stock',
  eventoInventarioStockDatosSchema,
);

export type ReglasInventarioEntrada = z.input<typeof reglasInventarioEntradaSchema>;
export type ReglasInventarioRespuesta = z.infer<typeof reglasInventarioRespuestaSchema>;
export type ReglasComanderoRespuesta = z.infer<typeof reglasComanderoRespuestaSchema>;
export type PorcionProducto = z.infer<typeof porcionProductoSchema>;
export type PorcionesRespuesta = z.infer<typeof porcionesRespuestaSchema>;
export type CargaEntrada = z.input<typeof cargaEntradaSchema>;
export type AjusteEntrada = z.input<typeof ajusteEntradaSchema>;
export type MermaEntrada = z.input<typeof mermaEntradaSchema>;
export type LineaOperacionStock = z.infer<typeof lineaOperacionStockSchema>;
export type OperacionStockRespuesta = z.infer<typeof operacionStockRespuestaSchema>;
export type StockConsulta = z.input<typeof stockConsultaSchema>;
export type StockProducto = z.infer<typeof stockProductoSchema>;
export type StockSucursalRespuesta = z.infer<typeof stockSucursalRespuestaSchema>;
export type KardexConsulta = z.input<typeof kardexConsultaSchema>;
export type KardexConsultaValidada = z.output<typeof kardexConsultaSchema>;
export type AutorMovimiento = z.infer<typeof autorMovimientoSchema>;
export type MovimientoKardex = z.infer<typeof movimientoKardexSchema>;
export type KardexRespuesta = z.infer<typeof kardexRespuestaSchema>;
export type EventoInventarioStock = z.infer<typeof eventoInventarioStockSchema>;
