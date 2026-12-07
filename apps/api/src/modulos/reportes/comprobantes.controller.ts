import {
  Controller,
  Get,
  Inject,
  Query,
  type StreamableFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  comprobantesReporteEntradaSchema,
  exportacionEntradaSchema,
  type ComprobantesReporteEntradaValidada,
  type ExportacionEntradaValidada,
  type ReporteComprobantes,
} from '@restaurante/contratos';
import { PipeZod } from '../../nucleo/errores/pipes';
import { AlcanceDeReportes, RequiereModulo } from '../seguridad';
import { AlcanceDeReporteService } from './alcance';
import { ReporteComprobantesService } from './comprobantes.service';
import { ExportacionService } from './excel/exportacion.service';
import { SoloGetInterceptor } from './solo-get.interceptor';

/**
 * Estado de los comprobantes del mes y exportación a Excel (historia 009, entrega 9b, criterios 60 a 73):
 * `GET /reportes/comprobantes` y `GET /reportes/comprobantes/exportacion`. Después de validar la entrada, cada ruta resuelve
 * el alcance con el módulo `REPORTES` (criterios 4, 5 y 63); aquí solo cuenta `sucursalId`, el mes lo usa el servicio.
 *
 * Guardas (criterios 1 a 3 y 65), en cada ruta y no en la clase, porque difieren en el alcance: el estado del mes lleva
 * `@RequiereModulo('REPORTES')` arriba y `@AlcanceDeReportes('SUCURSAL')` abajo (Supervisor y Administrador), y la
 * exportación el mismo módulo con `@AlcanceDeReportes('EMPRESA')` (solo el Administrador: el Supervisor, aunque mande
 * `sucursalId`, recibe 403 antes de validar la entrada). Arriba va el módulo y abajo el alcance para que el rechazo por rol
 * vaya antes que el de módulo.
 */
@Controller('reportes/comprobantes')
export class ComprobantesReporteController {
  constructor(
    @Inject(AlcanceDeReporteService) private readonly alcance: AlcanceDeReporteService,
    @Inject(ReporteComprobantesService) private readonly comprobantes: ReporteComprobantesService,
    @Inject(ExportacionService) private readonly exportacion: ExportacionService,
  ) {}

  /** 200 `reporteComprobantes`; 400 (mes); 403; 404. */
  @Get()
  @RequiereModulo('REPORTES')
  @AlcanceDeReportes('SUCURSAL')
  async estadoDelMes(
    @Query(new PipeZod(comprobantesReporteEntradaSchema))
    consulta: ComprobantesReporteEntradaValidada,
  ): Promise<ReporteComprobantes> {
    const alcance = await this.alcance.resolver({ sucursalId: consulta.sucursalId });
    return this.comprobantes.comprobantes(consulta, alcance);
  }

  /**
   * 200 `.xlsx`; 400 (mes); 403; 404; 405 (`HEAD`: no es una exportación, criterio 71); 422 `EXPORTACION_DEMASIADO_GRANDE`.
   * `@UseInterceptors(SoloGetInterceptor)` va arriba de todo para que el 405 llegue después del rechazo por rol y módulo.
   */
  @Get('exportacion')
  @UseInterceptors(SoloGetInterceptor)
  @RequiereModulo('REPORTES')
  @AlcanceDeReportes('EMPRESA')
  async exportar(
    @Query(new PipeZod(exportacionEntradaSchema)) consulta: ExportacionEntradaValidada,
  ): Promise<StreamableFile> {
    const alcance = await this.alcance.resolver({ sucursalId: consulta.sucursalId });
    return this.exportacion.exportar(consulta, alcance);
  }
}
