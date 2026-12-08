import {
  MAXIMO_LINEAS_AJUSTE,
  MAXIMO_LINEAS_CARGA,
  kardexRespuestaSchema,
  operacionStockRespuestaSchema,
  reglasInventarioRespuestaSchema,
  stockSucursalRespuestaSchema,
  type AjusteEntrada,
  type KardexRespuesta,
  type MermaEntrada,
  type MovimientoKardex,
  type OperacionStockRespuesta,
  type ReglasInventarioEntrada,
  type StockProducto,
} from '@restaurante/contratos';
import type { TipoMovimiento } from '@restaurante/dominio/inventario';
import { api } from '../../lib/api';
import { ErrorApi, erroresPorCampo, erroresPorLinea, mensajeDeCampo } from '../../lib/errores';
import type { ExtraDeEscritura } from '../../lib/envios';
import { fechaHoraDeLima, paraBuscar } from '../../lib/formato';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';

/**
 * Inventario del Supervisor y del Administrador (historia 007, criterio 52): consultas y escrituras, y lo que se dice
 * en palabras de cada cosa. Toda cantidad la decide la API (`GET /inventario/stock` ya trae el saldo vigente, con el
 * cierre pendiente aplicado); aquí no se calcula ningún saldo, solo la diferencia de un conteo con
 * `diferenciaDeConteo` de `packages/dominio`.
 */

/** Todo lo de inventario cuelga de `['inventario']`, que invalida el aviso `inventario.stock`. */
export const CLAVES_INVENTARIO = {
  stock: (sucursalId: string, control: string, buscar: string) =>
    [...CLAVES_TIEMPO_REAL.inventario, 'stock', sucursalId, control, buscar] as const,
  /** Todas las listas de stock de una sucursal (para renovarlas tras un conteo o una merma). */
  stocks: (sucursalId: string) => [...CLAVES_TIEMPO_REAL.inventario, 'stock', sucursalId] as const,
  kardex: (sucursalId: string, productoId: string) =>
    [...CLAVES_TIEMPO_REAL.inventario, 'kardex', sucursalId, productoId] as const,
  reglas: (sucursalId: string) =>
    [...CLAVES_TIEMPO_REAL.inventario, 'reglas-de-sucursal', sucursalId] as const,
};

export type ControlDeStock = 'todos' | 'UNIDADES' | 'PORCIONES';

/** `GET /inventario/stock` (criterio 46): los productos con control de la sucursal activa y su saldo vigente. */
export const consultarStock = (
  { control, buscar }: { control: ControlDeStock; buscar: string },
  senal?: AbortSignal,
) => {
  const parametros = new URLSearchParams();
  if (control !== 'todos') parametros.set('control', control);
  if (buscar.trim() !== '') parametros.set('buscar', buscar.trim());
  const consulta = parametros.toString();
  return api.get(`/inventario/stock${consulta ? `?${consulta}` : ''}`, {
    esquema: stockSucursalRespuestaSchema,
    ...(senal ? { senal } : {}),
  });
};

/** Cuántos movimientos baja cada página del kardex (el límite por defecto de la API). */
export const MOVIMIENTOS_POR_PAGINA = 50;

/** `GET /inventario/productos/:id/kardex` (criterio 47): del más nuevo al más viejo; `antesDe` pide la página que sigue. */
export const consultarKardex = (
  productoId: string,
  { antesDe }: { antesDe?: number | null } = {},
  senal?: AbortSignal,
): Promise<KardexRespuesta> => {
  const parametros = new URLSearchParams({ limite: String(MOVIMIENTOS_POR_PAGINA) });
  if (antesDe) parametros.set('antesDe', String(antesDe));
  return api.get(`/inventario/productos/${productoId}/kardex?${parametros.toString()}`, {
    esquema: kardexRespuestaSchema,
    ...(senal ? { senal } : {}),
  });
};

/** `POST /inventario/ajustes` (criterio 39): el `id` lo genera la PWA y se conserva en los reintentos. */
export const registrarAjuste = (
  entrada: AjusteEntrada,
  extra?: ExtraDeEscritura,
): Promise<OperacionStockRespuesta> =>
  api.post('/inventario/ajustes', entrada, { esquema: operacionStockRespuestaSchema, ...extra });

/** `POST /inventario/mermas` (criterio 40). */
export const registrarMerma = (
  entrada: MermaEntrada,
  extra?: ExtraDeEscritura,
): Promise<OperacionStockRespuesta> =>
  api.post('/inventario/mermas', entrada, { esquema: operacionStockRespuestaSchema, ...extra });

/** `GET /sucursales/:id/inventario` (criterio 1). */
export const consultarReglasDeSucursal = (sucursalId: string, senal?: AbortSignal) =>
  api.get(`/sucursales/${sucursalId}/inventario`, {
    esquema: reglasInventarioRespuestaSchema,
    ...(senal ? { senal } : {}),
  });

/** `PATCH /sucursales/:id/inventario` (criterio 1): repetirlo con el mismo valor no cambia nada. */
export const guardarReglasDeSucursal = (
  sucursalId: string,
  entrada: ReglasInventarioEntrada,
  extra?: ExtraDeEscritura,
) =>
  api.patch(`/sucursales/${sucursalId}/inventario`, entrada, {
    esquema: reglasInventarioRespuestaSchema,
    ...extra,
  });

// --- Atajos de motivo (criterio 52) -----------------------------------------------------------------------

/** Motivos de un conteo, de un toque. "Conteo" es el de siempre. */
export const MOTIVOS_DE_CONTEO = ['Conteo', 'Error de carga', 'Corrección'] as const;
/** Motivos de una merma, de un toque. */
export const MOTIVOS_DE_MERMA = ['Vencido', 'Se cayó', 'Mal preparado'] as const;

/** Largo máximo del motivo (`motivoSchema`, criterio 39). */
export const LARGO_DEL_MOTIVO = 300;

// --- Lo que se lee en la lista ---------------------------------------------------------------------------------

/** Los productos de la lista que contienen el texto en su nombre o su familia, sin tildes ni mayúsculas. */
export function filtrarPorTexto(
  productos: readonly StockProducto[],
  texto: string,
): StockProducto[] {
  const buscado = paraBuscar(texto);
  if (buscado === '') return [...productos];
  return productos.filter(
    (p) => paraBuscar(p.nombre).includes(buscado) || paraBuscar(p.familia.nombre).includes(buscado),
  );
}

/** Un saldo negativo es lo que se vendió de más por unidades: se dice con palabras, no solo con el signo. */
export function textoDeSaldo(producto: Pick<StockProducto, 'saldo' | 'tipoControlStock'>): string {
  const { saldo, tipoControlStock } = producto;
  if (saldo < 0) return `Vendido de más: ${Math.abs(saldo)}`;
  if (saldo === 0) return 'Sin stock';
  return tipoControlStock === 'PORCIONES' ? `${saldo} porciones` : `${saldo} unidades`;
}

/** "+7", "−3" (con el signo menos tipográfico) o "0". */
export function cantidadConSigno(cantidad: number): string {
  if (cantidad > 0) return `+${cantidad}`;
  if (cantidad < 0) return `−${Math.abs(cantidad)}`;
  return '0';
}

/** Cómo se controla el stock de un producto, dicho en la lista de stock, en el kardex y en los reportes. */
export const ETIQUETA_DE_CONTROL = {
  UNIDADES: 'Unidades',
  PORCIONES: 'Porciones del día',
  SIN_CONTROL: 'Sin control',
} as const;

export const ETIQUETA_DE_TIPO: Record<TipoMovimiento, string> = {
  VENTA: 'Venta',
  DEVOLUCION: 'Devolución',
  CARGA: 'Carga',
  AJUSTE: 'Ajuste',
  MERMA: 'Merma',
  INGRESO: 'Ingreso',
  ANULACION_INGRESO: 'Ingreso anulado',
};

/** Quién hizo un movimiento: una persona, o el sistema (el cierre del día). */
export function textoDeAutor(autor: MovimientoKardex['autor']): string {
  return autor.tipo === 'PERSONA' ? autor.nombre : 'Sistema';
}

/** La segunda línea de un movimiento: el motivo, o de dónde viene si no lo tiene. */
export function detalleDeMovimiento(movimiento: MovimientoKardex): string | null {
  if (movimiento.motivo) return movimiento.motivo;
  if (movimiento.origen.tipo === 'CIERRE_DIA') return 'Cierre del día';
  return null;
}

/** Fecha y hora de un movimiento: "hoy 15:40", "ayer 18:02" o "25/10/2026 18:02", en hora de Lima. */
export const fechaDeMovimiento = (instante: string): string => fechaHoraDeLima(instante);

// --- Límites de líneas y errores de validación (criterio 52) ----------------------------------------------------

/** Los mismos máximos de líneas por operación que exige la API: 50 al cargar porciones, 200 al contar y al mermar. */
export const MAXIMO_DE_LINEAS = {
  carga: MAXIMO_LINEAS_CARGA,
  ajuste: MAXIMO_LINEAS_AJUSTE,
} as const;

/**
 * Lo que se dice cuando hay más productos que el máximo de la operación, o `null` si cabe. Dice cuántos lleva, cuál es el
 * máximo y cuántos quitar.
 */
export function textoDeExcesoDeLineas(llevas: number, maximo: number): string | null {
  if (llevas <= maximo) return null;
  const sobran = llevas - maximo;
  return `Llevas ${llevas} productos y el máximo es ${maximo}. Quita ${sobran} para continuar.`;
}

/** "Revisa el producto marcado." o "Revisa los 3 productos marcados.". */
export const textoDeMarcados = (cantidad: number): string =>
  `Revisa ${cantidad === 1 ? 'el producto marcado' : `los ${cantidad} productos marcados`}.`;

/**
 * El aviso de un `DATOS_INVALIDOS` de ajustes, mermas y cargas, o `null` si el error es de otra clase. La API señala la
 * línea (`lineas.<i>.cantidadContada`): la pantalla la marca con `erroresPorLinea`; aquí solo se dice cuántas son. Un
 * error del motivo se dice con el motivo.
 */
export function falloDeDatosDeOperacion(error: unknown): string | null {
  if (!(error instanceof ErrorApi) || error.codigo !== 'DATOS_INVALIDOS') return null;
  const marcadas = Object.keys(erroresPorLinea(error)).length;
  if (marcadas > 0) return `${textoDeMarcados(marcadas)} Después, vuelve a intentarlo.`;
  const motivo = erroresPorCampo(error).motivo;
  if (motivo !== undefined) return `El motivo no es válido: ${mensajeDeCampo(motivo)}`;
  return null;
}

/** Pasa los errores por posición de línea a errores por producto, con las líneas tal como se enviaron. */
export function erroresPorProducto(
  error: unknown,
  enviadas: readonly { productoId: string }[],
): Record<string, string> {
  const mapa: Record<string, string> = {};
  for (const [indice, mensaje] of Object.entries(erroresPorLinea(error))) {
    const linea = enviadas[Number(indice)];
    if (linea) mapa[linea.productoId] = mensaje;
  }
  return mapa;
}
