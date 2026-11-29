import { Injectable } from '@nestjs/common';
import type {
  KardexConsultaValidada,
  KardexRespuesta,
  PorcionesRespuesta,
  StockConsulta,
  StockSucursalRespuesta,
} from '@restaurante/contratos';

/**
 * Lecturas del inventario (historia 007, criterios 30, 46 y 47): las porciones del día, el stock de la sucursal y el
 * kardex de un producto, siempre con el saldo vigente (cierre pendiente aplicado) y sin escribir. Fase A: solo las
 * firmas.
 */
@Injectable()
export class InventarioConsultaService {
  /** Criterio 30: los productos por porciones de la sucursal activa. */
  async porciones(): Promise<PorcionesRespuesta> {
    throw new Error('No implementado');
  }

  /** Criterio 46: los productos con control de la sucursal activa. */
  async stock(consulta: StockConsulta): Promise<StockSucursalRespuesta> {
    void consulta;
    throw new Error('No implementado');
  }

  /** Criterio 47: el kardex de un producto en la sucursal activa, del más nuevo al más viejo. */
  async kardex(productoId: string, consulta: KardexConsultaValidada): Promise<KardexRespuesta> {
    void productoId;
    void consulta;
    throw new Error('No implementado');
  }
}
