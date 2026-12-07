import { Inject, Injectable } from '@nestjs/common';
import { MEDIOS_PAGO, type MedioPago } from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';

/** Un grupo de cobros a los que sumar los pagos: la `clave` la arma quien llama (por ejemplo sucursal y día). */
export interface GrupoDeCobros {
  clave: string;
  cobroIds: readonly string[];
}

/** Los pagos de un grupo de cobros: por medio (los cinco, en el orden de `MEDIOS_PAGO`), redondeos y vueltos. */
export interface PagosDeGrupo {
  porMedio: { medio: MedioPago; cantidad: number; monto: string }[];
  redondeos: string;
  vueltos: string;
}

/** Posición del último turno de la página anterior: la lista va por (`abierto_en`, `id`) de mayor a menor. */
export interface PosicionDeTurno {
  abiertoEn: Date;
  id: string;
}

/** Un turno del rango con su caja, su responsable y su arqueo (historia 009, criterio 21). */
export interface TurnoDelRango {
  id: string;
  sucursalId: string;
  cajaId: string;
  cajaNombre: string;
  responsableId: string;
  diaOperativo: string;
  estado: 'ABIERTO' | 'CERRADO';
  abiertoEn: Date;
  cerradoEn: Date | null;
  cerradoPorId: string | null;
  /** `null` en un turno abierto; en uno cerrado, la diferencia guardada de cada medio con conteo. */
  diferencias: { medio: MedioPago; diferencia: string }[] | null;
}

/**
 * Lecturas de `cobro`, `pago`, `turno`, `turno_conteo` y `movimiento_caja` para otros módulos (historia 009): `caja` es
 * dueño de las tablas y nadie más las consulta. Corren en la transacción de la empresa del contexto activo (RLS con la
 * empresa fijada), no bloquean, suman en `NUMERIC` y devuelven texto; reciben los ids por lotes.
 */
@Injectable()
export class CobrosConsultaService {
  constructor(@Inject(CONEXION_API) private readonly conexion: Sequelize) {}

  /**
   * Por clave, los pagos de sus cobros: `porMedio`, `redondeos` y `vueltos` (criterio 13). Una consulta para todos los
   * grupos. Una clave sin cobros o sin pagos sale con los cinco medios en cero.
   */
  async pagosPorGrupo(grupos: readonly GrupoDeCobros[]): Promise<Map<string, PagosDeGrupo>> {
    const resultado = new Map<string, PagosDeGrupo>();
    for (const grupo of grupos) {
      resultado.set(grupo.clave, {
        porMedio: MEDIOS_PAGO.map((medio) => ({ medio, cantidad: 0, monto: '0.00' })),
        redondeos: '0.00',
        vueltos: '0.00',
      });
    }
    const claves: string[] = [];
    const cobros: string[] = [];
    for (const grupo of grupos) {
      for (const cobroId of new Set(grupo.cobroIds)) {
        claves.push(grupo.clave);
        cobros.push(cobroId);
      }
    }
    if (cobros.length === 0) return resultado;
    const filas = await this.conexion.query<{
      forma: 'P' | 'C';
      clave: string;
      medio: MedioPago | null;
      cantidad: number;
      monto: string;
      vueltos: string | null;
    }>(
      `WITH g AS (SELECT t.clave, t.cobro_id FROM unnest($1::text[], $2::uuid[]) AS t(clave, cobro_id))
       SELECT 'P' AS forma, g.clave, p.medio, count(*)::int AS cantidad,
              sum(p.monto)::numeric(14, 2)::text AS monto, NULL AS vueltos
         FROM g JOIN pago p ON p.cobro_id = g.cobro_id
        GROUP BY g.clave, p.medio
       UNION ALL
       SELECT 'C', g.clave, NULL, count(*)::int,
              coalesce(sum(c.redondeo), 0)::numeric(14, 2)::text,
              coalesce(sum(c.vuelto), 0)::numeric(14, 2)::text
         FROM g JOIN cobro c ON c.id = g.cobro_id
        GROUP BY g.clave`,
      { bind: [claves, cobros], type: QueryTypes.SELECT },
    );
    for (const f of filas) {
      const grupo = resultado.get(f.clave)!;
      if (f.forma === 'P') {
        const fila = grupo.porMedio.find((m) => m.medio === f.medio);
        if (fila !== undefined) {
          fila.cantidad = f.cantidad;
          fila.monto = f.monto;
        }
      } else {
        grupo.redondeos = f.monto;
        grupo.vueltos = f.vueltos ?? '0.00';
      }
    }
    return resultado;
  }

  /**
   * Los turnos de las sucursales cuyo día operativo de apertura está en el rango (criterio 21), del más reciente al más
   * antiguo por (`abierto_en`, `id`), a partir de `despuesDe` (excluyéndolo) y a lo más `limite`.
   */
  async turnosDelRango(
    sucursalIds: readonly string[],
    desde: string,
    hasta: string,
    despuesDe: PosicionDeTurno | null,
    limite: number,
  ): Promise<TurnoDelRango[]> {
    if (sucursalIds.length === 0) return [];
    // El cursor lleva milisegundos (un `Date`): se compara con `abierto_en` truncado a milisegundos para que ningún turno
    // quede repetido ni se pierda si la base guardó microsegundos.
    const filas = await this.conexion.query<{
      id: string;
      sucursal_id: string;
      caja_id: string;
      caja_nombre: string;
      responsable_id: string;
      dia: string;
      estado: 'ABIERTO' | 'CERRADO';
      abierto_en: Date;
      cerrado_en: Date | null;
      cerrado_por_id: string | null;
    }>(
      `SELECT t.id, t.sucursal_id, t.caja_id, ca.nombre AS caja_nombre, t.responsable_id,
              to_char(t.dia_operativo, 'YYYY-MM-DD') AS dia, t.estado, t.abierto_en, t.cerrado_en, t.cerrado_por_id
         FROM turno t JOIN caja ca ON ca.id = t.caja_id AND ca.empresa_id = t.empresa_id
        WHERE t.sucursal_id = ANY($1::uuid[]) AND t.dia_operativo BETWEEN $2::date AND $3::date
          AND ($4::timestamptz IS NULL
               OR (date_trunc('milliseconds', t.abierto_en), t.id) < ($4::timestamptz, $5::uuid))
        ORDER BY date_trunc('milliseconds', t.abierto_en) DESC, t.id DESC
        LIMIT $6`,
      {
        bind: [
          [...new Set(sucursalIds)],
          desde,
          hasta,
          despuesDe?.abiertoEn ?? null,
          despuesDe?.id ?? null,
          limite,
        ],
        type: QueryTypes.SELECT,
      },
    );
    const cerrados = filas.filter((f) => f.estado === 'CERRADO').map((f) => f.id);
    const conteos =
      cerrados.length === 0
        ? []
        : await this.conexion.query<{ turno_id: string; medio: MedioPago; diferencia: string }>(
            `SELECT turno_id, medio, diferencia::text AS diferencia
               FROM turno_conteo WHERE turno_id = ANY($1::uuid[])`,
            { bind: [cerrados], type: QueryTypes.SELECT },
          );
    return filas.map((f) => ({
      id: f.id,
      sucursalId: f.sucursal_id,
      cajaId: f.caja_id,
      cajaNombre: f.caja_nombre,
      responsableId: f.responsable_id,
      diaOperativo: f.dia,
      estado: f.estado,
      abiertoEn: f.abierto_en,
      cerradoEn: f.cerrado_en,
      cerradoPorId: f.cerrado_por_id,
      diferencias:
        f.estado === 'ABIERTO'
          ? null
          : MEDIOS_PAGO.flatMap((medio) => {
              const conteo = conteos.find((c) => c.turno_id === f.id && c.medio === medio);
              return conteo === undefined ? [] : [{ medio, diferencia: conteo.diferencia }];
            }),
    }));
  }

  /**
   * Por nota de crédito, la suma de los egresos de caja ligados a ella (criterio 16): lo devuelto al cliente. Una nota
   * sin devolución sale con `"0.00"`.
   */
  async devueltoDeNotas(notaIds: readonly string[]): Promise<Map<string, string>> {
    const unicas = [...new Set(notaIds)];
    const devuelto = new Map<string, string>(unicas.map((id) => [id, '0.00']));
    if (unicas.length === 0) return devuelto;
    const filas = await this.conexion.query<{ comprobante_id: string; monto: string }>(
      `SELECT comprobante_id, sum(monto)::numeric(14, 2)::text AS monto
         FROM movimiento_caja
        WHERE tipo = 'EGRESO' AND comprobante_id = ANY($1::uuid[])
        GROUP BY comprobante_id`,
      { bind: [unicas], type: QueryTypes.SELECT },
    );
    for (const f of filas) devuelto.set(f.comprobante_id, f.monto);
    return devuelto;
  }
}
