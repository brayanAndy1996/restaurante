import { Injectable } from '@nestjs/common';
import type {
  ReglasComanderoRespuesta,
  ReglasInventarioEntrada,
  ReglasInventarioRespuesta,
} from '@restaurante/contratos';

/**
 * Reglas de inventario de cada sucursal (historia 007, criterios 1 y 2): dueño de `inventario_sucursal`. Fase A:
 * solo las firmas.
 */
@Injectable()
export class ReglasInventarioService {
  /** Criterio 1: sin fila guardada, `bloquearUnidadesSinStock` es `false`. 404 si la sucursal no es de la empresa. */
  async obtener(sucursalId: string): Promise<ReglasInventarioRespuesta> {
    void sucursalId;
    throw new Error('No implementado');
  }

  /** Criterio 1: guarda las reglas y deja la fila `configurar_inventario_sucursal` si algo cambió. */
  async modificar(
    sucursalId: string,
    entrada: ReglasInventarioEntrada,
  ): Promise<ReglasInventarioRespuesta> {
    void sucursalId;
    void entrada;
    throw new Error('No implementado');
  }

  /** Criterio 2: lo que necesita el comandero de la sucursal activa, también sin el módulo. */
  async paraComandero(): Promise<ReglasComanderoRespuesta> {
    throw new Error('No implementado');
  }
}
