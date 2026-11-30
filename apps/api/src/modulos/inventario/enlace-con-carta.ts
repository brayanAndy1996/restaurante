import { Inject, Injectable } from '@nestjs/common';
import { GanchosDeProducto } from '../carta';
import { MovimientosDeStock } from './movimientos';

/**
 * Lo que el inventario hace cuando la carta cambia el `tipoControlStock` de un producto, dentro de la transacción del
 * `PATCH` (historia 007, ronda 1 de ataque): si el producto deja de ser una porción, sus filas de stock olvidan el día
 * del saldo, para que un regreso posterior a porciones no cierre (ni mermee) lo que se tuvo como unidades.
 */
@Injectable()
export class EnlaceConCarta {
  constructor(
    @Inject(GanchosDeProducto) ganchos: GanchosDeProducto,
    @Inject(MovimientosDeStock) movimientos: MovimientosDeStock,
  ) {
    ganchos.registrarAlCambiarControl(async (cambio) => {
      if (cambio.desde === 'PORCIONES' && cambio.hacia !== 'PORCIONES') {
        await movimientos.olvidarDiaDeSaldo(cambio.productoId);
      }
    });
  }
}
