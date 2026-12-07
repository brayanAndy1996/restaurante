import { Inject, Injectable } from '@nestjs/common';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';

/**
 * Lecturas de `equipo` para otros módulos (historia 009): `seguridad` es dueño de la tabla y nadie más la consulta.
 * Corre en la transacción de la empresa del contexto activo, así que un equipo de otra empresa es indistinguible de
 * uno inexistente (la RLS no lo deja ver).
 */
@Injectable()
export class EquiposConsultaService {
  constructor(@Inject(CONEXION_API) private readonly conexion: Sequelize) {}

  /**
   * El nombre de cada equipo recordado pedido, también de los revocados (el reporte de control muestra desde qué equipo
   * se hizo cada acción, criterio 35). Un id de otra empresa o inexistente no aparece. Una sola consulta sin importar
   * cuántos ids.
   */
  async nombres(
    equipoIds: readonly string[],
    transaccion?: Transaction,
  ): Promise<Map<string, string>> {
    const ids = [...new Set(equipoIds.map((id) => id.toLowerCase()))];
    const filas = await this.conexion.query<{ id: string; nombre: string }>(
      `SELECT id, nombre FROM equipo WHERE id = ANY($1::uuid[])`,
      { bind: [ids], type: QueryTypes.SELECT, transaction: transaccion },
    );
    return new Map(filas.map((f) => [f.id, f.nombre]));
  }
}
