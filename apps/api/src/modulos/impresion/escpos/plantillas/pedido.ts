import type { DocumentoTicket } from '@restaurante/contratos';
import type { FormaPagoPedido, TipoOrden } from '@restaurante/dominio';

/**
 * Plantilla del ticket del pedido para llevar o delivery (historia 008, criterio 63): "DELIVERY 1" o "PARA LLEVAR 1" en
 * doble alto, la hora, el nombre y el teléfono, la dirección, la referencia y el distrito (en delivery), cada línea con
 * cantidad, nombre, modificadores, observación y total, el subtotal, el envío ("a coordinar" si falta), el total, la forma
 * de pago, "Paga con" y "Vuelto" estimados, el RUC si lo hay, la nota y la leyenda "No es un comprobante". Arma el documento
 * lógico con los bloques de 3b; los bytes los arma `renderizarTicket`. Los montos son los guardados: aquí solo se les da
 * formato, no se calcula nada.
 *
 * **Firma** de la fase A: la lógica se implementa en el grupo C3 (T14).
 */

/** Una línea del ticket del pedido. */
export interface LineaDePedidoParaTicket {
  cantidad: number;
  nombre: string;
  modificadores: readonly string[];
  observacion: string | null;
  /** Total de la línea tal como se guardó ("45.80"). */
  total: string;
}

/** Lo que el ticket toma del pedido y de su cuenta; el detalle del pedido (`PedidoDetalle`) lo cumple casi tal cual. */
export interface PedidoParaTicket {
  numero: number;
  tipo: Extract<TipoOrden, 'PARA_LLEVAR' | 'DELIVERY'>;
  cliente: { nombre: string; telefono: string };
  /** Solo en un delivery. */
  direccion: string | null;
  referencia: string | null;
  distrito: string | null;
  lineas: readonly LineaDePedidoParaTicket[];
  subtotal: string;
  /** `null` si el envío está por coordinar. */
  costoEnvio: string | null;
  total: string;
  formaPago: FormaPagoPedido;
  pagaCon: string | null;
  vueltoEstimado: string | null;
  ruc: string | null;
  nota: string | null;
}

/** Lo que el ticket toma de la sucursal y del momento de la impresión. */
export interface ContextoDePedido {
  /** Nombre de la sucursal. */
  sucursal: string;
  /** Hora de emisión ya formateada en la hora local de la sucursal ("20:15"). */
  hora: string;
}

export function documentoDePedido(
  pedido: PedidoParaTicket,
  contexto: ContextoDePedido,
): DocumentoTicket {
  void pedido;
  void contexto;
  throw new Error('No implementado');
}
