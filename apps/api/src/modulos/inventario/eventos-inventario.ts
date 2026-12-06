import { Inject, Injectable } from '@nestjs/common';
import { MAXIMO_PRODUCTOS_EN_EVENTO_STOCK } from '@restaurante/contratos';
import { estadoActual, type EstadoOperacion } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { PUBLICADOR_EVENTOS, type PublicadorEventos } from '../../nucleo/eventos';

/**
 * Arma y registra los eventos del inventario (historia 007, criterio 53) con `ContextoEmpresa.alConfirmar`: salen
 * solo después de confirmar la transacción, nunca en una reversión, un rechazo ni una réplica. Van en la sala de la
 * sucursal, solo con ids. El evento lleva la empresa del contexto: el publicador corre sin contexto.
 *
 * Una operación publica un solo `inventario.stock` por sucursal aunque varios pasos toquen productos: acumulan los
 * ids y el evento se arma al confirmar.
 */
@Injectable()
export class EventosInventario {
  /** Productos tocados por sucursal en la operación en curso (se descarta sola cuando la operación termina). */
  private readonly acumulados = new WeakMap<EstadoOperacion, Map<string, Set<string>>>();

  constructor(
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(PUBLICADOR_EVENTOS) private readonly publicador: PublicadorEventos,
  ) {}

  /**
   * `inventario.stock` (criterio 53): cambió el saldo de estos productos en la sucursal. Con más de
   * `MAXIMO_PRODUCTOS_EN_EVENTO_STOCK` productos el evento va con `productoIds: null` ("vuelve a pedir todo").
   */
  stock(sucursalId: string, productoIds: Iterable<string>): void {
    const empresaId = this.contexto.empresaActual();
    const estado = estadoActual();
    const ids = [...productoIds];
    if (ids.length === 0) return;
    if (estado === undefined) return;
    const porSucursal = this.acumulados.get(estado) ?? new Map<string, Set<string>>();
    this.acumulados.set(estado, porSucursal);
    const existente = porSucursal.get(sucursalId);
    if (existente !== undefined) {
      for (const id of ids) existente.add(id);
      return;
    }
    const tocados = new Set(ids);
    porSucursal.set(sucursalId, tocados);
    this.contexto.alConfirmar(() =>
      this.publicador.publicar({
        empresaId,
        sala: { tipo: 'sucursal', sucursalId },
        nombre: 'inventario.stock',
        datos: {
          sucursalId,
          productoIds: tocados.size > MAXIMO_PRODUCTOS_EN_EVENTO_STOCK ? null : [...tocados].sort(),
        },
      }),
    );
  }

  /**
   * `inventario.alerta` (7b, criterio 89): el producto cruzó su mínimo (`bajoMinimo: true` al bajar de él, `false` al
   * salir). Un evento por producto que cruza, solo después de confirmar: una réplica, una reversión o un rechazo no
   * publican nada. Sala de la sucursal, solo ids.
   */
  alerta(sucursalId: string, productoId: string, bajoMinimo: boolean): void {
    const empresaId = this.contexto.empresaActual();
    this.contexto.alConfirmar(() =>
      this.publicador.publicar({
        empresaId,
        sala: { tipo: 'sucursal', sucursalId },
        nombre: 'inventario.alerta',
        datos: { sucursalId, productoId, bajoMinimo },
      }),
    );
  }
}
