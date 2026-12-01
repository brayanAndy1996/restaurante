import { Body, Controller, Get, HttpCode, Inject, Param, Put } from '@nestjs/common';
import {
  deliverySucursalEntradaSchema,
  plantillasEntradaSchema,
  type CondicionesInternas,
  type DeliverySucursalEntrada,
  type DeliverySucursalRespuesta,
  type PlantillasEntrada,
  type PlantillasRespuesta,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { DeliveryConfiguracionService } from './configuracion.service';

/**
 * Configuración de delivery y mensajes (historia 008, criterios 1 a 5). **Firmas** de la fase A: sin `@Permiso` ni
 * `@RequiereModulo` todavía (el Administrador para los criterios 1 a 3, `GESTIONAR_PEDIDOS_WEB` con `PEDIDOS_WEB` para
 * `GET /delivery/condiciones`; se agregan en la fase C, T20).
 */
@Controller()
export class ConfiguracionController {
  constructor(
    @Inject(DeliveryConfiguracionService) private readonly servicio: DeliveryConfiguracionService,
  ) {}

  /** 200 `deliverySucursalRespuesta`; 403; 404. */
  @Get('sucursales/:sucursalId/delivery')
  obtener(@Param('sucursalId', PipeUuid) sucursalId: string): Promise<DeliverySucursalRespuesta> {
    return this.servicio.obtener(sucursalId);
  }

  /** 200 `deliverySucursalRespuesta`; 400; 403; 404; 422 `REFERENCIA_INVALIDA` o `DATOS_INVALIDOS`. */
  @Put('sucursales/:sucursalId/delivery')
  @HttpCode(200)
  guardar(
    @Param('sucursalId', PipeUuid) sucursalId: string,
    @Body(new PipeZod(deliverySucursalEntradaSchema)) entrada: DeliverySucursalEntrada,
  ): Promise<DeliverySucursalRespuesta> {
    return this.servicio.guardar(sucursalId, entrada);
  }

  /** 200 `plantillasRespuesta`; 403. */
  @Get('delivery/mensajes')
  plantillas(): Promise<PlantillasRespuesta> {
    return this.servicio.plantillas();
  }

  /** 200 `plantillasRespuesta`; 400; 403. */
  @Put('delivery/mensajes')
  @HttpCode(200)
  guardarPlantillas(
    @Body(new PipeZod(plantillasEntradaSchema)) entrada: PlantillasEntrada,
  ): Promise<PlantillasRespuesta> {
    return this.servicio.guardarPlantillas(entrada);
  }

  /** 200 `condicionesInternas`; 403; 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('delivery/condiciones')
  condiciones(): Promise<CondicionesInternas> {
    return this.servicio.condiciones();
  }
}
