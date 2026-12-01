import { Injectable } from '@nestjs/common';
import type {
  BandejaRespuesta,
  CostoEnvioEntrada,
  MensajesRespuesta,
  PedidoDetalle,
  TicketPedidoRespuesta,
} from '@restaurante/contratos';

/**
 * La bandeja de pedidos del cajero (historia 008, criterios 33, 34, 60, 63 y 67): la lista, el detalle, el costo de
 * envío que se agrega después, el ticket y los mensajes por WhatsApp. **Firmas** de la fase A: la lógica se implementa en
 * los grupos C3 y C4 (T12 a T14 y T18).
 */
@Injectable()
export class BandejaService {
  /** `GET /pedidos` (criterio 33): el cuerpo y lo que entra al `ETag` (todo menos `ahora`). */
  lista(): Promise<{ respuesta: BandejaRespuesta; paraEtag: unknown }> {
    throw new Error('No implementado');
  }

  /** `GET /pedidos/:id` (criterio 34). */
  detalle(ordenId: string): Promise<PedidoDetalle> {
    void ordenId;
    throw new Error('No implementado');
  }

  /** `POST /pedidos/:id/costo-envio` (criterio 60). */
  agregarCostoEnvio(ordenId: string, entrada: CostoEnvioEntrada): Promise<PedidoDetalle> {
    void ordenId;
    void entrada;
    throw new Error('No implementado');
  }

  /** `POST /pedidos/:id/ticket` (criterio 63): vuelve a imprimir el ticket del pedido. */
  imprimirTicket(ordenId: string): Promise<TicketPedidoRespuesta> {
    void ordenId;
    throw new Error('No implementado');
  }

  /** `GET /pedidos/:id/mensajes` (criterio 67). */
  mensajes(ordenId: string): Promise<MensajesRespuesta> {
    void ordenId;
    throw new Error('No implementado');
  }
}
