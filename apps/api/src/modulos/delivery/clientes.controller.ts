import { Controller, Delete, Get, HttpCode, Inject, Param, Query } from '@nestjs/common';
import {
  clienteConsultaSchema,
  type ClienteConsulta,
  type ClienteRespuesta,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { Permiso, RequiereModulo } from '../seguridad';
import { ClientesService } from './clientes.service';

/**
 * Los clientes de la empresa (historia 008, criterios 52, 73, 76 y 77): `GET` con `GESTIONAR_PEDIDOS_WEB` y el módulo
 * `PEDIDOS_WEB`; `DELETE` con `ADMINISTRAR`, sin módulo ni sucursal activa (es de configuración, como el resto del Administrador).
 */
@Controller('clientes')
export class ClientesController {
  constructor(@Inject(ClientesService) private readonly clientes: ClientesService) {}

  /** 200 `clienteRespuesta`; 400; 404. */
  @Get()
  @RequiereModulo('PEDIDOS_WEB')
  @Permiso('GESTIONAR_PEDIDOS_WEB')
  buscar(
    @Query(new PipeZod(clienteConsultaSchema)) consulta: ClienteConsulta,
  ): Promise<ClienteRespuesta> {
    return this.clientes.buscar(consulta);
  }

  /** 204; 403; 404. */
  @Delete(':id')
  @HttpCode(204)
  @Permiso('ADMINISTRAR')
  olvidar(@Param('id', PipeUuid) id: string): Promise<void> {
    return this.clientes.olvidar(id);
  }
}
