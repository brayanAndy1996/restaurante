import type { PedidoTelefonicoEntrada } from '@restaurante/contratos';
import { nuevaClaveDeIdempotencia } from '../../lib/api';
import type { LineaBorrador } from '../salon/borrador';

/**
 * El pedido por teléfono en la PWA (008, criterio 91): el `id` del pedido se guarda en este equipo antes de
 * mandar nada (como el `envioId` del borrador de 004 y el `id` de la venta de mostrador de 006), así que
 * "Registrar y enviar a cocina" siempre reintenta con el mismo `id`: una respuesta perdida no registra el
 * pedido dos veces. Las líneas viven en el borrador de siempre (`useBorrador`, por empresa, persona y el
 * `id` del pedido), que sobrevive a una recarga.
 */

const PREFIJO = 'restaurante.pedido-telefonico.';

export const claveDePedidoTelefonicoEnCurso = (empresaId: string, usuarioId: string | null) =>
  `${PREFIJO}${empresaId}.${usuarioId ?? 'soporte'}`;

const local = (): Storage | undefined =>
  typeof localStorage === 'undefined' ? undefined : localStorage;

/** El `id` del pedido en curso en este equipo; uno nuevo si no hay ninguno (o si ya se registró). */
export function idDePedidoTelefonicoEnCurso(clave: string): string {
  try {
    const guardado = local()?.getItem(clave);
    if (guardado) return guardado;
  } catch {
    // Sin almacenamiento: un `id` nuevo en cada visita, sin sobrevivir a una recarga.
  }
  const nuevo = nuevaClaveDeIdempotencia();
  try {
    local()?.setItem(clave, nuevo);
  } catch {
    // Igual.
  }
  return nuevo;
}

/** Al registrar (o al abandonar el formulario), se suelta el `id`: la próxima visita empieza de cero. */
export function soltarPedidoTelefonicoEnCurso(clave: string): void {
  try {
    local()?.removeItem(clave);
  } catch {
    // Nada que soltar.
  }
}

/** La línea del borrador como la espera `POST /pedidos` (criterio 53): sin `tiempo` ni `paraLlevar`. */
export function aLineaDePedidoTelefonico(
  linea: LineaBorrador,
): PedidoTelefonicoEntrada['lineas'][number] {
  const observacion = linea.observacion.trim();
  return {
    productoId: linea.productoId,
    modificadorIds: linea.modificadores.map((m) => m.id),
    cantidad: linea.cantidad,
    ...(observacion === '' ? {} : { observacion }),
  };
}

