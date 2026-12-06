import { Injectable } from '@nestjs/common';
import type {
  AnulacionIngresoEntrada,
  IngresoEntrada,
  IngresoMercaderiaRespuesta,
  IngresosConsultaValidada,
  IngresosRespuesta,
} from '@restaurante/contratos';

/**
 * Ingresos de mercadería (historia 007, entrega 7b, criterios 71 a 83): dueño de `ingreso_mercaderia` y
 * `ingreso_mercaderia_linea`. Escribe el stock y el kardex solo por `MovimientosDeStock`. Fase A: solo las firmas;
 * la implementación llega en T28, T30 y T31.
 */
@Injectable()
export class IngresosService {
  /** Criterios 71 a 74: 201 (una réplica del mismo `id` y la misma huella devuelve el ingreso guardado). */
  registrar(entrada: IngresoEntrada): Promise<IngresoMercaderiaRespuesta> {
    void entrada;
    throw new Error('No implementado');
  }

  /** Criterio 75: los ingresos de la sucursal activa, del más nuevo al más viejo. */
  listar(consulta: IngresosConsultaValidada): Promise<IngresosRespuesta> {
    void consulta;
    throw new Error('No implementado');
  }

  /** Criterio 75: 404 si es de otra sucursal, de otra empresa o no existe (el mismo cuerpo). */
  obtener(id: string): Promise<IngresoMercaderiaRespuesta> {
    void id;
    throw new Error('No implementado');
  }

  /** Criterio 82: 200 con `anulacion`; 409 `CONFLICTO` si ya estaba anulado; audita `anular_ingreso`. */
  anular(id: string, entrada: AnulacionIngresoEntrada): Promise<IngresoMercaderiaRespuesta> {
    void id;
    void entrada;
    throw new Error('No implementado');
  }
}
