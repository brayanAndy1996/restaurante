import type { CondicionesPedido } from '@restaurante/contratos';
import {
  costoDeEnvio,
  faltaParaMinimo,
  totalesDePedido,
  vueltoEstimado,
} from '@restaurante/dominio/delivery/montos';
import type { DatosFormulario, ErroresFormulario, Modalidad } from '@/lib/formulario-pedido';
import type { LineaPedido } from '@/lib/pedido';
import { precioDeLinea, problemaDeLinea, type ProductoParaPrecio } from '@/lib/reglas';
import { validarFormulario } from '@/lib/validar-formulario';

/**
 * Todo lo que el formulario de datos calcula con `decimal.js` (criterio 97): el precio de cada línea, el subtotal,
 * el envío, el total, el pedido mínimo y el vuelto, siempre con las funciones de `packages/dominio` (la interfaz no
 * reescribe ningún monto). Vive en su propio archivo porque `FormularioPedido` lo baja con `import()` apenas monta:
 * los campos se pueden llenar sin esperar a `decimal.js` (unos 13 kB) y la primera carga de `/pedido` pesa menos
 * (criterio 102). `scripts/presupuesto.mjs` lo cuenta con lo que se baja después.
 */
export { Monto } from '../comun/Monto';

export type EnvioPendiente = 'A_COORDINAR' | 'DISTRITO' | null;

export interface Totales {
  subtotal: string;
  costoEnvio: string | null;
  total: string;
  envioPorCoordinar: boolean;
  /** Por qué el envío todavía no tiene monto: lo fija el local, o el cliente aún no elige su distrito. */
  pendiente: EnvioPendiente;
}

export interface Resumen {
  /** Por qué una línea no se puede enviar ("Se agotó"…): clave de la línea → texto. */
  problemas: ReadonlyMap<string, string>;
  /** El total de cada línea que se puede enviar: clave de la línea → monto. */
  precios: ReadonlyMap<string, string>;
  /** `null` si el total pasa del máximo permitido (`MONTO_FUERA_DE_RANGO`). */
  totales: Totales | null;
  /** Lo que falta para el pedido mínimo con la modalidad elegida; `"0.00"` si no aplica o ya se cumple. */
  faltaMinimo: string;
}

interface Entrada {
  lineas: readonly LineaPedido[];
  productos: ReadonlyMap<string, ProductoParaPrecio>;
  /** Líneas que la API ya rechazó (clave → motivo), hasta que el cliente las corrija en la carta. */
  rechazadas: ReadonlyMap<string, string>;
  modalidad: Modalidad | null;
  distrito: string;
  condiciones: Pick<CondicionesPedido, 'costoEnvio' | 'pedidoMinimo'>;
}

function envioDe(entrada: Pick<Entrada, 'modalidad' | 'distrito' | 'condiciones'>): {
  monto: string | null;
  pendiente: EnvioPendiente;
} {
  if (entrada.modalidad !== 'ENVIO') return { monto: '0.00', pendiente: null };
  try {
    const costo = costoDeEnvio(entrada.condiciones.costoEnvio, 'ENVIO', entrada.distrito || null);
    if ('error' in costo) return { monto: null, pendiente: 'DISTRITO' };
    return costo.aCoordinar
      ? { monto: null, pendiente: 'A_COORDINAR' }
      : { monto: costo.monto, pendiente: null };
  } catch {
    // Una configuración que no se puede leer (un `FIJO` sin monto): se coordina con el local.
    return { monto: null, pendiente: 'A_COORDINAR' };
  }
}

export function resumir(entrada: Entrada): Resumen {
  const problemas = new Map<string, string>();
  const precios = new Map<string, string>();
  for (const linea of entrada.lineas) {
    const producto = entrada.productos.get(linea.productoId);
    const problema = problemaDeLinea(linea, producto, null, entrada.rechazadas.get(linea.clave));
    if (problema) {
      problemas.set(linea.clave, problema);
      continue;
    }
    const precio = producto ? precioDeLinea(producto, linea.modificadorIds, linea.cantidad) : null;
    if (precio) precios.set(linea.clave, precio.total);
  }
  const envio = envioDe(entrada);
  const resumen = totalesDePedido([...precios.values()], envio.monto);
  const totales: Totales | null =
    'error' in resumen ? null : { ...resumen, pendiente: envio.pendiente };
  const faltaMinimo =
    totales && entrada.modalidad
      ? faltaParaMinimo({
          tipo: entrada.modalidad,
          subtotal: totales.subtotal,
          minimo: entrada.condiciones.pedidoMinimo,
        })
      : '0.00';
  return { problemas, precios, totales, faltaMinimo };
}

/** El precio de una línea (para las filas que se muestran), o `null` si ya no es una selección válida. */
export function precioDe(
  producto: ProductoParaPrecio,
  linea: Pick<LineaPedido, 'modificadorIds' | 'cantidad'>,
): string | null {
  return precioDeLinea(producto, linea.modificadorIds, linea.cantidad)?.total ?? null;
}

/** ¿Lo que el cliente dice que pagará alcanza para el total? (criterio 98: `PAGA_CON_INSUFICIENTE`). */
export function pagaConAlcanza(totales: Totales, pagaCon: string): boolean {
  const resultado = vueltoEstimado({
    total: totales.total,
    pagaCon,
    envioPorCoordinar: totales.envioPorCoordinar,
  });
  return !(typeof resultado === 'object' && resultado !== null);
}

/** El vuelto estimado, o `null` si no hay "paga con", no alcanza o el envío todavía está por coordinar. */
export function vueltoDe(totales: Totales, pagaCon: string): string | null {
  const resultado = vueltoEstimado({
    total: totales.total,
    pagaCon,
    envioPorCoordinar: totales.envioPorCoordinar,
  });
  return typeof resultado === 'string' ? resultado : null;
}

/**
 * Los errores de cada campo (`lib/validar-formulario.ts`, con las reglas de `packages/dominio`); lo que el cliente
 * dice que pagará se compara con el total si ya se pudo calcular.
 */
export function validar(
  datos: DatosFormulario,
  condiciones: Pick<CondicionesPedido, 'costoEnvio' | 'formasPago'>,
  totales: Totales | null,
): ErroresFormulario {
  return validarFormulario(datos, {
    condiciones,
    pagaConAlcanza: totales ? (pagaCon) => pagaConAlcanza(totales, pagaCon) : null,
  });
}
