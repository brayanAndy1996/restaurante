import { Injectable } from '@nestjs/common';
import type {
  ProveedorEntrada,
  ProveedorModificarEntrada,
  ProveedorRespuesta,
  ProveedoresConsultaValidada,
} from '@restaurante/contratos';

/**
 * Proveedores de la empresa (historia 007, entrega 7b, criterios 63 a 65): dueño de la tabla `proveedor`. Fase A:
 * solo las firmas; la implementación llega con la migración 3 (T28 y T29).
 */
@Injectable()
export class ProveedoresService {
  /** Criterio 63: 201; 409 `CONFLICTO` con `campos.nombre` o `campos.ruc`; audita `crear_proveedor`. */
  crear(entrada: ProveedorEntrada): Promise<ProveedorRespuesta> {
    void entrada;
    throw new Error('No implementado');
  }

  /** Criterio 64: por nombre; por defecto solo activos. */
  listar(consulta: ProveedoresConsultaValidada): Promise<ProveedorRespuesta[]> {
    void consulta;
    throw new Error('No implementado');
  }

  /** Criterios 64 y 65: 200 (sin fila de auditoría si no cambia nada); 404; 409 `CONFLICTO`; audita `modificar_proveedor`. */
  modificar(id: string, entrada: ProveedorModificarEntrada): Promise<ProveedorRespuesta> {
    void id;
    void entrada;
    throw new Error('No implementado');
  }
}
