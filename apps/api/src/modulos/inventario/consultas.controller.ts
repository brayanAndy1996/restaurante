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
import { Permiso, RequiereModulo } from '../seguridad';
import { InventarioConsultaService } from './inventario-consulta.service';

/**
 * Stock y kardex de la sucursal activa (historia 007, criterios 46 y 47): `AJUSTAR_STOCK` y módulo `INVENTARIO`.
 */
@Controller('inventario')
export class ConsultasController {
  constructor(
    @Inject(InventarioConsultaService) private readonly consultas: InventarioConsultaService,
  ) {}

  /** 200 `stockSucursalRespuesta`; 400; 403; 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('stock')
  @RequiereModulo('INVENTARIO')
  @Permiso('AJUSTAR_STOCK')
  stock(
    @Query(new PipeZod(stockConsultaSchema)) consulta: StockConsulta,
  ): Promise<StockSucursalRespuesta> {
    return this.consultas.stock(consulta);
  }

  /** 200 `kardexRespuesta`; 400; 403; 404 (producto de otra empresa o inexistente); 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('productos/:productoId/kardex')
  @RequiereModulo('INVENTARIO')
  @Permiso('AJUSTAR_STOCK')
  kardex(
    @Param('productoId', PipeUuid) productoId: string,
    @Query(new PipeZod(kardexConsultaSchema)) consulta: KardexConsultaValidada,
  ): Promise<KardexRespuesta> {
    return this.consultas.kardex(productoId, consulta);
  }
}
