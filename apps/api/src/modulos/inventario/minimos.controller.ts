import { Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import {
  stockMinimoEntradaSchema,
  type AlertasStockRespuesta,
  type StockMinimoEntrada,
  type StockProducto,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { AlertasService } from './alertas.service';

/**
 * Stock mínimo y alertas (historia 007, entrega 7b, criterios 86 a 89). Fase A: las rutas están declaradas sin
 * `@Permiso` ni `@RequiereModulo` (la fase C los agrega: `AJUSTAR_STOCK` y el módulo `INVENTARIO`). El plan ubica las
 * dos rutas en este controlador (`minimos.controller.ts`) y la lógica en `AlertasService`.
 */
@Controller('inventario')
export class MinimosController {
  constructor(@Inject(AlertasService) private readonly alertas: AlertasService) {}

  /** 200 `stockProducto` de la sucursal activa; 400; 403; 404; 409 `SUCURSAL_NO_ELEGIDA`; 422 `REFERENCIA_INVALIDA`. */
  @Put('productos/:productoId/minimo')
  fijarMinimo(
    @Param('productoId', PipeUuid) productoId: string,
    @Body(new PipeZod(stockMinimoEntradaSchema)) entrada: StockMinimoEntrada,
  ): Promise<StockProducto> {
    return this.alertas.fijarMinimo(productoId, entrada);
  }

  /** 200 `alertasStockRespuesta` de la sucursal activa; 403; 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('alertas')
  listar(): Promise<AlertasStockRespuesta> {
    return this.alertas.alertas();
  }
}
