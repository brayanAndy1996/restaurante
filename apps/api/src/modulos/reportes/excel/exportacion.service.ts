import { Inject, Injectable, Logger, StreamableFile } from '@nestjs/common';
import type { ExportacionEntradaValidada } from '@restaurante/contratos';
import { ENTORNO, type Entorno } from '../../../config/entorno';
import { SQLSTATE, sqlstateDe } from '../../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../../nucleo/contexto-empresa';
import { ErrorAplicacion } from '../../../nucleo/errores/error-aplicacion';
import { RELOJ, type Reloj } from '../../../nucleo/reloj';
import { AuditoriaService } from '../../auditoria';
import { ComprobantesConsultaService } from '../../facturacion';
import type { AlcanceDeReporte } from '../alcance';
import { nombreParaArchivo, TIPO_DE_ARCHIVO } from './columnas';
import { CupoDeExportaciones, exportacionDemorada } from './cupo-de-exportaciones';
import { armarLibro } from './libro';

/** El tope de filas de un archivo (criterio 70): por encima, 422 sin generar nada. */
export const TOPE_DE_FILAS_DE_EXPORTACION = 50_000;
/** Cuántas filas se leen de la base por consulta (plan, "Excel"). */
export const FILAS_POR_PAGINA_DE_EXPORTACION = 2_000;

/** La acción de auditoría de cada exportación con 200 (criterio 71). */
export const ACCION_EXPORTAR_COMPROBANTES = 'exportar_comprobantes';

/**
 * Exportación de los comprobantes del mes a Excel para el contador (historia 009, entrega 9b, criterios 65 a 73): cuenta
 * las filas (422 `EXPORTACION_DEMASIADO_GRANDE` por encima de 50 000, sin generar nada ni auditar), arma el libro con
 * `exceljs` por páginas de 2 000 filas, calcula la hoja "Resumen" con `decimal.js`, deja **una** fila de auditoría
 * `exportar_comprobantes` y devuelve el archivo `.xlsx` sin escribirlo a disco. Todo corre en la transacción de la petición
 * (la RLS sigue vigente mientras se lee, y la auditoría se confirma con ella). Recibe el alcance ya resuelto: solo el
 * Administrador llega aquí (criterio 65), y las sucursales son las suyas con el módulo `REPORTES`.
 *
 * Entrega 9c: antes de leer nada reserva un lugar del cupo de la instancia (429 `EXPORTACION_OCUPADA` sin tocar la base,
 * criterios 86 a 89) y fija el tope de tiempo por sentencia de la transacción; si una sentencia lo pasa, responde 503
 * `EXPORTACION_DEMORADA` y la transacción se revierte, sin fila de auditoría (criterio 90). El lugar se suelta siempre.
 */
@Injectable()
export class ExportacionService {
  private readonly logger = new Logger(ExportacionService.name);

  constructor(
    @Inject(ComprobantesConsultaService) private readonly comprobantes: ComprobantesConsultaService,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(CupoDeExportaciones) private readonly cupo: CupoDeExportaciones,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  /** `GET /reportes/comprobantes/exportacion`: el archivo con su nombre, tipo de contenido y largo. */
  async exportar(
    consulta: ExportacionEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<StreamableFile> {
    const soltar = this.cupo.entrar();
    // Cuántas filas se contaron, solo para el aviso del 503 (sin datos de clientes).
    let filasContadas: number | undefined;
    try {
      await this.contexto.limitarDuracionDeSentencias(
        this.entorno.EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS,
      );
      const generadoEn = this.reloj.ahora();
      const sucursalIds = alcance.sucursales.map((s) => s.id);

      const cantidad = await this.comprobantes.contarParaExportar(sucursalIds, consulta.mes);
      filasContadas = cantidad;
      if (cantidad > TOPE_DE_FILAS_DE_EXPORTACION) {
        throw new ErrorAplicacion(
          422,
          'EXPORTACION_DEMASIADO_GRANDE',
          consulta.sucursalId === undefined
            ? 'El mes tiene demasiados comprobantes para un solo archivo (más de 50 000). Exporta por sucursal.'
            : 'El mes tiene demasiados comprobantes para un solo archivo (más de 50 000).',
        );
      }

      const libro = await armarLibro(
        { mes: consulta.mes, generadoEn, sucursales: alcance.sucursales },
        (despuesDe, limite) =>
          this.comprobantes.filasDeExportacion(sucursalIds, consulta.mes, despuesDe, limite),
        FILAS_POR_PAGINA_DE_EXPORTACION,
      );

      // Dentro de la transacción de la petición: o quedan la exportación y su fila, o ninguna (criterio 71). Sin datos
      // personales: solo el mes, las sucursales y cuántas filas salieron.
      await this.auditoria.registrar({
        accion: ACCION_EXPORTAR_COMPROBANTES,
        detalle: { mes: consulta.mes, sucursalIds, filas: libro.filas },
      });

      const sucursal =
        consulta.sucursalId === undefined || alcance.sucursales[0] === undefined
          ? null
          : nombreParaArchivo(alcance.sucursales[0].nombre) || alcance.sucursales[0].id.slice(0, 8);
      const nombre =
        sucursal === null
          ? `comprobantes-${consulta.mes}.xlsx`
          : `comprobantes-${sucursal}-${consulta.mes}.xlsx`;
      return new StreamableFile(libro.contenido, {
        type: TIPO_DE_ARCHIVO,
        disposition: `attachment; filename="${nombre}"`,
        length: libro.contenido.length,
      });
    } catch (error) {
      if (sqlstateDe(error) === SQLSTATE.SENTENCIA_CANCELADA) {
        this.logger.warn(
          `Exportación demorada: una sentencia pasó el tope de ${this.entorno.EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS} ms` +
            (filasContadas === undefined
              ? ' antes de contar las filas'
              : ` con ${filasContadas} filas contadas`),
        );
        throw exportacionDemorada();
      }
      throw error;
    } finally {
      soltar();
    }
  }
}
