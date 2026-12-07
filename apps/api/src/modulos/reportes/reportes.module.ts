import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria';
import { CajaModule } from '../caja';
import { CartaModule } from '../carta';
import { FacturacionModule } from '../facturacion';
import { PedidosModule } from '../pedidos';
import { PlataformaModule } from '../plataforma';
import { SeguridadModule } from '../seguridad';
import { AlcanceDeReporteService } from './alcance';
import { ControlReporteController } from './control.controller';
import { ReporteControlService } from './control.service';
import { CursorDeReportes } from './cursor';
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
 * (`ReporteControlService`) ya están implementados. En 9b se suman inventario (`InventarioModule`) y comprobantes con la
 * exportación a Excel.
 */
@Module({
  imports: [
    AuditoriaModule,
    CajaModule,
    CartaModule,
    FacturacionModule,
    PedidosModule,
    PlataformaModule,
    SeguridadModule,
  ],
  controllers: [VentasReporteController, ControlReporteController],
  providers: [
    AlcanceDeReporteService,
    CursorDeReportes,
    ReporteVentasService,
    ReporteTurnosService,
    ReporteProductosService,
    ReporteMozosService,
    ReporteControlService,
  ],
})
export class ReportesModule {}
