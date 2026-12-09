import { ErrorApi, pedirApi, rutaCarta, urlApiPublica } from './api';

/**
 * `GET /publico/cartas/:empresaSlug/:sucursalSlug/condiciones-pedido` (criterio 15), consultada una vez al montar
 * `PedidoEnCarta` (8b, criterio 95). Solo los campos que usa el carrito de esta entrega: si recibe pedidos y por
 * qué no, las modalidades disponibles (para saber si el pedido mínimo aplica) y el pedido mínimo. Sin `zod` en el
 * navegador, como el resto de `lib/`.
 */
export interface CondicionesPedido {
  recibePedidos: boolean;
  motivo: 'NO_RECIBE_PEDIDOS' | 'FUERA_DE_HORARIO' | null;
  recojo: boolean;
  envio: boolean;
  pedidoMinimo: string | null;
}

const esObjeto = (dato: unknown): dato is Record<string, unknown> =>
  typeof dato === 'object' && dato !== null;

export async function consultarCondicionesPedido(
  empresa: string,
  sucursal: string,
  señal?: AbortSignal,
): Promise<CondicionesPedido> {
  const respuesta = await pedirApi(
    urlApiPublica(),
    `${rutaCarta(empresa, sucursal)}/condiciones-pedido`,
    { credentials: 'omit', cache: 'no-store', signal: señal },
  );
  const dato: unknown = await respuesta.json().catch(() => null);
  if (
    !esObjeto(dato) ||
    typeof dato.recibePedidos !== 'boolean' ||
    typeof dato.recojo !== 'boolean' ||
    typeof dato.envio !== 'boolean'
  ) {
    throw new ErrorApi(502, 'Respuesta ilegible');
  }
  return {
    recibePedidos: dato.recibePedidos,
    motivo:
      dato.motivo === 'NO_RECIBE_PEDIDOS' || dato.motivo === 'FUERA_DE_HORARIO'
        ? dato.motivo
        : null,
    recojo: dato.recojo,
    envio: dato.envio,
    pedidoMinimo: typeof dato.pedidoMinimo === 'string' ? dato.pedidoMinimo : null,
  };
}
