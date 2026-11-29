import { Body, Controller, Inject, Post } from '@nestjs/common';
import {
  ajusteEntradaSchema,
  mermaEntradaSchema,
  type AjusteEntrada,
  type MermaEntrada,
  type OperacionStockRespuesta,
} from '@restaurante/contratos';
import { PipeZod } from '../../nucleo/errores/pipes';
import { IdempotenteObligatoria } from '../../nucleo/idempotencia';
import { Permiso, RequiereModulo } from '../seguridad';
import { OperacionesStockService } from './operaciones.service';

/**
 * Ajustes por conteo y mermas (historia 007, criterios 39 a 45): `AJUSTAR_STOCK` y módulo `INVENTARIO` sobre la
 * sucursal activa, con `Idempotency-Key` obligatoria. Orden de los interceptores como en 004: de abajo hacia arriba,
 * el permiso, el módulo y la idempotencia.
 */
@Controller('inventario')
export class AjustesController {
  constructor(
    @Inject(OperacionesStockService) private readonly operaciones: OperacionesStockService,
  ) {}

  /** 201 `operacionStockRespuesta`; 400; 403; 422 `REFERENCIA_INVALIDA`, `CANTIDAD_FUERA_DE_RANGO` o `CLAVE_IDEMPOTENCIA_REUTILIZADA`. */
  @Post('ajustes')
  @IdempotenteObligatoria()
  @RequiereModulo('INVENTARIO')
  @Permiso('AJUSTAR_STOCK')
  ajustar(
    @Body(new PipeZod(ajusteEntradaSchema)) entrada: AjusteEntrada,
  ): Promise<OperacionStockRespuesta> {
    return this.operaciones.ajustar(entrada);
  }

  /** 201 `operacionStockRespuesta`; 400; 403; 422 `REFERENCIA_INVALIDA`, `STOCK_INSUFICIENTE`, `CANTIDAD_FUERA_DE_RANGO` o `CLAVE_IDEMPOTENCIA_REUTILIZADA`. */
  @Post('mermas')
  @IdempotenteObligatoria()
  @RequiereModulo('INVENTARIO')
  @Permiso('AJUSTAR_STOCK')
  mermar(
    @Body(new PipeZod(mermaEntradaSchema)) entrada: MermaEntrada,
  ): Promise<OperacionStockRespuesta> {
    return this.operaciones.mermar(entrada);
  }
}
