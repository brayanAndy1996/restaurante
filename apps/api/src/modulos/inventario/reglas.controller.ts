import { Body, Controller, Get, Inject, Param, Patch } from '@nestjs/common';
import {
  reglasInventarioEntradaSchema,
  type ReglasComanderoRespuesta,
  type ReglasInventarioEntrada,
  type ReglasInventarioRespuesta,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { ReglasInventarioService } from './reglas.service';

/**
 * Reglas de inventario (historia 007, criterios 1 y 2): las de la sucursal las administra el Administrador
 * (`ADMINISTRAR`, sin módulo) y las del comandero las lee quien atiende mesas (`ATENDER_MESA`, sin módulo).
 * Fase A: sin `@Permiso` ni `@RequiereModulo`; se agregan en la fase C.
 */
@Controller()
export class ReglasController {
  constructor(@Inject(ReglasInventarioService) private readonly reglas: ReglasInventarioService) {}

  /** 200 `reglasInventarioRespuesta`; 403; 404 (sucursal de otra empresa o inexistente). */
  @Get('sucursales/:sucursalId/inventario')
  obtener(@Param('sucursalId', PipeUuid) sucursalId: string): Promise<ReglasInventarioRespuesta> {
    return this.reglas.obtener(sucursalId);
  }

  /** 200 `reglasInventarioRespuesta`; 400; 403; 404. */
  @Patch('sucursales/:sucursalId/inventario')
  modificar(
    @Param('sucursalId', PipeUuid) sucursalId: string,
    @Body(new PipeZod(reglasInventarioEntradaSchema)) entrada: ReglasInventarioEntrada,
  ): Promise<ReglasInventarioRespuesta> {
    return this.reglas.modificar(sucursalId, entrada);
  }

  /** 200 `reglasComanderoRespuesta` de la sucursal activa; 403; 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('inventario/reglas')
  paraComandero(): Promise<ReglasComanderoRespuesta> {
    return this.reglas.paraComandero();
  }
}
