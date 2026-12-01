import { Body, Controller, Get, Inject, Param, Post, Req, Res } from '@nestjs/common';
import {
  pedidoWebEntradaSchema,
  type CondicionesPedido,
  type EstadoPedidoPublicoRespuesta,
  type PedidoPublico,
  type PedidoWebEntradaValidada,
} from '@restaurante/contratos';
import type { Request, Response } from 'express';
import { ENTORNO, type Entorno } from '../../config/entorno';
import { PipeZod } from '../../nucleo/errores/pipes';
import { ipDelCliente } from '../../nucleo/http/ip-cliente';
import { PedidosWebService } from './pedidos-web.service';

/**
 * Las tres rutas públicas del pedido web (historia 008, criterios 15, 16 y 32; ruta crítica P1 y P2). **Firmas** de la
 * fase A: sin `@Publica()` todavía (sin sesión responden 401; la fase C, T10 y T20, las abre y las agrega a la lista
 * cerrada de rutas públicas). `:id` que no es UUID es 404, no 400 (rutas públicas, "Contrato").
 */
@Controller('publico/cartas/:empresaSlug/:sucursalSlug')
export class PublicoController {
  constructor(
    @Inject(PedidosWebService) private readonly pedidos: PedidosWebService,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  /** 200 `condicionesPedido` con `ETag` (304 con `If-None-Match`); 404. */
  @Get('condiciones-pedido')
  condiciones(
    @Param('empresaSlug') empresaSlug: string,
    @Param('sucursalSlug') sucursalSlug: string,
  ): Promise<CondicionesPedido> {
    return this.pedidos.condiciones(empresaSlug, sucursalSlug);
  }

  /**
   * 201 `pedidoPublico` (también la réplica del mismo `id`); 400; 404; 409 `PEDIDOS_NO_DISPONIBLES`, `FUERA_DE_HORARIO`,
   * `PEDIDO_PENDIENTE` o `CONFLICTO`; 413; 422; 429 `DEMASIADOS_PEDIDOS`.
   */
  @Post('pedidos')
  crear(
    @Param('empresaSlug') empresaSlug: string,
    @Param('sucursalSlug') sucursalSlug: string,
    @Body(new PipeZod(pedidoWebEntradaSchema)) entrada: PedidoWebEntradaValidada,
    @Req() peticion: Request,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<PedidoPublico> {
    void respuesta;
    return this.pedidos.crear(
      empresaSlug,
      sucursalSlug,
      entrada,
      ipDelCliente(peticion, this.entorno.CABECERA_IP_CLIENTE),
    );
  }

  /** 200 `estadoPedidoPublico` (`no-store`, `noindex`); 404. */
  @Get('pedidos/:id')
  estado(
    @Param('empresaSlug') empresaSlug: string,
    @Param('sucursalSlug') sucursalSlug: string,
    @Param('id') id: string,
  ): Promise<EstadoPedidoPublicoRespuesta> {
    return this.pedidos.estado(empresaSlug, sucursalSlug, id);
  }
}
