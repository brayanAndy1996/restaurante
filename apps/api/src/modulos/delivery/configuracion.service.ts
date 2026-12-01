import { Injectable } from '@nestjs/common';
import type {
  CondicionesInternas,
  DeliverySucursalEntrada,
  DeliverySucursalRespuesta,
  PlantillasEntrada,
  PlantillasRespuesta,
} from '@restaurante/contratos';

/**
 * Configuración de delivery de una sucursal y mensajes de la empresa (historia 008, criterios 1 a 5). Dueño de
 * `delivery_sucursal`, `tarifa_envio` y `plantilla_mensaje` (migración de la fase C). **Firmas** de la fase A: la
 * lógica se implementa en el grupo C1 (T7).
 */
@Injectable()
export class DeliveryConfiguracionService {
  /** `GET /sucursales/:sucursalId/delivery` (criterio 1). */
  obtener(sucursalId: string): Promise<DeliverySucursalRespuesta> {
    void sucursalId;
    throw new Error('No implementado');
  }

  /** `PUT /sucursales/:sucursalId/delivery` (criterio 2): deja la fila `configurar_delivery_sucursal` si algo cambió. */
  guardar(
    sucursalId: string,
    entrada: DeliverySucursalEntrada,
  ): Promise<DeliverySucursalRespuesta> {
    void sucursalId;
    void entrada;
    throw new Error('No implementado');
  }

  /** `GET /delivery/mensajes` (criterio 3). */
  plantillas(): Promise<PlantillasRespuesta> {
    throw new Error('No implementado');
  }

  /** `PUT /delivery/mensajes` (criterio 3): deja la fila `configurar_mensajes_delivery` si algo cambió. */
  guardarPlantillas(entrada: PlantillasEntrada): Promise<PlantillasRespuesta> {
    void entrada;
    throw new Error('No implementado');
  }

  /** `GET /delivery/condiciones` (criterio 4): las condiciones de la sucursal activa para la PWA. */
  condiciones(): Promise<CondicionesInternas> {
    throw new Error('No implementado');
  }
}
