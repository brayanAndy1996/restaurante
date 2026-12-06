import { Inject, Injectable } from '@nestjs/common';
import { GanchosDeProducto } from '../carta';
import { EventosInventario } from './eventos-inventario';
import { MovimientosDeStock, type ControlConStock } from './movimientos';

const comoControl = (tipo: string): ControlConStock =>
  tipo === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';

/**
 * Lo que el inventario hace cuando la carta cambia el `tipoControlStock` de un producto, dentro de la transacción del
 * `PATCH` (historia 007, rondas 1 y 2 de ataque):
 * - si el producto deja de ser una porción, primero se registra el cierre pendiente que ya correspondía y después sus filas
 *   de stock olvidan el día del saldo, para que un regreso posterior a porciones no cierre (ni mermee) lo que se tuvo como
 *   unidades;
 * - si el cambio saca al producto de las alertas (pasa a `SIN_CONTROL` estando bajo su mínimo) o lo devuelve a ellas (recupera
 *   el control con un saldo menor que su mínimo), se registra `inventario.alerta` en la sala de cada sucursal con el módulo
 *   `INVENTARIO`, una vez por cruce; se publica al confirmar el `PATCH` (7b, criterios 87 a 89).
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
      if (hacia === 'SIN_CONTROL' && desde !== 'SIN_CONTROL') {
        // El estado de antes se mide con el cierre pendiente todavía sin registrar (el cierre lo deja el saldo en 0).
        const antes = await movimientos.bajoMinimoPorSucursal(productoId, comoControl(desde));
        if (desde === 'PORCIONES') await movimientos.cerrarAlDejarDeSerPorcion(productoId);
        for (const [sucursalId, bajo] of antes) {
          if (bajo) eventos.alerta(sucursalId, productoId, false);
        }
        return;
      }
      if (desde === 'PORCIONES' && hacia !== 'PORCIONES') {
        await movimientos.cerrarAlDejarDeSerPorcion(productoId);
      }
      if (desde === 'SIN_CONTROL' && hacia !== 'SIN_CONTROL') {
        const despues = await movimientos.bajoMinimoPorSucursal(productoId, comoControl(hacia));
        for (const [sucursalId, bajo] of despues) {
          if (bajo) eventos.alerta(sucursalId, productoId, true);
        }
      }
    });
  }
}
