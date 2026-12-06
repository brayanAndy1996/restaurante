import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  controlReporteEntradaSchema,
  type ControlReporteEntradaValidada,
  type ReporteControl,
} from '@restaurante/contratos';
import { PipeZod } from '../../nucleo/errores/pipes';
import { ReporteControlService } from './control.service';

/**
 * Reporte de control (historia 009, entrega 9a, criterios 33 a 41): `GET /reportes/control`.
 *
 * Fase A de 9a: la ruta está registrada **sin** `@RequiereModulo('REPORTES')` ni `@AlcanceDeReportes('SUCURSAL')`, y el
 * servicio lanza `Error('No implementado')`; las guardas se agregan en la fase C (T7).
 */
@Controller('reportes')
export class ControlReporteController {
  constructor(@Inject(ReporteControlService) private readonly control: ReporteControlService) {}

  /** 200 `reporteControl`; 400 (filtros o cursor); 403; 404. */
  @Get('control')
  eventos(
    @Query(new PipeZod(controlReporteEntradaSchema)) consulta: ControlReporteEntradaValidada,
  ): Promise<ReporteControl> {
    return this.control.control(consulta);
  }
}
