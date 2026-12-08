import { Inject, Injectable } from '@nestjs/common';
import { ENTORNO, type Entorno } from '../../../config/entorno';
import { ErrorAplicacion } from '../../../nucleo/errores/error-aplicacion';

/** Segundos que se le piden a quien recibe el 429 antes de reintentar (también va en `Retry-After`). */
export const REINTENTAR_EXPORTACION_EN_SEGUNDOS = 5;

/** 429 `EXPORTACION_OCUPADA` (criterio 86): el cupo de la instancia está lleno. */
export function exportacionOcupada(): ErrorAplicacion {
  return new ErrorAplicacion(
    429,
    'EXPORTACION_OCUPADA',
    'Hay otra exportación en curso; inténtalo en unos segundos.',
    undefined,
    REINTENTAR_EXPORTACION_EN_SEGUNDOS,
  );
}

/** 503 `EXPORTACION_DEMORADA` (criterio 90): una sentencia pasó el tope de tiempo de la exportación. */
export function exportacionDemorada(): ErrorAplicacion {
  return new ErrorAplicacion(
    503,
    'EXPORTACION_DEMORADA',
    'La exportación tardó demasiado. Inténtalo en unos minutos o exporta por sucursal.',
  );
}

/**
 * Cupo de exportaciones a Excel en curso por instancia (historia 009, entrega 9c, criterios 86 a 89): a lo más
 * `EXPORTACIONES_SIMULTANEAS` a la vez, sumando todas las empresas. En memoria (una instancia por proceso), sin Redis ni
 * tablas, como `TopeDeCreaciones` de 005 y 008. Sin cola ni espera: quien no entra recibe el 429 al instante. La cuenta es
 * síncrona (JavaScript corre en un hilo), así que dos peticiones simultáneas no pueden tomar el mismo lugar.
 */
@Injectable()
export class CupoDeExportaciones {
  private enCurso = 0;

  constructor(@Inject(ENTORNO) private readonly entorno: Entorno) {}

  /**
   * Reserva un lugar y devuelve cómo soltarlo (una sola vez, aunque se llame dos). Si el cupo está lleno lanza
   * `ErrorAplicacion(429, 'EXPORTACION_OCUPADA', …, undefined, 5)` al instante, sin esperar turno.
   */
  entrar(): () => void {
    if (this.enCurso >= this.entorno.EXPORTACIONES_SIMULTANEAS) throw exportacionOcupada();
    this.enCurso += 1;
    let suelto = false;
    return () => {
      if (suelto) return;
      suelto = true;
      this.enCurso -= 1;
    };
  }
}
