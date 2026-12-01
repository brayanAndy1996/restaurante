/**
 * ¿Una sucursal recibe pedidos web ahora? (historia 008, criterio 8, RF-45; ruta crítica P2). Regla pura sin
 * `decimal.js`: la carta web la carga en el navegador (por eso los montos de la tarifa se comparan como texto).
 */
import { dentroDeHorario, type TramoHorario } from '../horario';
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

/** `true` si un monto de texto es mayor que cero (sin `decimal.js`: solo importan los dígitos distintos de 0). */
function esMayorQueCero(monto: string | null): boolean {
  return monto !== null && /[1-9]/.test(monto);
}

/** ¿El costo de envío configurado puede salir mayor que cero? (`A_COORDINAR` lo fija el cajero: sí puede.) */
function puedeCostarMasQueCero(costo: CostoEnvioConfigurado): boolean {
  switch (costo.modo) {
    case 'FIJO':
      // Un `FIJO` sin monto es una configuración incoherente: se trata como "puede costar" por prudencia.
      return costo.fijo === null || esMayorQueCero(costo.fijo);
    case 'POR_DISTRITO':
      return costo.distritos.some((distrito) => esMayorQueCero(distrito.costo));
    case 'A_COORDINAR':
      return true;
    default:
      throw new RangeError('El modo de costo de envío no es válido');
  }
}

/**
 * Qué modalidades están disponibles: `recojo` si está encendido y `envio` si está encendido y, o el costo no puede ser
 * mayor que cero, o hay un producto de envío (criterio 8).
 */
export function modalidadesDisponibles(config: ConfigDeliveryParaAceptar): {
  recojo: boolean;
  envio: boolean;
} {
  return {
    recojo: config.recojo,
    envio:
      config.envio &&
      (!puedeCostarMasQueCero(config.costoEnvio) || config.productoEnvioId !== null),
  };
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
  const { config, whatsapp, horario, ahora } = entrada;
  if (!(ahora instanceof Date) || !Number.isFinite(ahora.getTime())) {
    throw new RangeError('La hora actual no es una fecha válida');
  }
  if (config === null || !config.recibePedidosWeb || whatsapp === null || horario.length === 0) {
    return { acepta: false, motivo: 'NO_RECIBE_PEDIDOS' };
  }
  const { recojo, envio } = modalidadesDisponibles(config);
  if (!recojo && !envio) return { acepta: false, motivo: 'NO_RECIBE_PEDIDOS' };
  if (!dentroDeHorario([...horario], ahora)) return { acepta: false, motivo: 'FUERA_DE_HORARIO' };
  return { acepta: true };
}
