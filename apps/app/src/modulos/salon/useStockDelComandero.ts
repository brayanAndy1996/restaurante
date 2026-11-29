import type { CartaSucursalRespuesta } from '@restaurante/contratos';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useIntervaloDeSondeo } from '../../lib/tiempo-real';
import { useSesion } from '../acceso/sesion';
import {
  CLAVES_STOCK_COMANDERO,
  consultarReglasDelComandero,
  consultarSaldos,
  idsConControl,
  productosPorId,
  type StockDelComandero,
} from './stock';

/**
 * El stock que muestra el comandero (007, criterios 49 a 51). Solo se pide si el plan de la sucursal trae
 * `INVENTARIO` y `GET /inventario/reglas` confirma que el control está activo; si algo falla, el comandero queda como
 * antes (sin cantidades) y la API sigue decidiendo al enviar.
 *
 * - `inventario.stock` invalida estas consultas (`lib/tiempo-real.ts`); sin tiempo real, los saldos se vuelven a
 *   pedir cada 30 segundos en segundo plano y, al reconectar o volver a la pestaña, enseguida.
 * - Pide el saldo de todos los productos con control de la carta (también componentes y ligados), no solo de los que
 *   se ven: así la hoja de un combo sabe cuánto queda de cada opción.
 */
export function useStockDelComandero(
  sucursalId: string,
  carta: CartaSucursalRespuesta | undefined,
): StockDelComandero | null {
  const { sesion } = useSesion();
  const sondeo = useIntervaloDeSondeo();
  const conModulo = sesion?.modulos.includes('INVENTARIO') ?? false;

  const reglas = useQuery({
    queryKey: CLAVES_STOCK_COMANDERO.reglas(sucursalId),
    enabled: conModulo && sucursalId !== '',
    queryFn: ({ signal }) => consultarReglasDelComandero(signal),
    staleTime: 60_000,
    retry: false,
  });
  const controlActivo = reglas.data?.controlActivo === true;

  const productos = useMemo(() => productosPorId(carta?.familias ?? []), [carta]);
  const ids = useMemo(() => idsConControl(productos), [productos]);

  const saldos = useQuery({
    queryKey: [...CLAVES_STOCK_COMANDERO.saldos(sucursalId), ids.join(',')],
    enabled: controlActivo && ids.length > 0,
    queryFn: ({ signal }) => consultarSaldos(ids, signal),
    staleTime: 0,
    refetchInterval: sondeo,
    refetchOnWindowFocus: 'always',
    // Un saldo que no llegó no detiene la venta: se sigue con el último que se tuvo.
    retry: false,
  });

  return useMemo(() => {
    if (!controlActivo || !saldos.data) return null;
    return {
      productos,
      saldos: saldos.data,
      bloquearUnidades: reglas.data?.bloquearUnidadesSinStock === true,
    };
  }, [controlActivo, saldos.data, productos, reglas.data?.bloquearUnidadesSinStock]);
}
