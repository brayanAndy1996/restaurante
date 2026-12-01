import { Injectable } from '@nestjs/common';
import type {
  CondicionesPedido,
  EstadoPedidoPublicoRespuesta,
  PedidoPublico,
  PedidoWebEntradaValidada,
} from '@restaurante/contratos';

/**
 * El pedido web visto por el cliente (historia 008, criterios 15 a 32; ruta crítica P2): las condiciones, crear el pedido
 * y su estado. Todo corre en un contexto público (`ContextoPublico`, actor `carta-web`). **Firmas** de la fase A: la
 * lógica se implementa en el grupo C2 (T9 y T10).
 */
@Injectable()
export class PedidosWebService {
  /** `GET …/condiciones-pedido` (criterio 15). 404 en los casos del criterio 14 de 005. */
  condiciones(empresaSlug: string, sucursalSlug: string): Promise<CondicionesPedido> {
    void empresaSlug;
    void sucursalSlug;
    throw new Error('No implementado');
  }

  /** `POST …/pedidos` (criterios 16 a 31). `ip` es la dirección de la conexión (para la huella del criterio 27). */
  crear(
    empresaSlug: string,
    sucursalSlug: string,
    entrada: PedidoWebEntradaValidada,
    ip: string | undefined,
  ): Promise<PedidoPublico> {
    void empresaSlug;
    void sucursalSlug;
    void entrada;
    void ip;
    throw new Error('No implementado');
  }

  /** `GET …/pedidos/:id` (criterio 32). El mismo 404 para todo lo que no se ve. */
  estado(
    empresaSlug: string,
    sucursalSlug: string,
    id: string,
  ): Promise<EstadoPedidoPublicoRespuesta> {
    void empresaSlug;
    void sucursalSlug;
    void id;
    throw new Error('No implementado');
  }
}
