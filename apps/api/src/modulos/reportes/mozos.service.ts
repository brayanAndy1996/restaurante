import { Injectable } from '@nestjs/common';
import type { RangoReporteEntradaValidada, ReporteMozos } from '@restaurante/contratos';

/**
 * Ventas por mozo (historia 009, criterios 30 a 32): comprobantes de facturación atribuidos al mozo de su orden, sin SQL
 * propio. Fase A de 9a: solo la firma; lanza `Error('No implementado')` hasta T10.
 */
@Injectable()
export class ReporteMozosService {
  /** `GET /reportes/ventas/mozos`. */
  async mozos(_consulta: RangoReporteEntradaValidada): Promise<ReporteMozos> {
    throw new Error('No implementado');
  }
}
