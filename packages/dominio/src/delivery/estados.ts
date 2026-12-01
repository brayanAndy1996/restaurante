/**
 * Estados del pedido para llevar o delivery (historia 008, criterios 6 y 7; ruta crítica P2). Regla pura: la API
 * decide con el reloj propio, nunca con el de la base ni el del equipo. Una entrada mal formada (fechas inválidas,
 * estados o acciones desconocidos) es un `RangeError`; una regla incumplida se devuelve como resultado.
 */
import { ESTADOS_ORDEN, type EstadoOrden } from '../salon/catalogos';
import { MINUTOS_VENCIMIENTO_PEDIDO } from './catalogos';

/** Lo que el cajero puede hacer con un pedido pendiente (`siguienteEstadoPedido`) y el vencimiento. */
export const ACCIONES_PEDIDO = ['CONFIRMAR', 'RECHAZAR', 'VENCER'] as const;
export type AccionPedido = (typeof ACCIONES_PEDIDO)[number];

const MS_POR_MINUTO = 60_000;

function fechaValida(valor: unknown, nombre: string): Date {
  if (!(valor instanceof Date) || !Number.isFinite(valor.getTime())) {
    throw new RangeError(`${nombre} no es una fecha válida`);
  }
  return valor;
}

function estadoConocido(valor: unknown): EstadoOrden {
  if (typeof valor !== 'string' || !(ESTADOS_ORDEN as readonly string[]).includes(valor)) {
    throw new RangeError('El estado de la orden no es válido');
  }
  return valor as EstadoOrden;
}

/** El instante en que vence un pedido web creado en `creadoEn`: `creadoEn` más `MINUTOS_VENCIMIENTO_PEDIDO` (criterio 6). */
export function venceEnPedido(creadoEn: Date): Date {
  const creado = fechaValida(creadoEn, 'La fecha de creación');
  return new Date(creado.getTime() + MINUTOS_VENCIMIENTO_PEDIDO * MS_POR_MINUTO);
}

/**
 * El estado del pedido en `ahora`: `VENCIDA` si está `PENDIENTE` y `ahora >= venceEn`; si no, el mismo estado. Un
 * `PENDIENTE` sin `venceEn` es un `RangeError` (criterio 6).
 */
export function estadoVigentePedido(
  pedido: { estado: EstadoOrden; venceEn: Date | null },
  ahora: Date,
): EstadoOrden {
  const estado = estadoConocido(pedido.estado);
  const instante = fechaValida(ahora, 'La hora actual');
  const venceEn = pedido.venceEn === null ? null : fechaValida(pedido.venceEn, 'El vencimiento');
  if (estado !== 'PENDIENTE') return estado;
  if (venceEn === null) throw new RangeError('Un pedido pendiente debe tener fecha de vencimiento');
  return instante.getTime() >= venceEn.getTime() ? 'VENCIDA' : 'PENDIENTE';
}

/**
 * El estado al que lleva una acción, o `null` si no se puede (criterio 7): solo un `PENDIENTE` cambia (`CONFIRMAR` →
 * `ABIERTA`, `RECHAZAR` → `RECHAZADA`, `VENCER` → `VENCIDA`).
 */
export function siguienteEstadoPedido(
  estado: EstadoOrden,
  accion: AccionPedido,
): EstadoOrden | null {
  const actual = estadoConocido(estado);
  if (typeof accion !== 'string' || !(ACCIONES_PEDIDO as readonly string[]).includes(accion)) {
    throw new RangeError('La acción sobre el pedido no es válida');
  }
  if (actual !== 'PENDIENTE') return null;
  switch (accion) {
    case 'CONFIRMAR':
      return 'ABIERTA';
    case 'RECHAZAR':
      return 'RECHAZADA';
    case 'VENCER':
      return 'VENCIDA';
  }
}
