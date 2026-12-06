import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import {
  proveedorEntradaSchema,
  proveedorModificarEntradaSchema,
  proveedoresConsultaSchema,
  type ProveedorEntrada,
  type ProveedorModificarEntrada,
  type ProveedorRespuesta,
  type ProveedoresConsultaValidada,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { ProveedoresService } from './proveedores.service';

/**
 * Proveedores (historia 007, entrega 7b, criterios 63 a 65). Fase A: las rutas están declaradas sin `@Permiso` ni
 * `@RequiereModulo` (la fase C los agrega: `REGISTRAR_INGRESO_MERCADERIA` y módulo `INVENTARIO`; `Idempotency-Key`
 * opcional en las escrituras).
 */
@Controller('inventario/proveedores')
export class ProveedoresController {
  constructor(@Inject(ProveedoresService) private readonly proveedores: ProveedoresService) {}

  /** 200 `[proveedorRespuesta]`; 400; 403. */
  @Get()
  listar(
    @Query(new PipeZod(proveedoresConsultaSchema)) consulta: ProveedoresConsultaValidada,
  ): Promise<ProveedorRespuesta[]> {
    return this.proveedores.listar(consulta);
  }

  /** 201 `proveedorRespuesta`; 400; 403; 409 `CONFLICTO` (nombre o RUC repetidos). */
  @Post()
  crear(
    @Body(new PipeZod(proveedorEntradaSchema)) entrada: ProveedorEntrada,
  ): Promise<ProveedorRespuesta> {
    return this.proveedores.crear(entrada);
  }

  /** 200 `proveedorRespuesta`; 400; 403; 404; 409 `CONFLICTO`. */
  @Patch(':id')
  modificar(
    @Param('id', PipeUuid) id: string,
    @Body(new PipeZod(proveedorModificarEntradaSchema)) entrada: ProveedorModificarEntrada,
  ): Promise<ProveedorRespuesta> {
    return this.proveedores.modificar(id, entrada);
  }
}
