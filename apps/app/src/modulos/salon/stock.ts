import {
  reglasComanderoRespuestaSchema,
  stockSalonRespuestaSchema,
  type CartaSucursalRespuesta,
  type ProductoDeVenta,
} from '@restaurante/contratos';
import {
  partesDeStock,
  type LineaParaPartes,
  type ParteDeStock,
  type TipoControlStock,
} from '@restaurante/dominio';
import { api } from '../../lib/api';
import type { FaltanteDeStock } from '../../lib/errores';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';
import type { LineaBorrador } from './borrador';

/**
 * El stock en el comandero (historia 007, criterios 49 a 51), sin React: qué consume cada línea del borrador, cuánto
 * queda de cada producto y qué se puede agregar. Lo que una línea consume lo calcula `partesDeStock` de
 * `packages/dominio`, la misma regla que usa la API al enviar; aquí solo se arma la línea con lo que dice la carta de
 * la sucursal y se resta del saldo que informa `GET /salon/stock`. La API decide siempre: esto solo evita que el mozo
 * arme un pedido que va a rechazar.
 */

/** Todos los productos de la carta de la sucursal por id, también los que solo son componente u opción. */
export type ProductosPorId = ReadonlyMap<string, ProductoDeVenta>;

export function productosPorId(familias: CartaSucursalRespuesta['familias']): ProductosPorId {
  return new Map(familias.flatMap((f) => f.productos).map((p) => [p.id, p] as const));
}

/** Los productos que tienen stock, para pedir sus saldos. */
export function idsConControl(productos: ProductosPorId): string[] {
  return [...productos.values()]
    .filter((p) => p.tipoControlStock !== 'SIN_CONTROL')
    .map((p) => p.id);
}

// --- Qué consume una línea -------------------------------------------------------------------------

const tipoDe = (productos: ProductosPorId, id: string): TipoControlStock =>
  productos.get(id)?.tipoControlStock ?? 'SIN_CONTROL';

/**
 * La línea como la entiende `partesDeStock`: el producto, sus componentes y los productos ligados de las opciones
 * elegidas, cada uno con su tipo de control según la carta. Un producto que la carta de la sucursal no trae se toma
 * sin control (la API dirá si falta algo).
 */
export function lineaParaPartes(
  producto: ProductoDeVenta,
  modificadorIds: readonly string[],
  cantidad: number,
  productos: ProductosPorId,
): LineaParaPartes {
  const elegidas = new Set(modificadorIds);
  const modificadores = producto.grupos
    .flatMap((g) => g.modificadores)
    .filter((m) => elegidas.has(m.id))
    .map((m) => {
      const ligado = m.productoId === null ? undefined : productos.get(m.productoId);
      return {
        nombre: m.nombre,
        productoLigado: ligado
          ? {
              id: ligado.id,
              nombre: ligado.nombre,
              estacionId: ligado.estacionId,
              tipoControlStock: ligado.tipoControlStock,
            }
          : null,
      };
    });
  return {
    productoId: producto.id,
    nombre: producto.nombre,
    tipo: producto.tipo,
    cantidad,
    estacionId: producto.estacionId,
    tipoControlStock: producto.tipoControlStock,
    modificadores,
    componentes: producto.componentes.map((c) => ({
      productoId: c.productoId,
      nombre: c.nombre,
      cantidad: c.cantidad,
      estacionId: c.estacionId,
      tipoControlStock: tipoDe(productos, c.productoId),
    })),
  };
}

/** Lo que consume una unidad del producto con esas opciones: una parte por producto con control. */
export function partesDeUnaUnidad(
  producto: ProductoDeVenta,
  modificadorIds: readonly string[],
  productos: ProductosPorId,
): ParteDeStock[] {
  return partesDeStock(lineaParaPartes(producto, modificadorIds, 1, productos));
}

/** Lo que consume una línea del borrador; vacío si su producto ya no está en la carta. */
export function partesDeLineaDelBorrador(
  linea: LineaBorrador,
  productos: ProductosPorId,
): ParteDeStock[] {
  const producto = productos.get(linea.productoId);
  if (!producto || !Number.isInteger(linea.cantidad) || linea.cantidad < 1) return [];
  return partesDeStock(
    lineaParaPartes(
      producto,
      linea.modificadores.map((m) => m.id),
      linea.cantidad,
      productos,
    ),
  );
}

/** Lo que consume el borrador por producto (cada línea, con sus componentes y ligados). */
export function consumoDelBorrador(
  lineas: readonly LineaBorrador[],
  productos: ProductosPorId,
  { salvo }: { salvo?: string } = {},
): Map<string, number> {
  const consumo = new Map<string, number>();
  for (const linea of lineas) {
    if (linea.clave === salvo) continue;
    for (const parte of partesDeLineaDelBorrador(linea, productos)) {
      consumo.set(parte.productoId, (consumo.get(parte.productoId) ?? 0) + parte.cantidad);
    }
  }
  return consumo;
}

// --- Cuánto queda ------------------------------------------------------------------------------------

/** Lo que el comandero sabe del stock de la sucursal. */
export interface StockDelComandero {
  /** Los productos de la carta, para saber el tipo de control de componentes y ligados. */
  productos: ProductosPorId;
  /** El saldo vigente de cada producto con control, según la API (puede ser 0 o negativo). */
  saldos: ReadonlyMap<string, number>;
  /** La sucursal no deja vender por encima del saldo los productos por unidades. */
  bloquearUnidades: boolean;
}

/** Un producto por porciones siempre bloquea; uno por unidades, solo si la sucursal lo pide. */
export const bloquea = (
  tipo: ParteDeStock['tipoControlStock'],
  stock: Pick<StockDelComandero, 'bloquearUnidades'>,
): boolean => tipo === 'PORCIONES' || stock.bloquearUnidades;

/** Cuánto queda de un producto una vez descontado lo que ya consume el borrador; `null` si no se conoce su saldo. */
export function quedaDe(
  productoId: string,
  stock: StockDelComandero,
  consumido: ReadonlyMap<string, number>,
): number | null {
  const saldo = stock.saldos.get(productoId);
  return saldo === undefined ? null : saldo - (consumido.get(productoId) ?? 0);
}

/** El resultado de mirar el stock para un producto con sus opciones. */
export interface DisponibleDeProducto {
  /** Cuántas unidades alcanzan, mirando todo lo que consume; `null` si nada tiene control. Puede ser 0 o negativo. */
  quedan: number | null;
  /** El producto que limita ese número (el de menos alcance). */
  limitante: ParteDeStock | null;
  /** Cuántas unidades se pueden agregar sin que la API rechace; `null` si nada lo limita. Nunca negativo. */
  tope: number | null;
  /** El producto que fija el `tope` (el que bloquea y menos alcanza). */
  bloqueante: ParteDeStock | null;
}

/**
 * Cuántas unidades del producto, con esas opciones, alcanzan con el stock que queda. `tope` solo cuenta lo que
 * bloquea (porciones, y unidades si la sucursal bloquea); `quedan` cuenta todo, para decir "Quedan N" y "Sin stock".
 */
export function disponibleDeProducto(
  producto: ProductoDeVenta,
  modificadorIds: readonly string[],
  stock: StockDelComandero,
  consumido: ReadonlyMap<string, number>,
): DisponibleDeProducto {
  let quedan: number | null = null;
  let limitante: ParteDeStock | null = null;
  let tope: number | null = null;
  let bloqueante: ParteDeStock | null = null;
  for (const parte of partesDeUnaUnidad(producto, modificadorIds, stock.productos)) {
    const resto = quedaDe(parte.productoId, stock, consumido);
    if (resto === null) continue;
    const unidades = Math.floor(resto / parte.cantidad);
    if (quedan === null || unidades < quedan) {
      quedan = unidades;
      limitante = parte;
    }
    if (bloquea(parte.tipoControlStock, stock)) {
      const alcanza = Math.max(0, unidades);
      if (tope === null || alcanza < tope) {
        tope = alcanza;
        bloqueante = parte;
      }
    }
  }
  return { quedan, limitante, tope, bloqueante };
}

/**
 * Los productos de las partes de una línea que se pasan del stock (para avisar "Quedan 2. Se enviará igual."):
 * los que no bloquean y no alcanzan para la cantidad pedida.
 */
export function partesQueSePasan(
  producto: ProductoDeVenta,
  modificadorIds: readonly string[],
  cantidad: number,
  stock: StockDelComandero,
  consumido: ReadonlyMap<string, number>,
): { parte: ParteDeStock; quedan: number }[] {
  const lineaDeCantidad = partesDeStock(
    lineaParaPartes(producto, modificadorIds, cantidad, stock.productos),
  );
  const pasadas: { parte: ParteDeStock; quedan: number }[] = [];
  for (const parte of lineaDeCantidad) {
    if (bloquea(parte.tipoControlStock, stock)) continue;
    const resto = quedaDe(parte.productoId, stock, consumido);
    if (resto !== null && resto < parte.cantidad) pasadas.push({ parte, quedan: resto });
  }
  return pasadas;
}

/**
 * Lo que dice la baldosa de un producto en la carta del comandero: "Quedan N" o "Sin stock", y si ya no se puede agregar
 * ni uno (lo que bloquea llegó a 0). `null` si el producto no consume nada con control.
 */
export function etiquetaDeStock(
  producto: ProductoDeVenta,
  stock: StockDelComandero,
  consumido: ReadonlyMap<string, number>,
): { texto: string; sinStock: boolean; apaga: boolean } | null {
  const d = disponibleDeProducto(producto, [], stock, consumido);
  if (d.quedan === null) return null;
  return {
    texto: textoDeQuedan(d.quedan),
    sinStock: d.quedan <= 0,
    apaga: d.tope !== null && d.tope <= 0,
  };
}

/** "Quedan 5" o "Sin stock" (con 0 o menos). */
export function textoDeQuedan(quedan: number): string {
  return quedan > 0 ? `Quedan ${quedan}` : 'Sin stock';
}

// --- Cuando la API rechaza el envío -------------------------------------------------------------------

/**
 * Las líneas del borrador que llevan un producto de `faltantes`, con lo que dijo la API ("Quedan 2"), por posición.
 * Si una línea lleva varios, se dice el de menor saldo. La línea marcada conserva todo: solo se le pone el motivo.
 */
export function rechazosDeStock(
  lineas: readonly LineaBorrador[],
  faltantes: readonly FaltanteDeStock[],
  productos: ProductosPorId | null,
): Map<number, string> {
  const marcas = new Map<number, string>();
  const porId = new Map(faltantes.map((f) => [f.productoId, f] as const));
  lineas.forEach((linea, posicion) => {
    // Sin la carta a mano, al menos se marca la línea del producto que faltó.
    const ids = productos
      ? partesDeLineaDelBorrador(linea, productos).map((p) => p.productoId)
      : [linea.productoId];
    const afectados = ids.map((id) => porId.get(id)).filter((f): f is FaltanteDeStock => !!f);
    if (afectados.length === 0) return;
    const peor = afectados.reduce((a, b) => (b.disponible < a.disponible ? b : a));
    const propio = peor.productoId === linea.productoId;
    marcas.set(
      posicion,
      propio ? `Quedan ${peor.disponible}` : `Quedan ${peor.disponible} de ${peor.nombre}`,
    );
  });
  return marcas;
}

/** "No alcanza: Hamburguesa clásica (quedan 2), Chicha morada (quedan 0)": lo que dijo la API, en una frase. */
export function fraseDeFaltantes(faltantes: readonly FaltanteDeStock[]): string {
  return faltantes.map((f) => `${f.nombre} (quedan ${f.disponible})`).join(', ');
}

// --- Consultas -----------------------------------------------------------------------------------------------

/** Lotes de ids por consulta: la API admite 200; con 100 la dirección queda corta. */
const IDS_POR_CONSULTA = 100;

export const CLAVES_STOCK_COMANDERO = {
  reglas: (sucursalId: string) => [...CLAVES_TIEMPO_REAL.inventario, 'reglas', sucursalId] as const,
  saldos: (sucursalId: string) =>
    [...CLAVES_TIEMPO_REAL.inventario, 'comandero', sucursalId] as const,
};

/** `GET /inventario/reglas` (criterio 2): si la sucursal controla el stock y si bloquea las unidades. */
export const consultarReglasDelComandero = (senal?: AbortSignal) =>
  api.get('/inventario/reglas', {
    esquema: reglasComanderoRespuestaSchema,
    ...(senal ? { senal } : {}),
  });

/**
 * `GET /salon/stock?productoIds=…` (criterio 49) de todos los productos con control de la carta, en lotes. Es una
 * consulta automática: no renueva la inactividad de la sesión ni insiste si no llega.
 */
export async function consultarSaldos(
  ids: readonly string[],
  senal?: AbortSignal,
): Promise<Map<string, number>> {
  const saldos = new Map<string, number>();
  for (let i = 0; i < ids.length; i += IDS_POR_CONSULTA) {
    const lote = ids.slice(i, i + IDS_POR_CONSULTA);
    const respuesta = await api.get(`/salon/stock?productoIds=${lote.join(',')}`, {
      esquema: stockSalonRespuestaSchema,
      segundoPlano: true,
      reintentos: 1,
      ...(senal ? { senal } : {}),
    });
    for (const p of respuesta.productos) saldos.set(p.productoId, p.disponible);
  }
  return saldos;
}
