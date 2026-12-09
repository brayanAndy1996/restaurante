import {
  deliverySucursalRespuestaSchema,
  plantillasRespuestaSchema,
  sucursalRespuestaSchema,
  type DeliverySucursalEntrada,
  type DeliverySucursalRespuesta,
  type PlantillasEntrada,
  type PlantillasRespuesta,
  type SucursalConfigurarEntrada,
  type SucursalRespuesta,
} from '@restaurante/contratos';
import { api } from '../../../lib/api';
import type { ExtraDeEscritura } from '../../../lib/envios';

/**
 * Ajustes › Delivery y Ajustes › Mensajes al cliente (008, criterios 1 a 3 y 92): la configuración de
 * delivery de la sucursal activa y las cuatro plantillas de mensajes de la empresa.
 */

export const claveDeliverySucursal = (sucursalId: string) =>
  ['delivery-ajustes', 'sucursal', sucursalId] as const;
export const clavePlantillas = ['delivery-ajustes', 'plantillas'] as const;
/** El WhatsApp y el horario de la sucursal (plataforma): lo que falta para recibir pedidos los necesita. */
export const claveSucursalDeDelivery = (sucursalId: string) =>
  ['delivery-ajustes', 'datos-sucursal', sucursalId] as const;

export const leerDeliverySucursal = (
  sucursalId: string,
  senal?: AbortSignal,
): Promise<DeliverySucursalRespuesta> =>
  api.get(`/sucursales/${sucursalId}/delivery`, {
    esquema: deliverySucursalRespuestaSchema,
    ...(senal ? { senal } : {}),
  });

export const guardarDeliverySucursal = (
  sucursalId: string,
  entrada: DeliverySucursalEntrada,
  extra?: ExtraDeEscritura,
): Promise<DeliverySucursalRespuesta> =>
  api.put(`/sucursales/${sucursalId}/delivery`, entrada, {
    esquema: deliverySucursalRespuestaSchema,
    ...extra,
  });

export const leerPlantillas = (senal?: AbortSignal): Promise<PlantillasRespuesta> =>
  api.get('/delivery/mensajes', {
    esquema: plantillasRespuestaSchema,
    ...(senal ? { senal } : {}),
  });

export const guardarPlantillas = (
  entrada: PlantillasEntrada,
  extra?: ExtraDeEscritura,
): Promise<PlantillasRespuesta> =>
  api.put('/delivery/mensajes', entrada, { esquema: plantillasRespuestaSchema, ...extra });

/** Datos de la sucursal (WhatsApp y horario); `PATCH /sucursales/:id` acepta solo lo que cambia. */
export const leerSucursal = (sucursalId: string, senal?: AbortSignal): Promise<SucursalRespuesta> =>
  api.get(`/sucursales/${sucursalId}`, {
    esquema: sucursalRespuestaSchema,
    ...(senal ? { senal } : {}),
  });

export const configurarSucursal = (
  sucursalId: string,
  cambios: SucursalConfigurarEntrada,
  extra?: ExtraDeEscritura,
): Promise<SucursalRespuesta> =>
  api.patch(`/sucursales/${sucursalId}`, cambios, { esquema: sucursalRespuestaSchema, ...extra });

/** Las palabras de cada `faltante` (criterio 1, pregunta 16), con el enlace para resolverlo. */
export const TEXTO_DE_FALTANTE: Record<string, { texto: string; enlace?: string }> = {
  CARTA_NO_PUBLICADA: {
    texto: 'Publica la carta de esta sucursal.',
    enlace: '/administracion/carta-web',
  },
  MODULO_NO_INCLUIDO: { texto: 'El plan de esta sucursal no incluye Pedidos web.' },
  WHATSAPP: { texto: 'Escribe el WhatsApp de la sucursal.', enlace: '#whatsapp-de-la-sucursal' },
  HORARIO: { texto: 'Carga el horario de atención.', enlace: '#horario-de-la-sucursal' },
  MODALIDAD: {
    texto: 'Activa recojo o delivery y elige un producto de envío si cobras el delivery.',
  },
  PRODUCTO_ENVIO: {
    texto: 'Elige el producto con el que se cobra el envío.',
    enlace: '#producto-de-envio',
  },
};
