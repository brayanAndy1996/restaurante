import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import {
  anulacionIngresoEntradaSchema,
  ingresoEntradaSchema,
  ingresosConsultaSchema,
  type AnulacionIngresoEntrada,
  type IngresoEntrada,
  type IngresoMercaderiaRespuesta,
  type IngresosConsultaValidada,
  type IngresosRespuesta,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { IdempotenteObligatoria } from '../../nucleo/idempotencia';
import { IngresosService } from './ingresos.service';

/**
 * Ingresos de mercadería (historia 007, entrega 7b, criterios 71 a 83). Fase A: las rutas están declaradas sin
 * `@Permiso` ni `@RequiereModulo` (la fase C los agrega: `REGISTRAR_INGRESO_MERCADERIA` para registrar y consultar,
 * `AJUSTAR_STOCK` para anular, y el módulo `INVENTARIO`).
 */
@Controller('inventario/ingresos')
export class IngresosController {
  constructor(@Inject(IngresosService) private readonly ingresos: IngresosService) {}

  /** 200 `ingresosRespuesta` de la sucursal activa; 400; 403; 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get()
  listar(
    @Query(new PipeZod(ingresosConsultaSchema)) consulta: IngresosConsultaValidada,
  ): Promise<IngresosRespuesta> {
    return this.ingresos.listar(consulta);
  }

  /** 201 `ingresoMercaderiaRespuesta`; 400; 403; 409 `CONFLICTO` (documento repetido); 422 `REFERENCIA_INVALIDA` o `CLAVE_IDEMPOTENCIA_REUTILIZADA`. */
  @Post()
  @IdempotenteObligatoria()
  registrar(
    @Body(new PipeZod(ingresoEntradaSchema)) entrada: IngresoEntrada,
  ): Promise<IngresoMercaderiaRespuesta> {
    return this.ingresos.registrar(entrada);
  }

  /** 200 `ingresoMercaderiaRespuesta`; 403; 404. */
  @Get(':id')
  obtener(@Param('id', PipeUuid) id: string): Promise<IngresoMercaderiaRespuesta> {
    return this.ingresos.obtener(id);
  }

  /** 200 `ingresoMercaderiaRespuesta` con `anulacion`; 400; 403; 404; 409 `CONFLICTO` (ya anulado). */
  @Post(':id/anulacion')
  @IdempotenteObligatoria()
  anular(
    @Param('id', PipeUuid) id: string,
    @Body(new PipeZod(anulacionIngresoEntradaSchema)) entrada: AnulacionIngresoEntrada,
  ): Promise<IngresoMercaderiaRespuesta> {
    return this.ingresos.anular(id, entrada);
  }
}
