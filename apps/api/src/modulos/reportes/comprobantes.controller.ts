import { Controller, Get, Inject, Query, type StreamableFile } from '@nestjs/common';
import {
  comprobantesReporteEntradaSchema,
  exportacionEntradaSchema,
  type ComprobantesReporteEntradaValidada,
  type ExportacionEntradaValidada,
  type ReporteComprobantes,
} from '@restaurante/contratos';
import { PipeZod } from '../../nucleo/errores/pipes';
import { AlcanceDeReporteService } from './alcance';
import { ReporteComprobantesService } from './comprobantes.service';
import { ExportacionService } from './excel/exportacion.service';

/**
 * Estado de los comprobantes del mes y exportación a Excel (historia 009, entrega 9b, criterios 60 a 73):
 * `GET /reportes/comprobantes` y `GET /reportes/comprobantes/exportacion`. Después de validar la entrada, cada ruta resuelve
 * el alcance con el módulo `REPORTES` (criterios 4, 5 y 63); aquí solo cuenta `sucursalId`, el mes lo usa el servicio.
 *
 * Fase A de 9b: las rutas están registradas **sin** guardas y los servicios lanzan `Error('No implementado')`. En la fase C
 * (T28 y T29) el estado del mes lleva `@RequiereModulo('REPORTES')` y `@AlcanceDeReportes('SUCURSAL')`, y la exportación
 * `@RequiereModulo('REPORTES')` y `@AlcanceDeReportes('EMPRESA')` (solo el Administrador, criterio 65).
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
  async estadoDelMes(
    @Query(new PipeZod(comprobantesReporteEntradaSchema))
    consulta: ComprobantesReporteEntradaValidada,
  ): Promise<ReporteComprobantes> {
    const alcance = await this.alcance.resolver({ sucursalId: consulta.sucursalId });
    return this.comprobantes.comprobantes(consulta, alcance);
  }

  /** 200 `.xlsx`; 400 (mes); 403; 404; 422 `EXPORTACION_DEMASIADO_GRANDE`. */
  @Get('exportacion')
  async exportar(
    @Query(new PipeZod(exportacionEntradaSchema)) consulta: ExportacionEntradaValidada,
  ): Promise<StreamableFile> {
    const alcance = await this.alcance.resolver({ sucursalId: consulta.sucursalId });
    return this.exportacion.exportar(consulta, alcance);
  }
}
