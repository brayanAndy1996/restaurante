import { Body, Controller, Get, Inject, Param, Patch } from '@nestjs/common';
import {
  reglasInventarioEntradaSchema,
  type ReglasComanderoRespuesta,
  type ReglasInventarioEntrada,
  type ReglasInventarioRespuesta,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { Permiso } from '../seguridad';
import { ReglasInventarioService } from './reglas.service';

/**
 * Reglas de inventario (historia 007, criterios 1 y 2): las de la sucursal las administra el Administrador
 * (`ADMINISTRAR`, sin módulo ni sucursal activa, como las cajas) y las del comandero las lee quien atiende mesas
 * (`ATENDER_MESA`, sin módulo, con la sucursal activa).
 */
@Controller()
export class ReglasController {
  constructor(@Inject(ReglasInventarioService) private readonly reglas: ReglasInventarioService) {}

  /** 200 `reglasInventarioRespuesta`; 403; 404 (sucursal de otra empresa o inexistente). */
  @Get('sucursales/:sucursalId/inventario')
  @Permiso('ADMINISTRAR')
  obtener(@Param('sucursalId', PipeUuid) sucursalId: string): Promise<ReglasInventarioRespuesta> {
    return this.reglas.obtener(sucursalId);
  }

  /** 200 `reglasInventarioRespuesta`; 400; 403; 404. */
  @Patch('sucursales/:sucursalId/inventario')
  @Permiso('ADMINISTRAR')
  modificar(
    @Param('sucursalId', PipeUuid) sucursalId: string,
    @Body(new PipeZod(reglasInventarioEntradaSchema)) entrada: ReglasInventarioEntrada,
  ): Promise<ReglasInventarioRespuesta> {
    return this.reglas.modificar(sucursalId, entrada);
  }

  /** 200 `reglasComanderoRespuesta` de la sucursal activa; 403; 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('inventario/reglas')
  @Permiso('ATENDER_MESA')
  paraComandero(): Promise<ReglasComanderoRespuesta> {
    return this.reglas.paraComandero();
  }
}
