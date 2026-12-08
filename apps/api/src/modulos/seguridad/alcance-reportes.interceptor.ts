import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { alcanceReportes, type Modulo } from '@restaurante/dominio';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import { principalActual } from '../../nucleo/principal';
import { SuscripcionService } from '../plataforma/suscripcion.service';
import { REQUIERE_MODULO } from './modulo.interceptor';

/** Metadato de `@AlcanceDeReportes` (se define aquí para que el decorador y el interceptor no se importen entre sí). */
export const ALCANCE_DE_REPORTES = 'alcance-de-reportes';

/** El alcance mínimo que pide una ruta de reportes: la sucursal activa o todas las del Administrador. */
export type AlcanceMinimoDeReportes = 'SUCURSAL' | 'EMPRESA';

/** `Cache-Control` de toda respuesta de reportes (criterio 8): solo el navegador de quien la pidió y sin guardarla. */
export const CACHE_CONTROL_DE_REPORTES = 'private, no-store';

/**
 * Aplica `@AlcanceDeReportes(minimo)` (historia 009, criterios 2, 5 y 8). Se escribe debajo de `@RequiereModulo`, así que
 * corre antes que él y el orden de rechazos es 401, 409, 403 de rol y 403 de módulo. Con el rol de la sucursal activa
 * (`alcanceReportes(rol)`):
 *
 * - `null` (Mozo, Cocina/Barra) o `TURNO` (Cajero, que solo ve el X de su turno): 403 `PROHIBIDO`.
 * - mínimo `EMPRESA` y alcance `SUCURSAL` (Supervisor): 403 `PROHIBIDO`, pero **después** del rechazo por módulo (criterio 3:
 *   401, 409, 403 de rol, 403 de módulo): como este interceptor corre antes que `@RequiereModulo`, aquí se lee el módulo de
 *   la ruta y, si la sucursal activa no lo tiene, se responde 403 `MODULO_NO_INCLUIDO` en lugar de `PROHIBIDO`.
 *
 * También deja `Cache-Control: private, no-store` en la respuesta. No escribe nada; lee el plan solo en ese último caso.
 * Las sesiones de soporte y de prueba son Administrador (`principal.rol`).
 */
@Injectable()
export class AlcanceReportesInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SuscripcionService) private readonly suscripciones: SuscripcionService,
  ) {}

  async intercept(
    contexto: ExecutionContext,
    siguiente: CallHandler,
  ): Promise<Observable<unknown>> {
    if (contexto.getType() !== 'http') return siguiente.handle();
    const minimo = this.reflector.getAllAndOverride<AlcanceMinimoDeReportes | undefined>(
      ALCANCE_DE_REPORTES,
      [contexto.getHandler(), contexto.getClass()],
    );
    if (minimo === undefined) return siguiente.handle();

    contexto
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Cache-Control', CACHE_CONTROL_DE_REPORTES);

    const rol = principalActual()?.rol ?? null;
    // Sin rol todavía no eligió sucursal (el guard ya responde 409 antes de llegar aquí).
    if (rol === null) {
      throw new ErrorAplicacion(409, 'SUCURSAL_NO_ELEGIDA', 'Elige una sucursal para continuar');
    }
    const alcance = alcanceReportes(rol);
    const alcanza = alcance === 'EMPRESA' || (alcance === 'SUCURSAL' && minimo === 'SUCURSAL');
    if (!alcanza) {
      // Un rol con alcance de sucursal en una ruta de empresa: el módulo se rechaza antes que el alcance.
      if (alcance === 'SUCURSAL') await this.exigirModulo(contexto);
      throw new ErrorAplicacion(403, 'PROHIBIDO', 'No tienes permiso para realizar esta operación');
    }
    return siguiente.handle();
  }

  /** 403 `MODULO_NO_INCLUIDO` si la sucursal activa no tiene el módulo que pide la ruta (el mismo plan que lee `@RequiereModulo`). */
  private async exigirModulo(contexto: ExecutionContext): Promise<void> {
    const modulo = this.reflector.getAllAndOverride<Modulo | undefined>(REQUIERE_MODULO, [
      contexto.getHandler(),
      contexto.getClass(),
    ]);
    const sucursalId = principalActual()?.sucursalId ?? null;
    if (modulo === undefined || sucursalId === null) return;
    if (!(await this.suscripciones.modulosDeSucursal(sucursalId)).includes(modulo)) {
      throw new ErrorAplicacion(
        403,
        'MODULO_NO_INCLUIDO',
        'El plan de la sucursal no incluye esta función',
      );
    }
  }
}
