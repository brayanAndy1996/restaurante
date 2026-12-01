/**
 * ¿Una sucursal recibe pedidos web ahora? (historia 008, criterio 8, RF-45; ruta crítica P2). **Firmas** de la fase A:
 * la lógica se implementa en la fase C (T5).
 */
import type { TramoHorario } from '../horario';
import type { ModoCostoEnvio, MotivoNoAceptaPedidos } from './catalogos';

/** La parte de la configuración de delivery que decide el costo del envío (criterio 1). */
export interface CostoEnvioConfigurado {
  modo: ModoCostoEnvio;
  /** Solo con `FIJO`. */
  fijo: string | null;
  /** Solo con `POR_DISTRITO`. */
  distritos: readonly { nombre: string; costo: string }[];
}

/** La configuración de delivery de una sucursal que usan las reglas de aceptación. */
export interface ConfigDeliveryParaAceptar {
  recibePedidosWeb: boolean;
  recojo: boolean;
  envio: boolean;
  costoEnvio: CostoEnvioConfigurado;
  productoEnvioId: string | null;
}

/**
 * Qué modalidades están disponibles: `recojo` si está encendido y `envio` si está encendido y, o el costo no puede ser
 * mayor que cero, o hay un producto de envío (criterio 8).
 */
export function modalidadesDisponibles(config: ConfigDeliveryParaAceptar): {
  recojo: boolean;
  envio: boolean;
} {
  void config;
  throw new Error('No implementado');
}

export type ResultadoAceptaPedidosWeb =
  { acepta: true } | { acepta: false; motivo: MotivoNoAceptaPedidos };

/**
 * `{ acepta: true }` o `{ acepta: false, motivo }`: `NO_RECIBE_PEDIDOS` si falta la configuración, `recibePedidosWeb`
 * es `false`, no hay WhatsApp ni horario o no queda ninguna modalidad; si no, `FUERA_DE_HORARIO` si `ahora` no cae en
 * el horario (criterio 8).
 */
export function aceptaPedidosWeb(entrada: {
  config: ConfigDeliveryParaAceptar | null;
  whatsapp: string | null;
  horario: readonly TramoHorario[];
  ahora: Date;
}): ResultadoAceptaPedidosWeb {
  void entrada;
  throw new Error('No implementado');
}
