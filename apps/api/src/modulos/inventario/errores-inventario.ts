import { evaluarEntrada } from '@restaurante/dominio/inventario';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import { MENSAJE_OPERACION_CONCURRENTE } from '../../nucleo/errores/filtro-global-errores';

/**
 * 404 con un mensaje fijo por entidad. Un id de otra empresa y uno inexistente dan exactamente el mismo cuerpo
 * (criterio 61 de 007): el mensaje nunca lleva el id.
 */
export const noEncontrado = (que: string): ErrorAplicacion =>
  new ErrorAplicacion(404, 'NO_ENCONTRADO', `${que} no existe`);

/** Lo que no alcanza de un envío o de una merma, en el cuerpo de `STOCK_INSUFICIENTE` (criterios 6 y 12). */
export interface FaltanteDeStock {
  productoId: string;
  nombre: string;
  disponible: number;
  pedido: number;
}

/**
 * 422 `STOCK_INSUFICIENTE` (criterio 12): el mensaje nombra lo que falta y lo que queda ("No alcanza: Hamburguesa
 * clásica (quedan 2)") y `faltantes` lo trae en el orden recibido (el de `evaluarSalida`: por nombre y producto).
 */
export const stockInsuficiente = (faltantes: readonly FaltanteDeStock[]): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'STOCK_INSUFICIENTE',
    `No alcanza: ${faltantes.map((f) => `${f.nombre} (quedan ${f.disponible})`).join(', ')}`,
    undefined,
    undefined,
    { faltantes: faltantes.map((f) => ({ ...f })) },
  );

/** 422 `CANTIDAD_FUERA_DE_RANGO` (criterio 29): un saldo quedaría fuera de ±9 999 999. */
export const cantidadFueraDeRango = (): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'CANTIDAD_FUERA_DE_RANGO',
    'La cantidad deja un saldo fuera del rango permitido (±9 999 999)',
  );

/**
 * 422 `CANTIDAD_FUERA_DE_RANGO` por el costo (falla F1, ronda 1 de 7b): el costo promedio que dejaría anular un ingreso (criterio
 * 69) no cabe en lo que se guarda (16 enteros). El saldo no es el problema.
 */
export const costoFueraDeRango = (): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'CANTIDAD_FUERA_DE_RANGO',
    'El costo promedio que resultaría de la anulación supera el máximo permitido',
  );

/**
 * Exige que una entrada de `cantidad` quepa en el saldo `saldo` (criterios 26 y 29). `evaluarEntrada` lanza `RangeError`
 * cuando la cantidad pasa de 2 × `LIMITE_SALDO` (una devolución acumulada de muchos envíos puede llegar ahí): eso es un
 * 422 `CANTIDAD_FUERA_DE_RANGO` para el cliente, nunca un 500. La transacción se revierte sin guardar nada.
 */
export function exigirEntradaEnRango(saldo: number, cantidad: number): void {
  let cabe: boolean;
  try {
    cabe = evaluarEntrada(saldo, cantidad).ok;
  } catch (error) {
    if (error instanceof RangeError) throw cantidadFueraDeRango();
    throw error;
  }
  if (!cabe) throw cantidadFueraDeRango();
}

/**
 * 409 `CONFLICTO` cuando la base rechaza un movimiento por unicidad (el índice de la operación única del kardex o
 * el del cierre del día): otra transacción ya registró lo mismo. Mismo mensaje que la traducción de un abrazo mortal
 * (`MENSAJE_OPERACION_CONCURRENTE`), así el cliente repite y recibe el envío ya guardado.
 */
export const movimientoConcurrente = (): ErrorAplicacion =>
  new ErrorAplicacion(409, 'CONFLICTO', MENSAJE_OPERACION_CONCURRENTE);

/**
 * 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`: el `id` de una carga, un ajuste o una merma ya se usó con otra petición (otras
 * líneas, otro motivo, otro tipo u otra sucursal; criterios 33 y 43).
 */
export const idDeOperacionReutilizado = (): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'CLAVE_IDEMPOTENCIA_REUTILIZADA',
    'El identificador ya se usó con otra petición',
  );

/**
 * 422 `REFERENCIA_INVALIDA` con `campos` en `lineas.<i>.productoId` (criterios 31 y 42): el producto no es de la
 * empresa, no existe o no tiene el control que pide la operación. El mismo cuerpo para uno de otra empresa y para uno
 * inexistente (criterio 61): el mensaje nunca lleva el id.
 */
export const productosInvalidos = (indices: readonly number[], mensaje: string): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'REFERENCIA_INVALIDA',
    'Una de las referencias no existe o no es válida',
    indices.map((i) => ({ campo: `lineas.${i}.productoId`, mensaje })),
  );

/**
 * 422 `DATOS_INVALIDOS` con `campos` en `lineas.<i>.cantidadContada` (historia 007, ronda 3, criterios 39 y 42): un producto
 * que hoy es `SIN_CONTROL` solo puede contarse en 0 (se cierra su saldo); no se le puede seguir acumulando stock.
 */
export const sinControlSoloEnCero = (indices: readonly number[]): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'DATOS_INVALIDOS',
    'Un producto sin control de stock solo puede cerrarse a cero: la cantidad contada debe ser 0',
    indices.map((i) => ({
      campo: `lineas.${i}.cantidadContada`,
      mensaje: 'Un producto sin control de stock solo puede contarse en 0',
    })),
  );

/**
 * 409 `CONFLICTO` de un proveedor (criterio 63): el nombre (sin distinguir mayúsculas ni espacios repetidos) o el RUC ya
 * son de otro proveedor de la empresa. `campos` nombra cada uno que choca. El mensaje no dice de quién es.
 */
export const proveedorRepetido = (campos: readonly ('nombre' | 'ruc')[]): ErrorAplicacion =>
  new ErrorAplicacion(
    409,
    'CONFLICTO',
    campos.length === 2
      ? 'Ya existe un proveedor con ese nombre y con ese RUC'
      : campos[0] === 'nombre'
        ? 'Ya existe un proveedor con ese nombre'
        : 'Ya existe un proveedor con ese RUC',
    campos.map((campo) => ({
      campo,
      mensaje:
        campo === 'nombre'
          ? 'Ya existe un proveedor con ese nombre'
          : 'Ya existe un proveedor con ese RUC',
    })),
  );
