import { Injectable } from '@nestjs/common';
import type { ReporteTurnos, TurnosReporteEntradaValidada } from '@restaurante/contratos';
import type { AlcanceDeReporte } from './alcance';

/**
 * Ventas por turno (historia 009, criterios 21 a 24): turnos de caja y su resumen de facturación, sin SQL propio. Fase A de
 * 9a: solo la firma; lanza `Error('No implementado')` hasta T10.
 */
@Injectable()
export class ReporteTurnosService {
  /** `GET /reportes/ventas/turnos`. */
  async lista(
    _consulta: TurnosReporteEntradaValidada,
    _alcance: AlcanceDeReporte,
  ): Promise<ReporteTurnos> {
    throw new Error('No implementado');
  }
}
