import {
  CANALES_CONSENTIMIENTO,
  CANTIDAD_MAXIMA_LINEA,
  CANTIDAD_MAXIMA_PEDIDO_WEB,
  CODIGOS_TIPO_PEDIDO,
  ESTADOS_PEDIDO_PUBLICO,
  FALTANTES_DELIVERY,
  FORMAS_PAGO_PEDIDO,
  LARGO_NOTA_PEDIDO,
  LARGO_PLANTILLA,
  MARCADORES_PLANTILLA,
  MAXIMO_DISTRITOS_ENVIO,
  MAXIMO_LINEAS_ENVIO,
  MAXIMO_LINEAS_PEDIDO_WEB,
  MAXIMO_MODIFICADORES_LINEA,
  MODOS_COSTO_ENVIO,
  MOTIVOS_NO_ACEPTA_PEDIDOS,
  TIPOS_PLANTILLA,
  normalizarDistrito,
} from '@restaurante/dominio';
import { z } from 'zod';
import {
  MENSAJE_NUL,
  MENSAJE_SUSTITUTO_SUELTO,
  rucSchema,
  sinNul,
  sinSustitutosSueltos,
  textoSchema,
  uuidSchema,
} from './comunes';
import { revisionLineaSchema } from './llamados';
import {
  canalOrdenSchema,
  envioRespuestaSchema,
  estadoOrdenSchema,
  eventoDeSucursal,
  personaRefSchema,
  tipoOrdenSchema,
} from './salon';

/**
 * Contratos de "Para llevar y delivery" (historia 008, entrega 8a): la configuración de delivery y de los mensajes, las
 * condiciones del pedido, el pedido web del cliente y su estado público, la bandeja del cajero, confirmar, rechazar,
 * el pedido por teléfono, el costo de envío, los mensajes por WhatsApp, los clientes y los eventos en tiempo real.
 *
 * Las entradas son estrictas (un campo desconocido es 400) y ninguna acepta `empresaId`, `sucursalId` de la sesión,
 * `creadoPor*` ni `actualizadoPor*`. Las respuestas **públicas** (`condicionesPedido`, `pedidoPublico`,
 * `estadoPedidoPublico`) usan objetos estrictos: una clave de más no pasa la validación (criterio 31). Los montos
 * viajan como texto decimal con 2 decimales; los ids que genera el navegador (`id` del pedido) son UUID y la API los
 * devuelve en minúsculas.
 *
 * Los dos vocabularios del tipo de pedido: las respuestas **públicas** y las entradas dicen `RECOJO` o `ENVIO` (lo que
 * elige el cliente); la bandeja, el detalle y los eventos dicen `PARA_LLEVAR` o `DELIVERY` (el tipo de la orden).
 *
 * Reglas que dependen de la configuración de la sucursal o de otras tablas (el distrito sin tarifa, la forma de pago
 * permitida, el celular de `cliente.telefono` con `normalizarTelefono`, que `posicion` exista y no se repita, el producto
 * de envío obligatorio) las comprueba el servicio, no el esquema.
 */

const instanteSchema = z.iso.datetime();

// ---------------------------------------------------------------------------------------------------
// Catálogos y piezas comunes
// ---------------------------------------------------------------------------------------------------

export const formaPagoPedidoSchema = z.enum(FORMAS_PAGO_PEDIDO);
export const modoCostoEnvioSchema = z.enum(MODOS_COSTO_ENVIO);
/** `RECOJO` (la orden `PARA_LLEVAR`) o `ENVIO` (la orden `DELIVERY`). */
export const tipoPedidoSchema = z.enum(CODIGOS_TIPO_PEDIDO);
export const tipoPlantillaSchema = z.enum(TIPOS_PLANTILLA);
export const faltanteDeliverySchema = z.enum(FALTANTES_DELIVERY);
export const motivoNoAceptaPedidosSchema = z.enum(MOTIVOS_NO_ACEPTA_PEDIDOS);
export const estadoVistoPorClienteSchema = z.enum(ESTADOS_PEDIDO_PUBLICO);
export const canalConsentimientoSchema = z.enum(CANALES_CONSENTIMIENTO);

/** Un costo de envío o una tarifa: de `"0.00"` a `"999.99"`, con 1 o 2 decimales. */
export const costoEnvioMontoSchema = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Debe ser un monto de 0.00 a 999.99 con hasta 2 decimales');

/** Un costo de envío que se agrega a un pedido: de `"0.01"` a `"999.99"` (criterio 60). */
export const costoEnvioPositivoSchema = costoEnvioMontoSchema.refine(
  (texto) => /[1-9]/.test(texto),
  'Debe ser mayor que 0',
);

/** El pedido mínimo: de `"0.01"` a `"9999.99"` (criterio 2). */
export const pedidoMinimoSchema = z
  .string()
  .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Debe ser un monto de 0.01 a 9999.99 con hasta 2 decimales')
  .refine((texto) => /[1-9]/.test(texto), 'Debe ser mayor que 0');

/** Con cuánto paga el cliente en efectivo: de `"0.01"` a `"99999999.99"` (criterio 18). */
export const pagaConSchema = z
  .string()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Debe ser un monto con hasta 2 decimales')
  .refine((texto) => /[1-9]/.test(texto), 'Debe ser mayor que 0');

/** Minutos estimados de preparación: entero de 5 a 240 (criterios 2 y 36). */
export const tiempoEstimadoSchema = z.number().int().min(5).max(240);

/**
 * El teléfono tal como lo escribe la persona (con espacios, guiones o prefijo). Si es un celular (web) o un teléfono
 * peruano (pedido por teléfono) lo decide el servicio con `normalizarTelefono`; aquí solo se acota el largo.
 */
const telefonoEscritoSchema = z
  .string()
  .trim()
  .min(1)
  .max(30)
  .refine(sinNul, MENSAJE_NUL)
  .refine(sinSustitutosSueltos, MENSAJE_SUSTITUTO_SUELTO);

/** Marca como repetido cada id que ya apareció antes (sin distinguir mayúsculas). */
function sinRepetir(ids: readonly string[], ctx: z.RefinementCtx): void {
  const vistos = new Set<string>();
  ids.forEach((id, indice) => {
    const clave = id.toLowerCase();
    if (vistos.has(clave)) {
      ctx.addIssue({ code: 'custom', message: 'Id repetido', path: ['modificadorIds', indice] });
    }
    vistos.add(clave);
  });
}

/**
 * La clave de un distrito para decidir si dos son el mismo: exactamente `normalizarDistrito` de `packages/dominio`
 * (criterio 9), la misma función que usa la API para la clave que guarda, y no una copia (historia 008, ronda 2 de
 * ataque, falla F5: dos normalizaciones parecidas divergen). Se recorta a los 60 caracteres que admite la columna
 * (`tarifa_envio.distrito_normalizado`), como la API: dos distritos que coinciden hasta ahí se tratan como repetidos
 * (400) en vez de chocar con el índice único.
 */
const claveDeDistrito = (texto: string): string =>
  Array.from(normalizarDistrito(texto)).slice(0, 60).join('');

// ---------------------------------------------------------------------------------------------------
// Configuración de delivery de una sucursal (criterios 1, 2, 4 y 5)
// ---------------------------------------------------------------------------------------------------

const tarifaDistritoSchema = z.strictObject({
  nombre: textoSchema(60),
  costo: costoEnvioMontoSchema,
});

/**
 * El costo de envío en lo que se **guarda** (criterio 2): `FIJO` exige `fijo` y ninguna tarifa; `POR_DISTRITO`, de 1 a
 * 60 distritos únicos y `fijo` `null`; `A_COORDINAR`, `fijo` `null` y ninguna tarifa.
 */
export const costoEnvioConfigEntradaSchema = z
  .strictObject({
    modo: modoCostoEnvioSchema,
    fijo: costoEnvioMontoSchema.nullable(),
    distritos: z.array(tarifaDistritoSchema).max(MAXIMO_DISTRITOS_ENVIO),
  })
  .superRefine((costo, ctx) => {
    if (costo.modo === 'FIJO') {
      if (costo.fijo === null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Escribe el costo fijo del envío',
          path: ['fijo'],
        });
      }
      if (costo.distritos.length > 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Con costo fijo no hay lista de distritos',
          path: ['distritos'],
        });
      }
      return;
    }
    if (costo.fijo !== null) {
      ctx.addIssue({ code: 'custom', message: 'Solo el costo fijo lleva monto', path: ['fijo'] });
    }
    if (costo.modo === 'A_COORDINAR') {
      if (costo.distritos.length > 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Con costo a coordinar no hay lista de distritos',
          path: ['distritos'],
        });
      }
      return;
    }
    if (costo.distritos.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'Agrega al menos un distrito',
        path: ['distritos'],
      });
    }
    const vistos = new Set<string>();
    costo.distritos.forEach((distrito, indice) => {
      const clave = claveDeDistrito(distrito.nombre);
      if (clave === '') {
        // Un nombre hecho solo de marcas combinantes no deja clave: la base lo rechazaría con su `CHECK`.
        ctx.addIssue({
          code: 'custom',
          message: 'El nombre del distrito debe tener letras o números',
          path: ['distritos', indice, 'nombre'],
        });
        return;
      }
      if (vistos.has(clave)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Distrito repetido',
          path: ['distritos', indice, 'nombre'],
        });
      }
      vistos.add(clave);
    });
  });

/** El costo de envío en lo que se **devuelve** (criterios 1 y 4). */
export const costoEnvioRespuestaSchema = z.object({
  modo: modoCostoEnvioSchema,
  fijo: z.string().nullable(),
  distritos: z.array(z.object({ nombre: z.string(), costo: z.string() })),
});

/** `PUT /sucursales/:sucursalId/delivery` (criterio 2). Las reglas entre campos (producto de envío, modalidad) las da el servicio. */
export const deliverySucursalEntradaSchema = z.strictObject({
  recibePedidosWeb: z.boolean(),
  recojo: z.boolean(),
  envio: z.boolean(),
  costoEnvio: costoEnvioConfigEntradaSchema,
  pedidoMinimo: pedidoMinimoSchema.nullable(),
  formasPago: z
    .array(formaPagoPedidoSchema)
    .min(1)
    .max(FORMAS_PAGO_PEDIDO.length)
    .superRefine((formas, ctx) => {
      const vistas = new Set<string>();
      formas.forEach((forma, indice) => {
        if (vistas.has(forma)) {
          ctx.addIssue({ code: 'custom', message: 'Forma de pago repetida', path: [indice] });
        }
        vistas.add(forma);
      });
    }),
  productoEnvioId: uuidSchema.nullable(),
  tiempoEstimadoMinutos: tiempoEstimadoSchema.nullable(),
});

/** `GET` y `PUT /sucursales/:sucursalId/delivery` (criterio 1). */
export const deliverySucursalRespuestaSchema = z.object({
  sucursalId: uuidSchema,
  recibePedidosWeb: z.boolean(),
  recojo: z.boolean(),
  envio: z.boolean(),
  costoEnvio: costoEnvioRespuestaSchema,
  pedidoMinimo: z.string().nullable(),
  formasPago: z.array(formaPagoPedidoSchema),
  productoEnvio: z.object({ id: uuidSchema, nombre: z.string() }).nullable(),
  tiempoEstimadoMinutos: z.number().int().nullable(),
  /** Lo que impide recibir pedidos web, en el orden de `FALTANTES_DELIVERY` (criterio 1, pregunta 16). */
  faltantes: z.array(faltanteDeliverySchema),
});

/** `GET /delivery/condiciones` (criterio 4): lo que necesita la PWA, sin `recibePedidosWeb` ni `faltantes`. */
export const condicionesInternasSchema = z.object({
  sucursalId: uuidSchema,
  recojo: z.boolean(),
  envio: z.boolean(),
  costoEnvio: costoEnvioRespuestaSchema,
  pedidoMinimo: z.string().nullable(),
  formasPago: z.array(formaPagoPedidoSchema),
  tiempoEstimadoMinutos: z.number().int().nullable(),
  productoEnvioConfigurado: z.boolean(),
});

// ---------------------------------------------------------------------------------------------------
// Plantillas de mensajes (criterio 3, 69)
// ---------------------------------------------------------------------------------------------------

/** El texto de una plantilla: de 1 a 500 caracteres y solo con los marcadores de `MARCADORES_PLANTILLA`. */
export const textoPlantillaSchema = textoSchema(LARGO_PLANTILLA).superRefine((texto, ctx) => {
  const conocidos: readonly string[] = MARCADORES_PLANTILLA;
  for (const [marcador] of texto.matchAll(/\{[^{}]*\}/g)) {
    if (!conocidos.includes(marcador)) {
      ctx.addIssue({ code: 'custom', message: `Marcador desconocido: ${marcador}` });
    }
  }
});

/** `PUT /delivery/mensajes`: de 1 a 4 plantillas sin repetir tipo; `texto` `null` vuelve al texto por defecto. */
export const plantillasEntradaSchema = z.strictObject({
  plantillas: z
    .array(z.strictObject({ tipo: tipoPlantillaSchema, texto: textoPlantillaSchema.nullable() }))
    .min(1)
    .max(TIPOS_PLANTILLA.length)
    .superRefine((plantillas, ctx) => {
      const vistos = new Set<string>();
      plantillas.forEach((plantilla, indice) => {
        if (vistos.has(plantilla.tipo)) {
          ctx.addIssue({ code: 'custom', message: 'Tipo repetido', path: [indice, 'tipo'] });
        }
        vistos.add(plantilla.tipo);
      });
    }),
});

/** `GET` y `PUT /delivery/mensajes`: los cuatro tipos de la empresa. */
export const plantillasRespuestaSchema = z.object({
  plantillas: z.array(
    z.object({ tipo: tipoPlantillaSchema, texto: z.string(), porDefecto: z.boolean() }),
  ),
});

// ---------------------------------------------------------------------------------------------------
// Condiciones del pedido para el cliente (criterio 15). Todo estricto: nada de más sale.
// ---------------------------------------------------------------------------------------------------

/** `GET /publico/cartas/:empresaSlug/:sucursalSlug/condiciones-pedido`: sin WhatsApp, producto de envío ni ids. */
export const condicionesPedidoSchema = z.strictObject({
  recibePedidos: z.boolean(),
  motivo: motivoNoAceptaPedidosSchema.nullable(),
  recojo: z.boolean(),
  envio: z.boolean(),
  costoEnvio: z.strictObject({
    modo: modoCostoEnvioSchema,
    fijo: z.string().nullable(),
    distritos: z.array(z.strictObject({ nombre: z.string(), costo: z.string() })),
  }),
  pedidoMinimo: z.string().nullable(),
  formasPago: z.array(formaPagoPedidoSchema),
  tiempoEstimadoMinutos: z.number().int().nullable(),
});

// ---------------------------------------------------------------------------------------------------
// Lo que manda el cliente o el cajero: líneas, cliente, entrega y pago (criterios 16, 18, 53 y 54)
// ---------------------------------------------------------------------------------------------------

/**
 * Una línea del pedido: `modificadorIds` es obligatorio (lista vacía si no hay), de hasta 30 y sin repetir; `cantidad`,
 * entera de 1 a `cantidadMaxima` (20 en la web, 999 por teléfono); `observacion`, de 1 a 140 o ausente.
 */
function lineaPedidoEntradaSchema(cantidadMaxima: number) {
  return z
    .strictObject({
      productoId: uuidSchema,
      modificadorIds: z.array(uuidSchema).max(MAXIMO_MODIFICADORES_LINEA),
      cantidad: z.number().int().min(1).max(cantidadMaxima),
      observacion: textoSchema(LARGO_NOTA_PEDIDO).optional(),
    })
    .superRefine((linea, ctx) => sinRepetir(linea.modificadorIds, ctx));
}

export const lineaPedidoWebEntradaSchema = lineaPedidoEntradaSchema(CANTIDAD_MAXIMA_PEDIDO_WEB);
export const lineaPedidoTelefonicoEntradaSchema = lineaPedidoEntradaSchema(CANTIDAD_MAXIMA_LINEA);

/** El cliente: nombre de 1 a 80 y teléfono (la regla del celular o del fijo la aplica el servicio). */
export const clientePedidoEntradaSchema = z.strictObject({
  nombre: textoSchema(80),
  telefono: telefonoEscritoSchema,
});

/** Dónde se entrega un `ENVIO`: dirección y referencia de 1 a 200; el distrito (1 a 60) lo exige el modo `POR_DISTRITO`. */
export const entregaEntradaSchema = z.strictObject({
  direccion: textoSchema(200),
  referencia: textoSchema(200),
  distrito: textoSchema(60).optional(),
});

/** La forma de pago; `pagaCon` solo con `EFECTIVO` (criterio 18). */
export const pagoPedidoEntradaSchema = z
  .strictObject({
    forma: formaPagoPedidoSchema,
    pagaCon: pagaConSchema.optional(),
  })
  .superRefine((pago, ctx) => {
    if (pago.forma !== 'EFECTIVO' && pago.pagaCon !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'Solo el pago en efectivo lleva "paga con"',
        path: ['pagaCon'],
      });
    }
  });

/**
 * `POST /publico/cartas/:empresaSlug/:sucursalSlug/pedidos` (criterio 16): unión por `tipo`. `RECOJO` no acepta `entrega`;
 * `ENVIO` la exige. `id` lo genera el navegador al pulsar "Enviar pedido" y se conserva hasta una respuesta final
 * (réplica por id, criterio 25). `consentimiento` ausente o `false` es 422 `CONSENTIMIENTO_REQUERIDO`, no 400
 * (criterio 18): por eso es opcional aquí.
 */
export const pedidoWebEntradaSchema = z.discriminatedUnion('tipo', [
  z.strictObject({
    id: uuidSchema,
    tipo: z.literal('RECOJO'),
    lineas: z.array(lineaPedidoWebEntradaSchema).min(1).max(MAXIMO_LINEAS_PEDIDO_WEB),
    cliente: clientePedidoEntradaSchema,
    pago: pagoPedidoEntradaSchema,
    ruc: rucSchema.optional(),
    nota: textoSchema(LARGO_NOTA_PEDIDO).optional(),
    consentimiento: z.boolean().optional(),
  }),
  z.strictObject({
    id: uuidSchema,
    tipo: z.literal('ENVIO'),
    lineas: z.array(lineaPedidoWebEntradaSchema).min(1).max(MAXIMO_LINEAS_PEDIDO_WEB),
    cliente: clientePedidoEntradaSchema,
    entrega: entregaEntradaSchema,
    pago: pagoPedidoEntradaSchema,
    ruc: rucSchema.optional(),
    nota: textoSchema(LARGO_NOTA_PEDIDO).optional(),
    consentimiento: z.boolean().optional(),
  }),
]);

/**
 * `POST /pedidos` (criterio 53): lo mismo con hasta 50 líneas de hasta 999, `costoEnvio` (obligatorio con `A_COORDINAR`,
 * lo comprueba el servicio) y `tiempoEstimadoMinutos`. `consentimiento` es obligatorio pero puede ser `false` (criterio 54).
 */
export const pedidoTelefonicoEntradaSchema = z.discriminatedUnion('tipo', [
  z.strictObject({
    id: uuidSchema,
    tipo: z.literal('RECOJO'),
    lineas: z.array(lineaPedidoTelefonicoEntradaSchema).min(1).max(MAXIMO_LINEAS_ENVIO),
    cliente: clientePedidoEntradaSchema,
    pago: pagoPedidoEntradaSchema,
    ruc: rucSchema.optional(),
    nota: textoSchema(LARGO_NOTA_PEDIDO).optional(),
    costoEnvio: costoEnvioMontoSchema.optional(),
    tiempoEstimadoMinutos: tiempoEstimadoSchema.optional(),
    consentimiento: z.boolean(),
  }),
  z.strictObject({
    id: uuidSchema,
    tipo: z.literal('ENVIO'),
    lineas: z.array(lineaPedidoTelefonicoEntradaSchema).min(1).max(MAXIMO_LINEAS_ENVIO),
    cliente: clientePedidoEntradaSchema,
    entrega: entregaEntradaSchema,
    pago: pagoPedidoEntradaSchema,
    ruc: rucSchema.optional(),
    nota: textoSchema(LARGO_NOTA_PEDIDO).optional(),
    costoEnvio: costoEnvioMontoSchema.optional(),
    tiempoEstimadoMinutos: tiempoEstimadoSchema.optional(),
    consentimiento: z.boolean(),
  }),
]);

// ---------------------------------------------------------------------------------------------------
// Lo que ve el cliente (criterios 16, 24, 31 y 32). Todo estricto: nada de más sale.
// ---------------------------------------------------------------------------------------------------

const whatsappUrlSchema = z.strictObject({ url: z.string() });

/** Una línea del pedido tal como la vio el cliente (criterio 16). */
export const lineaPedidoPublicaSchema = z.strictObject({
  nombre: z.string(),
  modificadores: z.array(z.string()),
  cantidad: z.number().int(),
  observacion: z.string().nullable(),
  precioUnitario: z.string(),
  total: z.string(),
});

/** `POST /publico/cartas/:empresaSlug/:sucursalSlug/pedidos` (criterio 16): siempre `PENDIENTE`, también en una réplica. */
export const pedidoPublicoSchema = z.strictObject({
  id: uuidSchema,
  numero: z.number().int(),
  tipo: tipoPedidoSchema,
  estado: z.literal('PENDIENTE'),
  creadoEn: instanteSchema,
  venceEn: instanteSchema,
  lineas: z.array(lineaPedidoPublicaSchema),
  subtotal: z.string(),
  /** `null` si el envío está por coordinar. */
  costoEnvio: z.string().nullable(),
  envioPorCoordinar: z.boolean(),
  total: z.string(),
  /** `null` sin "paga con" o con el envío por coordinar. */
  vueltoEstimado: z.string().nullable(),
  whatsapp: whatsappUrlSchema,
});

/** `GET /publico/cartas/:empresaSlug/:sucursalSlug/pedidos/:id` (criterio 32): sin el motivo de un rechazo ni nombres. */
export const estadoPedidoPublicoSchema = z.strictObject({
  id: uuidSchema,
  numero: z.number().int(),
  tipo: tipoPedidoSchema,
  estado: estadoVistoPorClienteSchema,
  venceEn: instanteSchema,
  total: z.string(),
  tiempoEstimadoMinutos: z.number().int().nullable(),
  whatsapp: whatsappUrlSchema,
});

// ---------------------------------------------------------------------------------------------------
// La bandeja (criterios 33 y 34)
// ---------------------------------------------------------------------------------------------------

/** Una fila de la bandeja (criterio 33). `saldo` solo en los pedidos en curso (con cuenta). */
export const pedidoResumenSchema = z.object({
  ordenId: uuidSchema,
  numero: z.number().int(),
  tipo: tipoOrdenSchema,
  canal: canalOrdenSchema,
  estado: estadoOrdenSchema,
  cliente: z.object({ nombre: z.string(), telefono: z.string() }),
  distrito: z.string().nullable(),
  total: z.string(),
  saldo: z.string().nullable(),
  creadoEn: instanteSchema,
  venceEn: instanteSchema.nullable(),
  confirmadoEn: instanteSchema.nullable(),
});

/** `GET /pedidos` (criterio 33). `ahora` es la hora de la API, para calcular "vence en" sin fiarse del equipo. */
export const bandejaRespuestaSchema = z.object({
  ahora: instanteSchema,
  porConfirmar: z.array(pedidoResumenSchema),
  enCurso: z.array(pedidoResumenSchema),
  recientes: z.array(pedidoResumenSchema),
});

const modificadorDeLineaSchema = z.object({
  id: uuidSchema,
  nombre: z.string(),
  precioExtra: z.string(),
});

/**
 * Una línea del pedido en el detalle (criterio 34). `posicion` cuenta desde 0. En un pedido web pendiente trae el
 * `precioCliente` que vio el cliente y la `revision` con el precio de hoy; en los demás casos, `null`.
 */
export const lineaDePedidoSchema = z.object({
  posicion: z.number().int().min(0),
  productoId: uuidSchema,
  nombre: z.string(),
  modificadores: z.array(modificadorDeLineaSchema),
  cantidad: z.number().int(),
  observacion: z.string().nullable(),
  precioCliente: z.string().nullable(),
  revision: revisionLineaSchema.nullable(),
});

/** Los datos de entrega de un pedido (criterio 34). `consentimiento` es `null` si no se dio. */
export const entregaDetalleSchema = z.object({
  nombre: z.string(),
  telefono: z.string(),
  celular: z.boolean(),
  direccion: z.string().nullable(),
  referencia: z.string().nullable(),
  distrito: z.string().nullable(),
  formaPago: formaPagoPedidoSchema,
  pagaCon: z.string().nullable(),
  vueltoEstimado: z.string().nullable(),
  ruc: z.string().nullable(),
  nota: z.string().nullable(),
  costoEnvio: z.string().nullable(),
  modoCostoEnvio: modoCostoEnvioSchema,
  tiempoEstimadoMinutos: z.number().int().nullable(),
  consentimiento: z.object({ version: z.string(), en: instanteSchema }).nullable(),
});

/** `GET /pedidos/:id` y el `pedido` de confirmar, rechazar, registrar y agregar el costo de envío (criterio 34). */
export const pedidoDetalleSchema = z.object({
  ordenId: uuidSchema,
  numero: z.number().int(),
  tipo: tipoOrdenSchema,
  canal: canalOrdenSchema,
  estado: estadoOrdenSchema,
  creadoEn: instanteSchema,
  venceEn: instanteSchema.nullable(),
  entrega: entregaDetalleSchema,
  clienteConocido: z
    .object({
      id: uuidSchema,
      pedidosConfirmados: z.number().int(),
      ultimoPedidoEn: instanteSchema.nullable(),
    })
    .nullable(),
  lineas: z.array(lineaDePedidoSchema),
  /** Lo que vio el cliente al pedir; `null` en un pedido por teléfono. */
  subtotalCliente: z.string().nullable(),
  totalCliente: z.string().nullable(),
  /** Con los precios de ahora (las líneas disponibles mientras está pendiente; la cuenta después). */
  subtotalActual: z.string(),
  totalActual: z.string(),
  confirmado: z.object({ por: personaRefSchema.nullable(), en: instanteSchema }).nullable(),
  rechazado: z
    .object({ por: personaRefSchema.nullable(), en: instanteSchema, motivo: z.string() })
    .nullable(),
  /** Desde que se confirma (por `CuentasDePedidos` de 006). */
  cuenta: z.object({ total: z.string(), saldo: z.string(), cobrado: z.string() }).nullable(),
  /** `null` si lo creó el actor `carta-web` o una sesión de soporte. */
  creadoPor: personaRefSchema.nullable(),
});

// ---------------------------------------------------------------------------------------------------
// Confirmar, rechazar, costo de envío, ticket y mensajes (criterios 36, 41, 47, 60, 63 y 67)
// ---------------------------------------------------------------------------------------------------

/** Una línea que el cajero deja en el pedido al confirmar: `posicion` de una línea del pedido y `cantidad` de 1 a 999. */
export const lineaConfirmacionEntradaSchema = z.strictObject({
  posicion: z.number().int().min(0),
  cantidad: z.number().int().min(1).max(CANTIDAD_MAXIMA_LINEA),
});

/**
 * `POST /pedidos/:id/confirmacion` (criterio 36): de 1 a 30 líneas (las que faltan son las que el cajero quitó). El
 * producto, los modificadores y la observación salen del pedido: no se aceptan. Que la posición exista y no se repita
 * lo comprueba el servicio (422 `DATOS_INVALIDOS` con `campos`). `costoEnvio` solo con `A_COORDINAR` (criterio 39).
 */
export const confirmacionEntradaSchema = z.strictObject({
  lineas: z.array(lineaConfirmacionEntradaSchema).min(1).max(MAXIMO_LINEAS_PEDIDO_WEB),
  costoEnvio: costoEnvioMontoSchema.optional(),
  tiempoEstimadoMinutos: tiempoEstimadoSchema.optional(),
});

/** Un mensaje de WhatsApp para el cliente: el texto de la plantilla y el enlace a su celular (`null` con un fijo). */
export const mensajeAlClienteSchema = z.object({
  tipo: tipoPlantillaSchema,
  texto: z.string(),
  url: z.string().nullable(),
});

/** Qué pasó con el papel del ticket del pedido (criterio 63). */
export const impresionPedidoSchema = z.enum(['EN_COLA', 'SIN_IMPRESORA']);

/** `POST /pedidos/:id/confirmacion` (criterio 36). `mensaje` es siempre `CONFIRMADO`. */
export const confirmacionRespuestaSchema = z.object({
  pedido: pedidoDetalleSchema,
  envio: envioRespuestaSchema,
  mensaje: mensajeAlClienteSchema,
  impresion: impresionPedidoSchema,
  trabajoId: uuidSchema.nullable(),
});

/** `POST /pedidos/:id/rechazo` (criterio 47): el motivo, de 1 a 140 caracteres, es obligatorio. */
export const rechazoEntradaSchema = z.strictObject({ motivo: textoSchema(LARGO_NOTA_PEDIDO) });

/** `POST /pedidos/:id/rechazo` (criterio 47). `mensaje` es siempre `RECHAZADO`. */
export const rechazoRespuestaSchema = z.object({
  pedido: pedidoDetalleSchema,
  mensaje: mensajeAlClienteSchema,
});

/** `POST /pedidos/:id/costo-envio` (criterio 60): de `"0.01"` a `"999.99"`. */
export const costoEnvioEntradaSchema = z.strictObject({ costoEnvio: costoEnvioPositivoSchema });

/** `POST /pedidos/:id/ticket` (criterio 63). */
export const ticketPedidoRespuestaSchema = z.object({
  trabajoId: uuidSchema.nullable(),
  impresion: impresionPedidoSchema,
});

/** `GET /pedidos/:id/mensajes` (criterio 67): las cuatro plantillas llenas con los datos del pedido. */
export const mensajesRespuestaSchema = z.object({ mensajes: z.array(mensajeAlClienteSchema) });

// ---------------------------------------------------------------------------------------------------
// Pedido por teléfono y clientes (criterios 52 y 53)
// ---------------------------------------------------------------------------------------------------

/** `POST /pedidos` (criterio 53). `mensaje` es `null` con un teléfono fijo. */
export const registroTelefonicoRespuestaSchema = z.object({
  pedido: pedidoDetalleSchema,
  envio: envioRespuestaSchema,
  mensaje: mensajeAlClienteSchema.nullable(),
  impresion: impresionPedidoSchema,
  trabajoId: uuidSchema.nullable(),
});

/** `GET /clientes?telefono=` (criterio 52): búsqueda exacta, nunca listas ni búsquedas parciales. */
export const clienteConsultaSchema = z.strictObject({ telefono: telefonoEscritoSchema });

export const direccionDeClienteSchema = z.object({
  id: uuidSchema,
  direccion: z.string(),
  referencia: z.string(),
  distrito: z.string().nullable(),
  usadaEn: instanteSchema,
});

/** El cliente de la empresa con ese teléfono: hasta 5 direcciones, de la más reciente a la más antigua (criterio 52). */
export const clienteRespuestaSchema = z.object({
  id: uuidSchema,
  nombre: z.string(),
  telefono: z.string(),
  direcciones: z.array(direccionDeClienteSchema),
  pedidosConfirmados: z.number().int(),
  ultimoPedidoEn: instanteSchema.nullable(),
});

// ---------------------------------------------------------------------------------------------------
// Eventos en tiempo real (criterios 30, 45, 48, 57 y 75). Van a la sala de la sucursal, con menos de 4 KB y sin datos
// personales.
// ---------------------------------------------------------------------------------------------------

export const eventoPedidoNuevoDatosSchema = z.object({
  ordenId: uuidSchema,
  numero: z.number().int(),
  tipo: tipoOrdenSchema,
});

export const eventoPedidoCambioDatosSchema = z.object({
  ordenId: uuidSchema,
  estado: estadoOrdenSchema,
});

export const eventoPedidoNuevoSchema = eventoDeSucursal(
  'pedido.nuevo',
  eventoPedidoNuevoDatosSchema,
);
export const eventoPedidoCambioSchema = eventoDeSucursal(
  'pedido.cambio',
  eventoPedidoCambioDatosSchema,
);

export type CostoEnvioConfigEntrada = z.input<typeof costoEnvioConfigEntradaSchema>;
export type CostoEnvioRespuesta = z.infer<typeof costoEnvioRespuestaSchema>;
export type DeliverySucursalEntrada = z.input<typeof deliverySucursalEntradaSchema>;
export type DeliverySucursalRespuesta = z.infer<typeof deliverySucursalRespuestaSchema>;
export type CondicionesInternas = z.infer<typeof condicionesInternasSchema>;
export type PlantillasEntrada = z.input<typeof plantillasEntradaSchema>;
export type PlantillasRespuesta = z.infer<typeof plantillasRespuestaSchema>;
export type CondicionesPedido = z.infer<typeof condicionesPedidoSchema>;
export type PedidoWebEntrada = z.input<typeof pedidoWebEntradaSchema>;
export type PedidoWebEntradaValidada = z.output<typeof pedidoWebEntradaSchema>;
export type PedidoTelefonicoEntrada = z.input<typeof pedidoTelefonicoEntradaSchema>;
export type PedidoTelefonicoEntradaValidada = z.output<typeof pedidoTelefonicoEntradaSchema>;
export type PedidoPublico = z.infer<typeof pedidoPublicoSchema>;
export type EstadoPedidoPublicoRespuesta = z.infer<typeof estadoPedidoPublicoSchema>;
export type PedidoResumen = z.infer<typeof pedidoResumenSchema>;
export type BandejaRespuesta = z.infer<typeof bandejaRespuestaSchema>;
export type LineaDePedido = z.infer<typeof lineaDePedidoSchema>;
export type PedidoDetalle = z.infer<typeof pedidoDetalleSchema>;
export type ConfirmacionEntrada = z.input<typeof confirmacionEntradaSchema>;
export type ConfirmacionRespuesta = z.infer<typeof confirmacionRespuestaSchema>;
export type MensajeAlCliente = z.infer<typeof mensajeAlClienteSchema>;
export type RechazoEntrada = z.input<typeof rechazoEntradaSchema>;
export type RechazoRespuesta = z.infer<typeof rechazoRespuestaSchema>;
export type CostoEnvioEntrada = z.input<typeof costoEnvioEntradaSchema>;
export type TicketPedidoRespuesta = z.infer<typeof ticketPedidoRespuestaSchema>;
export type MensajesRespuesta = z.infer<typeof mensajesRespuestaSchema>;
export type RegistroTelefonicoRespuesta = z.infer<typeof registroTelefonicoRespuestaSchema>;
export type ClienteConsulta = z.input<typeof clienteConsultaSchema>;
export type ClienteRespuesta = z.infer<typeof clienteRespuestaSchema>;
export type EventoPedidoNuevo = z.infer<typeof eventoPedidoNuevoSchema>;
export type EventoPedidoCambio = z.infer<typeof eventoPedidoCambioSchema>;
