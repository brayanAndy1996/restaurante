import {
  LIMITE_SALDO,
  ORIGENES_MOVIMIENTO,
  TIPOS_DOCUMENTO_INGRESO,
  TIPOS_MOVIMIENTO,
  TIPOS_OPERACION_STOCK,
} from '@restaurante/dominio/inventario';
import { z } from 'zod';
import { destinoSobrantesSchema, tipoControlStockSchema } from './carta';
import {
  fechaSchema,
  montoNoNegativoSchema,
  motivoSchema,
  rucSchema,
  textoSchema,
  uuidSchema,
} from './comunes';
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
/** Límites de los ingresos de mercadería (7b, criterios 72 y 73). */
export const MAXIMO_LINEAS_INGRESO = 100;
export const MAXIMO_CANTIDAD_INGRESO = 99999;
export const MAXIMO_LIMITE_INGRESOS = 200;
export const LIMITE_INGRESOS_POR_DEFECTO = 50;
/** Límites del kardex (criterio 47). */
export const MAXIMO_LIMITE_KARDEX = 200;
export const LIMITE_KARDEX_POR_DEFECTO = 50;
/** Si una sola operación toca más productos que esto, el evento `inventario.stock` va con `productoIds: null`. */
export const MAXIMO_PRODUCTOS_EN_EVENTO_STOCK = 100;

export const tipoMovimientoSchema = z.enum(TIPOS_MOVIMIENTO);
export const origenMovimientoSchema = z.enum(ORIGENES_MOVIMIENTO);
export const tipoOperacionStockSchema = z.enum(TIPOS_OPERACION_STOCK);
export const tipoDocumentoIngresoSchema = z.enum(TIPOS_DOCUMENTO_INGRESO);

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
  /**
   * Con 6 decimales (hasta 16 enteros: una anulación puede dejar un promedio de más de 8); `null` si nunca hubo un
   * ingreso o si el producto es por porciones, que nunca tienen promedio (criterios 79 y 85).
   */
  costoPromedio: z.string().nullable(),
  /**
   * Saldo × promedio con 2 decimales, `"0.00"` si el saldo es ≤ 0, `null` sin promedio y en una porción (criterio 70).
   */
  valorizado: z.string().nullable(),
  /** Entero de 1 a `LIMITE_SALDO`, o `null` si no tiene (criterio 86). */
  stockMinimo: cantidadEnteraSchema.nonnegative().nullable(),
  /** Saldo vigente menor que el mínimo (criterio 87); un producto `SIN_CONTROL` nunca está bajo mínimo. */
  bajoMinimo: z.boolean(),
  ultimoMovimientoEn: instanteSchema.nullable(),
});

/** `GET /inventario/stock` (criterio 46). */
export const stockSucursalRespuestaSchema = z.object({
  sucursalId: uuidSchema,
  diaOperativo: fechaSchema,
  productos: z.array(stockProductoSchema),
  /**
   * Suma de `valorizado` de la sucursal con 2 decimales (7b, criterio 85). En 7a todos los `valorizado` son `null`:
   * `"0.00"`.
   */
  totalValorizado: z.string(),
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

/** Lo que un movimiento `INGRESO` agrega a su origen: el proveedor y el documento (criterio 84). */
export const detalleOrigenIngresoSchema = z.object({
  proveedor: z.object({ id: uuidSchema, nombre: z.string(), ruc: z.string().nullable() }),
  documento: z.object({ tipo: tipoDocumentoIngresoSchema, numero: z.string().nullable() }),
});

/** Un movimiento del kardex (criterio 47); los costos son `null` en 7a y en lo que no tiene promedio (7b). */
export const movimientoKardexSchema = z.object({
  /** `null` solo en el cierre pendiente, que todavía no se registró. */
  numero: z.number().int().positive().nullable(),
  /** `true` solo en el cierre pendiente, mostrado como el movimiento que será. */
  pendiente: z.boolean(),
  fecha: instanteSchema,
  diaOperativo: fechaSchema,
  tipo: tipoMovimientoSchema,
  /** La operación que lo causó; `id` es `null` si no tiene una (el cierre del día). */
  origen: z.object({
    tipo: origenMovimientoSchema,
    id: uuidSchema.nullable(),
    /** Solo en un `INGRESO` (7b, criterio 84); ausente en los demás tipos. */
    detalle: detalleOrigenIngresoSchema.optional(),
  }),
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

// ---------------------------------------------------------------------------------------------------
// Entrega 7b · Proveedores (criterios 63 a 65)
// ---------------------------------------------------------------------------------------------------

/** Teléfono: de 6 a 20 caracteres con dígitos, espacios y `+`, con al menos un dígito (criterio 63). */
const telefonoSchema = z
  .string()
  .trim()
  .regex(/^[\d +]{6,20}$/, 'Debe tener de 6 a 20 caracteres: dígitos, espacios y +')
  .refine((texto) => /\d/.test(texto), 'Debe tener al menos un dígito');

/**
 * `POST /inventario/proveedores` (criterio 63): `nombre` de 1 a 120 (único en la empresa, lo decide la API), `ruc`
 * con dígito verificador y `telefono`, opcionales.
 */
export const proveedorEntradaSchema = z.strictObject({
  nombre: textoSchema(120),
  ruc: rucSchema.optional(),
  telefono: telefonoSchema.optional(),
});

/**
 * `PATCH /inventario/proveedores/:id` (criterio 64): las mismas reglas, al menos un campo. `ruc` y `telefono`
 * admiten `null` para quitarlos.
 */
export const proveedorModificarEntradaSchema = z
  .strictObject({
    nombre: textoSchema(120).optional(),
    ruc: rucSchema.nullable().optional(),
    telefono: telefonoSchema.nullable().optional(),
    activo: z.boolean().optional(),
  })
  .refine(
    (entrada) => Object.values(entrada).some((valor) => valor !== undefined),
    'Indica al menos un campo',
  );

/** `GET /inventario/proveedores?buscar&incluirInactivos` (criterio 64): por defecto solo activos. */
export const proveedoresConsultaSchema = z.strictObject({
  buscar: textoSchema(100).optional(),
  incluirInactivos: z
    .enum(['true', 'false'])
    .transform((valor) => valor === 'true')
    .optional(),
});

/** Un proveedor de la empresa (criterios 63 y 64). */
export const proveedorRespuestaSchema = z.object({
  id: uuidSchema,
  nombre: z.string(),
  ruc: z.string().nullable(),
  telefono: z.string().nullable(),
  activo: z.boolean(),
});

/** `GET /inventario/proveedores`: por nombre. */
export const proveedoresRespuestaSchema = z.array(proveedorRespuestaSchema);

// ---------------------------------------------------------------------------------------------------
// Entrega 7b · Ingresos de mercadería (criterios 71 a 75 y 82)
// ---------------------------------------------------------------------------------------------------

/**
 * Número del documento: de 1 a 30 caracteres, solo letras ASCII, dígitos y guiones; se acepta en minúsculas y se
 * guarda en mayúsculas (criterio 72). Se valida ANTES de pasar a mayúsculas para que `ß`, `ı`, `ﬁ` o `ſ` se rechacen
 * en vez de transliterarse a ASCII. Necesita al menos una letra o un dígito: solo guiones no identifica ningún documento
 * (ronda 3, observación C4).
 */
const numeroDocumentoSchema = z
  .string()
  .trim()
  .regex(
    /^(?=.*[A-Za-z0-9])[A-Za-z0-9-]{1,30}$/,
    'Debe tener de 1 a 30 caracteres: letras ASCII, dígitos y guiones, con al menos una letra o un dígito',
  )
  .transform((numero) => numero.toUpperCase());

/**
 * `documento` de un ingreso (criterio 72): `numero` obligatorio salvo con `SIN_DOCUMENTO`, con el que está
 * prohibido. La fecha del documento (no posterior a hoy ni anterior a 366 días) la valida la API con el reloj.
 */
export const documentoIngresoEntradaSchema = z
  .strictObject({
    tipo: tipoDocumentoIngresoSchema,
    numero: numeroDocumentoSchema.optional(),
  })
  .superRefine((documento, ctx) => {
    if (documento.tipo === 'SIN_DOCUMENTO') {
      if (documento.numero !== undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'Sin documento no lleva número',
          path: ['numero'],
        });
      }
    } else if (documento.numero === undefined) {
      ctx.addIssue({ code: 'custom', message: 'El número es obligatorio', path: ['numero'] });
    }
  });

/**
 * `POST /inventario/ingresos` (criterio 71): de 1 a 100 líneas sin productos repetidos (criterio 73), `cantidad`
 * entera de 1 a 99999 y `costoTotal` de `"0.00"` a `"99999999.99"` (lo que se pagó por la línea; admite 0 para una
 * bonificación), `observacion` de 1 a 300 o ausente.
 */
export const ingresoEntradaSchema = z.strictObject({
  /** Lo genera el cliente: identifica el ingreso y lo hace idempotente (criterio 74). */
  id: uuidSchema,
  proveedorId: uuidSchema,
  documento: documentoIngresoEntradaSchema,
  fechaDocumento: fechaSchema,
  lineas: z
    .array(
      z.strictObject({
        productoId: uuidSchema,
        cantidad: z.number().int().min(1).max(MAXIMO_CANTIDAD_INGRESO),
        costoTotal: montoNoNegativoSchema,
      }),
    )
    .min(1)
    .max(MAXIMO_LINEAS_INGRESO)
    .superRefine(sinProductosRepetidos),
  observacion: textoSchema(300).optional(),
});

/** `POST /inventario/ingresos/:id/anulacion` (criterio 82). */
export const anulacionIngresoEntradaSchema = z.strictObject({
  motivo: motivoSchema,
});

/**
 * `AAAA-MM-DDTHH:MM:SS[.f…]Z` con una fecha y una hora que existen: año de 1 a 9999, el día cabe en el mes (con los
 * bisiestos) y la hora va de 00:00:00 a 23:59:59. `Date.parse` de V8 no sirve: "corrige" el 30 de febrero al 2 de
 * marzo y PostgreSQL, que no lo corrige, lo rechazaría con un 500.
 */
function instanteExiste(instante: string): boolean {
  const partes = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(instante);
  if (partes === null) return false;
  const [anio, mes, dia, hora, minuto, segundo] = partes.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (anio < 1 || mes < 1 || mes > 12 || dia < 1) return false;
  const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
  const diasDelMes = [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1]!;
  return dia <= diasDelMes && hora <= 23 && minuto <= 59 && segundo <= 59;
}

/**
 * El cursor de la lista de ingresos (`antesDe` y el `siguiente` de la respuesta): el `registradoEn` del último ingreso
 * de la página y su id, `<instante>_<id>`, para que dos ingresos con el mismo instante no se pierdan ni se repitan
 * entre páginas (la lista va ordenada por `(registradoEn, id)` descendente). Se acepta también un instante solo
 * (`<instante>`): trae los registrados estrictamente antes. El cliente lo devuelve tal como lo recibió.
 */
export const cursorDeIngresosSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z(?:_[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?$/,
    'Debe ser el cursor que devolvió la lista anterior',
  )
  .refine(
    (cursor) => instanteExiste(cursor.split('_')[0]!),
    'Debe ser el cursor que devolvió la lista anterior',
  );

/**
 * `GET /inventario/ingresos?desde&hasta&proveedorId&antesDe&limite` (criterio 75). `desde` y `hasta` son días
 * operativos del registro (inclusive); `antesDe` es el cursor desde el que sigue la lista (el `siguiente` de la
 * respuesta, `cursorDeIngresosSchema`); `limite` de 1 a 200, por defecto 50. Un `proveedorId` de otra empresa o
 * inexistente es solo un filtro: lista vacía.
 */
export const ingresosConsultaSchema = z.strictObject({
  desde: fechaSchema.optional(),
  hasta: fechaSchema.optional(),
  proveedorId: uuidSchema.optional(),
  antesDe: cursorDeIngresosSchema.optional(),
  limite: numeroEnUrlSchema(1, MAXIMO_LIMITE_INGRESOS).default(LIMITE_INGRESOS_POR_DEFECTO),
});

/** Una línea de un ingreso ya registrado (criterio 71). */
export const lineaIngresoRespuestaSchema = z.object({
  productoId: uuidSchema,
  nombre: z.string(),
  cantidad: cantidadEnteraSchema.positive(),
  /** Con 2 decimales. */
  costoTotal: z.string(),
  /** Con 6 decimales (criterio 66). */
  costoUnitario: z.string(),
  /** El saldo del producto después de esta línea. */
  saldoDespues: saldoSchema,
  /** El promedio nuevo, con 6 decimales (criterio 67). */
  costoPromedioDespues: z.string(),
});

/** La anulación de un ingreso (criterio 82). */
export const anulacionIngresoRespuestaSchema = z.object({
  motivo: z.string(),
  anuladoPor: personaSchema,
  anuladoEn: instanteSchema,
});

/** `POST` y `GET /inventario/ingresos…` y la anulación (criterios 71, 75 y 82). */
export const ingresoMercaderiaRespuestaSchema = z.object({
  id: uuidSchema,
  sucursalId: uuidSchema,
  proveedor: z.object({ id: uuidSchema, nombre: z.string(), ruc: z.string().nullable() }),
  documento: z.object({ tipo: tipoDocumentoIngresoSchema, numero: z.string().nullable() }),
  fechaDocumento: fechaSchema,
  observacion: z.string().nullable(),
  /** La suma de `costoTotal` de las líneas, con 2 decimales. */
  total: z.string(),
  lineas: z.array(lineaIngresoRespuestaSchema),
  registradoPor: personaSchema,
  registradoEn: instanteSchema,
  /** `null` mientras el ingreso no se anula. */
  anulacion: anulacionIngresoRespuestaSchema.nullable(),
});

/** `GET /inventario/ingresos` (criterio 75): del más nuevo al más viejo. */
export const ingresosRespuestaSchema = z.object({
  sucursalId: uuidSchema,
  ingresos: z.array(ingresoMercaderiaRespuestaSchema),
  /** El cursor desde el que sigue la lista (`antesDe`, `cursorDeIngresosSchema`), o `null` si no hay más. */
  siguiente: cursorDeIngresosSchema.nullable(),
});

// ---------------------------------------------------------------------------------------------------
// Entrega 7b · Stock mínimo y alertas (criterios 86 a 89)
// ---------------------------------------------------------------------------------------------------

/**
 * `PUT /inventario/productos/:productoId/minimo` (criterio 86): entero de 1 a `LIMITE_SALDO`, o `null` para quitar
 * el mínimo. El campo es obligatorio.
 */
export const stockMinimoEntradaSchema = z.strictObject({
  stockMinimo: z.number().int().min(1).max(LIMITE_SALDO).nullable(),
});

/** Un producto bajo mínimo (criterio 88). */
export const alertaStockSchema = z.object({
  productoId: uuidSchema,
  nombre: z.string(),
  saldo: saldoSchema,
  stockMinimo: z.number().int().min(1).max(LIMITE_SALDO),
  /** La fecha del movimiento (o del cambio de mínimo) que lo dejó bajo mínimo. */
  desde: instanteSchema,
});

/** `GET /inventario/alertas` (criterio 88): del que bajó hace más tiempo al más reciente. */
export const alertasStockRespuestaSchema = z.object({
  sucursalId: uuidSchema,
  alertas: z.array(alertaStockSchema),
});

/** Datos de `inventario.alerta` (criterio 89): `bajoMinimo` es `true` al bajar del mínimo y `false` al salir. */
export const eventoInventarioAlertaDatosSchema = z.object({
  sucursalId: uuidSchema,
  productoId: uuidSchema,
  bajoMinimo: z.boolean(),
});

/** Evento `inventario.alerta`: sala de la sucursal, solo ids. */
export const eventoInventarioAlertaSchema = eventoDeSucursal(
  'inventario.alerta',
  eventoInventarioAlertaDatosSchema,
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
export type ProveedorEntrada = z.input<typeof proveedorEntradaSchema>;
export type ProveedorModificarEntrada = z.input<typeof proveedorModificarEntradaSchema>;
export type ProveedoresConsulta = z.input<typeof proveedoresConsultaSchema>;
export type ProveedoresConsultaValidada = z.output<typeof proveedoresConsultaSchema>;
export type ProveedorRespuesta = z.infer<typeof proveedorRespuestaSchema>;
export type IngresoEntrada = z.input<typeof ingresoEntradaSchema>;
export type AnulacionIngresoEntrada = z.input<typeof anulacionIngresoEntradaSchema>;
export type IngresosConsulta = z.input<typeof ingresosConsultaSchema>;
export type IngresosConsultaValidada = z.output<typeof ingresosConsultaSchema>;
export type LineaIngresoRespuesta = z.infer<typeof lineaIngresoRespuestaSchema>;
export type IngresoMercaderiaRespuesta = z.infer<typeof ingresoMercaderiaRespuestaSchema>;
export type IngresosRespuesta = z.infer<typeof ingresosRespuestaSchema>;
export type StockMinimoEntrada = z.input<typeof stockMinimoEntradaSchema>;
export type AlertaStock = z.infer<typeof alertaStockSchema>;
export type AlertasStockRespuesta = z.infer<typeof alertasStockRespuestaSchema>;
export type EventoInventarioAlerta = z.infer<typeof eventoInventarioAlertaSchema>;
