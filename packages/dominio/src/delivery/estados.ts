/**
 * Estados del pedido para llevar o delivery (historia 008, criterios 6 y 7; ruta crítica P2). Regla pura: la API
 * decide con el reloj propio, nunca con el de la base ni el del equipo. **Firmas** de la fase A: la lógica se
 * implementa en la fase C (T5).
 */
import type { EstadoOrden } from '../salon/catalogos';

/** Lo que el cajero puede hacer con un pedido pendiente (`siguienteEstadoPedido`) y el vencimiento. */
export const ACCIONES_PEDIDO = ['CONFIRMAR', 'RECHAZAR', 'VENCER'] as const;
export type AccionPedido = (typeof ACCIONES_PEDIDO)[number];

/** El instante en que vence un pedido web creado en `creadoEn`: `creadoEn` más `MINUTOS_VENCIMIENTO_PEDIDO` (criterio 6). */
export function venceEnPedido(creadoEn: Date): Date {
  void creadoEn;
  throw new Error('No implementado');
}

/**
 * El estado del pedido en `ahora`: `VENCIDA` si está `PENDIENTE` y `ahora >= venceEn`; si no, el mismo estado. Un
 * `PENDIENTE` sin `venceEn` es un `RangeError` (criterio 6).
 */
export function estadoVigentePedido(
  pedido: { estado: EstadoOrden; venceEn: Date | null },
  ahora: Date,
): EstadoOrden {
  void pedido;
  void ahora;
  throw new Error('No implementado');
}

/**
 * El estado al que lleva una acción, o `null` si no se puede (criterio 7): solo un `PENDIENTE` cambia (`CONFIRMAR` →
 * `ABIERTA`, `RECHAZAR` → `RECHAZADA`, `VENCER` → `VENCIDA`).
 */
export function siguienteEstadoPedido(
  estado: EstadoOrden,
  accion: AccionPedido,
): EstadoOrden | null {
  void estado;
  void accion;
  throw new Error('No implementado');
}
