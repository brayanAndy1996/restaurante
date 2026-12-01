import type { CampoError, LineaPreparada } from '@restaurante/contratos';
import { excedeMontoMaximo } from '@restaurante/dominio';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import {
  CartaVentaService,
  ErrorProductoNoVendible,
  ErrorSeleccionInvalida,
  type LineaParaPreparar,
} from '../carta';
import { lineasRechazadas, montoFueraDeRango } from './errores-delivery';

/** Una línea del pedido tal como se guarda: la que vio el cliente, con los precios de ese momento (criterios 17 y 21). */
export interface LineaGuardada {
  productoId: string;
  nombre: string;
  modificadorIds: string[];
  modificadores: { id: string; nombre: string; precioExtra: string }[];
  cantidad: number;
  observacion: string | null;
  precioUnitario: string;
  total: string;
}

interface Rechazo {
  codigo: ErrorAplicacion['codigo'];
  mensaje: string;
  campo: CampoError;
}

/**
 * Convierte el rechazo de `prepararLinea` en la entrada de `campos` de su línea (criterio 17): el motivo de un producto
 * que no se vende, los errores de una selección inválida y, para un producto de otra empresa, de otra sucursal o
 * inexistente, un mensaje fijo sin el id (criterio 31). `undefined` si no es un rechazo de la línea.
 */
export function rechazoDeLinea(indice: number, error: unknown): Rechazo | undefined {
  const campo = `lineas.${indice}`;
  // Un producto de la empresa que esta sucursal no ofrece, o que está desactivado, se rechaza igual que uno que no
  // existe: el cliente no puede saber qué hay en las otras sucursales ni qué se desactivó (como en 005, criterio 15).
  if (
    error instanceof ErrorProductoNoVendible &&
    error.motivo !== 'NO_DISPONIBLE' &&
    error.motivo !== 'INACTIVO'
  ) {
    return {
      codigo: error.codigo,
      mensaje: error.message,
      campo: { campo, mensaje: error.motivo },
    };
  }
  if (error instanceof ErrorSeleccionInvalida) {
    // Un modificador desconocido (de otra empresa o inexistente) se informa sin el id: el cuerpo es el mismo.
    const detalle = (error.campos ?? []).map((c) => {
      if (c.campo.startsWith('grupos.')) return `${c.mensaje} (${c.campo})`;
      return c.mensaje.startsWith('MODIFICADOR_DESCONOCIDO')
        ? 'MODIFICADOR_DESCONOCIDO'
        : c.mensaje;
    });
    return {
      codigo: error.codigo,
      mensaje: error.message,
      campo: { campo, mensaje: detalle.join('; ') },
    };
  }
  if (
    (error instanceof ErrorAplicacion && error.codigo === 'NO_ENCONTRADO') ||
    error instanceof ErrorProductoNoVendible
  ) {
    return {
      codigo: 'PRODUCTO_NO_VENDIBLE',
      mensaje: 'El producto no existe',
      campo: { campo, mensaje: 'PRODUCTO_NO_EXISTE' },
    };
  }
  return undefined;
}

/**
 * Cada línea con la carta de la sucursal (`CartaVentaService.prepararLineas`, criterio 17): todo o nada, con una entrada
 * de `campos` por línea rechazada (`lineas.<i>`) y el código de la primera; y el tope de monto de cada línea
 * (`MONTO_FUERA_DE_RANGO`). No escribe nada.
 */
export async function prepararLineasDelPedido(
  carta: CartaVentaService,
  sucursalId: string,
  lineas: readonly (LineaParaPreparar & { observacion?: string | undefined })[],
  ahora: Date,
): Promise<LineaGuardada[]> {
  const resultados = await carta.prepararLineas(
    sucursalId,
    lineas.map((l) => ({
      productoId: l.productoId,
      modificadorIds: l.modificadorIds,
      cantidad: l.cantidad,
    })),
    ahora,
  );
  const rechazos: Rechazo[] = [];
  const preparadas: LineaPreparada[] = [];
  resultados.forEach((resultado, indice) => {
    if (resultado.ok) {
      preparadas.push(resultado.linea);
      return;
    }
    const rechazo = rechazoDeLinea(indice, resultado.error);
    if (rechazo === undefined) throw resultado.error;
    rechazos.push(rechazo);
  });
  const primero = rechazos[0];
  if (primero !== undefined) {
    throw lineasRechazadas(
      { codigo: primero.codigo, mensaje: primero.mensaje },
      rechazos.map((r) => r.campo),
    );
  }

  const fuera: CampoError[] = [];
  preparadas.forEach((linea, indice) => {
    if (excedeMontoMaximo(linea.precioUnitario) || excedeMontoMaximo(linea.total)) {
      fuera.push({ campo: `lineas.${indice}`, mensaje: 'El monto de la línea supera el máximo' });
    }
  });
  if (fuera.length > 0) throw montoFueraDeRango(fuera);

  return preparadas.map((linea, indice) => ({
    productoId: linea.productoId,
    nombre: linea.nombre,
    modificadorIds: linea.modificadores.map((m) => m.id),
    modificadores: linea.modificadores.map((m) => ({
      id: m.id,
      nombre: m.nombre,
      precioExtra: m.precioExtra,
    })),
    cantidad: linea.cantidad,
    observacion: lineas[indice]?.observacion ?? null,
    precioUnitario: linea.precioUnitario,
    total: linea.total,
  }));
}
