import { Injectable } from '@nestjs/common';
import type { TipoComprobante } from '@restaurante/dominio';
import type { ResumenTributarioDeTurno } from './comprobantes.service';

/**
 * Sumas de los comprobantes de venta de un grupo (sucursal, día operativo, tipo y simulado) para el resumen de ventas
 * (historia 009, criterios 11 a 13). Los montos son texto `NUMERIC` con 2 decimales.
 */
export interface VentasAgrupadasDeComprobantes {
  sucursalId: string;
  diaOperativo: string;
  tipo: TipoComprobante;
  simulado: boolean;
  cantidad: number;
  total: string;
  descuentos: string;
  /** Valor referencial de las operaciones gratuitas: `op_gratuitas` + `igv_gratuitas`. */
  cortesias: string;
  igv: string;
  icbper: string;
}

/** Un comprobante de venta de la lista de cobros que necesitan caja y pedidos (criterio 12): uno por cobro. */
export interface ComprobanteDeVentaDelRango {
  id: string;
  cobroId: string;
  sucursalId: string;
  diaOperativo: string;
  ordenId: string | null;
  total: string;
}

/** Lo que `ventasAgrupadas` devuelve de una sola lectura: así facturación no cuenta un comprobante que no esté en la lista. */
export interface VentasDelRango {
  grupos: VentasAgrupadasDeComprobantes[];
  comprobantes: ComprobanteDeVentaDelRango[];
}

/** Una nota de crédito del rango que cuenta (sin reemplazo, criterio 16). */
export interface NotaDelRango {
  id: string;
  sucursalId: string;
  total: string;
}

/** El resumen tributario de un turno más los cobros de sus comprobantes (para sumar sus pagos con caja). */
export interface ResumenDeTurnoConCobros extends ResumenTributarioDeTurno {
  cobroIds: string[];
}

/** Las líneas de los comprobantes de venta del rango agrupadas por ítem (criterio 26). */
export interface LineaAgrupadaPorItem {
  /** `null` agrupa las líneas sin ítem (partes iguales, criterio 27). */
  itemId: string | null;
  cantidad: number;
  cantidadGratuita: number;
  neto: string;
  /** Con `itemId` `null`, cuántos comprobantes distintos tienen alguna de esas líneas. */
  comprobantes: number;
}

export interface LineasDelRango {
  filas: LineaAgrupadaPorItem[];
  icbper: string;
}

/**
 * Lecturas de `comprobante` y `comprobante_linea` para otros módulos (historia 009): `facturacion` es dueño de las
 * tablas y nadie más las consulta. Corren en la transacción de la empresa del contexto activo (RLS con la empresa
 * fijada), no bloquean, suman en `NUMERIC` y devuelven texto; reciben los ids por lotes. `desde` y `hasta` son días
 * operativos `AAAA-MM-DD`, inclusive, comparados con el `dia_operativo` guardado en el comprobante.
 *
 * Fase A de 9a: solo las firmas; cada método lanza `Error('No implementado')` hasta T9.
 */
@Injectable()
export class ComprobantesConsultaService {
  /**
   * Los comprobantes con `cobro_id` no nulo de las sucursales con `dia_operativo` en el rango (criterio 12): las sumas por
   * (sucursal, día, tipo, simulado) y la lista de comprobantes, en una sola sentencia. Ni notas de crédito, ni
   * reemisiones, ni facturas de cambio.
   */
  async ventasAgrupadas(
    _sucursalIds: readonly string[],
    _desde: string,
    _hasta: string,
  ): Promise<VentasDelRango> {
    throw new Error('No implementado');
  }

  /** Las notas de crédito de las sucursales con `dia_operativo` en el rango, sin la reemplazada por una reemisión (criterio 16). */
  async notasDelRango(
    _sucursalIds: readonly string[],
    _desde: string,
    _hasta: string,
  ): Promise<NotaDelRango[]> {
    throw new Error('No implementado');
  }

  /**
   * El resumen tributario de cada turno pedido y la lista de sus cobros: la misma consulta que el X y la Z agrupada por
   * `turno_id` (`ComprobantesService.resumenDeTurno` delega aquí, criterio 22). Un turno sin comprobantes sale en cero.
   */
  async resumenDeTurnos(
    _turnoIds: readonly string[],
  ): Promise<Map<string, ResumenDeTurnoConCobros>> {
    throw new Error('No implementado');
  }

  /** Las líneas de los comprobantes de venta del rango agrupadas por ítem y el ICBPER total (criterios 26 y 27). */
  async lineasPorItem(
    _sucursalIds: readonly string[],
    _desde: string,
    _hasta: string,
  ): Promise<LineasDelRango> {
    throw new Error('No implementado');
  }
}
