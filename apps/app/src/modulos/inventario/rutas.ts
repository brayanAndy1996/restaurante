/**
 * Dónde vive la mercadería (007, criterio 91): "Mercadería" en Caja para el Cajero y en Inventario para el Supervisor y el
 * Administrador. Son las mismas pantallas con rutas distintas, así que cada una recibe su `lugar` y saca de aquí a dónde
 * volver y a dónde ir.
 */
export type LugarDeMercaderia = 'caja' | 'inventario';

export interface RutasDeMercaderia {
  /** La lista de ingresos. */
  lista: string;
  /** El formulario de un ingreso nuevo. */
  nueva: string;
  /** El detalle de un ingreso. */
  ingreso: (id: string) => string;
  proveedores: string;
  /** Volver desde la lista de ingresos. */
  atrasDeLista: { a: string; etiqueta: string } | undefined;
  /** Volver desde un ingreso o desde el formulario. */
  atrasDeIngreso: { a: string; etiqueta: string };
  /** Volver desde los proveedores. */
  atrasDeProveedores: { a: string; etiqueta: string };
}

export function rutasDeMercaderia(lugar: LugarDeMercaderia): RutasDeMercaderia {
  const base = lugar === 'caja' ? '/caja/mercaderia' : '/inventario/mercaderia';
  return {
    lista: base,
    nueva: `${base}/nueva`,
    ingreso: (id) => `${base}/${id}`,
    proveedores: lugar === 'caja' ? '/caja/mercaderia/proveedores' : '/inventario/proveedores',
    atrasDeLista: lugar === 'caja' ? { a: '/caja', etiqueta: 'Caja' } : undefined,
    atrasDeIngreso: { a: base, etiqueta: 'Mercadería' },
    atrasDeProveedores:
      lugar === 'caja'
        ? { a: base, etiqueta: 'Mercadería' }
        : { a: '/inventario', etiqueta: 'Inventario' },
  };
}

/** La ruta del ingreso de un movimiento del kardex: el kardex es del Supervisor y del Administrador. */
export const rutaDeIngresoEnInventario = (id: string): string => `/inventario/mercaderia/${id}`;
