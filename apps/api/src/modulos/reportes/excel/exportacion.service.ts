import { Injectable, type StreamableFile } from '@nestjs/common';
import type { ExportacionEntradaValidada } from '@restaurante/contratos';
import type { AlcanceDeReporte } from '../alcance';

/**
 * Exportación de los comprobantes del mes a Excel para el contador (historia 009, entrega 9b, criterios 65 a 73): cuenta las
 * filas (422 `EXPORTACION_DEMASIADO_GRANDE` por encima de 50 000 sin generar nada), arma el libro con `exceljs` por páginas
 * de 2 000 filas, calcula la hoja "Resumen" con `decimal.js`, deja una fila de auditoría `exportar_comprobantes` y devuelve el
 * archivo `.xlsx` sin escribirlo a disco. Recibe el alcance ya resuelto (solo el Administrador, criterio 65).
 *
 * Fase A de 9b: solo la firma; lanza `Error('No implementado')` hasta T29.
 */
@Injectable()
export class ExportacionService {
  /** `GET /reportes/comprobantes/exportacion`: el archivo con su nombre, tipo de contenido y largo. */
  exportar(
    consulta: ExportacionEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<StreamableFile> {
    void consulta;
    void alcance;
    throw new Error('No implementado');
  }
}
