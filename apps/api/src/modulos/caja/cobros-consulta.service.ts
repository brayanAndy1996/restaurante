import { Injectable } from '@nestjs/common';
import type { MedioPago } from '@restaurante/dominio';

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
 *
 * Fase A de 9a: solo las firmas; cada método lanza `Error('No implementado')` hasta T9.
 */
@Injectable()
export class CobrosConsultaService {
  /**
   * Por clave, los pagos de sus cobros: `porMedio`, `redondeos` y `vueltos` (criterio 13). Una consulta para todos los
   * grupos. Una clave sin cobros o sin pagos sale con los cinco medios en cero.
   */
  async pagosPorGrupo(_grupos: readonly GrupoDeCobros[]): Promise<Map<string, PagosDeGrupo>> {
    throw new Error('No implementado');
  }

  /**
   * Los turnos de las sucursales cuyo día operativo de apertura está en el rango (criterio 21), del más reciente al más
   * antiguo por (`abierto_en`, `id`), a partir de `despuesDe` (excluyéndolo) y a lo más `limite`.
   */
  async turnosDelRango(
    _sucursalIds: readonly string[],
    _desde: string,
    _hasta: string,
    _despuesDe: PosicionDeTurno | null,
    _limite: number,
  ): Promise<TurnoDelRango[]> {
    throw new Error('No implementado');
  }

  /**
   * Por nota de crédito, la suma de los egresos de caja ligados a ella (criterio 16): lo devuelto al cliente. Una nota
   * sin devolución sale con `"0.00"`.
   */
  async devueltoDeNotas(_notaIds: readonly string[]): Promise<Map<string, string>> {
    throw new Error('No implementado');
  }
}
