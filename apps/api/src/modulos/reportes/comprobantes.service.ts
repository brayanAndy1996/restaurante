import { Inject, Injectable } from '@nestjs/common';
import type {
  ComprobantesDeSucursal,
  ComprobantesReporteEntradaValidada,
  PorEstadoDeComprobantes,
  ReporteComprobantes,
} from '@restaurante/contratos';
import { diaOperativo, ESTADOS_COMPROBANTE } from '@restaurante/dominio';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { ComprobantesConsultaService } from '../facturacion';
import { SuscripcionService } from '../plataforma';
import type { AlcanceDeReporte } from './alcance';

/** El mes de Lima (`AAAA-MM`) del instante dado: el día de calendario de Lima, sin hora de corte. */
export function mesDeLima(ahora: Date): string {
  return diaOperativo(ahora, '00:00').slice(0, 7);
}

/**
 * Estado de los comprobantes del mes y consumo de la cuota (historia 009, entrega 9b, criterios 60 a 62): compone
 * `ComprobantesConsultaService.estadoDelMes` (todos los comprobantes con `fecha_emision` en el mes de Lima, por su estado
 * actual) con `SuscripcionService.consumoDeSucursales` (el consumo guardado del mes y la cuota del plan vigente, sin
 * recontar) y el nombre de las sucursales del alcance, sin SQL propio ni bloqueos. Dos consultas, sin importar el volumen.
 */
@Injectable()
export class ReporteComprobantesService {
  constructor(
    @Inject(ComprobantesConsultaService) private readonly lecturas: ComprobantesConsultaService,
    @Inject(SuscripcionService) private readonly suscripciones: SuscripcionService,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /** `GET /reportes/comprobantes`. */
  async comprobantes(
    consulta: ComprobantesReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<ReporteComprobantes> {
    const generadoEn = this.reloj.ahora();
    const mes = consulta.mes ?? mesDeLima(generadoEn);
    const sucursalIds = alcance.sucursales.map((s) => s.id);
    const estados = new Map(
      (await this.lecturas.estadoDelMes(sucursalIds, mes)).map((e) => [e.sucursalId, e]),
    );
    const consumos = await this.suscripciones.consumoDeSucursales(sucursalIds, mes);

    const sucursales = alcance.sucursales.map((sucursal): ComprobantesDeSucursal => {
      const estado = estados.get(sucursal.id);
      const consumo = consumos.get(sucursal.id);
      return {
        sucursal: { id: sucursal.id, nombre: sucursal.nombre },
        porEstado: estado?.porEstado ?? estadosEnCero(),
        porTipo: estado?.porTipo ?? [],
        simulados: estado?.simulados ?? 0,
        alertas: estado?.alertas ?? 0,
        cuota: {
          plan: consumo?.plan ?? { id: '00000000-0000-0000-0000-000000000000', nombre: '' },
          cuota: consumo?.cuota ?? null,
          emitidos: consumo?.emitidos ?? 0,
          excedente: consumo?.excedente ?? 0,
        },
      };
    });

    const porEstado = estadosEnCero();
    for (const s of sucursales) for (const e of ESTADOS_COMPROBANTE) porEstado[e] += s.porEstado[e];
    return {
      generadoEn: generadoEn.toISOString(),
      mes,
      sucursales,
      sucursalesSinModulo: alcance.sucursalesSinModulo.map((s) => ({ id: s.id, nombre: s.nombre })),
      totales: {
        porEstado,
        cantidad: ESTADOS_COMPROBANTE.reduce((suma, e) => suma + porEstado[e], 0),
      },
    };
  }
}

function estadosEnCero(): PorEstadoDeComprobantes {
  return Object.fromEntries(ESTADOS_COMPROBANTE.map((e) => [e, 0])) as PorEstadoDeComprobantes;
}
