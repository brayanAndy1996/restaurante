import { Injectable } from '@nestjs/common';
import type {
  ComprobantesReporteEntradaValidada,
  ReporteComprobantes,
} from '@restaurante/contratos';
import type { AlcanceDeReporte } from './alcance';

/**
 * Estado de los comprobantes del mes y consumo de la cuota (historia 009, entrega 9b, criterios 60 a 62): compone
 * `ComprobantesConsultaService.estadoDelMes` con `SuscripcionService.consumoDeSucursales` y el nombre de las sucursales del
 * alcance, sin SQL propio. Recibe el alcance ya resuelto con el módulo `REPORTES`.
 *
 * Fase A de 9b: solo la firma; lanza `Error('No implementado')` hasta T28.
 */
@Injectable()
export class ReporteComprobantesService {
  /** `GET /reportes/comprobantes`. */
  comprobantes(
    consulta: ComprobantesReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<ReporteComprobantes> {
    void consulta;
    void alcance;
    throw new Error('No implementado');
  }
}
