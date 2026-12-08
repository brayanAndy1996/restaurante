import { ESTADOS_LLAMADO, ESTADOS_ORDEN, MEDIOS_PAGO } from '@restaurante/dominio';
import { z } from 'zod';
import { seQuitaSchema, usadoEnSchema } from './carta';
import { uuidSchema } from './comunes';

/** Códigos de error que devuelve la API en el cuerpo de las respuestas de error. */
export const CODIGOS_ERROR = [
  'DATOS_INVALIDOS',
  'EMPRESA_NO_RESUELTA',
  'NO_ENCONTRADO',
  'CONFLICTO',
  'EMISOR_INVALIDO',
  'CUERPO_DEMASIADO_GRANDE',
  'NO_AUTENTICADO',
  'PROHIBIDO',
  'METODO_NO_PERMITIDO',
  'TIPO_NO_SOPORTADO',
  'DEMASIADAS_PETICIONES',
  'PETICION_INVALIDA',
  'ERROR_INTERNO',
  // Sección "Plataforma y acceso" (historia 002).
  'CREDENCIALES_INVALIDAS',
  'SESION_EXPIRADA',
  'EQUIPO_NO_RECONOCIDO',
  'BLOQUEO_TEMPORAL',
  'FUERA_DE_HORARIO',
  'CAMBIO_CONTRASENA_REQUERIDO',
  'CLAVE_INVALIDA',
  'CLAVE_REQUERIDA',
  'AUTORIZACION_INVALIDA',
  'CLAVE_INNECESARIA',
  'SUCURSAL_NO_ELEGIDA',
  'SUCURSAL_INVALIDA',
  'SUCURSAL_SUSPENDIDA',
  'MODULO_NO_INCLUIDO',
  'ULTIMO_ADMINISTRADOR',
  'PLAN_INVALIDO',
  'CLAVE_IDEMPOTENCIA_REUTILIZADA',
  // Sección "Carta" (historia 003).
  'REFERENCIA_INVALIDA',
  'EN_USO',
  'CONFIRMACION_REQUERIDA',
  'FOTO_INVALIDA',
  'PRODUCTO_NO_VENDIBLE',
  'SELECCION_INVALIDA',
  // Sección "Salón, Cocina e Impresión" (historia 004, entrega 3a).
  'MESA_OCUPADA',
  'ORDEN_NO_ABIERTA',
  'ORDEN_SIN_CONSUMO',
  'ORDEN_CON_CONSUMO',
  'NADA_QUE_MARCHAR',
  'ITEM_NO_ANULABLE',
  'TRANSICION_INVALIDA',
  'MONTO_FUERA_DE_RANGO',
  // Entrega 3b (impresión): la vinculación del puente y la reimpresión sin impresora.
  'VINCULACION_INVALIDA',
  'SIN_IMPRESORA',
  // Falta una configuración del servidor (por ejemplo la URL pública de la API para el QR del puente): 503.
  'CONFIGURACION_INCOMPLETA',
  // Sección "Carta web y pedido desde la mesa" (historia 005). `FUERA_DE_HORARIO` ya existe (002): la mesa también
  // lo usa cuando el local está cerrado (criterio 35).
  'LLAMADO_PENDIENTE',
  'DEMASIADOS_LLAMADOS',
  'LLAMADO_TOMADO',
  'LLAMADO_VENCIDO',
  'LLAMADO_CERRADO',
  'MESA_LIBRE',
  'MESA_SIN_CUENTA',
  'CARTA_WEB_SIN_CONFIGURAR',
  // Sección "Caja, cobro y comprobantes" (historia 006, entrega 6a). 409:
  'TURNO_YA_ABIERTO',
  'TURNO_CERRADO',
  'TURNO_AJENO',
  'CIERRE_BLOQUEADO',
  'CUENTA_CAMBIO',
  'CUENTA_EN_COBRO',
  'CUENTA_COBRADA_EN_PARTE',
  'NADA_QUE_COBRAR',
  'SIN_SERIE',
  'SERIE_AGOTADA',
  'TASA_IGV_NO_CONFIGURADA',
  // 422:
  'DIFERENCIA_SIN_MOTIVO',
  'DESCUENTO_INVALIDO',
  'CORTESIA_INVALIDA',
  'PARTE_INVALIDA',
  'PAGOS_NO_CUADRAN',
  'COMPROBANTE_NO_PERMITIDO',
  'CLIENTE_REQUERIDO',
  // Entrega 6b (facturación electrónica). 409:
  'ENVIO_TERMINADO',
  'COMPROBANTE_NO_RECHAZADO',
  'YA_REEMPLAZADO',
  'COMPROBANTE_NO_ACEPTADO',
  'COMPROBANTE_ANULADO',
  'NOTA_CREDITO_CAMBIO',
  'PDF_NO_DISPONIBLE',
  'PSE_NO_CONFIGURADO',
  'MODO_PSE_INVALIDO',
  // 422:
  'NOTA_CREDITO_INVALIDA',
  'NADA_QUE_ACREDITAR',
  'DEVOLUCION_INVALIDA',
  // 404 y 503:
  'RUC_NO_ENCONTRADO',
  'PADRON_NO_DISPONIBLE',
  // Sección "Inventario" (historia 007, entrega 7a). 422:
  'STOCK_INSUFICIENTE',
  'CANTIDAD_FUERA_DE_RANGO',
  // Sección "Para llevar y delivery" (historia 008, entrega 8a). `FUERA_DE_HORARIO` ya existe (002) y lo usa también el
  // pedido web. 409:
  'PEDIDOS_NO_DISPONIBLES',
  'PEDIDO_PENDIENTE',
  'PEDIDO_VENCIDO',
  'PEDIDO_CERRADO',
  'PRODUCTO_ENVIO_NO_CONFIGURADO',
  'ORDEN_SIN_MESA',
  // 422:
  'CONSENTIMIENTO_REQUERIDO',
  'MODALIDAD_NO_DISPONIBLE',
  'DISTRITO_SIN_COBERTURA',
  'PEDIDO_MINIMO',
  'PAGA_CON_INSUFICIENTE',
  'COSTO_ENVIO_REQUERIDO',
  // 429 (con `reintentarEnSegundos` y `Retry-After`):
  'DEMASIADOS_PEDIDOS',
  // Sección "Reportes" (historia 009, entrega 9b). 422: la exportación a Excel pasa del tope de filas (criterio 70).
  'EXPORTACION_DEMASIADO_GRANDE',
  // Entrega 9c. 429 (con `reintentarEnSegundos` y `Retry-After`): ya hay las exportaciones simultáneas permitidas por
  // instancia (criterio 86). 503: una sentencia de la exportación pasó el tope de tiempo (criterio 90).
  'EXPORTACION_OCUPADA',
  'EXPORTACION_DEMORADA',
] as const;

export const codigoErrorSchema = z.enum(CODIGOS_ERROR);

/** Un campo con problemas (`DATOS_INVALIDOS`); `campo` usa puntos para anidar: `sucursales.0.ruc`. */
export const campoErrorSchema = z.object({
  campo: z.string(),
  mensaje: z.string(),
});

export const errorRespuestaSchema = z.object({
  codigo: z.string(),
  mensaje: z.string(),
  campos: z.array(campoErrorSchema).optional(),
  /**
   * Solo en `BLOQUEO_TEMPORAL`, `DEMASIADOS_LLAMADOS`, `DEMASIADOS_PEDIDOS` y `EXPORTACION_OCUPADA` (429): segundos
   * que faltan; también va en la cabecera `Retry-After`.
   */
  reintentarEnSegundos: z.number().int().nonnegative().optional(),
  /** Solo en `EN_USO` de un cambio de tipo (criterio 10c de 003): dónde se usa el producto. */
  usadoEn: usadoEnSchema.optional(),
  /** Solo en `CONFIRMACION_REQUERIDA` (criterio 10b de 003): lo que el cambio de tipo quitaría. */
  seQuita: seQuitaSchema.optional(),
  /**
   * Solo en `MESA_OCUPADA` (la orden que ocupa la mesa) y en `ORDEN_NO_ABIERTA` cuando la orden se unió a otra
   * (la orden a la que se unió): para que la PWA lleve a la persona ahí (criterios 11 y 29 de 004).
   */
  ordenId: uuidSchema.optional(),
  /** Solo en `YA_REEMPLAZADO` (criterio 134 de 006): el comprobante que ya reemplazó al rechazado. */
  comprobanteId: uuidSchema.optional(),
  /** Solo en `TURNO_YA_ABIERTO` (criterio 26 de 006): el turno que ya está abierto. */
  turnoId: uuidSchema.optional(),
  /** Solo en `CUENTA_CAMBIO` (criterios 49 y 57 de 006): la versión actual de la cuenta. */
  version: z.number().int().optional(),
  /** Solo en `CIERRE_BLOQUEADO` (criterio 33 de 006): cuántas órdenes siguen abiertas. */
  ordenes: z.number().int().nonnegative().optional(),
  /**
   * Solo en `DIFERENCIA_SIN_MOTIVO` (criterios 31 y 32 de 006): los medios que no cuadran y no traen motivo, en el
   * orden de `MEDIOS_PAGO`; sin esperado, contado ni diferencia (decisión del usuario: el aviso no lleva montos).
   */
  diferencias: z.array(z.object({ medio: z.enum(MEDIOS_PAGO) })).optional(),
  /** Solo en `RUC_NO_ENCONTRADO` (criterio 139 de 006): el instante de la carga activa del padrón (igual que `padronAl` del 200). */
  padronAl: z.string().optional(),
  /**
   * Solo en `STOCK_INSUFICIENTE` (criterios 6, 12 y 40 de 007): lo que no alcanza, ordenado por nombre y luego por
   * producto; `disponible` es el saldo vigente si es positivo y 0 si no, y `pedido` lo que la operación necesitaba.
   */
  faltantes: z
    .array(
      z.object({
        productoId: uuidSchema,
        nombre: z.string(),
        disponible: z.number().int().nonnegative(),
        pedido: z.number().int().positive(),
      }),
    )
    .optional(),
  /** Solo en `LLAMADO_TOMADO` (criterio 43 de 005): quién ya está atendiendo el llamado. */
  atendidoPor: z.object({ id: uuidSchema, nombre: z.string() }).optional(),
  /**
   * Solo en `LLAMADO_CERRADO` (criterios 44 y 53 de 005): el estado en que quedó el llamado; y en `PEDIDO_CERRADO`
   * (criterios 42, 43 y 47 de 008): el estado en que quedó la orden del pedido.
   */
  estado: z.union([z.enum(ESTADOS_LLAMADO), z.enum(ESTADOS_ORDEN)]).optional(),
  /** Solo en `PEDIDO_MINIMO` (criterio 19 de 008): lo que falta para el pedido mínimo, como monto con 2 decimales. */
  faltante: z.string().optional(),
  /** Solo en `PEDIDO_CERRADO` (criterio 42 de 008): quién confirmó el pedido, si lo confirmó otra persona. */
  confirmadoPor: z.object({ id: uuidSchema, nombre: z.string() }).optional(),
});

export type CodigoError = z.infer<typeof codigoErrorSchema>;
export type CampoError = z.infer<typeof campoErrorSchema>;
export type ErrorRespuesta = z.infer<typeof errorRespuestaSchema>;
