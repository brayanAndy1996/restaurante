import { Inject, Injectable } from '@nestjs/common';
import type { DestinoSobrantes } from '@restaurante/dominio/inventario';
import { GanchosDeProducto } from '../carta';
import { EventosInventario } from './eventos-inventario';
import { MovimientosDeStock, type ControlConStock } from './movimientos';

const comoControl = (tipo: string): ControlConStock =>
  tipo === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';

/**
 * Lo que el inventario hace cuando la carta cambia el `tipoControlStock` de un producto, dentro de la transacción del
 * `PATCH` (historia 007, rondas 1 a 3 de ataque):
 * - si el producto deja de ser una porción, primero se registra el cierre pendiente que ya correspondía y después sus filas
 *   de stock olvidan el día del saldo, para que un regreso posterior a porciones no cierre (ni mermee) lo que se tuvo como
 *   unidades;
 * - si el cambio saca al producto de las alertas o lo devuelve a ellas, se registra `inventario.alerta` en la sala de cada
 *   sucursal con el módulo `INVENTARIO`, una vez por cruce; se publica al confirmar el `PATCH` (7b, criterios 87 a 89). El
 *   "antes" es lo que mostraban el stock y las alertas antes del `PATCH` (con el tipo y el destino de sobrantes ANTERIORES,
 *   y el cierre pendiente aplicado) y el "después" lo que muestran ahora; un `SIN_CONTROL` nunca está bajo mínimo.
 */
@Injectable()
export class EnlaceConCarta {
  constructor(
    @Inject(GanchosDeProducto) ganchos: GanchosDeProducto,
    @Inject(MovimientosDeStock) movimientos: MovimientosDeStock,
    @Inject(EventosInventario) eventos: EventosInventario,
  ) {
    ganchos.registrarAlCambiarControl(async (cambio) => {
      const { productoId, desde, hacia } = cambio;
      // El estado de antes se mide con el cierre pendiente todavía sin registrar y con el destino anterior.
      const antes =
        desde === 'SIN_CONTROL'
          ? new Map<string, boolean>()
          : await movimientos.bajoMinimoPorSucursal(
              productoId,
              comoControl(desde),
              cambio.destinoDesde as DestinoSobrantes,
            );
      if (desde === 'PORCIONES' && hacia !== 'PORCIONES') {
        await movimientos.cerrarAlDejarDeSerPorcion(productoId);
      }
      const despues =
        hacia === 'SIN_CONTROL'
          ? new Map<string, boolean>()
          : await movimientos.bajoMinimoPorSucursal(
              productoId,
              comoControl(hacia),
              cambio.destinoHacia as DestinoSobrantes,
            );
      for (const sucursalId of new Set([...antes.keys(), ...despues.keys()])) {
        const estabaBajo = antes.get(sucursalId) ?? false;
        const quedaBajo = despues.get(sucursalId) ?? false;
        if (estabaBajo !== quedaBajo) eventos.alerta(sucursalId, productoId, quedaBajo);
      }
    });
  }
}
