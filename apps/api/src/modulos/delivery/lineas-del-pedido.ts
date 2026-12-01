import type { CampoError, LineaPreparada, RevisionLinea } from '@restaurante/contratos';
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

/** Lo que dice la revisión cuando una opción elegida ya no se puede pedir (criterio 34, como la de 005). */
const MOTIVO_DE_SELECCION: Record<string, string> = {
  MODIFICADOR_NO_DISPONIBLE: 'Una opción elegida ya no está disponible',
  MODIFICADOR_DESCONOCIDO: 'Una opción elegida ya no existe en la carta',
  MODIFICADOR_REPETIDO: 'Una opción está repetida',
  MENOS_DEL_MINIMO: 'Faltan opciones por elegir',
  MAS_DEL_MAXIMO: 'Hay demasiadas opciones elegidas',
};

/**
 * La revisión de una línea del pedido con la carta de hoy (criterio 34): disponible con el precio de ahora, o no disponible
 * con su código y su motivo en palabras. Al cajero se le muestra el motivo real (un producto desactivado también).
 */
export function revisionDeLinea(
  resultado:
    { ok: true; linea: { precioUnitario: string; total: string } } | { ok: false; error: unknown },
  guardada: LineaGuardada,
): RevisionLinea {
  if (resultado.ok) {
    return {
      disponible: true,
      precioUnitario: resultado.linea.precioUnitario,
      total: resultado.linea.total,
    };
  }
  const error = resultado.error;
  if (error instanceof ErrorProductoNoVendible) {
    return { disponible: false, codigo: error.motivo, motivo: error.message };
  }
  if (error instanceof ErrorSeleccionInvalida) {
    const primero = error.errores[0];
    const codigo = primero?.codigo ?? 'SELECCION_INVALIDA';
    const base = MOTIVO_DE_SELECCION[codigo] ?? 'La selección de opciones ya no es válida';
    if (primero !== undefined && 'modificadorId' in primero) {
      const nombre = guardada.modificadores.find((m) => m.id === primero.modificadorId)?.nombre;
      if (nombre !== undefined) return { disponible: false, codigo, motivo: `${base}: ${nombre}` };
    }
    return { disponible: false, codigo, motivo: base };
  }
  if (error instanceof ErrorAplicacion && error.codigo === 'NO_ENCONTRADO') {
    return { disponible: false, codigo: 'PRODUCTO_NO_EXISTE', motivo: 'El producto ya no existe' };
  }
  throw error;
}
