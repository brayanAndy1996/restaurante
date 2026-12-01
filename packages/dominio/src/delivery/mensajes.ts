/**
 * Textos de WhatsApp del pedido (historia 008, criterios 13, 24 y 67 a 69; no crítico). Sin `decimal.js`: lo carga la
 * carta web. Las plantillas por defecto y el texto del consentimiento están en `catalogos.ts`. El sistema solo arma el
 * texto y el enlace: la persona lo envía.
 */
import type { FormaPagoPedido, TipoPedido } from './catalogos';
import { telefonoLegible } from './telefono';

/** Una línea del pedido tal como la ve el cliente (la misma forma que `pedidoPublico`). */
export interface LineaParaResumen {
  nombre: string;
  modificadores: readonly string[];
  cantidad: number;
  observacion: string | null;
  precioUnitario: string;
  total: string;
}

/** Los datos con los que se arma el resumen del pedido (criterio 13). */
export interface PedidoParaResumen {
  /** El nombre de la carta web. */
  restaurante: string;
  sucursal: string;
  numero: number;
  tipo: TipoPedido;
  lineas: readonly LineaParaResumen[];
  subtotal: string;
  /** `null` si el envío está por coordinar. */
  costoEnvio: string | null;
  total: string;
  envioPorCoordinar: boolean;
  pago: { forma: FormaPagoPedido; pagaCon: string | null; vueltoEstimado: string | null };
  cliente: { nombre: string; telefono: string };
  /** Solo en `ENVIO`. */
  entrega: { direccion: string; referencia: string; distrito: string | null } | null;
  ruc: string | null;
  nota: string | null;
}

/** Largo máximo del resumen de WhatsApp (criterio 13). */
const LARGO_MAXIMO_RESUMEN = 1500;

/** `https://wa.me/<dígitos sin '+'>?text=<texto codificado>` (criterio 13). */
export function enlaceWhatsapp(e164: string, texto: string): string {
  if (typeof e164 !== 'string' || !/^\+\d{8,15}$/.test(e164)) {
    throw new RangeError('El número de WhatsApp debe tener el formato +51987654321');
  }
  if (typeof texto !== 'string') throw new RangeError('El texto del mensaje debe ser un texto');
  return `https://wa.me/${e164.slice(1)}?text=${encodeURIComponent(texto)}`;
}

const NOMBRE_DE_PAGO: Record<FormaPagoPedido, string> = {
  EFECTIVO: 'efectivo',
  YAPE: 'Yape',
  PLIN: 'Plin',
  TARJETA: 'tarjeta',
};

function lineasDeProducto(linea: LineaParaResumen): string[] {
  const modificadores =
    linea.modificadores.length > 0 ? ` (${linea.modificadores.join(', ')})` : '';
  const lineas = [`${linea.cantidad} × ${linea.nombre}${modificadores} · S/ ${linea.total}`];
  if (linea.observacion !== null && linea.observacion !== '') {
    lineas.push(`  Obs: ${linea.observacion}`);
  }
  return lineas;
}

function textoDePago(pago: PedidoParaResumen['pago']): string {
  const forma = NOMBRE_DE_PAGO[pago.forma];
  if (forma === undefined) throw new RangeError('La forma de pago no es válida');
  if (pago.forma !== 'EFECTIVO' || pago.pagaCon === null) return `Pago: ${forma}`;
  const vuelto = pago.vueltoEstimado === null ? '' : ` (vuelto S/ ${pago.vueltoEstimado})`;
  return `Pago: ${forma}, pago con S/ ${pago.pagaCon}${vuelto}`;
}

function telefonoParaLeer(telefono: string): string {
  try {
    return telefonoLegible(telefono);
  } catch {
    return telefono;
  }
}

/**
 * El texto del pedido para mandarlo por WhatsApp; no pasa de 1500 caracteres (criterio 13). Si no cabe, las líneas de
 * productos que no entran se reemplazan por "… y N productos más".
 */
export function resumenParaWhatsapp(pedido: PedidoParaResumen): string {
  const envio = pedido.tipo === 'ENVIO';
  if (pedido.tipo !== 'ENVIO' && pedido.tipo !== 'RECOJO') {
    throw new RangeError('El tipo de pedido no es válido');
  }

  const cabecera = [
    `Hola, quiero hacer este pedido en ${pedido.restaurante} · ${pedido.sucursal}.`,
    `Pedido ${pedido.numero} · ${envio ? 'Delivery' : 'Para recoger'}`,
  ];

  const cola: string[] = [`Subtotal: S/ ${pedido.subtotal}`];
  if (envio) {
    cola.push(`Envío: ${pedido.costoEnvio === null ? 'a coordinar' : `S/ ${pedido.costoEnvio}`}`);
  }
  cola.push(
    pedido.envioPorCoordinar ? `Total: S/ ${pedido.total} + envío` : `Total: S/ ${pedido.total}`,
  );
  cola.push(textoDePago(pedido.pago));
  if (pedido.ruc !== null) cola.push(`Factura con RUC ${pedido.ruc}`);
  cola.push(`Nombre: ${pedido.cliente.nombre} · ${telefonoParaLeer(pedido.cliente.telefono)}`);
  if (envio && pedido.entrega !== null) {
    const distrito = pedido.entrega.distrito === null ? '' : `, ${pedido.entrega.distrito}`;
    cola.push(`Dirección: ${pedido.entrega.direccion}${distrito}`);
    cola.push(`Referencia: ${pedido.entrega.referencia}`);
  }
  if (pedido.nota !== null) cola.push(`Nota: ${pedido.nota}`);

  const bloques = pedido.lineas.map(lineasDeProducto);
  const armar = (productos: string[]): string => [...cabecera, ...productos, ...cola].join('\n');

  const completo = armar(bloques.flat());
  if (completo.length <= LARGO_MAXIMO_RESUMEN) return completo;

  // No caben todas: se dejan las primeras que entran y el resto se resume en una línea.
  const incluidas: string[] = [];
  let usadas = 0;
  for (const [indice, bloque] of bloques.entries()) {
    const faltan = bloques.length - (indice + 1);
    const aviso = faltan > 0 ? [avisoDeProductosOmitidos(faltan)] : [];
    if (armar([...incluidas, ...bloque, ...aviso]).length > LARGO_MAXIMO_RESUMEN) break;
    incluidas.push(...bloque);
    usadas += 1;
  }
  const omitidas = bloques.length - usadas;
  const resumen = armar([...incluidas, avisoDeProductosOmitidos(omitidas)]);
  return resumen.length <= LARGO_MAXIMO_RESUMEN
    ? resumen
    : `${resumen.slice(0, LARGO_MAXIMO_RESUMEN - 1)}…`;
}

function avisoDeProductosOmitidos(cuantos: number): string {
  return `… y ${cuantos} ${cuantos === 1 ? 'producto' : 'productos'} más`;
}

/** Los valores de los marcadores de una plantilla; `tiempo` y `motivo` ausentes tienen un texto de reemplazo. */
export interface DatosDePlantilla {
  nombre: string;
  numero: number | string;
  total: string;
  tiempo?: string | null;
  motivo?: string | null;
  restaurante: string;
  sucursal: string;
}

const SIN_TIEMPO = 'unos minutos';
const SIN_MOTIVO = 'sin detalle';

/**
 * Reemplaza cada marcador de la plantilla por su valor (criterio 13); `{tiempo}` sin valor dice "unos minutos" y
 * `{motivo}` sin valor "sin detalle". Un marcador desconocido se deja tal cual (la configuración ya los rechaza) y un
 * valor que contiene llaves no se vuelve a reemplazar.
 */
export function textoDePlantilla(plantilla: string, datos: DatosDePlantilla): string {
  if (typeof plantilla !== 'string') throw new RangeError('La plantilla debe ser un texto');
  const valores: Record<string, string> = {
    nombre: datos.nombre,
    numero: String(datos.numero),
    total: datos.total,
    tiempo:
      datos.tiempo === undefined || datos.tiempo === null || datos.tiempo.trim() === ''
        ? SIN_TIEMPO
        : datos.tiempo,
    motivo:
      datos.motivo === undefined || datos.motivo === null || datos.motivo.trim() === ''
        ? SIN_MOTIVO
        : datos.motivo,
    restaurante: datos.restaurante,
    sucursal: datos.sucursal,
  };
  return plantilla.replace(
    /\{(nombre|numero|total|tiempo|motivo|restaurante|sucursal)\}/g,
    (_coincidencia, clave: string) => valores[clave] ?? '',
  );
}
