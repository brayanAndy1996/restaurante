import { Injectable } from '@nestjs/common';
import type {
  KardexReporteEntradaValidada,
  KardexRespuesta,
  MermasReporteEntradaValidada,
  ReporteMermas,
  ReporteStock,
  StockReporteEntrada,
} from '@restaurante/contratos';
import type { AlcanceDeReporte } from './alcance';

/**
 * Stock, kardex y mermas por sucursal (historia 009, entrega 9b, criterios 54 a 59): compone `InventarioConsultaService`
 * (`stockDeSucursal`, `kardexDeSucursal` y `mermas`) con el nombre de las sucursales del alcance, sin SQL propio. Los tres
 * métodos reciben el alcance ya resuelto con el módulo `INVENTARIO` (pregunta 10).
 *
 * Fase A de 9b: solo las firmas; lanzan `Error('No implementado')` hasta T26.
 */
@Injectable()
export class ReporteInventarioService {
  /** `GET /reportes/inventario/stock` (criterios 54 y 55). */
  stock(consulta: StockReporteEntrada, alcance: AlcanceDeReporte): Promise<ReporteStock> {
    void consulta;
    void alcance;
    throw new Error('No implementado');
  }

  /** `GET /reportes/inventario/kardex/:productoId` (criterio 56): el kardex de 007 de la sucursal del alcance. */
  kardex(
    productoId: string,
    consulta: KardexReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<KardexRespuesta> {
    void productoId;
    void consulta;
    void alcance;
    throw new Error('No implementado');
  }

  /** `GET /reportes/inventario/mermas` (criterios 57 a 59). */
  mermas(
    consulta: MermasReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<ReporteMermas> {
    void consulta;
    void alcance;
    throw new Error('No implementado');
  }
}
