import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  controlReporteEntradaSchema,
  type ControlReporteEntradaValidada,
  type ReporteControl,
} from '@restaurante/contratos';
import { PipeZod } from '../../nucleo/errores/pipes';
import { AlcanceDeReportes, RequiereModulo } from '../seguridad';
import { AlcanceDeReporteService } from './alcance';
import { ReporteControlService } from './control.service';

/**
 * Reporte de control (historia 009, entrega 9a, criterios 33 a 41): `GET /reportes/control`, con la guarda "Reportes"
 * (`@RequiereModulo('REPORTES')` arriba y `@AlcanceDeReportes('SUCURSAL')` abajo, criterios 1 a 3) y el alcance resuelto
 * después de validar la entrada (criterios 4 a 6).
 */
@RequiereModulo('REPORTES')
@AlcanceDeReportes('SUCURSAL')
@Controller('reportes')
export class ControlReporteController {
  constructor(
    @Inject(AlcanceDeReporteService) private readonly alcance: AlcanceDeReporteService,
    @Inject(ReporteControlService) private readonly control: ReporteControlService,
  ) {}

  /** 200 `reporteControl`; 400 (filtros o cursor); 403; 404. */
  @Get('control')
  async eventos(
    @Query(new PipeZod(controlReporteEntradaSchema)) consulta: ControlReporteEntradaValidada,
  ): Promise<ReporteControl> {
    return this.control.control(consulta, await this.alcance.resolver(consulta));
  }
}
