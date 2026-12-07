import { Inject, Injectable } from '@nestjs/common';
import type { PorEstadoDeComprobantes } from '@restaurante/contratos';
import {
  TIPOS_COMPROBANTE,
  type EstadoComprobante,
  type TipoComprobante,
  type TipoDocumentoCliente,
  type TipoDocumentoElectronico,
} from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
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
  /**
   * Los ids de comprobante en los que caja guardó lo devuelto por esta nota: ella misma y, si reemplazó a una rechazada,
   * las que reemplazó (la devolución fue la de la nota rechazada, 006 criterio 134).
   */
  idsDeDevolucion: string[];
}

/** El resumen tributario de un turno más los cobros de sus comprobantes (para sumar sus pagos con caja). */
export interface ResumenDeTurnoConCobros extends ResumenTributarioDeTurno {
  cobroIds: string[];
  /** Los ids donde caja guarda lo devuelto por las notas del turno (ver `NotaDelRango.idsDeDevolucion`). */
  idsDeDevolucion: string[];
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
 * El estado de los comprobantes de una sucursal en un mes (historia 009, criterios 60 y 61): todos los de `fecha_emision`
 * en el mes de Lima, simulados incluidos, boletas, facturas, notas, reemisiones y facturas de cambio. `porEstado` cuenta
 * por el estado actual y trae siempre los cinco estados; `porTipo` solo los tipos que tienen comprobantes.
 */
export interface EstadoDelMesDeSucursal {
  sucursalId: string;
  porEstado: PorEstadoDeComprobantes;
  porTipo: { tipo: TipoDocumentoElectronico; cantidad: number; total: string }[];
  /** Cuántos de esos comprobantes son simulados (ya contados arriba). */
  simulados: number;
  /** Cuántos tienen alerta vigente según la misma regla del panel de 006. */
  alertas: number;
}

/** El comprobante con el que se relaciona una fila del Excel: la nota modifica y la reemisión reemplaza (criterio 66). */
export interface DocumentoRelacionadoDeExportacion {
  relacion: 'MODIFICA' | 'REEMPLAZA';
  tipo: TipoDocumentoElectronico;
  serie: string;
  numero: number;
}

/**
 * Una fila de la hoja "Comprobantes" del Excel (historia 009, criterio 66): un comprobante **no simulado** del mes. Los
 * montos son el texto `NUMERIC` guardado, siempre positivo (también en las notas de crédito: el signo lo pone la
 * exportación). Los montos de operaciones son `null` en un emisor Nuevo RUS.
 */
export interface FilaDeExportacion {
  id: string;
  sucursalId: string;
  /** Fecha de emisión de Lima, `AAAA-MM-DD`. */
  fechaEmision: string;
  tipo: TipoDocumentoElectronico;
  serie: string;
  numero: number;
  clienteTipoDocumento: TipoDocumentoCliente | null;
  clienteNumero: string | null;
  clienteNombre: string | null;
  moneda: string;
  opGravadas: string | null;
  opExoneradas: string | null;
  opInafectas: string | null;
  opGratuitas: string | null;
  descuentos: string;
  igv: string;
  icbper: string;
  total: string;
  estado: EstadoComprobante;
  relacionado: DocumentoRelacionadoDeExportacion | null;
  /** El motivo de la nota de crédito o de la reemisión; `null` en las boletas y facturas de un cobro. */
  motivo: string | null;
  rucEmisor: string;
}

/** La última fila de una página de la exportación: el orden es (RUC del emisor, serie, número). */
export interface PosicionDeExportacion {
  rucEmisor: string;
  serie: string;
  numero: number;
}

/** Las ventas de un comprobante con sus cortesías ya sumadas: lo que comparten las dos formas de `ventasAgrupadas`. */
const VENTAS_DEL_RANGO = `
  SELECT c.id, c.cobro_id, c.sucursal_id, c.dia_operativo, c.orden_id, c.tipo, c.simulado, c.total, c.descuentos,
         c.igv, c.icbper,
         coalesce((SELECT sum(l.valor_referencial) FROM comprobante_linea l
                    WHERE l.comprobante_id = c.id AND l.gratuita), 0) AS cortesias
    FROM comprobante c
   WHERE c.sucursal_id = ANY($1::uuid[]) AND c.dia_operativo BETWEEN $2::date AND $3::date
     AND c.cobro_id IS NOT NULL`;

/**
 * La nota de crédito sin reemplazo (la que cuenta) y la cadena de ids donde caja guardó su devolución: ella y las que
 * reemplazó. `condicion` filtra las notas candidatas (por turno, o por sucursal y rango) y es SQL fijo del servicio.
 */
function notasQueCuentan(condicion: string): string {
  return `
  notas AS (
    SELECT n.id, n.turno_id, n.sucursal_id, n.total
      FROM comprobante n
     WHERE ${condicion} AND n.afecta_a_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM comprobante r WHERE r.reemplaza_a_id = n.id)
  ),
  cadena (nota_id, id) AS (
    SELECT id, id FROM notas
    UNION ALL
    SELECT c.nota_id, r.reemplaza_a_id
      FROM cadena c JOIN comprobante r ON r.id = c.id AND r.reemplaza_a_id IS NOT NULL
  )`;
}

interface FilaDeVentas {
  forma: 'G' | 'C';
  sucursal_id: string;
  dia: string;
  tipo: TipoComprobante;
  simulado: boolean;
  cantidad: number;
  total: string;
  descuentos: string | null;
  cortesias: string | null;
  igv: string | null;
  icbper: string | null;
  id: string | null;
  cobro_id: string | null;
  orden_id: string | null;
}

/**
 * Lecturas de `comprobante` y `comprobante_linea` para otros módulos (historia 009): `facturacion` es dueño de las
 * tablas y nadie más las consulta. Corren en la transacción de la empresa del contexto activo (RLS con la empresa
 * fijada), no bloquean, suman en `NUMERIC` y devuelven texto; reciben los ids por lotes. `desde` y `hasta` son días
 * operativos `AAAA-MM-DD`, inclusive, comparados con el `dia_operativo` guardado en el comprobante.
 */
@Injectable()
export class ComprobantesConsultaService {
  constructor(@Inject(CONEXION_API) private readonly conexion: Sequelize) {}

  /**
   * Los comprobantes con `cobro_id` no nulo de las sucursales con `dia_operativo` en el rango (criterio 12): las sumas por
   * (sucursal, día, tipo, simulado) y la lista de comprobantes, en una sola sentencia. Ni notas de crédito, ni
   * reemisiones, ni facturas de cambio.
   */
  async ventasAgrupadas(
    sucursalIds: readonly string[],
    desde: string,
    hasta: string,
  ): Promise<VentasDelRango> {
    const resultado: VentasDelRango = { grupos: [], comprobantes: [] };
    if (sucursalIds.length === 0) return resultado;
    // Una sola sentencia con el conjunto materializado: las sumas y la lista leen exactamente los mismos comprobantes.
    const filas = await this.conexion.query<FilaDeVentas>(
      `WITH v AS MATERIALIZED (${VENTAS_DEL_RANGO})
       SELECT 'G' AS forma, sucursal_id, to_char(dia_operativo, 'YYYY-MM-DD') AS dia, tipo, simulado,
              count(*)::int AS cantidad,
              sum(total)::numeric(14, 2)::text AS total,
              sum(descuentos)::numeric(14, 2)::text AS descuentos,
              sum(cortesias)::numeric(14, 2)::text AS cortesias,
              sum(igv)::numeric(14, 2)::text AS igv,
              sum(icbper)::numeric(14, 2)::text AS icbper,
              NULL::uuid AS id, NULL::uuid AS cobro_id, NULL::uuid AS orden_id
         FROM v GROUP BY sucursal_id, dia_operativo, tipo, simulado
       UNION ALL
       SELECT 'C', sucursal_id, to_char(dia_operativo, 'YYYY-MM-DD'), tipo, simulado, 1, total::text,
              NULL, NULL, NULL, NULL, id, cobro_id, orden_id
         FROM v`,
      { bind: [[...new Set(sucursalIds)], desde, hasta], type: QueryTypes.SELECT },
    );
    for (const f of filas) {
      if (f.forma === 'G') {
        resultado.grupos.push({
          sucursalId: f.sucursal_id,
          diaOperativo: f.dia,
          tipo: f.tipo,
          simulado: f.simulado,
          cantidad: f.cantidad,
          total: f.total,
          descuentos: f.descuentos ?? '0.00',
          cortesias: f.cortesias ?? '0.00',
          igv: f.igv ?? '0.00',
          icbper: f.icbper ?? '0.00',
        });
      } else {
        resultado.comprobantes.push({
          id: f.id!,
          cobroId: f.cobro_id!,
          sucursalId: f.sucursal_id,
          diaOperativo: f.dia,
          ordenId: f.orden_id,
          total: f.total,
        });
      }
    }
    return resultado;
  }

  /** Las notas de crédito de las sucursales con `dia_operativo` en el rango, sin la reemplazada por una reemisión (criterio 16). */
  async notasDelRango(
    sucursalIds: readonly string[],
    desde: string,
    hasta: string,
  ): Promise<NotaDelRango[]> {
    if (sucursalIds.length === 0) return [];
    const filas = await this.conexion.query<{
      id: string;
      sucursal_id: string;
      total: string;
      ids: string[];
    }>(
      `WITH RECURSIVE ${notasQueCuentan(
        'n.sucursal_id = ANY($1::uuid[]) AND n.dia_operativo BETWEEN $2::date AND $3::date',
      )}
       SELECT n.id, n.sucursal_id, n.total::text AS total,
              (SELECT array_agg(x.id::text) FROM cadena x WHERE x.nota_id = n.id) AS ids
         FROM notas n
        ORDER BY n.id`,
      { bind: [[...new Set(sucursalIds)], desde, hasta], type: QueryTypes.SELECT },
    );
    return filas.map((f) => ({
      id: f.id,
      sucursalId: f.sucursal_id,
      total: f.total,
      idsDeDevolucion: f.ids,
    }));
  }

  /**
   * El resumen tributario de cada turno pedido y la lista de sus cobros: la misma consulta que el X y la Z agrupada por
   * `turno_id` (`ComprobantesService.resumenDeTurno` delega aquí, criterio 22). Un turno sin comprobantes sale en cero.
   */
  async resumenDeTurnos(
    turnoIds: readonly string[],
  ): Promise<Map<string, ResumenDeTurnoConCobros>> {
    const unicos = [...new Set(turnoIds)];
    const resumenes = new Map<string, ResumenDeTurnoConCobros>();
    for (const id of unicos) {
      resumenes.set(id, {
        cantidad: 0,
        total: '0.00',
        porTipo: [],
        descuentos: '0.00',
        cortesias: '0.00',
        igv: '0.00',
        icbper: '0.00',
        notasCredito: { cantidad: 0, total: '0.00' },
        cobroIds: [],
        idsDeDevolucion: [],
      });
    }
    if (unicos.length === 0) return resumenes;
    const filas = await this.conexion.query<{
      turno_id: string;
      tipo: TipoComprobante | null;
      es_total: boolean;
      cantidad: number;
      total: string;
      descuentos: string;
      cortesias: string;
      igv: string;
      icbper: string;
      cobros: string[] | null;
    }>(
      `WITH v AS MATERIALIZED (
         SELECT c.turno_id, c.tipo, c.cobro_id, c.total, c.descuentos, c.igv, c.icbper,
                (SELECT coalesce(sum(l.valor_referencial), 0)
                   FROM comprobante_linea l
                  WHERE l.comprobante_id = c.id AND l.gratuita) AS cortesias
           FROM comprobante c
          WHERE c.turno_id = ANY($1::uuid[]) AND c.cobro_id IS NOT NULL)
       SELECT turno_id, tipo, GROUPING(tipo) = 1 AS es_total, count(*)::int AS cantidad,
              coalesce(sum(total), 0)::numeric(14, 2)::text AS total,
              coalesce(sum(descuentos), 0)::numeric(14, 2)::text AS descuentos,
              coalesce(sum(cortesias), 0)::numeric(14, 2)::text AS cortesias,
              coalesce(sum(igv), 0)::numeric(14, 2)::text AS igv,
              coalesce(sum(icbper), 0)::numeric(14, 2)::text AS icbper,
              CASE WHEN GROUPING(tipo) = 1 THEN array_agg(cobro_id::text) END AS cobros
         FROM v GROUP BY turno_id, ROLLUP (tipo)`,
      { bind: [unicos], type: QueryTypes.SELECT },
    );
    const notas = await this.conexion.query<{
      turno_id: string;
      cantidad: number;
      total: string;
      ids: string[];
    }>(
      `WITH RECURSIVE ${notasQueCuentan('n.turno_id = ANY($1::uuid[])')},
       totales AS (
         SELECT turno_id, count(*)::int AS cantidad, coalesce(sum(total), 0)::numeric(14, 2)::text AS total
           FROM notas GROUP BY turno_id),
       ids AS (
         SELECT n.turno_id, array_agg(x.id::text) AS ids
           FROM cadena x JOIN notas n ON n.id = x.nota_id GROUP BY n.turno_id)
       SELECT t.turno_id, t.cantidad, t.total, i.ids
         FROM totales t JOIN ids i ON i.turno_id = t.turno_id`,
      { bind: [unicos], type: QueryTypes.SELECT },
    );
    for (const turnoId of unicos) {
      const propias = filas.filter((f) => f.turno_id === turnoId);
      const resumen = resumenes.get(turnoId)!;
      const total = propias.find((f) => f.es_total);
      if (total !== undefined) {
        resumen.cantidad = total.cantidad;
        resumen.total = total.total;
        resumen.descuentos = total.descuentos;
        resumen.cortesias = total.cortesias;
        resumen.igv = total.igv;
        resumen.icbper = total.icbper;
        resumen.cobroIds = total.cobros ?? [];
      }
      resumen.porTipo = TIPOS_COMPROBANTE.flatMap((tipo) => {
        const fila = propias.find((f) => !f.es_total && f.tipo === tipo);
        return fila === undefined ? [] : [{ tipo, cantidad: fila.cantidad, total: fila.total }];
      });
      const nota = notas.find((n) => n.turno_id === turnoId);
      if (nota !== undefined) {
        resumen.notasCredito = { cantidad: nota.cantidad, total: nota.total };
        resumen.idsDeDevolucion = nota.ids;
      }
    }
    return resumenes;
  }

  /**
   * Las líneas de los comprobantes de venta del rango agrupadas por ítem y el ICBPER total (criterios 26 y 27).
   *
   * Tres orígenes, que no se solapan:
   * - las líneas con ítem (formato `DETALLADO`, las bolsas, que nunca se agrupan, y las cortesías), tal como se guardaron;
   * - las líneas "por consumo" de los cobros `TOTAL` e `ITEMS` en formato `CONSUMO`, que no traen ítem: se atribuyen con
   *   lo que la parte guardó de cada ítem (`detalle_parte.porItem`), sin las bolsas (`bolsas = 0`), porque estas ya tienen su
   *   línea propia con ítem. El neto de esas líneas es la suma del neto guardado de esos ítems;
   * - las líneas "por consumo" de las partes `IGUALES`, que no se pueden atribuir: salen con `itemId` `null`.
   */
  async lineasPorItem(
    sucursalIds: readonly string[],
    desde: string,
    hasta: string,
  ): Promise<LineasDelRango> {
    if (sucursalIds.length === 0) return { filas: [], icbper: '0.00' };
    const filas = await this.conexion.query<{
      item_id: string | null;
      cantidad: number;
      cantidad_gratuita: number;
      neto: string;
      comprobantes: number;
      icbper: string;
    }>(
      `WITH v AS MATERIALIZED (
         SELECT c.id, c.icbper, c.detalle_parte
           FROM comprobante c
          WHERE c.sucursal_id = ANY($1::uuid[]) AND c.dia_operativo BETWEEN $2::date AND $3::date
            AND c.cobro_id IS NOT NULL),
       lineas AS (
         SELECT l.item_id,
                CASE WHEN l.gratuita THEN 0 ELSE l.cantidad END AS cantidad,
                CASE WHEN l.gratuita THEN l.cantidad ELSE 0 END AS cantidad_gratuita,
                l.neto,
                CASE WHEN l.item_id IS NULL AND v.detalle_parte->>'tipo' = 'IGUALES' THEN l.comprobante_id END
                  AS comprobante_sin_desglose
           FROM comprobante_linea l JOIN v ON v.id = l.comprobante_id
          -- Las líneas por consumo de TOTAL e ITEMS no entran aquí: las reemplaza lo atribuido abajo.
          WHERE l.item_id IS NOT NULL OR v.detalle_parte->>'tipo' = 'IGUALES'
         UNION ALL
         SELECT (p->>'itemId')::uuid, (p->>'cantidad')::int, 0, (p->>'neto')::numeric, NULL
           FROM v CROSS JOIN LATERAL jsonb_array_elements(v.detalle_parte->'porItem') p
          WHERE v.detalle_parte->>'formato' = 'CONSUMO' AND v.detalle_parte->>'tipo' IN ('TOTAL', 'ITEMS')
            AND (p->>'bolsas')::int = 0)
       SELECT item_id,
              coalesce(sum(cantidad), 0)::int AS cantidad,
              coalesce(sum(cantidad_gratuita), 0)::int AS cantidad_gratuita,
              coalesce(sum(neto), 0)::numeric(14, 2)::text AS neto,
              count(DISTINCT comprobante_sin_desglose)::int AS comprobantes,
              (SELECT coalesce(sum(icbper), 0)::numeric(14, 2)::text FROM v) AS icbper
         FROM lineas
        GROUP BY item_id`,
      { bind: [[...new Set(sucursalIds)], desde, hasta], type: QueryTypes.SELECT },
    );
    let icbper = filas[0]?.icbper;
    if (icbper === undefined) {
      // Sin líneas no hay filas que traigan el ICBPER: se pide aparte (también sería cero, pero no se supone).
      const [suma] = await this.conexion.query<{ icbper: string }>(
        `SELECT coalesce(sum(c.icbper), 0)::numeric(14, 2)::text AS icbper
           FROM comprobante c
          WHERE c.sucursal_id = ANY($1::uuid[]) AND c.dia_operativo BETWEEN $2::date AND $3::date
            AND c.cobro_id IS NOT NULL`,
        { bind: [[...new Set(sucursalIds)], desde, hasta], type: QueryTypes.SELECT },
      );
      icbper = suma?.icbper ?? '0.00';
    }
    return {
      filas: filas.map((f) => ({
        itemId: f.item_id,
        cantidad: f.cantidad,
        cantidadGratuita: f.cantidad_gratuita,
        neto: f.neto,
        comprobantes: f.comprobantes,
      })),
      icbper,
    };
  }

  /**
   * Criterios 60 y 61 de 009: el estado del mes de cada sucursal pedida (una fila por sucursal, también sin comprobantes).
   * `mes` es `AAAA-MM`, de Lima, y se compara con `fecha_emision`. **Firma** de la fase A de 9b: la lógica se implementa en
   * el grupo C6 (T28).
   */
  estadoDelMes(sucursalIds: readonly string[], mes: string): Promise<EstadoDelMesDeSucursal[]> {
    void sucursalIds;
    void mes;
    throw new Error('No implementado');
  }

  /**
   * Criterio 70 de 009: cuántas filas tendría la hoja "Comprobantes" (no simulados con `fecha_emision` en el mes de las
   * sucursales), para rechazar con 422 antes de generar nada. **Firma** de la fase A de 9b: la lógica se implementa en el
   * grupo C6 (T28).
   */
  contarParaExportar(sucursalIds: readonly string[], mes: string): Promise<number> {
    void sucursalIds;
    void mes;
    throw new Error('No implementado');
  }

  /**
   * Criterio 66 de 009: una página de la hoja "Comprobantes", ordenada por RUC del emisor, serie y número, a partir de
   * `despuesDe` (exclusive; `null` en la primera). **Firma** de la fase A de 9b: la lógica se implementa en el grupo C6
   * (T28).
   */
  filasDeExportacion(
    sucursalIds: readonly string[],
    mes: string,
    despuesDe: PosicionDeExportacion | null,
    limite: number,
  ): Promise<FilaDeExportacion[]> {
    void sucursalIds;
    void mes;
    void despuesDe;
    void limite;
    throw new Error('No implementado');
  }
}
