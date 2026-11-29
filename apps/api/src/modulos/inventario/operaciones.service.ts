import { Injectable } from '@nestjs/common';
import type {
  AjusteEntrada,
  CargaEntrada,
  MermaEntrada,
  OperacionStockRespuesta,
} from '@restaurante/contratos';

/**
 * Cargas, ajustes y mermas (historia 007, criterios 31 a 45): dueño de `operacion_stock`; cada línea es un
 * movimiento de `MovimientosDeStock`. Fase A: solo las firmas.
 */
@Injectable()
export class OperacionesStockService {
  /** Criterios 31 a 34: porciones que carga Cocina. */
  async cargar(entrada: CargaEntrada): Promise<OperacionStockRespuesta> {
    void entrada;
    throw new Error('No implementado');
  }

  /** Criterios 39 y 41 a 45: ajuste por conteo del Supervisor, con auditoría `ajustar_stock`. */
  async ajustar(entrada: AjusteEntrada): Promise<OperacionStockRespuesta> {
    void entrada;
    throw new Error('No implementado');
  }

  /** Criterios 40 a 45: merma manual, con auditoría `registrar_merma`. */
  async mermar(entrada: MermaEntrada): Promise<OperacionStockRespuesta> {
    void entrada;
    throw new Error('No implementado');
  }
}
