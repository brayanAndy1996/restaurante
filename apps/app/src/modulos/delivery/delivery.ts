import {
  bandejaRespuestaSchema,
  clienteRespuestaSchema,
  condicionesInternasSchema,
  confirmacionRespuestaSchema,
  mensajesRespuestaSchema,
  pedidoDetalleSchema,
  rechazoRespuestaSchema,
  registroTelefonicoRespuestaSchema,
  ticketPedidoRespuestaSchema,
  type ClienteRespuesta,
  type CondicionesInternas,
  type ConfirmacionEntrada,
  type ConfirmacionRespuesta,
  type CostoEnvioEntrada,
  type MensajesRespuesta,
  type PedidoDetalle,
  type PedidoResumen,
  type PedidoTelefonicoEntrada,
  type RechazoEntrada,
  type RechazoRespuesta,
  type RegistroTelefonicoRespuesta,
  type TicketPedidoRespuesta,
} from '@restaurante/contratos';
import { api, consultarSiCambio, type ConsultaCondicional } from '../../lib/api';
import type { ExtraDeEscritura } from '../../lib/envios';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';

/**
 * La bandeja de pedidos web y por teléfono en la PWA (008, criterios 86 a 92): la lectura de la bandeja y del
 * detalle, confirmar, rechazar, agregar el costo de envío después, el ticket, los mensajes, la búsqueda del
 * cliente y el registro por teléfono. Los montos los calcula `packages/dominio/delivery/montos`; aquí solo se
 * llama a la API y se muestran.
 */

/** Ruta de la bandeja (criterio 86): segmento "Pedidos" dentro de Caja. */
export const RUTA_DE_BANDEJA = '/caja/pedidos';
/** Ruta del pedido por teléfono (criterio 91). */
export const RUTA_DE_PEDIDO_TELEFONICO = '/caja/pedidos/telefono';
/** Ruta del detalle de un pedido (criterios 89 y 90). */
export const rutaDePedido = (ordenId: string): string => `/caja/pedidos/${ordenId}`;

export const claveBandeja = (sucursalId: string) =>
  [...CLAVES_TIEMPO_REAL.pedidos, 'bandeja', sucursalId] as const;
export const claveDetallePedido = (pedidoId: string) =>
  [...CLAVES_TIEMPO_REAL.pedidos, 'detalle', pedidoId] as const;
export const claveCondicionesPedido = () =>
  [...CLAVES_TIEMPO_REAL.pedidos, 'condiciones'] as const;
export const claveMensajesPedido = (pedidoId: string) =>
  [...CLAVES_TIEMPO_REAL.pedidos, 'mensajes', pedidoId] as const;
export const claveClientePorTelefono = (telefono: string) =>
  [...CLAVES_TIEMPO_REAL.pedidos, 'cliente', telefono] as const;

/** `GET /pedidos` con `If-None-Match` (criterio 88): si nada cambió, 304 y no se baja el cuerpo. */
export const consultarBandeja = (
  etag: string | null,
  segundoPlano: boolean,
  senal?: AbortSignal,
) =>
  consultarSiCambio('/pedidos', {
    esquema: bandejaRespuestaSchema,
    etag,
    ...(segundoPlano ? { segundoPlano: true, reintentos: 1 } : {}),
    ...(senal ? { senal } : {}),
  });

/** `GET /pedidos/:id` con la revisión de cada línea (criterio 34). */
export const consultarDetallePedido = (
  pedidoId: string,
  segundoPlano: boolean,
  senal?: AbortSignal,
) =>
  api.get(`/pedidos/${pedidoId}`, {
    esquema: pedidoDetalleSchema,
    ...(segundoPlano ? { segundoPlano: true, reintentos: 1 } : {}),
    ...(senal ? { senal } : {}),
  });

/** `GET /delivery/condiciones` (criterio 4): modalidades, costo de envío y formas de pago de la sucursal activa. */
export const consultarCondicionesPedido = (
  senal?: AbortSignal,
): Promise<ConsultaCondicional<CondicionesInternas>> =>
  consultarSiCambio('/delivery/condiciones', {
    esquema: condicionesInternasSchema,
    ...(senal ? { senal } : {}),
  });

/** Confirmar un pedido pendiente (criterio 36): IK obligatoria. */
export const confirmarPedido = (
  pedidoId: string,
  entrada: ConfirmacionEntrada,
  extra: ExtraDeEscritura,
): Promise<ConfirmacionRespuesta> =>
  api.post(`/pedidos/${pedidoId}/confirmacion`, entrada, {
    esquema: confirmacionRespuestaSchema,
    ...extra,
  });

/** Rechazar un pedido pendiente (criterio 47): IK obligatoria. */
export const rechazarPedido = (
  pedidoId: string,
  entrada: RechazoEntrada,
  extra: ExtraDeEscritura,
): Promise<RechazoRespuesta> =>
  api.post(`/pedidos/${pedidoId}/rechazo`, entrada, { esquema: rechazoRespuestaSchema, ...extra });

/** Agregar el costo de envío después de confirmar (criterio 60): IK obligatoria. */
export const agregarCostoEnvio = (
  pedidoId: string,
  entrada: CostoEnvioEntrada,
  extra: ExtraDeEscritura,
): Promise<PedidoDetalle> =>
  api.post(`/pedidos/${pedidoId}/costo-envio`, entrada, { esquema: pedidoDetalleSchema, ...extra });

/** Reimprimir el ticket del pedido (criterio 63): IK obligatoria. */
export const imprimirTicketPedido = (
  pedidoId: string,
  extra: ExtraDeEscritura,
): Promise<TicketPedidoRespuesta> =>
  api.post(`/pedidos/${pedidoId}/ticket`, undefined, {
    esquema: ticketPedidoRespuestaSchema,
    ...extra,
  });

/** Los mensajes predefinidos de un pedido, listos para WhatsApp (criterio 67). */
export const consultarMensajesPedido = (
  pedidoId: string,
  senal?: AbortSignal,
): Promise<MensajesRespuesta> =>
  api.get(`/pedidos/${pedidoId}/mensajes`, {
    esquema: mensajesRespuestaSchema,
    ...(senal ? { senal } : {}),
  });

/** `GET /clientes?telefono=` (criterio 52): búsqueda exacta; 404 si no hay. */
export const buscarClientePorTelefono = (
  telefono: string,
  senal?: AbortSignal,
): Promise<ClienteRespuesta> =>
  api.get(`/clientes?telefono=${encodeURIComponent(telefono)}`, {
    esquema: clienteRespuestaSchema,
    ...(senal ? { senal } : {}),
  });

/** `POST /pedidos` (criterio 53): registrar un pedido por teléfono. IK obligatoria. */
export const registrarPedidoTelefonico = (
  entrada: PedidoTelefonicoEntrada,
  extra: ExtraDeEscritura,
): Promise<RegistroTelefonicoRespuesta> =>
  api.post('/pedidos', entrada, { esquema: registroTelefonicoRespuestaSchema, ...extra });

// --- Presentación -----------------------------------------------------------------------------------

/** "Delivery" o "Para recoger" (criterios 86 a 88); las demás órdenes no pasan por la bandeja. */
export const ETIQUETA_DE_TIPO_PEDIDO: Partial<Record<PedidoDetalle['tipo'], string>> = {
  DELIVERY: 'Delivery',
  PARA_LLEVAR: 'Para recoger',
};

const MS_POR_MINUTO = 60_000;

/** "vence en 12 min", "vence en menos de 1 min", "venció": con el reloj del servidor (criterio 88). */
export function textoDeVencimientoPedido(venceEn: string, ahoraMs: number): string {
  const falta = Date.parse(venceEn) - ahoraMs;
  if (falta <= 0) return 'venció';
  const minutos = Math.ceil(falta / MS_POR_MINUTO);
  return falta < MS_POR_MINUTO ? 'vence en menos de 1 min' : `vence en ${minutos} min`;
}

/** "Pedido web 1 · Delivery · S/ 59.80" (criterio 87): el banner del aviso global. */
export function textoDeAvisoDePedido(
  pedido: Pick<PedidoResumen, 'numero' | 'tipo' | 'total'>,
): string {
  const tipo = ETIQUETA_DE_TIPO_PEDIDO[pedido.tipo] ?? pedido.tipo;
  return `Pedido web ${pedido.numero} · ${tipo} · S/\u00a0${pedido.total}`;
}

