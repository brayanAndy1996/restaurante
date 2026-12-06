import type { MedioPago, TipoComprobante } from '../caja/catalogos';
import type { CanalOrden, TipoOrden } from '../salon/catalogos';

/**
 * Cuadre de montos de los reportes de ventas (historia 009, criterios 14, 15 y 17): sumas con `decimal.js`, nunca con
 * números de coma flotante, para combinar los resultados de varias sucursales o de dos módulos. Todo monto es texto con
 * 2 decimales.
 */

export interface VentasPorTipo {
  tipo: TipoComprobante;
  cantidad: number;
  total: string;
}

export interface VentasPorMedio {
  medio: MedioPago;
  cantidad: number;
  monto: string;
}

export interface VentasDelResumen {
  total: string;
  cantidad: number;
  porTipo: VentasPorTipo[];
  porMedio: VentasPorMedio[];
  descuentos: string;
  cortesias: string;
  igv: string;
  icbper: string;
  redondeos: string;
  vueltos: string;
}

export interface TotalPorDia {
  dia: string;
  cantidad: number;
  total: string;
}

export interface TotalPorTipoOrden {
  tipo: TipoOrden;
  cantidad: number;
  total: string;
}

export interface TotalPorCanal {
  canal: CanalOrden;
  cantidad: number;
  total: string;
}

/**
 * Lo que el resumen de ventas tiene de combinable entre sucursales: es el `reporteVentas` sin los datos de la consulta
 * (`generadoEn`, rango, sucursales) y sin `porSucursal`, que se arma por sucursal y no se suma.
 */
export interface ResumenDeVentas {
  ventas: VentasDelResumen;
  simulados: { cantidad: number; total: string };
  notasCredito: { cantidad: number; total: string; devuelto: string };
  ventasNetas: string;
  porDia: TotalPorDia[];
  porTipoOrden: TotalPorTipoOrden[];
  porCanal: TotalPorCanal[];
}

/** Una fila para sumar por clave: `clave` (por ejemplo el día o el medio de pago) y su `monto` en texto decimal. */
export interface MontoPorClave {
  clave: string;
  monto: string;
}

/**
 * Suma los montos de las filas que comparten clave, con `decimal.js`. Devuelve un mapa de clave a monto con 2 decimales,
 * en el orden en que aparece cada clave por primera vez. Sin filas devuelve un mapa vacío.
 */
export function sumarMontosPorClave(filas: readonly MontoPorClave[]): Map<string, string> {
  void filas;
  throw new Error('No implementado');
}

/**
 * Suma campo a campo dos resúmenes de ventas (el consolidado de sucursales y los desgloses): montos con `decimal.js` a 2
 * decimales, cantidades enteras; `porTipo` en el orden de `TIPOS_COMPROBANTE` (solo los que tienen alguno), `porMedio`
 * con los cinco medios en el orden de `MEDIOS_PAGO`, `porDia` ordenado por día, `porTipoOrden` y `porCanal` con todos los
 * valores del catálogo; `ventasNetas` = `ventas.total` − `notasCredito.total`. No modifica ninguno de los dos.
 */
export function combinarVentas(a: ResumenDeVentas, b: ResumenDeVentas): ResumenDeVentas {
  void a;
  void b;
  throw new Error('No implementado');
}
