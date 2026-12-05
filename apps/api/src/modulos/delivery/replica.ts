import { createHash } from 'node:crypto';
import type {
  PedidoTelefonicoEntradaValidada,
  PedidoWebEntradaValidada,
} from '@restaurante/contratos';
import { sumarMontos, type FormaPagoPedido, type TipoPedido } from '@restaurante/dominio';
import { jsonCanonico } from '../../nucleo/idempotencia';

/**
 * Huella de la entrada de un pedido web (historia 008, criterio 25): SHA-256 de la entrada **normalizada**, así el mismo
 * pedido escrito de otra forma (ids en mayúsculas, modificadores en otro orden, textos con espacios al borde, el celular
 * con otro formato, montos sin decimales) da la misma huella. Se guarda en `pedido_web` y reconoce la réplica por su
 * `id` desde cualquier conexión: igual huella y misma sucursal, la misma petición; si no, 422
 * `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
 *
 * La sucursal no va en la huella (se compara aparte con la del pedido guardado) y el consentimiento tampoco: sin él no
 * se guarda nada, así que un pedido guardado siempre lo tuvo. Los textos ya llegan sin espacios al borde (el esquema los
 * recorta).
 */

/** Una línea de la entrada normalizada: ids en minúsculas, modificadores ordenados. */
export interface LineaDeEntradaNormalizada {
  productoId: string;
  modificadorIds: string[];
  cantidad: number;
  observacion: string | null;
}

export interface EntradaWebNormalizada {
  id: string;
  tipo: TipoPedido;
  lineas: LineaDeEntradaNormalizada[];
  cliente: { nombre: string; telefono: string };
  entrega: { direccion: string; referencia: string; distrito: string | null } | null;
  pago: { forma: FormaPagoPedido; pagaCon: string | null };
  ruc: string | null;
  nota: string | null;
}

/** La entrada del cliente con todo en su forma única; `e164` es el celular ya normalizado. */
export function normalizarEntradaWeb(
  entrada: PedidoWebEntradaValidada,
  e164: string,
): EntradaWebNormalizada {
  return {
    id: entrada.id.toLowerCase(),
    tipo: entrada.tipo,
    lineas: entrada.lineas.map((linea) => ({
      productoId: linea.productoId.toLowerCase(),
      modificadorIds: linea.modificadorIds.map((id) => id.toLowerCase()).sort(),
      cantidad: linea.cantidad,
      observacion: linea.observacion ?? null,
    })),
    cliente: { nombre: entrada.cliente.nombre, telefono: e164 },
    entrega:
      entrada.tipo === 'ENVIO'
        ? {
            direccion: entrada.entrega.direccion,
            referencia: entrada.entrega.referencia,
            distrito: entrada.entrega.distrito ?? null,
          }
        : null,
    pago: {
      forma: entrada.pago.forma,
      pagaCon: entrada.pago.pagaCon === undefined ? null : sumarMontos([entrada.pago.pagaCon]),
    },
    ruc: entrada.ruc ?? null,
    nota: entrada.nota ?? null,
  };
}

/** Huella de la entrada normalizada, sin el `id` (que ya identifica la fila). */
export function huellaDeEntradaWeb(entrada: EntradaWebNormalizada): Buffer {
  const { tipo, lineas, cliente, entrega, pago, ruc, nota } = entrada;
  return createHash('sha256')
    .update(jsonCanonico({ tipo, lineas, cliente, entrega, pago, ruc, nota }), 'utf8')
    .digest();
}

/**
 * Huella de lo que el cajero pidió al confirmar (criterio 42): las líneas ordenadas por posición, el costo de envío con 2
 * decimales y el tiempo estimado. La misma confirmación escrita en otro orden o con otro formato da la misma huella; con
 * ella se reconoce la réplica "de la misma persona" aunque llegue con otra `Idempotency-Key`.
 */
export function huellaDeConfirmacion(entrada: {
  lineas: readonly { posicion: number; cantidad: number }[];
  costoEnvio?: string | undefined;
  tiempoEstimadoMinutos?: number | undefined;
}): Buffer {
  const lineas = entrada.lineas
    .map(({ posicion, cantidad }) => ({ posicion, cantidad }))
    .sort((a, b) => a.posicion - b.posicion || a.cantidad - b.cantidad);
  return createHash('sha256')
    .update(
      jsonCanonico({
        lineas,
        costoEnvio: entrada.costoEnvio === undefined ? null : sumarMontos([entrada.costoEnvio]),
        tiempoEstimadoMinutos: entrada.tiempoEstimadoMinutos ?? null,
      }),
      'utf8',
    )
    .digest();
}

/**
 * La entrada de un pedido por teléfono normalizada (criterio 56): lo del pedido web más el costo de envío con 2 decimales,
 * el tiempo estimado y el consentimiento, que también son parte de lo que pidió el cajero.
 */
export interface EntradaTelefonicaNormalizada extends EntradaWebNormalizada {
  costoEnvio: string | null;
  tiempoEstimadoMinutos: number | null;
  consentimiento: boolean;
}

export function normalizarEntradaTelefonica(
  entrada: PedidoTelefonicoEntradaValidada,
  e164: string,
): EntradaTelefonicaNormalizada {
  return {
    id: entrada.id.toLowerCase(),
    tipo: entrada.tipo,
    lineas: entrada.lineas.map((linea) => ({
      productoId: linea.productoId.toLowerCase(),
      modificadorIds: linea.modificadorIds.map((id) => id.toLowerCase()).sort(),
      cantidad: linea.cantidad,
      observacion: linea.observacion ?? null,
    })),
    cliente: { nombre: entrada.cliente.nombre, telefono: e164 },
    entrega:
      entrada.tipo === 'ENVIO'
        ? {
            direccion: entrada.entrega.direccion,
            referencia: entrada.entrega.referencia,
            distrito: entrada.entrega.distrito ?? null,
          }
        : null,
    pago: {
      forma: entrada.pago.forma,
      pagaCon: entrada.pago.pagaCon === undefined ? null : sumarMontos([entrada.pago.pagaCon]),
    },
    ruc: entrada.ruc ?? null,
    nota: entrada.nota ?? null,
    costoEnvio: entrada.costoEnvio === undefined ? null : sumarMontos([entrada.costoEnvio]),
    tiempoEstimadoMinutos: entrada.tiempoEstimadoMinutos ?? null,
    consentimiento: entrada.consentimiento,
  };
}

/** Huella de la entrada normalizada de un pedido por teléfono, sin el `id`; se guarda en `entrega.huella_entrada`. */
export function huellaDeEntradaTelefonica(entrada: EntradaTelefonicaNormalizada): Buffer {
  const { tipo, lineas, cliente, entrega, pago, ruc, nota, costoEnvio, tiempoEstimadoMinutos } =
    entrada;
  return createHash('sha256')
    .update(
      jsonCanonico({
        canal: 'TELEFONO',
        tipo,
        lineas,
        cliente,
        entrega,
        pago,
        ruc,
        nota,
        costoEnvio,
        tiempoEstimadoMinutos,
        consentimiento: entrada.consentimiento,
      }),
      'utf8',
    )
    .digest();
}
