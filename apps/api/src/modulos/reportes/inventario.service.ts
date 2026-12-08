import { Inject, Injectable } from '@nestjs/common';
import {
  LIMITE_PAGINA_REPORTE,
  type KardexReporteEntradaValidada,
  type KardexRespuesta,
  type MermasReporteEntradaValidada,
  type ReporteMermas,
  type ReporteStock,
  type StockConsulta,
  type StockReporteEntrada,
} from '@restaurante/contratos';
import { sumarTotales } from '@restaurante/dominio/inventario';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { InventarioConsultaService } from '../inventario';
import { SesionActual } from '../seguridad';
import type { AlcanceDeReporte } from './alcance';
import { CursorDeReportes, type FiltroDeCursor } from './cursor';
import { encabezadoDe } from './encabezado';

/**
 * Stock, kardex y mermas por sucursal (historia 009, entrega 9b, criterios 54 a 59): compone `InventarioConsultaService`
 * (`stockDeSucursal`, `kardexDeSucursal` y `mermas`) con el nombre de las sucursales del alcance, sin SQL propio ni
 * bloqueos. Los tres métodos reciben el alcance ya resuelto con los módulos `REPORTES` e `INVENTARIO` (pregunta 10): lo
 * que lee cada sucursal es lo mismo que las pantallas de Inventario, por construcción.
 */
@Injectable()
export class ReporteInventarioService {
  constructor(
    @Inject(InventarioConsultaService) private readonly inventario: InventarioConsultaService,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(CursorDeReportes) private readonly cursores: CursorDeReportes,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /**
   * `GET /reportes/inventario/stock` (criterios 54 y 55): el `stockSucursalRespuesta` de cada sucursal del alcance y la
   * suma de sus valorizados. Una sucursal tras otra: todas comparten la transacción de la petición.
   */
  async stock(consulta: StockReporteEntrada, alcance: AlcanceDeReporte): Promise<ReporteStock> {
    const generadoEn = this.reloj.ahora();
    const filtros: StockConsulta = {
      ...(consulta.control === undefined ? {} : { control: consulta.control }),
      ...(consulta.buscar === undefined ? {} : { buscar: consulta.buscar }),
    };
    const sucursales: ReporteStock['sucursales'] = [];
    for (const sucursal of alcance.sucursales) {
      sucursales.push(await this.inventario.stockDeSucursal(sucursal.id, filtros));
    }
    return {
      generadoEn: generadoEn.toISOString(),
      sucursales,
      sucursalesSinModulo: alcance.sucursalesSinModulo.map((s) => ({ id: s.id, nombre: s.nombre })),
      totalValorizado: sumarTotales(sucursales.map((s) => s.totalValorizado)),
    };
  }

  /**
   * `GET /reportes/inventario/kardex/:productoId` (criterio 56): el kardex de 007 de la sucursal pedida o, sin
   * `sucursalId`, de la activa. La activa debe estar en el alcance (con `INVENTARIO`); si no, 403 `MODULO_NO_INCLUIDO`.
   */
  kardex(
    productoId: string,
    consulta: KardexReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<KardexRespuesta> {
    const sucursalId =
      consulta.sucursalId === undefined
        ? this.sesion.sucursalActiva()
        : consulta.sucursalId.toLowerCase();
    if (!alcance.sucursales.some((s) => s.id === sucursalId)) {
      throw new ErrorAplicacion(
        403,
        'MODULO_NO_INCLUIDO',
        'El plan de la sucursal no incluye esta función',
      );
    }
    return this.inventario.kardexDeSucursal(productoId, sucursalId, {
      ...(consulta.desde === undefined ? {} : { desde: consulta.desde }),
      ...(consulta.hasta === undefined ? {} : { hasta: consulta.hasta }),
      ...(consulta.antesDe === undefined ? {} : { antesDe: consulta.antesDe }),
      limite: consulta.limite,
    });
  }

  /**
   * `GET /reportes/inventario/mermas` (criterios 57 a 59): las mermas de las sucursales del alcance con día operativo en el
   * rango, del más nuevo al más antiguo, de a 50 con un cursor firmado, y los totales por origen de todo el filtro.
   */
  async mermas(
    consulta: MermasReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<ReporteMermas> {
    const generadoEn = this.reloj.ahora();
    const sucursalIds = alcance.sucursales.map((s) => s.id);
    const filtro: FiltroDeCursor = {
      lista: 'mermas',
      empresaId: this.sesion.principal().empresaId,
      sucursalIds,
      desde: alcance.desde,
      hasta: alcance.hasta,
      tipos: consulta.origen === undefined ? [] : [consulta.origen],
    };
    const despuesDe =
      consulta.cursor === undefined
        ? undefined
        : (({ instante, id }) => ({ fecha: instante, id }))(
            this.cursores.verificar(consulta.cursor, filtro),
          );

    const resultado = await this.inventario.mermas({
      sucursalIds,
      desde: alcance.desde,
      hasta: alcance.hasta,
      origen: consulta.origen,
      despuesDe,
      limite: LIMITE_PAGINA_REPORTE,
    });
    const nombres = new Map(alcance.sucursales.map((s) => [s.id, s.nombre]));
    return {
      ...encabezadoDe(alcance, generadoEn),
      totales: resultado.totales,
      mermas: resultado.mermas.map(({ sucursalId, ...merma }) => ({
        sucursal: { id: sucursalId, nombre: nombres.get(sucursalId) ?? '' },
        ...merma,
      })),
      siguiente:
        resultado.siguiente === null
          ? null
          : this.cursores.firmar(filtro, {
              instante: resultado.siguiente.fecha,
              id: resultado.siguiente.id,
            }),
    };
  }
}
