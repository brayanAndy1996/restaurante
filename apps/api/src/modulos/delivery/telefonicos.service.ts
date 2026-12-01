import { Injectable } from '@nestjs/common';
import type {
  PedidoTelefonicoEntradaValidada,
  RegistroTelefonicoRespuesta,
} from '@restaurante/contratos';

/**
 * El pedido por teléfono (historia 008, criterios 53 a 57; ruta crítica P3): todo o nada, con el envío de 004, el cargo
 * de envío, la entrega, el cliente y el ticket. **Firmas** de la fase A: la lógica se implementa en el grupo C4 (T16).
 */
@Injectable()
export class PedidosTelefonicosService {
  /** `POST /pedidos` (criterio 53). */
  registrar(entrada: PedidoTelefonicoEntradaValidada): Promise<RegistroTelefonicoRespuesta> {
    void entrada;
    throw new Error('No implementado');
  }
}
