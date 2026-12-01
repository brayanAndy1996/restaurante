import { Injectable } from '@nestjs/common';

/**
 * Puerto de turnos de pedidos (historia 008, ronda 2 de ataque adversarial, falla F6). Pedidos es dueño de las órdenes y
 * no lee `turno`, que es de caja: confirmar un pedido web y registrar uno por teléfono le piden a quien implemente este
 * puerto (el módulo de caja, que lo registra al arrancar) que tome los turnos abiertos de la sucursal con `FOR SHARE`,
 * **antes** de tomar la orden y hasta el final de la transacción. El cierre Z toma esos mismos turnos con `FOR UPDATE`:
 * así se serializa con cualquier confirmación o registro en vuelo, en vez de decidir con una lectura de órdenes que puede
 * quedar vieja. Es el mismo candado, en el mismo punto, que ya usa la venta de mostrador de 006.
 */
export interface TurnosPuerto {
  /**
   * Lee los turnos `ABIERTO` de la sucursal (`habia`), los toma `FOR SHARE` en orden de id (el mismo orden con que el
   * cierre los toma `FOR UPDATE`) y cuenta cuántos siguen abiertos una vez que los tiene (`abiertos`). Si el cierre Z tenía
   * un turno, espera a que termine y ve su estado nuevo: `habia > 0` con `abiertos === 0` es que el Z cerró el último
   * turno mientras esta operación llegaba. Una sucursal sin turnos (`habia === 0`) no es una carrera: no se toma nada.
   */
  bloquearAbiertos(sucursalId: string): Promise<ResultadoDeTurnos>;
}

/** Lo que devuelve `TurnosPuerto.bloquearAbiertos`. */
export interface ResultadoDeTurnos {
  /** Cuántos turnos abiertos tenía la sucursal al llegar. */
  habia: number;
  /** Cuántos siguen abiertos con el candado ya tomado. */
  abiertos: number;
}

/** Token de Nest del puerto de turnos. */
export const TURNOS = Symbol('TURNOS');

/**
 * Punto de enganche entre pedidos y caja, como `RegistroDeCobros`: `CajaModule` registra su implementación al arrancar
 * con `registrar`. Sin nadie registrado no hay turnos que tomar (`habia` 0): nada cambia respecto de antes de la ronda 2.
 */
@Injectable()
export class RegistroDeTurnos implements TurnosPuerto {
  private puerto: TurnosPuerto | null = null;

  /** Registra quien toma los turnos abiertos de una sucursal. */
  registrar(puerto: TurnosPuerto): void {
    this.puerto = puerto;
  }

  async bloquearAbiertos(sucursalId: string): Promise<ResultadoDeTurnos> {
    if (this.puerto === null) return { habia: 0, abiertos: 0 };
    return this.puerto.bloquearAbiertos(sucursalId);
  }
}
