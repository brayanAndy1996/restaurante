import { Body, Controller, Inject, Post } from '@nestjs/common';
import {
  pedidoTelefonicoEntradaSchema,
  type PedidoTelefonicoEntradaValidada,
  type RegistroTelefonicoRespuesta,
} from '@restaurante/contratos';
import { PipeZod } from '../../nucleo/errores/pipes';
import { IdempotenteObligatoria } from '../../nucleo/idempotencia';
import { Permiso, RequiereModulo } from '../seguridad';
import { PedidosTelefonicosService } from './telefonicos.service';

/**
 * Registrar un pedido por teléfono (historia 008, criterio 53, con `@Permiso('GESTIONAR_PEDIDOS_WEB')` y
 * `@RequiereModulo('PEDIDOS_WEB')`, sin clave). `POST /pedidos` convive con los de `BandejaController` (`GET /pedidos`).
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
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  registrar(
    @Body(new PipeZod(pedidoTelefonicoEntradaSchema)) entrada: PedidoTelefonicoEntradaValidada,
  ): Promise<RegistroTelefonicoRespuesta> {
    return this.servicio.registrar(entrada);
  }
}
