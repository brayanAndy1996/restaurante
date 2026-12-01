/**
 * Textos de WhatsApp del pedido (historia 008, criterios 13, 24 y 67 a 69; no crítico). **Firmas** de la fase A: la
 * lógica se implementa en la fase C (T5). Las plantillas por defecto y el texto del consentimiento están en
 * `catalogos.ts`.
 */
import type { FormaPagoPedido, TipoPedido } from './catalogos';

/** Una línea del pedido tal como la ve el cliente (la misma forma que `pedidoPublico`). */
export interface LineaParaResumen {
  nombre: string;
  modificadores: readonly string[];
  cantidad: number;
  observacion: string | null;
  precioUnitario: string;
  total: string;
}

/** Los datos con los que se arma el resumen del pedido (criterio 13). */
export interface PedidoParaResumen {
  /** El nombre de la carta web. */
  restaurante: string;
  sucursal: string;
  numero: number;
  tipo: TipoPedido;
  lineas: readonly LineaParaResumen[];
  subtotal: string;
  /** `null` si el envío está por coordinar. */
  costoEnvio: string | null;
  total: string;
  envioPorCoordinar: boolean;
  pago: { forma: FormaPagoPedido; pagaCon: string | null; vueltoEstimado: string | null };
  cliente: { nombre: string; telefono: string };
  /** Solo en `ENVIO`. */
  entrega: { direccion: string; referencia: string; distrito: string | null } | null;
  ruc: string | null;
  nota: string | null;
}

/** `https://wa.me/<dígitos sin '+'>?text=<texto codificado>` (criterio 13). */
export function enlaceWhatsapp(e164: string, texto: string): string {
  void e164;
  void texto;
  throw new Error('No implementado');
}

/** El texto del pedido para mandarlo por WhatsApp; no pasa de 1500 caracteres (criterio 13). */
export function resumenParaWhatsapp(pedido: PedidoParaResumen): string {
  void pedido;
  throw new Error('No implementado');
}

/** Los valores de los marcadores de una plantilla; `tiempo` y `motivo` ausentes tienen un texto de reemplazo. */
export interface DatosDePlantilla {
  nombre: string;
  numero: number | string;
  total: string;
  tiempo?: string | null;
  motivo?: string | null;
  restaurante: string;
  sucursal: string;
}

/** Reemplaza cada marcador de la plantilla por su valor (criterio 13). */
export function textoDePlantilla(plantilla: string, datos: DatosDePlantilla): string {
  void plantilla;
  void datos;
  throw new Error('No implementado');
}
