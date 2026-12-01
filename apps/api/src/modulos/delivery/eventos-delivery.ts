import { Injectable } from '@nestjs/common';
import type { TipoOrden } from '@restaurante/dominio';

/**
 * Los eventos en tiempo real del pedido (historia 008, criterios 30, 45, 48, 57 y 75): `pedido.nuevo` y `pedido.cambio`
 * van a la sala de la sucursal con el `PublicadorEventos` de 003, después de confirmar la transacción
 * (`ContextoEmpresa.alConfirmar`). **Firmas** de la fase A: la lógica se implementa en los grupos C2 y C3.
 */
@Injectable()
export class EventosDelivery {
  /** Un pedido web nuevo: la bandeja suena. */
  nuevo(sucursalId: string, datos: { ordenId: string; numero: number; tipo: TipoOrden }): void {
    void sucursalId;
    void datos;
    throw new Error('No implementado');
  }

  /** Un pedido cambió de estado: la bandeja se refresca, sin sonido. */
  cambio(sucursalId: string, datos: { ordenId: string; estado: string }): void {
    void sucursalId;
    void datos;
    throw new Error('No implementado');
  }
}
