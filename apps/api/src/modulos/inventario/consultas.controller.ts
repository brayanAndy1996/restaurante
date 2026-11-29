import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import {
  kardexConsultaSchema,
  stockConsultaSchema,
  type KardexConsultaValidada,
  type KardexRespuesta,
  type StockConsulta,
  type StockSucursalRespuesta,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { InventarioConsultaService } from './inventario-consulta.service';

/**
 * Stock y kardex de la sucursal activa (historia 007, criterios 46 y 47): `AJUSTAR_STOCK` e `INVENTARIO`. Fase A:
 * sin `@Permiso`, `@RequiereModulo` ni `@RequiereSucursal`; se agregan en la fase C.
 */
@Controller('inventario')
export class ConsultasController {
  constructor(
    @Inject(InventarioConsultaService) private readonly consultas: InventarioConsultaService,
  ) {}

  /** 200 `stockSucursalRespuesta`; 400; 403; 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('stock')
  stock(
    @Query(new PipeZod(stockConsultaSchema)) consulta: StockConsulta,
  ): Promise<StockSucursalRespuesta> {
    return this.consultas.stock(consulta);
  }

  /** 200 `kardexRespuesta`; 400; 403; 404 (producto de otra empresa o inexistente); 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('productos/:productoId/kardex')
  kardex(
    @Param('productoId', PipeUuid) productoId: string,
    @Query(new PipeZod(kardexConsultaSchema)) consulta: KardexConsultaValidada,
  ): Promise<KardexRespuesta> {
    return this.consultas.kardex(productoId, consulta);
  }
}
