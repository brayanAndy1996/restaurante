import { Inject, Injectable } from '@nestjs/common';
import { ENTORNO, type Entorno } from '../../../config/entorno';

/**
 * Cupo de exportaciones a Excel en curso por instancia (historia 009, entrega 9c, criterios 86 a 89): a lo más
 * `EXPORTACIONES_SIMULTANEAS` a la vez, sumando todas las empresas. En memoria, sin Redis ni tablas.
 */
@Injectable()
export class CupoDeExportaciones {
  constructor(@Inject(ENTORNO) private readonly entorno: Entorno) {}

  /**
   * Reserva un lugar y devuelve cómo soltarlo (una sola vez, aunque se llame dos). Si el cupo está lleno lanza
   * `ErrorAplicacion(429, 'EXPORTACION_OCUPADA', …, undefined, 5)` al instante, sin esperar turno.
   */
  entrar(): () => void {
    void this.entorno;
    throw new Error('No implementado');
  }
}
