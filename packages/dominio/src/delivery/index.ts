// Entrada `@restaurante/dominio/delivery`: sin `decimal.js` (la carta web la carga en el navegador). Los montos
// están en `@restaurante/dominio/delivery/montos`.
export * from './catalogos';
export {
  ACCIONES_PEDIDO,
  estadoVigentePedido,
  siguienteEstadoPedido,
  venceEnPedido,
} from './estados';
export type { AccionPedido } from './estados';
export { aceptaPedidosWeb, modalidadesDisponibles } from './aceptacion';
export type {
  ConfigDeliveryParaAceptar,
  CostoEnvioConfigurado,
  ResultadoAceptaPedidosWeb,
} from './aceptacion';
export { normalizarTelefono, telefonoLegible } from './telefono';
export type { TelefonoNormalizado } from './telefono';
export { enlaceWhatsapp, resumenParaWhatsapp, textoDePlantilla } from './mensajes';
export type { DatosDePlantilla, LineaParaResumen, PedidoParaResumen } from './mensajes';
