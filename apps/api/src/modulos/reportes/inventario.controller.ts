import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import {
  kardexReporteEntradaSchema,
  mermasReporteEntradaSchema,
  stockReporteEntradaSchema,
  type KardexReporteEntradaValidada,
  type KardexRespuesta,
  type MermasReporteEntradaValidada,
  type ReporteMermas,
  type ReporteStock,
  type StockReporteEntrada,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { AlcanceDeReportes, RequiereModulo } from '../seguridad';
import { AlcanceDeReporteService } from './alcance';
import { ReporteInventarioService } from './inventario.service';

/** Cada sucursal del reporte debe tener los dos módulos (pregunta 10). */
const MODULOS_DE_INVENTARIO = ['REPORTES', 'INVENTARIO'] as const;

/**
 * Reportes de inventario (historia 009, entrega 9b, criterios 54 a 59): `GET /reportes/inventario/(stock|kardex/:productoId|mermas)`.
 * Después de validar la entrada, cada ruta resuelve el alcance con los módulos `REPORTES` e `INVENTARIO` (criterios 4, 5 y 54): en el stock
 * y el kardex solo cuenta `sucursalId` (el rango del kardex es un filtro del kardex, no el rango de 93 días de los reportes).
 *
 * Las tres rutas llevan la guarda "Reportes" (criterios 1 a 3): `@RequiereModulo('REPORTES')` arriba y
 * `@AlcanceDeReportes('SUCURSAL')` abajo, para que el rechazo por rol vaya antes que el de módulo.
 */
@RequiereModulo('REPORTES')
@AlcanceDeReportes('SUCURSAL')
@Controller('reportes/inventario')
export class InventarioReporteController {
  constructor(
    @Inject(AlcanceDeReporteService) private readonly alcance: AlcanceDeReporteService,
    @Inject(ReporteInventarioService) private readonly inventario: ReporteInventarioService,
  ) {}

  /** 200 `reporteStock`; 400; 403; 404. */
  @Get('stock')
  async stock(
    @Query(new PipeZod(stockReporteEntradaSchema)) consulta: StockReporteEntrada,
  ): Promise<ReporteStock> {
    const alcance = await this.alcance.resolver(
      { sucursalId: consulta.sucursalId },
      MODULOS_DE_INVENTARIO,
    );
    return this.inventario.stock(consulta, alcance);
  }

  /** 200 `kardexRespuesta`; 400; 403; 404 (producto de otra empresa o inexistente, o sucursal de otra empresa). */
  @Get('kardex/:productoId')
  async kardex(
    @Param('productoId', PipeUuid) productoId: string,
    @Query(new PipeZod(kardexReporteEntradaSchema)) consulta: KardexReporteEntradaValidada,
  ): Promise<KardexRespuesta> {
    const alcance = await this.alcance.resolver(
      { sucursalId: consulta.sucursalId },
      MODULOS_DE_INVENTARIO,
    );
    return this.inventario.kardex(productoId, consulta, alcance);
  }

  /** 200 `reporteMermas`; 400 (rango o cursor); 403; 404. */
  @Get('mermas')
  async mermas(
    @Query(new PipeZod(mermasReporteEntradaSchema)) consulta: MermasReporteEntradaValidada,
  ): Promise<ReporteMermas> {
    const alcance = await this.alcance.resolver(consulta, MODULOS_DE_INVENTARIO);
    return this.inventario.mermas(consulta, alcance);
  }
}
