import { Global, Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria';
import { CartaModule } from '../carta';
import { PlataformaModule } from '../plataforma';
import { SeguridadModule } from '../seguridad';
import { AjustesController } from './ajustes.controller';
import { AlertasService } from './alertas.service';
import { CierrePorciones } from './cierre-porciones';
import { ConsultasController } from './consultas.controller';
import { EnlaceConCarta } from './enlace-con-carta';
import { EventosInventario } from './eventos-inventario';
import { IngresosController } from './ingresos.controller';
import { IngresosService } from './ingresos.service';
import { InventarioConsultaService } from './inventario-consulta.service';
import { InventarioService } from './inventario.service';
import { MinimosController } from './minimos.controller';
import { MovimientosDeStock } from './movimientos';
import { OperacionesStockService } from './operaciones.service';
import { PorcionesController } from './porciones.controller';
import { ProveedoresController } from './proveedores.controller';
import { ProveedoresService } from './proveedores.service';
import { ReglasController } from './reglas.controller';
import { ReglasInventarioService } from './reglas.service';

/**
 * Inventario (historia 007): dueño de `inventario_sucursal`, `stock_sucursal`, `movimiento_kardex` y
 * `operacion_stock` y, desde la entrega 7b, de `proveedor`, `ingreso_mercaderia` e `ingreso_mercaderia_linea`. Usa carta (`CartaConsultaService`,
 * `CartaDisponibilidadService`), plataforma (sucursales, suscripciones y la lista de empresas del barrido), auditoría y
 * seguridad; nunca consulta tablas ajenas, y pedidos
 * no depende de él: `PuertoInventarioModule` resuelve el token `INVENTARIO` con el `InventarioService` que este módulo
 * exporta (por eso es global). Exporta el servicio del puerto, las lecturas (los reportes, más adelante) y el barrido
 * del cierre (el worker).
 */
@Global()
@Module({
  imports: [AuditoriaModule, CartaModule, PlataformaModule, SeguridadModule],
  controllers: [
    ReglasController,
    PorcionesController,
    AjustesController,
    ConsultasController,
    ProveedoresController,
    IngresosController,
    MinimosController,
  ],
  providers: [
    InventarioService,
    MovimientosDeStock,
    EventosInventario,
    EnlaceConCarta,
    InventarioConsultaService,
    ReglasInventarioService,
    OperacionesStockService,
    CierrePorciones,
    ProveedoresService,
    IngresosService,
    AlertasService,
  ],
  exports: [InventarioService, InventarioConsultaService, CierrePorciones],
})
export class InventarioModule {}
