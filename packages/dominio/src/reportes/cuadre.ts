/**
 * Cuadre de montos de los reportes de ventas (historia 009, criterios 14, 15 y 17): sumas con `decimal.js`, nunca con
 * números de coma flotante, para combinar los resultados de varias sucursales o de dos módulos. Todo monto es texto con
 * 2 decimales.
 */

import Decimal from 'decimal.js';
import {
  MEDIOS_PAGO,
  TIPOS_COMPROBANTE,
  type MedioPago,
  type TipoComprobante,
} from '../caja/catalogos';
import { CANALES_ORDEN, TIPOS_ORDEN, type CanalOrden, type TipoOrden } from '../salon/catalogos';

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/** Texto con 2 decimales, sin "-0.00". */
function aTexto(valor: Decimal): string {
  return valor.isZero() ? '0.00' : valor.toFixed(2);
}

function sumar(a: string, b: string): string {
  return aTexto(new D(a).plus(b));
}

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
  const acumulado = new Map<string, Decimal>();
  for (const fila of filas) {
    acumulado.set(fila.clave, (acumulado.get(fila.clave) ?? new D(0)).plus(fila.monto));
  }
  const resultado = new Map<string, string>();
  for (const [clave, monto] of acumulado) resultado.set(clave, aTexto(monto));
  return resultado;
}

/**
 * Suma campo a campo dos resúmenes de ventas (el consolidado de sucursales y los desgloses): montos con `decimal.js` a 2
 * decimales, cantidades enteras; `porTipo` en el orden de `TIPOS_COMPROBANTE` (solo los que tienen alguno), `porMedio`
 * con los cinco medios en el orden de `MEDIOS_PAGO`, `porDia` ordenado por día, `porTipoOrden` y `porCanal` con todos los
 * valores del catálogo; `ventasNetas` = `ventas.total` − `notasCredito.total`. No modifica ninguno de los dos.
 */
export function combinarVentas(a: ResumenDeVentas, b: ResumenDeVentas): ResumenDeVentas {
  const total = sumar(a.ventas.total, b.ventas.total);
  const totalNotas = sumar(a.notasCredito.total, b.notasCredito.total);

  const porTipo: VentasPorTipo[] = [];
  for (const tipo of TIPOS_COMPROBANTE) {
    const filas = [...a.ventas.porTipo, ...b.ventas.porTipo].filter((f) => f.tipo === tipo);
    const cantidad = filas.reduce((s, f) => s + f.cantidad, 0);
    if (cantidad === 0) continue;
    porTipo.push({
      tipo,
      cantidad,
      total: aTexto(filas.reduce((s, f) => s.plus(f.total), new D(0))),
    });
  }

  const porMedio: VentasPorMedio[] = MEDIOS_PAGO.map((medio) => {
    const filas = [...a.ventas.porMedio, ...b.ventas.porMedio].filter((f) => f.medio === medio);
    return {
      medio,
      cantidad: filas.reduce((s, f) => s + f.cantidad, 0),
      monto: aTexto(filas.reduce((s, f) => s.plus(f.monto), new D(0))),
    };
  });

  const dias = new Map<string, { cantidad: number; total: Decimal }>();
  for (const fila of [...a.porDia, ...b.porDia]) {
    const previo = dias.get(fila.dia) ?? { cantidad: 0, total: new D(0) };
    dias.set(fila.dia, {
      cantidad: previo.cantidad + fila.cantidad,
      total: previo.total.plus(fila.total),
    });
  }
  const porDia: TotalPorDia[] = [...dias.keys()].sort().map((dia) => ({
    dia,
    cantidad: dias.get(dia)!.cantidad,
    total: aTexto(dias.get(dia)!.total),
  }));

  const porTipoOrden: TotalPorTipoOrden[] = TIPOS_ORDEN.map((tipo) => {
    const filas = [...a.porTipoOrden, ...b.porTipoOrden].filter((f) => f.tipo === tipo);
    return {
      tipo,
      cantidad: filas.reduce((s, f) => s + f.cantidad, 0),
      total: aTexto(filas.reduce((s, f) => s.plus(f.total), new D(0))),
    };
  });

  const porCanal: TotalPorCanal[] = CANALES_ORDEN.map((canal) => {
    const filas = [...a.porCanal, ...b.porCanal].filter((f) => f.canal === canal);
    return {
      canal,
      cantidad: filas.reduce((s, f) => s + f.cantidad, 0),
      total: aTexto(filas.reduce((s, f) => s.plus(f.total), new D(0))),
    };
  });

  return {
    ventas: {
      total,
      cantidad: a.ventas.cantidad + b.ventas.cantidad,
      porTipo,
      porMedio,
      descuentos: sumar(a.ventas.descuentos, b.ventas.descuentos),
      cortesias: sumar(a.ventas.cortesias, b.ventas.cortesias),
      igv: sumar(a.ventas.igv, b.ventas.igv),
      icbper: sumar(a.ventas.icbper, b.ventas.icbper),
      redondeos: sumar(a.ventas.redondeos, b.ventas.redondeos),
      vueltos: sumar(a.ventas.vueltos, b.ventas.vueltos),
    },
    simulados: {
      cantidad: a.simulados.cantidad + b.simulados.cantidad,
      total: sumar(a.simulados.total, b.simulados.total),
    },
    notasCredito: {
      cantidad: a.notasCredito.cantidad + b.notasCredito.cantidad,
      total: totalNotas,
      devuelto: sumar(a.notasCredito.devuelto, b.notasCredito.devuelto),
    },
    ventasNetas: aTexto(new D(total).minus(totalNotas)),
    porDia,
    porTipoOrden,
    porCanal,
  };
}
