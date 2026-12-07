import { Inject, Injectable } from '@nestjs/common';
import type { ProductosReporteEntradaValidada, ReporteProductos } from '@restaurante/contratos';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { CartaConsultaService } from '../carta';
import { ComprobantesConsultaService } from '../facturacion';
import { PedidosConsultaService } from '../pedidos';
import type { AlcanceDeReporte } from './alcance';
import { encabezadoDe } from './encabezado';
import { porLotes } from './lotes';
import { centimos, sumar } from './montos';

interface Acumulado {
  id: string;
  nombre: string;
  familia: { id: string; nombre: string } | null;
  cantidad: number;
  cantidadCortesia: number;
  importes: string[];
}

/**
 * Ventas por producto y familia (historia 009, criterios 25 a 29): las líneas guardadas de los comprobantes de venta
 * agrupadas por ítem (facturación, que atribuye a cada ítem las líneas "por consumo" de los cobros `TOTAL` e `ITEMS` con lo
 * que guardó la parte), el producto de cada ítem (pedidos) y su nombre y familia vigentes (carta). Solo las líneas "por
 * consumo" de las partes iguales, que no se pueden atribuir, van a `sinDesglose`. `total` es la suma de lo que muestra el
 * reporte (filas, sin desglose e ICBPER): cuadra con el total del resumen porque el total de un comprobante es la suma del
 * neto y el ICBPER de sus líneas.
 */
@Injectable()
export class ReporteProductosService {
  constructor(
    @Inject(ComprobantesConsultaService) private readonly comprobantes: ComprobantesConsultaService,
    @Inject(PedidosConsultaService) private readonly pedidos: PedidosConsultaService,
    @Inject(CartaConsultaService) private readonly carta: CartaConsultaService,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /** `GET /reportes/ventas/productos`. */
  async productos(
    consulta: ProductosReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<ReporteProductos> {
    const generadoEn = this.reloj.ahora();
    const lineas = await this.comprobantes.lineasPorItem(
      alcance.sucursales.map((s) => s.id),
      alcance.desde,
      alcance.hasta,
    );
    const itemIds = lineas.filas.flatMap((f) => (f.itemId === null ? [] : [f.itemId]));
    const items = new Map(
      (await porLotes(itemIds, (lote) => this.pedidos.productosDeItems(lote))).map((i) => [
        i.itemId,
        i,
      ]),
    );
    const productos = new Map(
      (
        await porLotes([...new Set([...items.values()].map((i) => i.productoId))], (lote) =>
          this.carta.productosParaReporte(lote),
        )
      ).map((p) => [p.id, p]),
    );

    const sinDesglose = { comprobantes: 0, importes: [] as string[] };
    const porProducto = new Map<string, Acumulado>();
    for (const f of lineas.filas) {
      const item = f.itemId === null ? undefined : items.get(f.itemId);
      if (item === undefined) {
        // Sin ítem (partes iguales); un ítem que ya no se puede leer también queda aquí para que el total cuadre.
        sinDesglose.comprobantes += f.comprobantes;
        sinDesglose.importes.push(f.neto);
        continue;
      }
      const producto = productos.get(item.productoId);
      const acumulado = porProducto.get(item.productoId) ?? {
        id: item.productoId,
        nombre: producto?.nombre ?? item.nombre,
        familia: producto?.familia ?? null,
        cantidad: 0,
        cantidadCortesia: 0,
        importes: [],
      };
      acumulado.cantidad += f.cantidad;
      acumulado.cantidadCortesia += f.cantidadGratuita;
      acumulado.importes.push(f.neto);
      porProducto.set(item.productoId, acumulado);
    }

    let grupos = [...porProducto.values()];
    if (consulta.agrupar === 'FAMILIA') {
      // Cada fila es una familia; un producto sin familia legible queda como su propia fila para no perder su importe.
      const porFamilia = new Map<string, Acumulado>();
      for (const p of grupos) {
        const clave = p.familia?.id ?? p.id;
        const acumulado = porFamilia.get(clave) ?? {
          id: clave,
          nombre: p.familia?.nombre ?? p.nombre,
          familia: null,
          cantidad: 0,
          cantidadCortesia: 0,
          importes: [],
        };
        acumulado.cantidad += p.cantidad;
        acumulado.cantidadCortesia += p.cantidadCortesia;
        acumulado.importes.push(sumar(p.importes));
        porFamilia.set(clave, acumulado);
      }
      grupos = [...porFamilia.values()];
    }

    const filas = grupos
      .map((g) => ({
        id: g.id,
        nombre: g.nombre,
        familia: g.familia,
        cantidad: g.cantidad,
        cantidadCortesia: g.cantidadCortesia,
        importe: sumar(g.importes),
      }))
      .sort((a, b) => {
        const porImporte = centimos(b.importe) - centimos(a.importe);
        if (porImporte !== 0n) return porImporte > 0n ? 1 : -1;
        return a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id);
      });
    const importeSinDesglose = sumar(sinDesglose.importes);
    return {
      ...encabezadoDe(alcance, generadoEn),
      agrupar: consulta.agrupar,
      filas,
      sinDesglose: { comprobantes: sinDesglose.comprobantes, importe: importeSinDesglose },
      icbper: lineas.icbper,
      total: sumar([...filas.map((f) => f.importe), importeSinDesglose, lineas.icbper]),
    };
  }
}
