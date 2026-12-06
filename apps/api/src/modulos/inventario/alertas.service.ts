import { Injectable } from '@nestjs/common';
import type {
  AlertasStockRespuesta,
  StockMinimoEntrada,
  StockProducto,
} from '@restaurante/contratos';

/**
 * Stock mínimo y alertas de la sucursal activa (historia 007, entrega 7b, criterios 86 a 89). Escribe
 * `stock_sucursal.stock_minimo` y `bajo_minimo_desde` por `MovimientosDeStock`. Fase A: solo las firmas; la
 * implementación llega en T31.
 */
@Injectable()
export class AlertasService {
  /**
   * Criterio 86: fija o quita (`null`) el mínimo y devuelve el `stockProducto` de la sucursal activa; 404 si el
   * producto es de otra empresa o no existe; 422 `REFERENCIA_INVALIDA` sin control; audita `configurar_stock_minimo`
   * (sin fila si no cambia). Publica `inventario.alerta` si cruza (criterio 89).
   */
  fijarMinimo(productoId: string, entrada: StockMinimoEntrada): Promise<StockProducto> {
    void productoId;
    void entrada;
    throw new Error('No implementado');
  }

  /** Criterio 88: los productos bajo mínimo de la sucursal activa, del que bajó hace más tiempo al más reciente. */
  alertas(): Promise<AlertasStockRespuesta> {
    throw new Error('No implementado');
  }
}
