import { Inject, Injectable } from '@nestjs/common';
import type { RangoReporteEntradaValidada, ReporteVentas } from '@restaurante/contratos';
import {
  CANALES_ORDEN,
  MEDIOS_PAGO,
  TIPOS_COMPROBANTE,
  TIPOS_ORDEN,
  type CanalOrden,
  type TipoOrden,
} from '@restaurante/dominio';
import { combinarVentas, diasDelRango, type ResumenDeVentas } from '@restaurante/dominio/reportes';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { CobrosConsultaService, type PagosDeGrupo } from '../caja';
import {
  ComprobantesConsultaService,
  type ComprobanteDeVentaDelRango,
  type NotaDelRango,
  type VentasAgrupadasDeComprobantes,
} from '../facturacion';
import { PedidosConsultaService, type DatosDeOrdenParaReporte } from '../pedidos';
import type { AlcanceDeReporte } from './alcance';
import { encabezadoDe } from './encabezado';
import { porLotes } from './lotes';
import { sumar, sumarPorClave } from './montos';

/** El resumen de ventas de un conjunto vacío: todos los días del rango, los cinco medios, los tipos y los canales en cero. */
function resumenVacio(dias: readonly string[]): ResumenDeVentas {
  return {
    ventas: {
      total: '0.00',
      cantidad: 0,
      porTipo: [],
      porMedio: MEDIOS_PAGO.map((medio) => ({ medio, cantidad: 0, monto: '0.00' })),
      descuentos: '0.00',
      cortesias: '0.00',
      igv: '0.00',
      icbper: '0.00',
      redondeos: '0.00',
      vueltos: '0.00',
    },
    simulados: { cantidad: 0, total: '0.00' },
    notasCredito: { cantidad: 0, total: '0.00', devuelto: '0.00' },
    ventasNetas: '0.00',
    porDia: dias.map((dia) => ({ dia, cantidad: 0, total: '0.00' })),
    porTipoOrden: TIPOS_ORDEN.map((tipo) => ({ tipo, cantidad: 0, total: '0.00' })),
    porCanal: CANALES_ORDEN.map((canal) => ({ canal, cantidad: 0, total: '0.00' })),
  };
}

/**
 * Resumen de ventas (historia 009, criterios 11 a 20): compone facturación, caja y pedidos por sus servicios de consulta,
 * sin SQL propio ni bloqueos. Cada sucursal se arma por separado y el reporte es su combinación (`combinarVentas`), así
 * el consolidado es, por construcción, la suma exacta de las sucursales (criterio 17). Todo sale de lo guardado: no
 * recalcula IGV, ICBPER, descuentos ni redondeos (criterio 9).
 *
 * Consultas: 2 de facturación, 2 de caja y ⌈órdenes / 5 000⌉ de pedidos, sin importar cuántos comprobantes haya. Los cobros
 * que suma caja son exactamente los de la lista de facturación (criterio 19): un comprobante cuenta con todos sus pagos.
 */
@Injectable()
export class ReporteVentasService {
  constructor(
    @Inject(ComprobantesConsultaService) private readonly comprobantes: ComprobantesConsultaService,
    @Inject(CobrosConsultaService) private readonly cobros: CobrosConsultaService,
    @Inject(PedidosConsultaService) private readonly pedidos: PedidosConsultaService,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /** `GET /reportes/ventas/resumen`. */
  async resumen(
    _consulta: RangoReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<ReporteVentas> {
    const generadoEn = this.reloj.ahora();
    const dias = diasDelRango(alcance.desde, alcance.hasta);
    const sucursalIds = alcance.sucursales.map((s) => s.id);

    const { grupos, comprobantes } = await this.comprobantes.ventasAgrupadas(
      sucursalIds,
      alcance.desde,
      alcance.hasta,
    );
    const notas = await this.comprobantes.notasDelRango(sucursalIds, alcance.desde, alcance.hasta);
    const pagos = await this.cobros.pagosPorGrupo(
      sucursalIds.map((id) => ({
        clave: id,
        cobroIds: comprobantes.filter((c) => c.sucursalId === id).map((c) => c.cobroId),
      })),
    );
    const devuelto = await this.cobros.devueltoDeNotas(notas.flatMap((n) => n.idsDeDevolucion));
    const ordenes = new Map(
      (
        await porLotes(
          comprobantes.flatMap((c) => (c.ordenId === null ? [] : [c.ordenId])),
          (lote) => this.pedidos.datosDeOrdenes(lote),
        )
      ).map((o) => [o.ordenId, o]),
    );

    let total = resumenVacio(dias);
    const porSucursal: ReporteVentas['porSucursal'] = [];
    for (const sucursal of alcance.sucursales) {
      const propias = {
        grupos: grupos.filter((g) => g.sucursalId === sucursal.id),
        comprobantes: comprobantes.filter((c) => c.sucursalId === sucursal.id),
        notas: notas.filter((n) => n.sucursalId === sucursal.id),
      };
      const parcial = this.deSucursal(dias, propias, pagos.get(sucursal.id)!, devuelto, ordenes);
      total = combinarVentas(total, parcial);
      porSucursal.push({
        sucursalId: sucursal.id,
        nombre: sucursal.nombre,
        cantidad: parcial.ventas.cantidad,
        total: parcial.ventas.total,
        notasCredito: parcial.notasCredito.total,
      });
    }

    return {
      ...encabezadoDe(alcance, generadoEn),
      ventas: total.ventas,
      simulados: total.simulados,
      notasCredito: total.notasCredito,
      ventasNetas: total.ventasNetas,
      porDia: total.porDia,
      porSucursal,
      porTipoOrden: total.porTipoOrden,
      porCanal: total.porCanal,
    };
  }

  /** El resumen de una sola sucursal (`ventasNetas` lo recalcula `combinarVentas` al combinar). */
  private deSucursal(
    dias: readonly string[],
    propias: {
      grupos: VentasAgrupadasDeComprobantes[];
      comprobantes: ComprobanteDeVentaDelRango[];
      notas: NotaDelRango[];
    },
    pagos: PagosDeGrupo,
    devuelto: ReadonlyMap<string, string>,
    ordenes: ReadonlyMap<string, DatosDeOrdenParaReporte>,
  ): ResumenDeVentas {
    const { grupos, comprobantes, notas } = propias;
    const resumen = resumenVacio(dias);

    const porTipo = TIPOS_COMPROBANTE.flatMap((tipo) => {
      const filas = grupos.filter((g) => g.tipo === tipo);
      const cantidad = filas.reduce((s, g) => s + g.cantidad, 0);
      return cantidad === 0 ? [] : [{ tipo, cantidad, total: sumar(filas.map((g) => g.total)) }];
    });
    const simulados = grupos.filter((g) => g.simulado);
    const porDia = sumarPorClave(grupos.map((g) => ({ clave: g.diaOperativo, monto: g.total })));
    const cantidadPorDia = new Map<string, number>();
    for (const g of grupos) {
      cantidadPorDia.set(g.diaOperativo, (cantidadPorDia.get(g.diaOperativo) ?? 0) + g.cantidad);
    }

    const montoPorTipoOrden = new Map<TipoOrden, string[]>();
    const montoPorCanal = new Map<CanalOrden, string[]>();
    const cantidadPorTipoOrden = new Map<TipoOrden, number>();
    const cantidadPorCanal = new Map<CanalOrden, number>();
    for (const c of comprobantes) {
      const orden = c.ordenId === null ? undefined : ordenes.get(c.ordenId);
      if (orden === undefined) continue;
      const deTipo = montoPorTipoOrden.get(orden.tipo) ?? [];
      deTipo.push(c.total);
      montoPorTipoOrden.set(orden.tipo, deTipo);
      const deCanal = montoPorCanal.get(orden.canal) ?? [];
      deCanal.push(c.total);
      montoPorCanal.set(orden.canal, deCanal);
      cantidadPorTipoOrden.set(orden.tipo, (cantidadPorTipoOrden.get(orden.tipo) ?? 0) + 1);
      cantidadPorCanal.set(orden.canal, (cantidadPorCanal.get(orden.canal) ?? 0) + 1);
    }

    return {
      ventas: {
        total: sumar(grupos.map((g) => g.total)),
        cantidad: grupos.reduce((s, g) => s + g.cantidad, 0),
        porTipo,
        porMedio: pagos.porMedio,
        descuentos: sumar(grupos.map((g) => g.descuentos)),
        cortesias: sumar(grupos.map((g) => g.cortesias)),
        igv: sumar(grupos.map((g) => g.igv)),
        icbper: sumar(grupos.map((g) => g.icbper)),
        redondeos: pagos.redondeos,
        vueltos: pagos.vueltos,
      },
      simulados: {
        cantidad: simulados.reduce((s, g) => s + g.cantidad, 0),
        total: sumar(simulados.map((g) => g.total)),
      },
      notasCredito: {
        cantidad: notas.length,
        total: sumar(notas.map((n) => n.total)),
        devuelto: sumar(
          notas.flatMap((n) => n.idsDeDevolucion.map((id) => devuelto.get(id) ?? '0.00')),
        ),
      },
      ventasNetas: resumen.ventasNetas,
      porDia: resumen.porDia.map((d) => ({
        dia: d.dia,
        cantidad: cantidadPorDia.get(d.dia) ?? 0,
        total: porDia.get(d.dia) ?? '0.00',
      })),
      porTipoOrden: TIPOS_ORDEN.map((tipo) => ({
        tipo,
        cantidad: cantidadPorTipoOrden.get(tipo) ?? 0,
        total: sumar(montoPorTipoOrden.get(tipo) ?? []),
      })),
      porCanal: CANALES_ORDEN.map((canal) => ({
        canal,
        cantidad: cantidadPorCanal.get(canal) ?? 0,
        total: sumar(montoPorCanal.get(canal) ?? []),
      })),
    };
  }
}
