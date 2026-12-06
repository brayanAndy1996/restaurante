import { Injectable } from '@nestjs/common';
import type { ProductosReporteEntradaValidada, ReporteProductos } from '@restaurante/contratos';

/**
 * Ventas por producto y familia (historia 009, criterios 25 a 29): líneas de facturación, productos de pedidos y nombres
 * de carta, sin SQL propio. Fase A de 9a: solo la firma; lanza `Error('No implementado')` hasta T10.
 */
@Injectable()
export class ReporteProductosService {
  /** `GET /reportes/ventas/productos`. */
  async productos(_consulta: ProductosReporteEntradaValidada): Promise<ReporteProductos> {
    throw new Error('No implementado');
  }
}
