import { Injectable } from '@nestjs/common';
import type { ControlReporteEntradaValidada, ReporteControl } from '@restaurante/contratos';
import type { AlcanceDeReporte } from './alcance';

/**
 * Reporte de control (historia 009, criterios 33 a 41): eventos de la auditoría con los nombres de personas, equipos y
 * sucursales, sin SQL propio. Fase A de 9a: solo la firma; lanza `Error('No implementado')` hasta T13.
 */
@Injectable()
export class ReporteControlService {
  /** `GET /reportes/control`. */
  async control(
    _consulta: ControlReporteEntradaValidada,
    _alcance: AlcanceDeReporte,
  ): Promise<ReporteControl> {
    throw new Error('No implementado');
  }
}
