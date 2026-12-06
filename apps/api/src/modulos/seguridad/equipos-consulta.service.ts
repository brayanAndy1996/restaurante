import { Injectable } from '@nestjs/common';
import type { Transaction } from 'sequelize';

/**
 * Lecturas de `equipo` para otros módulos (historia 009): `seguridad` es dueño de la tabla y nadie más la consulta.
 * Corre en la transacción de la empresa del contexto activo, así que un equipo de otra empresa es indistinguible de
 * uno inexistente (la RLS no lo deja ver).
 */
@Injectable()
export class EquiposConsultaService {
  /**
   * El nombre de cada equipo recordado pedido, también de los revocados (el reporte de control muestra desde qué equipo
   * se hizo cada acción, criterio 35). Un id de otra empresa o inexistente no aparece. Una sola consulta sin importar
   * cuántos ids. Pendiente (9a, T13).
   */
  async nombres(
    _equipoIds: readonly string[],
    _transaccion?: Transaction,
  ): Promise<Map<string, string>> {
    throw new Error('No implementado');
  }
}
