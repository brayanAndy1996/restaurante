import { Inject, Injectable } from '@nestjs/common';
import type { EstadoOrden, TipoOrden } from '@restaurante/dominio';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { PUBLICADOR_EVENTOS, type PublicadorEventos } from '../../nucleo/eventos';

/**
 * Los eventos en tiempo real del pedido (historia 008, criterios 30, 45, 48, 57 y 75): `pedido.nuevo` y `pedido.cambio`
 * van a la sala de la sucursal con el `PublicadorEventos` de 003, después de confirmar la transacción
 * (`ContextoEmpresa.alConfirmar`): nunca en una reversión, una réplica ni un rechazo. Llevan solo ids, el número, el tipo
 * o el estado (menos de 4 KB y sin datos personales). El evento lleva la empresa del contexto: el publicador corre sin
 * contexto.
 */
@Injectable()
export class EventosDelivery {
  constructor(
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(PUBLICADOR_EVENTOS) private readonly publicador: PublicadorEventos,
  ) {}

  /** Un pedido web nuevo: la bandeja suena. */
  nuevo(sucursalId: string, datos: { ordenId: string; numero: number; tipo: TipoOrden }): void {
    this.publicar(sucursalId, 'pedido.nuevo', { ...datos });
  }

  /** Un pedido cambió de estado: la bandeja se refresca, sin sonido. */
  cambio(sucursalId: string, datos: { ordenId: string; estado: EstadoOrden }): void {
    this.publicar(sucursalId, 'pedido.cambio', { ...datos });
  }

  private publicar(sucursalId: string, nombre: string, datos: Record<string, unknown>): void {
    const empresaId = this.contexto.empresaActual();
    this.contexto.alConfirmar(() =>
      this.publicador.publicar({
        empresaId,
        sala: { tipo: 'sucursal', sucursalId },
        nombre,
        datos,
      }),
    );
  }
}
