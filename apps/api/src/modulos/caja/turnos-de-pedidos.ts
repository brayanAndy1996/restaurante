import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { RegistroDeTurnos, type ResultadoDeTurnos, type TurnosPuerto } from '../pedidos';

/**
 * Implementa el puerto de turnos de pedidos (historia 008, ronda 2 de ataque adversarial, falla F6): toma los turnos
 * abiertos de la sucursal con `FOR SHARE`, en orden de id, como los toma el cierre Z con `FOR UPDATE` (`TurnosService.cerrar`).
 * Confirmar un pedido web y registrar uno por teléfono lo piden antes de tomar la orden, así el cierre y esas operaciones
 * se turnan por el turno. Se registra en pedidos al arrancar, como `CobrosDePedidos`.
 */
@Injectable()
export class TurnosDePedidos implements TurnosPuerto, OnModuleInit {
  constructor(
    @Inject(RegistroDeTurnos) private readonly registro: RegistroDeTurnos,
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
  ) {}

  onModuleInit(): void {
    this.registro.registrar(this);
  }

  async bloquearAbiertos(sucursalId: string): Promise<ResultadoDeTurnos> {
    // Primero una lectura sin candado: si la sucursal no tiene turno abierto no hay carrera con ningún cierre.
    const vistos = await this.conexion.query<{ id: string }>(
      `SELECT id FROM turno WHERE sucursal_id = $1 AND estado = 'ABIERTO' ORDER BY id`,
      { bind: [sucursalId], type: QueryTypes.SELECT },
    );
    if (vistos.length === 0) return { habia: 0, abiertos: 0 };
    // Después los candados, por id y **sin** filtrar por estado: si el cierre Z tenía un turno, esperamos a que termine y
    // lo vemos ya `CERRADO` (con el filtro, PostgreSQL lo descartaría en silencio al reanudar y no lo sabríamos).
    const bloqueados = await this.conexion.query<{ id: string; estado: string }>(
      `SELECT id, estado FROM turno WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE`,
      { bind: [vistos.map((t) => t.id)], type: QueryTypes.SELECT },
    );
    return {
      habia: vistos.length,
      abiertos: bloqueados.filter((t) => t.estado === 'ABIERTO').length,
    };
  }
}
