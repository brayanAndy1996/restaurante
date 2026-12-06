import { Injectable } from '@nestjs/common';
import type { RangoReporteEntradaValidada, ReporteVentas } from '@restaurante/contratos';

/**
 * Resumen de ventas (historia 009, criterios 11 a 20): compone facturación, caja, pedidos y plataforma por sus servicios
 * de consulta, sin SQL propio. Fase A de 9a: solo la firma; lanza `Error('No implementado')` hasta T10.
 */
@Injectable()
export class ReporteVentasService {
  /** `GET /reportes/ventas/resumen`. */
  async resumen(_consulta: RangoReporteEntradaValidada): Promise<ReporteVentas> {
    throw new Error('No implementado');
  }
}
