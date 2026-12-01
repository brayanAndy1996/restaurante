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
import { Permiso, RequiereModulo } from '../seguridad';
import { DeliveryConfiguracionService } from './configuracion.service';

/**
 * Configuración de delivery y mensajes (historia 008, criterios 1 a 5, 76 y 77): las de configuración llevan
 * `ADMINISTRAR` sin módulo y sin exigir sucursal activa (la sucursal va en la ruta; son de configuración, como la carta
 * web de 005); `GET /delivery/condiciones` lleva `GESTIONAR_PEDIDOS_WEB` con `PEDIDOS_WEB` y la sucursal activa.
 */
@Controller()
export class ConfiguracionController {
  constructor(
    @Inject(DeliveryConfiguracionService) private readonly servicio: DeliveryConfiguracionService,
  ) {}

  /** 200 `deliverySucursalRespuesta`; 403; 404. */
  @Get('sucursales/:sucursalId/delivery')
  @Permiso('ADMINISTRAR')
  obtener(@Param('sucursalId', PipeUuid) sucursalId: string): Promise<DeliverySucursalRespuesta> {
    return this.servicio.obtener(sucursalId);
  }

  /** 200 `deliverySucursalRespuesta`; 400; 403; 404; 422 `REFERENCIA_INVALIDA` o `DATOS_INVALIDOS`. */
  @Put('sucursales/:sucursalId/delivery')
  @HttpCode(200)
  @Permiso('ADMINISTRAR')
  guardar(
    @Param('sucursalId', PipeUuid) sucursalId: string,
    @Body(new PipeZod(deliverySucursalEntradaSchema)) entrada: DeliverySucursalEntrada,
  ): Promise<DeliverySucursalRespuesta> {
    return this.servicio.guardar(sucursalId, entrada);
  }

  /** 200 `plantillasRespuesta`; 403. */
  @Get('delivery/mensajes')
  @Permiso('ADMINISTRAR')
  plantillas(): Promise<PlantillasRespuesta> {
    return this.servicio.plantillas();
  }

  /** 200 `plantillasRespuesta`; 400; 403. */
  @Put('delivery/mensajes')
  @HttpCode(200)
  @Permiso('ADMINISTRAR')
  guardarPlantillas(
    @Body(new PipeZod(plantillasEntradaSchema)) entrada: PlantillasEntrada,
  ): Promise<PlantillasRespuesta> {
    return this.servicio.guardarPlantillas(entrada);
  }

  /** 200 `condicionesInternas`; 403; 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('delivery/condiciones')
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  condiciones(): Promise<CondicionesInternas> {
    return this.servicio.condiciones();
  }
}
