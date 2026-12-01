import type { BandejaRespuesta } from '@restaurante/contratos';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useIntervaloDeSondeo } from '../../lib/tiempo-real';
import {
  claveBandeja,
  claveCondicionesPedido,
  claveDetallePedido,
  consultarBandeja,
  consultarCondicionesPedido,
  consultarDetallePedido,
} from './delivery';

/** Cada cuánto se vuelve a calcular "vence en N min" con el reloj del servidor. */
const PERIODO_DEL_RELOJ_MS = 10_000;

/** Lo que se guarda de la bandeja: el cuerpo, el `ETag` y la hora del servidor de esa respuesta. */
export interface BandejaEnCache {
  respuesta: BandejaRespuesta;
  etag: string | null;
  ahoraDelServidorMs: number;
  recibidoEnMs: number;
}

function enCache(datos: Awaited<ReturnType<typeof consultarBandeja>>): BandejaEnCache | null {
  if (!datos.cambio) return null;
  return {
    respuesta: datos.datos,
    etag: datos.etag,
    ahoraDelServidorMs: Date.parse(datos.datos.ahora),
    recibidoEnMs: Date.now(),
  };
}

/**
 * `GET /pedidos` (criterio 88): la bandeja de la sucursal activa, con su `ETag`. Con la conexión de tiempo
 * real abierta la mantienen al día `pedido.nuevo`, `pedido.cambio` y `orden.cambio` (adiciones, costo de
 * envío); sin ella se refresca cada 30 s. Comparte caché con `AvisosDePedidos` (el mismo `queryKey`): dos
 * lugares que la piden a la vez no duplican la petición.
 */
export function useBandeja(sucursalId: string) {
  const clientes = useQueryClient();
  const sondeo = useIntervaloDeSondeo();
  return useQuery({
    queryKey: claveBandeja(sucursalId),
    enabled: sucursalId !== '',
    staleTime: 0,
    refetchInterval: sondeo,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }): Promise<BandejaEnCache> => {
      const previo = clientes.getQueryData<BandejaEnCache>(claveBandeja(sucursalId));
      const nuevo = enCache(
        await consultarBandeja(previo?.etag ?? null, previo !== undefined, signal),
      );
      if (nuevo) return nuevo;
      if (previo) return previo;
      const completa = enCache(await consultarBandeja(null, false, signal));
      if (!completa) throw new Error('La bandeja de pedidos llegó vacía');
      return completa;
    },
  });
}

/** La hora del servidor, repintada cada 10 s para que "vence en 12 min" avance. */
export function useAhoraDeBandeja(datos: BandejaEnCache | undefined): number {
  const [, dibujar] = useState(0);
  useEffect(() => {
    const reloj = setInterval(() => dibujar((n) => n + 1), PERIODO_DEL_RELOJ_MS);
    return () => clearInterval(reloj);
  }, []);
  if (!datos) return Date.now();
  return datos.ahoraDelServidorMs + Math.max(0, Date.now() - datos.recibidoEnMs);
}

/** `GET /pedidos/:id` (criterio 34): el detalle de un pedido, con su cuenta si ya está confirmado. */
export function useDetallePedido(pedidoId: string) {
  const sondeo = useIntervaloDeSondeo();
  return useQuery({
    queryKey: claveDetallePedido(pedidoId),
    enabled: pedidoId !== '',
    staleTime: 0,
    refetchInterval: sondeo,
    refetchOnWindowFocus: 'always',
    queryFn: ({ signal }) => consultarDetallePedido(pedidoId, false, signal),
  });
}

/** `GET /delivery/condiciones` (criterio 4): para el formulario del pedido por teléfono y la confirmación. */
export function useCondicionesPedido() {
  return useQuery({
    queryKey: claveCondicionesPedido(),
    queryFn: async ({ signal }) => {
      const resultado = await consultarCondicionesPedido(signal);
      if (!resultado.cambio) throw new Error('Las condiciones de pedido llegaron vacías');
      return resultado.datos;
    },
  });
}
