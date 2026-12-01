import { Controller, Delete, Get, HttpCode, Inject, Param, Query } from '@nestjs/common';
import {
  clienteConsultaSchema,
  type ClienteConsulta,
  type ClienteRespuesta,
} from '@restaurante/contratos';
import { PipeUuid, PipeZod } from '../../nucleo/errores/pipes';
import { ClientesService } from './clientes.service';

/**
 * Los clientes de la empresa (historia 008, criterios 52 y 73). **Firmas** de la fase A: sin `@Permiso` ni
 * `@RequiereModulo` todavía (`GET` con `GESTIONAR_PEDIDOS_WEB` y `PEDIDOS_WEB`, `DELETE` con `ADMINISTRAR`; fase C, T20).
 */
@Controller('clientes')
export class ClientesController {
  constructor(@Inject(ClientesService) private readonly clientes: ClientesService) {}

  /** 200 `clienteRespuesta`; 400; 404. */
  @Get()
  buscar(
    @Query(new PipeZod(clienteConsultaSchema)) consulta: ClienteConsulta,
  ): Promise<ClienteRespuesta> {
    return this.clientes.buscar(consulta);
  }

  /** 204; 403; 404. */
  @Delete(':id')
  @HttpCode(204)
  olvidar(@Param('id', PipeUuid) id: string): Promise<void> {
    return this.clientes.olvidar(id);
  }
}
