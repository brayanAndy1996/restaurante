import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Observable } from 'rxjs';

/** Metadato de `@AlcanceDeReportes` (se define aquí para que el decorador y el interceptor no se importen entre sí). */
export const ALCANCE_DE_REPORTES = 'alcance-de-reportes';

/** El alcance mínimo que pide una ruta de reportes: la sucursal activa o todas las del Administrador. */
export type AlcanceMinimoDeReportes = 'SUCURSAL' | 'EMPRESA';

/**
 * Aplica `@AlcanceDeReportes(minimo)` (historia 009, criterios 2 y 5). Se escribe debajo de `@RequiereModulo`, así que corre
 * antes que él y el orden de rechazos es 401, 409, 403 de rol y 403 de módulo. Cuando se implemente (T7) rechaza con 403 `PROHIBIDO` si
 * `alcanceReportes(rol)` es `null` o `TURNO`, o si el mínimo es `EMPRESA` y el alcance del rol es `SUCURSAL`.
 *
 * Por ahora (fase A de 9a) no tiene efecto: deja pasar toda petición.
 */
@Injectable()
export class AlcanceReportesInterceptor implements NestInterceptor {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  intercept(contexto: ExecutionContext, siguiente: CallHandler): Observable<unknown> {
    if (contexto.getType() === 'http') {
      // Se lee el metadato para que el interceptor ya quede cableado; sin efecto hasta T7.
      this.reflector.getAllAndOverride<AlcanceMinimoDeReportes | undefined>(ALCANCE_DE_REPORTES, [
        contexto.getHandler(),
        contexto.getClass(),
      ]);
    }
    return siguiente.handle();
  }
}
