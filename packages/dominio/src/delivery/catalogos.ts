/**
 * Catálogos, límites y textos de "Para llevar y delivery" (historia 008, criterio 14). Son datos puros: los comparten la
 * API (validación y base de datos), los contratos (esquemas zod), la PWA y la carta web (etiquetas y formularios). Sin
 * `decimal.js`: lo importa la carta web en el navegador.
 */
import type { TipoOrden } from '../salon/catalogos';

/** Minutos que un pedido web `PENDIENTE` espera a que el cajero lo confirme antes de vencer (RF-46, criterio 6). */
export const MINUTOS_VENCIMIENTO_PEDIDO = 30;

/** Líneas que caben en un pedido web (criterio 16). */
export const MAXIMO_LINEAS_PEDIDO_WEB = 30;

/** Cantidad máxima de una línea de un pedido web (criterio 16). */
export const CANTIDAD_MAXIMA_PEDIDO_WEB = 20;

/** Largo máximo de la nota del pedido y de la observación de una línea (criterio 16). */
export const LARGO_NOTA_PEDIDO = 140;

/** Costo de envío más alto que se puede configurar o escribir (criterios 2 y 39). */
export const COSTO_ENVIO_MAXIMO = '999.99';

/** Límite de creación de pedidos web: `maximo` en una ventana de `ventanaMinutos`. Mismo contrato que `decidirLimite`. */
export interface LimiteDePedidos {
  maximo: number;
  ventanaMinutos: number;
}

/** Por conexión (huella de la IP) y sucursal: 5 pedidos en 30 minutos (criterio 27, pregunta 10). */
export const LIMITE_PEDIDOS_IP: LimiteDePedidos = { maximo: 5, ventanaMinutos: 30 };

/** Pedidos web `PENDIENTE` vigentes que tolera una sucursal antes de rechazar los nuevos (criterio 28, pregunta 10). */
export const MAXIMO_PENDIENTES_SUCURSAL = 30;

/** Direcciones que se guardan de un cliente: al pasar de 5 se borra la menos reciente (criterio 71). */
export const MAXIMO_DIRECCIONES_CLIENTE = 5;

/** Distritos que puede tener la lista de tarifas de una sucursal (criterio 2). */
export const MAXIMO_DISTRITOS_ENVIO = 60;

/** Formas de pago que el cliente indica en el pedido (criterio 2): solo ventas al contado (RNF-18). */
export const FORMAS_PAGO_PEDIDO = ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'] as const;
export type FormaPagoPedido = (typeof FORMAS_PAGO_PEDIDO)[number];

/** Cómo se cobra el envío: un monto fijo, una tarifa por distrito o lo fija el cajero al confirmar (criterio 9). */
export const MODOS_COSTO_ENVIO = ['FIJO', 'POR_DISTRITO', 'A_COORDINAR'] as const;
export type ModoCostoEnvio = (typeof MODOS_COSTO_ENVIO)[number];

/**
 * Tipo de pedido tal como lo dice el cliente y su orden: `RECOJO` es una orden `PARA_LLEVAR` y `ENVIO` una
 * `DELIVERY` (criterio 14).
 */
export const TIPOS_PEDIDO = { RECOJO: 'PARA_LLEVAR', ENVIO: 'DELIVERY' } as const satisfies Record<
  string,
  TipoOrden
>;
export type TipoPedido = keyof typeof TIPOS_PEDIDO;

/** Los dos tipos de pedido en el orden del catálogo (para `z.enum` y los formularios). */
export const CODIGOS_TIPO_PEDIDO = ['RECOJO', 'ENVIO'] as const satisfies readonly TipoPedido[];

/** Lo que impide que una sucursal reciba pedidos web, en el orden de `faltantes` (criterio 1). */
export const FALTANTES_DELIVERY = [
  'CARTA_NO_PUBLICADA',
  'MODULO_NO_INCLUIDO',
  'WHATSAPP',
  'HORARIO',
  'MODALIDAD',
  'PRODUCTO_ENVIO',
] as const;
export type FaltanteDelivery = (typeof FALTANTES_DELIVERY)[number];

/** Por qué una sucursal no acepta pedidos web ahora (criterios 8 y 15). */
export const MOTIVOS_NO_ACEPTA_PEDIDOS = ['NO_RECIBE_PEDIDOS', 'FUERA_DE_HORARIO'] as const;
export type MotivoNoAceptaPedidos = (typeof MOTIVOS_NO_ACEPTA_PEDIDOS)[number];

/** Estado de un pedido tal como lo ve el cliente (criterio 32). */
export const ESTADOS_PEDIDO_PUBLICO = [
  'PENDIENTE',
  'CONFIRMADO',
  'RECHAZADO',
  'VENCIDO',
  'ANULADO',
] as const;
export type EstadoPedidoPublico = (typeof ESTADOS_PEDIDO_PUBLICO)[number];

/** Por dónde dio su consentimiento un cliente (criterio 71). */
export const CANALES_CONSENTIMIENTO = ['WEB', 'TELEFONO'] as const;
export type CanalConsentimiento = (typeof CANALES_CONSENTIMIENTO)[number];

/** Los mensajes predefinidos que el cajero manda por WhatsApp (criterio 3, RF-49). */
export const TIPOS_PLANTILLA = [
  'CONFIRMADO',
  'RECHAZADO',
  'LISTO_PARA_RECOGER',
  'EN_CAMINO',
] as const;
export type TipoPlantilla = (typeof TIPOS_PLANTILLA)[number];

/** Los marcadores que admite una plantilla, con sus llaves (criterio 3). Uno desconocido es un error de datos. */
export const MARCADORES_PLANTILLA = [
  '{nombre}',
  '{numero}',
  '{total}',
  '{tiempo}',
  '{motivo}',
  '{restaurante}',
  '{sucursal}',
] as const;
export type MarcadorPlantilla = (typeof MARCADORES_PLANTILLA)[number];

/** Largo máximo del texto de una plantilla (criterio 3). */
export const LARGO_PLANTILLA = 500;

/** Los textos que se usan cuando la empresa no escribió el suyo (criterio 69). */
export const PLANTILLAS_POR_DEFECTO: Readonly<Record<TipoPlantilla, string>> = {
  CONFIRMADO:
    'Hola {nombre}, confirmamos tu pedido {numero} de {restaurante}. Total: S/ {total}. Estará listo en {tiempo}. ¡Gracias!',
  RECHAZADO:
    'Hola {nombre}, lo sentimos: no podemos atender tu pedido {numero} de {restaurante}. Motivo: {motivo}.',
  LISTO_PARA_RECOGER:
    'Hola {nombre}, tu pedido {numero} ya está listo para recoger en {restaurante} · {sucursal}.',
  EN_CAMINO: 'Hola {nombre}, tu pedido {numero} ya va en camino. Total a pagar: S/ {total}.',
};

/**
 * El texto con el que el cliente da su consentimiento para el tratamiento de sus datos (RF-43, Ley 29733, criterio
 * 70). `{restaurante}` es el nombre de la carta web. El texto definitivo depende de "Pendientes de validar" del diseño.
 */
export const TEXTO_CONSENTIMIENTO =
  'Acepto que {restaurante} use mis datos para atender este pedido y recordarlos en mis próximos pedidos, según su política de privacidad.';

/** La versión del texto anterior: se guarda con cada consentimiento (criterio 21). Cambia cuando cambia el texto. */
export const VERSION_CONSENTIMIENTO = '1';
