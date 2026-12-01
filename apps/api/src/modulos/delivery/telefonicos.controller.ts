import { Body, Controller, Inject, Post } from '@nestjs/common';
import {
  pedidoTelefonicoEntradaSchema,
  type PedidoTelefonicoEntradaValidada,
  type RegistroTelefonicoRespuesta,
} from '@restaurante/contratos';
import { PipeZod } from '../../nucleo/errores/pipes';
import { IdempotenteObligatoria } from '../../nucleo/idempotencia';
import { PedidosTelefonicosService } from './telefonicos.service';

/**
 * Registrar un pedido por teléfono (historia 008, criterio 53). **Firmas** de la fase A: sin `@Permiso` ni
 * `@RequiereModulo` todavía (fase C, T20). `POST /pedidos` convive con los de `BandejaController` (`GET /pedidos`).
 */
@Controller('pedidos')
export class TelefonicosController {
  constructor(
    @Inject(PedidosTelefonicosService) private readonly servicio: PedidosTelefonicosService,
  ) {}

  /**
   * 201 `registroTelefonicoRespuesta`; 400; 409 `PRODUCTO_ENVIO_NO_CONFIGURADO` o `CONFLICTO`; 422. `Idempotency-Key`
   * obligatoria.
   */
  @Post()
  @IdempotenteObligatoria()
  registrar(
    @Body(new PipeZod(pedidoTelefonicoEntradaSchema)) entrada: PedidoTelefonicoEntradaValidada,
  ): Promise<RegistroTelefonicoRespuesta> {
    return this.servicio.registrar(entrada);
  }
}
