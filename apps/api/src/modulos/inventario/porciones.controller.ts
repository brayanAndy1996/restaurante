import { Body, Controller, Get, Inject, Post } from '@nestjs/common';
import {
  cargaEntradaSchema,
  type CargaEntrada,
  type OperacionStockRespuesta,
  type PorcionesRespuesta,
} from '@restaurante/contratos';
import { PipeZod } from '../../nucleo/errores/pipes';
import { IdempotenteObligatoria } from '../../nucleo/idempotencia';
import { Permiso, RequiereModulo } from '../seguridad';
import { InventarioConsultaService } from './inventario-consulta.service';
import { OperacionesStockService } from './operaciones.service';

/**
 * Porciones del día y cargas (historia 007, criterios 30 a 34): `GESTIONAR_DISPONIBILIDAD` y módulo `INVENTARIO` sobre
 * la sucursal activa. El orden de los interceptores es el de 004: de abajo hacia arriba, el permiso, el módulo (con la
 * sucursal activa) y la idempotencia.
 */
@Controller('inventario')
export class PorcionesController {
  constructor(
    @Inject(InventarioConsultaService) private readonly consultas: InventarioConsultaService,
    @Inject(OperacionesStockService) private readonly operaciones: OperacionesStockService,
  ) {}

  /** 200 `porcionesRespuesta`; 403; 409 `SUCURSAL_NO_ELEGIDA`. */
  @Get('porciones')
  @RequiereModulo('INVENTARIO')
  @Permiso('GESTIONAR_DISPONIBILIDAD')
  porciones(): Promise<PorcionesRespuesta> {
    return this.consultas.porciones();
  }

  /**
   * 201 `operacionStockRespuesta`; 400 (con `Idempotency-Key` obligatoria); 403; 422 `REFERENCIA_INVALIDA`,
   * `CANTIDAD_FUERA_DE_RANGO` o `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
   */
  @Post('cargas')
  @IdempotenteObligatoria()
  @RequiereModulo('INVENTARIO')
  @Permiso('GESTIONAR_DISPONIBILIDAD')
  cargar(
    @Body(new PipeZod(cargaEntradaSchema)) entrada: CargaEntrada,
  ): Promise<OperacionStockRespuesta> {
    return this.operaciones.cargar(entrada);
  }
}
