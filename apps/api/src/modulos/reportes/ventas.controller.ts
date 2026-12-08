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
import { AlcanceDeReportes, RequiereModulo } from '../seguridad';
import { AlcanceDeReporteService } from './alcance';
import { ReporteMozosService } from './mozos.service';
import { ReporteProductosService } from './productos.service';
import { ReporteTurnosService } from './turnos.service';
import { ReporteVentasService } from './ventas.service';

/**
 * Reportes de ventas (historia 009, entrega 9a, criterios 11 a 32). Todas son `GET` bajo `/reportes/ventas` y llevan la
 * guarda "Reportes" (criterios 1 a 3): `@RequiereModulo('REPORTES')` arriba y `@AlcanceDeReportes('SUCURSAL')` abajo, para
 * que el rechazo por rol (403 `PROHIBIDO`) vaya antes que el de módulo. Después de validar la entrada, el controlador
 * resuelve el alcance (rango y sucursales, criterios 4 a 6) y se lo pasa al servicio.
 */
@RequiereModulo('REPORTES')
@AlcanceDeReportes('SUCURSAL')
@Controller('reportes/ventas')
export class VentasReporteController {
  constructor(
    @Inject(AlcanceDeReporteService) private readonly alcance: AlcanceDeReporteService,
    @Inject(ReporteVentasService) private readonly ventas: ReporteVentasService,
    @Inject(ReporteTurnosService) private readonly turnos: ReporteTurnosService,
    @Inject(ReporteProductosService) private readonly productos: ReporteProductosService,
    @Inject(ReporteMozosService) private readonly mozos: ReporteMozosService,
  ) {}

  /** 200 `reporteVentas`; 400; 403; 404. */
  @Get('resumen')
  async resumen(
    @Query(new PipeZod(rangoReporteEntradaSchema)) consulta: RangoReporteEntradaValidada,
  ): Promise<ReporteVentas> {
    return this.ventas.resumen(consulta, await this.alcance.resolver(consulta));
  }

  /** 200 `reporteTurnos`; 400 (rango o cursor); 403; 404. */
  @Get('turnos')
  async listaDeTurnos(
    @Query(new PipeZod(turnosReporteEntradaSchema)) consulta: TurnosReporteEntradaValidada,
  ): Promise<ReporteTurnos> {
    return this.turnos.lista(consulta, await this.alcance.resolver(consulta));
  }

  /** 200 `reporteProductos`; 400; 403; 404. */
  @Get('productos')
  async porProducto(
    @Query(new PipeZod(productosReporteEntradaSchema)) consulta: ProductosReporteEntradaValidada,
  ): Promise<ReporteProductos> {
    return this.productos.productos(consulta, await this.alcance.resolver(consulta));
  }

  /** 200 `reporteMozos`; 400; 403; 404. */
  @Get('mozos')
  async porMozo(
    @Query(new PipeZod(rangoReporteEntradaSchema)) consulta: RangoReporteEntradaValidada,
  ): Promise<ReporteMozos> {
    return this.mozos.mozos(consulta, await this.alcance.resolver(consulta));
  }
}
