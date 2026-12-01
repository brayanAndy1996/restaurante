import { Injectable } from '@nestjs/common';
import type {
  ConfirmacionEntrada,
  ConfirmacionRespuesta,
  RechazoEntrada,
  RechazoRespuesta,
} from '@restaurante/contratos';

/**
 * Confirmar y rechazar un pedido web (historia 008, criterios 36 a 51; ruta crítica P2 y P4). **Firmas** de la fase A: la
 * lógica se implementa en el grupo C3 (T13).
 */
@Injectable()
export class ConfirmacionService {
  /** `POST /pedidos/:id/confirmacion` (criterios 36 a 46): la orden pasa a `ABIERTA` y va a cocina. */
  confirmar(ordenId: string, entrada: ConfirmacionEntrada): Promise<ConfirmacionRespuesta> {
    void ordenId;
    void entrada;
    throw new Error('No implementado');
  }

  /** `POST /pedidos/:id/rechazo` (criterios 47 y 48). */
  rechazar(ordenId: string, entrada: RechazoEntrada): Promise<RechazoRespuesta> {
    void ordenId;
    void entrada;
    throw new Error('No implementado');
  }
}
