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
import { Idempotente } from '../../nucleo/idempotencia';
import { Permiso, RequiereModulo } from '../seguridad';
import { ProveedoresService } from './proveedores.service';

/**
 * Proveedores (historia 007, entrega 7b, criterios 63 a 65, 77 y 93): `REGISTRAR_INGRESO_MERCADERIA` (Cajero,
 * Supervisor y Administrador) y módulo `INVENTARIO` sobre la sucursal activa, aunque los proveedores son de la empresa.
 * Las escrituras aceptan `Idempotency-Key` opcional, como en 002. Orden de los interceptores como en 004: de abajo
 * hacia arriba, el permiso, el módulo y la idempotencia.
 */
@Controller('inventario/proveedores')
export class ProveedoresController {
  constructor(@Inject(ProveedoresService) private readonly proveedores: ProveedoresService) {}

  /** 200 `[proveedorRespuesta]`; 400; 403. */
  @Get()
  @RequiereModulo('INVENTARIO')
  @Permiso('REGISTRAR_INGRESO_MERCADERIA')
  listar(
    @Query(new PipeZod(proveedoresConsultaSchema)) consulta: ProveedoresConsultaValidada,
  ): Promise<ProveedorRespuesta[]> {
    return this.proveedores.listar(consulta);
  }

  /** 201 `proveedorRespuesta`; 400; 403; 409 `CONFLICTO` (nombre o RUC repetidos). */
  @Post()
  @Idempotente()
  @RequiereModulo('INVENTARIO')
  @Permiso('REGISTRAR_INGRESO_MERCADERIA')
  crear(
    @Body(new PipeZod(proveedorEntradaSchema)) entrada: ProveedorEntrada,
  ): Promise<ProveedorRespuesta> {
    return this.proveedores.crear(entrada);
  }

  /** 200 `proveedorRespuesta`; 400; 403; 404; 409 `CONFLICTO`. */
  @Patch(':id')
  @Idempotente()
  @RequiereModulo('INVENTARIO')
  @Permiso('REGISTRAR_INGRESO_MERCADERIA')
  modificar(
    @Param('id', PipeUuid) id: string,
    @Body(new PipeZod(proveedorModificarEntradaSchema)) entrada: ProveedorModificarEntrada,
  ): Promise<ProveedorRespuesta> {
    return this.proveedores.modificar(id, entrada);
  }
}
