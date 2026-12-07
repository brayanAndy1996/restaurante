import { Inject, Injectable } from '@nestjs/common';
import type { RangoReporteEntradaValidada, ReporteMozos } from '@restaurante/contratos';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { ComprobantesConsultaService } from '../facturacion';
import { PedidosConsultaService } from '../pedidos';
import { UsuariosConsultaService } from '../seguridad';
import type { AlcanceDeReporte } from './alcance';
import { encabezadoDe } from './encabezado';
import { porLotes } from './lotes';
import { centimos, sumar } from './montos';

/**
 * Ventas por mozo (historia 009, criterios 30 a 32): cada comprobante de venta suma al mozo vigente de su orden; las
 * órdenes de mostrador, para llevar y delivery no tienen mozo y van a "Sin mozo" (al final). Compone facturación, pedidos y
 * seguridad por sus servicios de consulta, sin SQL propio.
 */
@Injectable()
export class ReporteMozosService {
  constructor(
    @Inject(ComprobantesConsultaService) private readonly comprobantes: ComprobantesConsultaService,
    @Inject(PedidosConsultaService) private readonly pedidos: PedidosConsultaService,
    @Inject(UsuariosConsultaService) private readonly usuarios: UsuariosConsultaService,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /** `GET /reportes/ventas/mozos`. */
  async mozos(
    _consulta: RangoReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<ReporteMozos> {
    const generadoEn = this.reloj.ahora();
    const { comprobantes } = await this.comprobantes.ventasAgrupadas(
      alcance.sucursales.map((s) => s.id),
      alcance.desde,
      alcance.hasta,
    );
    const ordenes = new Map(
      (
        await porLotes(
          comprobantes.flatMap((c) => (c.ordenId === null ? [] : [c.ordenId])),
          (lote) => this.pedidos.datosDeOrdenes(lote),
        )
      ).map((o) => [o.ordenId, o.mozoId]),
    );

    // Un comprobante sin mozo (mostrador, para llevar, delivery) va a la fila `null`.
    const porMozo = new Map<
      string | null,
      { ordenes: Set<string>; comprobantes: number; montos: string[] }
    >();
    for (const c of comprobantes) {
      const mozoId = c.ordenId === null ? null : (ordenes.get(c.ordenId) ?? null);
      const fila = porMozo.get(mozoId) ?? {
        ordenes: new Set<string>(),
        comprobantes: 0,
        montos: [],
      };
      if (c.ordenId !== null) fila.ordenes.add(c.ordenId);
      fila.comprobantes += 1;
      fila.montos.push(c.total);
      porMozo.set(mozoId, fila);
    }
    const nombres = await this.usuarios.nombres(
      [...porMozo.keys()].flatMap((id) => (id === null ? [] : [id])),
    );

    const filas = [...porMozo.entries()].map(([mozoId, fila]) => ({
      mozo: mozoId === null ? null : { id: mozoId, nombre: nombres.get(mozoId) ?? '' },
      ordenes: fila.ordenes.size,
      comprobantes: fila.comprobantes,
      total: sumar(fila.montos),
    }));
    filas.sort((a, b) => {
      if ((a.mozo === null) !== (b.mozo === null)) return a.mozo === null ? 1 : -1;
      const porTotal = centimos(b.total) - centimos(a.total);
      if (porTotal !== 0n) return porTotal > 0n ? 1 : -1;
      return (
        (a.mozo?.nombre ?? '').localeCompare(b.mozo?.nombre ?? '', 'es') ||
        (a.mozo?.id ?? '').localeCompare(b.mozo?.id ?? '')
      );
    });

    return {
      ...encabezadoDe(alcance, generadoEn),
      filas,
      total: sumar(filas.map((f) => f.total)),
    };
  }
}
