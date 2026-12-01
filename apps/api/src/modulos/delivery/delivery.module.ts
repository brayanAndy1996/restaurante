import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria';
import { CartaModule } from '../carta';
import { CartaWebModule } from '../carta-web';
import { ImpresionModule } from '../impresion';
import { PedidosModule } from '../pedidos';
import { SeguridadModule } from '../seguridad';
import { BandejaController } from './bandeja.controller';
import { BandejaService } from './bandeja.service';
import { ClientesController } from './clientes.controller';
import { ClientesService } from './clientes.service';
import { ConfiguracionController } from './configuracion.controller';
import { DeliveryConfiguracionService } from './configuracion.service';
import { ConfirmacionService } from './confirmacion.service';
import { Entregas } from './entregas';
import { EventosDelivery } from './eventos-delivery';
import { MensajesDePedido } from './mensajes';
import { PedidoWebGuardado } from './pedido-web-guardado';
import { PedidosWebService } from './pedidos-web.service';
import { PublicoController } from './publico.controller';
import { TicketDePedido } from './ticket-de-pedido';
import { TopeDeCreaciones } from './tope-de-creaciones';
import { TelefonicosController } from './telefonicos.controller';
import { PedidosTelefonicosService } from './telefonicos.service';

/**
 * Para llevar y delivery (historia 008): dueño de `delivery_sucursal`, `tarifa_envio`, `plantilla_mensaje`, `cliente`,
 * `cliente_direccion`, `entrega` y `pedido_web` (migración de la fase C, T6). Usa `OrdenesSinMesaService`,
 * `CuentasDePedidos` y `PedidosConsultaService` (pedidos), `CartaVentaService` y `CartaConsultaService` (carta),
 * `ContextoPublico` y `CartaWebConsultaService` (carta web), `SucursalesConsultaService` (plataforma, global), la cola de
 * impresión, la auditoría y la seguridad; nunca consulta tablas ajenas. Nadie importa `DeliveryModule`, y `PedidosModule`
 * no depende de él: no hay ciclos.
 *
 * Fase A: las firmas, con todas las rutas registradas y sin guardas (`@Permiso`, `@RequiereModulo`); las tres rutas
 * públicas ya son `@Publica` y, desde el grupo C2, tienen su lógica (el pedido web del cliente).
 */
@Module({
  imports: [
    AuditoriaModule,
    CartaModule,
    CartaWebModule,
    ImpresionModule,
    PedidosModule,
    SeguridadModule,
  ],
  controllers: [
    ConfiguracionController,
    PublicoController,
    BandejaController,
    TelefonicosController,
    ClientesController,
  ],
  providers: [
    DeliveryConfiguracionService,
    PedidosWebService,
    BandejaService,
    ConfirmacionService,
    PedidosTelefonicosService,
    ClientesService,
    EventosDelivery,
    Entregas,
    PedidoWebGuardado,
    MensajesDePedido,
    TicketDePedido,
    TopeDeCreaciones,
  ],
})
export class DeliveryModule {}
