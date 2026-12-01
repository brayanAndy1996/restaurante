import { Body, Controller, Get, Headers, Inject, Param, Post, Req, Res } from '@nestjs/common';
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
import { coincideConEtag, etagDeVista } from '../../nucleo/http/etag';
import { ipDelCliente } from '../../nucleo/http/ip-cliente';
import { Publica } from '../seguridad';
import { PedidosWebService } from './pedidos-web.service';

/** `Cache-Control` de las condiciones del pedido (criterio 15): el CDN las guarda 30 s. */
export const CACHE_CONTROL_CONDICIONES = 'public, max-age=0, s-maxage=30';

/**
 * Las tres rutas públicas del pedido web (historia 008, criterios 15, 16 y 32; ruta crítica P1 y P2). Las tres son
 * `@Publica()`: no hay sesión, la empresa sale solo de la dirección (`ContextoPublico`) y se ignoran `Authorization` y
 * `x-empresa-id`; un cuerpo de más de 16 KB responde 413 antes de llegar aquí (`aplicacion.ts`) y el CORS es el de la
 * carta web. Las rutas de `/publico/…` son una lista cerrada (la prueba de 002 las compara con las `@Publica`
 * registradas). `:id` que no es UUID es 404, no 400 (rutas públicas, "Contrato").
 */
@Controller('publico/cartas/:empresaSlug/:sucursalSlug')
export class PublicoController {
  constructor(
    @Inject(PedidosWebService) private readonly pedidos: PedidosWebService,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  /** 200 `condicionesPedido` con `ETag` (304 con `If-None-Match`); 404. */
  @Get('condiciones-pedido')
  @Publica()
  async condiciones(
    @Param('empresaSlug') empresaSlug: string,
    @Param('sucursalSlug') sucursalSlug: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<CondicionesPedido | undefined> {
    const cuerpo = await this.pedidos.condiciones(empresaSlug, sucursalSlug);
    const etag = etagDeVista(cuerpo);
    respuesta.setHeader('ETag', etag);
    respuesta.setHeader('Cache-Control', CACHE_CONTROL_CONDICIONES);
    if (coincideConEtag(ifNoneMatch, etag)) {
      respuesta.status(304);
      return undefined;
    }
    return cuerpo;
  }

  /**
   * 201 `pedidoPublico` (también la réplica del mismo `id`); 400; 404; 409 `PEDIDOS_NO_DISPONIBLES`, `FUERA_DE_HORARIO`,
   * `PEDIDO_PENDIENTE` o `CONFLICTO`; 413; 422; 429 `DEMASIADOS_PEDIDOS`.
   */
  @Post('pedidos')
  @Publica()
  async crear(
    @Param('empresaSlug') empresaSlug: string,
    @Param('sucursalSlug') sucursalSlug: string,
    @Body(new PipeZod(pedidoWebEntradaSchema)) entrada: PedidoWebEntradaValidada,
    @Req() peticion: Request,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<PedidoPublico> {
    sinCache(respuesta);
    return this.pedidos.crear(
      empresaSlug,
      sucursalSlug,
      entrada,
      ipDelCliente(peticion, this.entorno.CABECERA_IP_CLIENTE),
    );
  }

  /** 200 `estadoPedidoPublico` (`no-store`, `noindex`); 404. */
  @Get('pedidos/:id')
  @Publica()
  async estado(
    @Param('empresaSlug') empresaSlug: string,
    @Param('sucursalSlug') sucursalSlug: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<EstadoPedidoPublicoRespuesta> {
    sinCache(respuesta);
    return this.pedidos.estado(empresaSlug, sucursalSlug, id);
  }
}

/** El pedido y su estado no se guardan ni se indexan (criterios 16 y 32). */
function sinCache(respuesta: Response): void {
  respuesta.setHeader('Cache-Control', 'no-store');
  respuesta.setHeader('X-Robots-Tag', 'noindex');
}
