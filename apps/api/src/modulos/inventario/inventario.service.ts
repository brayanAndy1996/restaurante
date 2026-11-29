import { Injectable } from '@nestjs/common';
import type {
  AlAnularEntrada,
  AlEnviarEntrada,
  DisponiblesEntrada,
  InventarioPuerto,
} from '../pedidos/inventario/inventario.puerto';

/**
 * El inventario real (historia 007, entrega 7a): implementa el puerto `INVENTARIO` de pedidos sin cambiar su firma.
 * Descuenta al enviar, devuelve o mermea al anular y responde cuántos quedan (`disponibles`). Es dueño de
 * `inventario_sucursal`, `stock_sucursal`, `movimiento_kardex` y `operacion_stock` (por sus servicios; los demás
 * módulos nunca consultan esas tablas).
 *
 * Fase A: solo las firmas. La implementación (los pasos del plan, "Flujo de `alEnviar`") llega en la fase C.
 */
@Injectable()
export class InventarioService implements InventarioPuerto {
  /** Llamado una vez por envío o venta de mostrador, dentro de su transacción (criterios 9 a 23). */
  async alEnviar(entrada: AlEnviarEntrada): Promise<void> {
    void entrada;
    throw new Error('No implementado');
  }

  /** Llamado una vez por anulación de ítem o de orden, dentro de su transacción (criterios 24 a 29). */
  async alAnular(entrada: AlAnularEntrada): Promise<void> {
    void entrada;
    throw new Error('No implementado');
  }

  /** El saldo vigente de cada producto con control pedido; vacío sin el módulo (criterios 10 y 49). */
  async disponibles(entrada: DisponiblesEntrada): Promise<ReadonlyMap<string, number>> {
    void entrada;
    throw new Error('No implementado');
  }
}
