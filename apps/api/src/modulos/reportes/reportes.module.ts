import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria';
import { CajaModule } from '../caja';
import { CartaModule } from '../carta';
import { FacturacionModule } from '../facturacion';
import { InventarioModule } from '../inventario';
import { PedidosModule } from '../pedidos';
import { PlataformaModule } from '../plataforma';
import { SeguridadModule } from '../seguridad';
import { AlcanceDeReporteService } from './alcance';
import { ComprobantesReporteController } from './comprobantes.controller';
import { ReporteComprobantesService } from './comprobantes.service';
import { ControlReporteController } from './control.controller';
import { ReporteControlService } from './control.service';
import { CursorDeReportes } from './cursor';
import { CupoDeExportaciones } from './excel/cupo-de-exportaciones';
import { ExportacionService } from './excel/exportacion.service';
import { InventarioReporteController } from './inventario.controller';
import { ReporteInventarioService } from './inventario.service';
import { ReporteMozosService } from './mozos.service';
import { ReporteProductosService } from './productos.service';
import { ReporteTurnosService } from './turnos.service';
import { VentasReporteController } from './ventas.controller';
import { ReporteVentasService } from './ventas.service';

/**
 * Reportes (historia 009): módulo **sin tablas** que compone los servicios de consulta de los módulos dueños (facturación,
 * caja, pedidos, carta, auditoría, plataforma y seguridad). No consulta tablas ajenas ni escribe SQL: todo corre en la
 * transacción de la petición con la empresa fijada (criterios 42 a 45). Ningún módulo lo importa.
 *
 * Entrega 9a (ventas y control): `GET /reportes/ventas/(resumen|turnos|productos|mozos)` y `GET /reportes/control`. Todas
 * las rutas llevan `@RequiereModulo('REPORTES')` y `@AlcanceDeReportes('SUCURSAL')` (T7); los servicios de ventas
 * (`ReporteVentasService`, `ReporteTurnosService`, `ReporteProductosService`, `ReporteMozosService`) y de control
 * (`ReporteControlService`) ya están implementados.
 *
 * Entrega 9b (stock, comprobantes y Excel): `GET /reportes/inventario/(stock|kardex/:productoId|mermas)`,
 * `GET /reportes/comprobantes` y `GET /reportes/comprobantes/exportacion`, con `InventarioModule` y los servicios
 * `ReporteInventarioService`, `ReporteComprobantesService` y `ExportacionService`, todos implementados. Las rutas
 * llevan las mismas guardas que las de 9a (módulo y alcance), y las de comprobantes aceptan solo `GET` (`SoloGetInterceptor`).
 */
@Module({
  imports: [
    AuditoriaModule,
    CajaModule,
    CartaModule,
    FacturacionModule,
    InventarioModule,
    PedidosModule,
    PlataformaModule,
    SeguridadModule,
  ],
  controllers: [
    VentasReporteController,
    ControlReporteController,
    InventarioReporteController,
    ComprobantesReporteController,
  ],
  providers: [
    AlcanceDeReporteService,
    CursorDeReportes,
    ReporteVentasService,
    ReporteTurnosService,
    ReporteProductosService,
    ReporteMozosService,
    ReporteControlService,
    ReporteInventarioService,
    ReporteComprobantesService,
    CupoDeExportaciones,
    ExportacionService,
  ],
})
export class ReportesModule {}
