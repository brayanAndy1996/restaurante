import { Injectable } from '@nestjs/common';
import type { ClienteConsulta, ClienteRespuesta } from '@restaurante/contratos';

/**
 * Los clientes de la empresa (historia 008, criterios 40, 52 y 70 a 74; ruta crítica P1 en su aislamiento): búsqueda
 * exacta por teléfono, guardar al confirmar y olvidar. Dueño de `cliente` y `cliente_direccion`. **Firmas** de la fase A:
 * la lógica se implementa en el grupo C4 (T17).
 */
@Injectable()
export class ClientesService {
  /** `GET /clientes?telefono=` (criterio 52): 404 si no hay; 400 si el teléfono no se puede normalizar. */
  buscar(consulta: ClienteConsulta): Promise<ClienteRespuesta> {
    void consulta;
    throw new Error('No implementado');
  }

  /** `DELETE /clientes/:id` (criterio 73): deja la fila `olvidar_cliente`. */
  olvidar(clienteId: string): Promise<void> {
    void clienteId;
    throw new Error('No implementado');
  }
}
