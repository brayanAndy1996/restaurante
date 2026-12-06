import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  productosReporteEntradaSchema,
  rangoReporteEntradaSchema,
  turnosReporteEntradaSchema,
  type ProductosReporteEntradaValidada,
  type RangoReporteEntradaValidada,
  type ReporteMozos,
  type ReporteProductos,
  type ReporteTurnos,
  type ReporteVentas,
  type TurnosReporteEntradaValidada,
} from '@restaurante/contratos';
import { PipeZod } from '../../nucleo/errores/pipes';
import { ReporteMozosService } from './mozos.service';
import { ReporteProductosService } from './productos.service';
import { ReporteTurnosService } from './turnos.service';
import { ReporteVentasService } from './ventas.service';

/**
 * Reportes de ventas (historia 009, entrega 9a, criterios 11 a 32). Todas son `GET` bajo `/reportes/ventas`.
 *
 * Fase A de 9a: las rutas están registradas **sin** `@RequiereModulo('REPORTES')` ni `@AlcanceDeReportes('SUCURSAL')`, y
 * los servicios lanzan `Error('No implementado')`; las guardas se agregan en la fase C (T7).
 */
@Controller('reportes/ventas')
export class VentasReporteController {
  constructor(
    @Inject(ReporteVentasService) private readonly ventas: ReporteVentasService,
    @Inject(ReporteTurnosService) private readonly turnos: ReporteTurnosService,
    @Inject(ReporteProductosService) private readonly productos: ReporteProductosService,
    @Inject(ReporteMozosService) private readonly mozos: ReporteMozosService,
  ) {}

  /** 200 `reporteVentas`; 400; 403; 404. */
  @Get('resumen')
  resumen(
    @Query(new PipeZod(rangoReporteEntradaSchema)) consulta: RangoReporteEntradaValidada,
  ): Promise<ReporteVentas> {
    return this.ventas.resumen(consulta);
  }

  /** 200 `reporteTurnos`; 400 (rango o cursor); 403; 404. */
  @Get('turnos')
  listaDeTurnos(
    @Query(new PipeZod(turnosReporteEntradaSchema)) consulta: TurnosReporteEntradaValidada,
  ): Promise<ReporteTurnos> {
    return this.turnos.lista(consulta);
  }

  /** 200 `reporteProductos`; 400; 403; 404. */
  @Get('productos')
  porProducto(
    @Query(new PipeZod(productosReporteEntradaSchema)) consulta: ProductosReporteEntradaValidada,
  ): Promise<ReporteProductos> {
    return this.productos.productos(consulta);
  }

  /** 200 `reporteMozos`; 400; 403; 404. */
  @Get('mozos')
  porMozo(
    @Query(new PipeZod(rangoReporteEntradaSchema)) consulta: RangoReporteEntradaValidada,
  ): Promise<ReporteMozos> {
    return this.mozos.mozos(consulta);
  }
}
