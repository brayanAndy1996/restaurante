import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
import {
  confirmacionEntradaSchema,
  costoEnvioEntradaSchema,
  rechazoEntradaSchema,
  type BandejaRespuesta,
  type ConfirmacionEntrada,
  type ConfirmacionRespuesta,
  type CostoEnvioEntrada,
  type MensajesRespuesta,
  type PedidoDetalle,
  type RechazoEntrada,
  type RechazoRespuesta,
  type TicketPedidoRespuesta,
} from '@restaurante/contratos';
import type { Response } from 'express';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { coincideConEtag, etagDeVista } from '../../nucleo/http/etag';
import { IdempotenteObligatoria } from '../../nucleo/idempotencia';
import { Permiso, RequiereModulo } from '../seguridad';
import { BandejaService } from './bandeja.service';
import { ConfirmacionService } from './confirmacion.service';

/**
 * La bandeja de pedidos de la sucursal activa (historia 008, criterios 33 a 51, 60, 63, 67 y 76 a 80). Toda ruta lleva
 * `@Permiso('GESTIONAR_PEDIDOS_WEB')` y `@RequiereModulo('PEDIDOS_WEB')`; ninguna pide clave de supervisor. Las
 * escrituras llevan `Idempotency-Key` obligatoria.
 */
@Controller('pedidos')
export class BandejaController {
  constructor(
    @Inject(BandejaService) private readonly bandeja: BandejaService,
    @Inject(ConfirmacionService) private readonly confirmacion: ConfirmacionService,
  ) {}

  /** 200 `bandejaRespuesta` con `ETag`; 304 con `If-None-Match` igual. */
  @Get()
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  async lista(
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<BandejaRespuesta | undefined> {
    const { respuesta: cuerpo, paraEtag } = await this.bandeja.lista();
    const etag = etagDeVista(paraEtag);
    respuesta.setHeader('ETag', etag);
    respuesta.setHeader('Cache-Control', 'private, no-cache');
    if (coincideConEtag(ifNoneMatch, etag)) {
      respuesta.status(304);
      return undefined;
    }
    return cuerpo;
  }

  /** 200 `pedidoDetalle`; 404. */
  @Get(':id')
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  detalle(@Param('id', PipeUuid) id: string): Promise<PedidoDetalle> {
    return this.bandeja.detalle(id);
  }

  /**
   * 200 `confirmacionRespuesta`; 400; 404; 409 `PEDIDO_VENCIDO`, `PEDIDO_CERRADO`, `PRODUCTO_ENVIO_NO_CONFIGURADO` o
   * `CONFLICTO`; 422. `Idempotency-Key` obligatoria.
   */
  @Post(':id/confirmacion')
  @HttpCode(200)
  @IdempotenteObligatoria()
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  confirmar(
    @Param('id', PipeUuid) id: string,
    @Body(new PipeZod(confirmacionEntradaSchema)) entrada: ConfirmacionEntrada,
  ): Promise<ConfirmacionRespuesta> {
    return this.confirmacion.confirmar(id, entrada);
  }

  /** 200 `rechazoRespuesta`; 400; 404; 409 `PEDIDO_VENCIDO` o `PEDIDO_CERRADO`. `Idempotency-Key` obligatoria. */
  @Post(':id/rechazo')
  @HttpCode(200)
  @IdempotenteObligatoria()
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  rechazar(
    @Param('id', PipeUuid) id: string,
    @Body(new PipeZod(rechazoEntradaSchema)) entrada: RechazoEntrada,
  ): Promise<RechazoRespuesta> {
    return this.confirmacion.rechazar(id, entrada);
  }

  /**
   * 200 `pedidoDetalle`; 400; 404; 409 `CONFLICTO`, `CUENTA_EN_COBRO`, `ORDEN_NO_ABIERTA` o
   * `PRODUCTO_ENVIO_NO_CONFIGURADO`. `Idempotency-Key` obligatoria.
   */
  @Post(':id/costo-envio')
  @HttpCode(200)
  @IdempotenteObligatoria()
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  costoEnvio(
    @Param('id', PipeUuid) id: string,
    @Body(new PipeZod(costoEnvioEntradaSchema)) entrada: CostoEnvioEntrada,
  ): Promise<PedidoDetalle> {
    return this.bandeja.agregarCostoEnvio(id, entrada);
  }

  /** 201 `{ trabajoId, impresion }`; 404; 409 `SIN_IMPRESORA` o `PEDIDO_CERRADO`. `Idempotency-Key` obligatoria. */
  @Post(':id/ticket')
  @IdempotenteObligatoria()
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  ticket(@Param('id', PipeUuid) id: string): Promise<TicketPedidoRespuesta> {
    return this.bandeja.imprimirTicket(id);
  }

  /** 200 `mensajesRespuesta`; 404. */
  @Get(':id/mensajes')
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  mensajes(@Param('id', PipeUuid) id: string): Promise<MensajesRespuesta> {
    return this.bandeja.mensajes(id);
  }
}
