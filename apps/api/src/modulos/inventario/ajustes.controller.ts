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
import { OperacionesStockService } from './operaciones.service';

/**
 * Ajustes por conteo y mermas (historia 007, criterios 39 a 45): `AJUSTAR_STOCK` e `INVENTARIO` sobre la sucursal
 * activa, con `Idempotency-Key` obligatoria. Fase A: sin `@Permiso`, `@RequiereModulo` ni `@RequiereSucursal`; se
 * agregan en la fase C.
 */
@Controller('inventario')
export class AjustesController {
  constructor(
    @Inject(OperacionesStockService) private readonly operaciones: OperacionesStockService,
  ) {}

  /** 201 `operacionStockRespuesta`; 400; 403; 422 `REFERENCIA_INVALIDA`, `CANTIDAD_FUERA_DE_RANGO` o `CLAVE_IDEMPOTENCIA_REUTILIZADA`. */
  @Post('ajustes')
  @IdempotenteObligatoria()
  ajustar(
    @Body(new PipeZod(ajusteEntradaSchema)) entrada: AjusteEntrada,
  ): Promise<OperacionStockRespuesta> {
    return this.operaciones.ajustar(entrada);
  }

  /** 201 `operacionStockRespuesta`; 400; 403; 422 `REFERENCIA_INVALIDA`, `STOCK_INSUFICIENTE`, `CANTIDAD_FUERA_DE_RANGO` o `CLAVE_IDEMPOTENCIA_REUTILIZADA`. */
  @Post('mermas')
  @IdempotenteObligatoria()
  mermar(
    @Body(new PipeZod(mermaEntradaSchema)) entrada: MermaEntrada,
  ): Promise<OperacionStockRespuesta> {
    return this.operaciones.mermar(entrada);
  }
}
