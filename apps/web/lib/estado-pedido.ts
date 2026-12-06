import { ErrorApi, pedirApi, rutaCarta, urlApiPublica } from './api';

/**
 * El estado del pedido web en el navegador del cliente (historia 008, 8b, criterios 99 y 100): `GET
 * /publico/cartas/:empresa/:sucursal/pedidos/:id`, consultado al cargar `/pedido/<id>`, cada 15 segundos mientras
 * esté pendiente y al volver a la pestaña. Sin `zod`, como el resto de `lib/`: solo se comprueba la forma de lo que
 * esta pantalla usa. La página del servidor valida la misma respuesta con `estadoPedidoPublicoSchema`.
 */

/** Los mismos cinco estados de `ESTADOS_PEDIDO_PUBLICO` (`packages/dominio`), sin importarlo para no pesar. */
export type EstadoDelPedido = 'PENDIENTE' | 'CONFIRMADO' | 'RECHAZADO' | 'VENCIDO' | 'ANULADO';

const ESTADOS: readonly string[] = ['PENDIENTE', 'CONFIRMADO', 'RECHAZADO', 'VENCIDO', 'ANULADO'];

export interface EstadoPedido {
  id: string;
  numero: number;
  estado: EstadoDelPedido;
  /** Instante ISO en que el pedido vence si nadie lo confirma. */
  venceEn: string;
  /** Solo con el pedido confirmado y un tiempo estimado configurado por el local. */
  tiempoEstimadoMinutos: number | null;
  /** "Hola, consulto por mi pedido N". Vacío si la sucursal perdió su WhatsApp. */
  whatsappUrl: string;
}

/** Con uno de estos estados ya no cambia nada: se deja de consultar. */
export function esEstadoFinal(estado: EstadoDelPedido): boolean {
  return estado !== 'PENDIENTE';
}

/** Minutos que faltan para `venceEn`, redondeados hacia arriba; `0` si ya pasó o la fecha es ilegible. */
export function minutosHastaVencer(venceEn: string, ahora: number): number {
  const instante = Date.parse(venceEn);
  if (Number.isNaN(instante)) return 0;
  return Math.max(0, Math.ceil((instante - ahora) / 60_000));
}

const esObjeto = (dato: unknown): dato is Record<string, unknown> =>
  typeof dato === 'object' && dato !== null;

export async function consultarEstadoPedido(
  empresa: string,
  sucursal: string,
  id: string,
  señal?: AbortSignal,
): Promise<EstadoPedido> {
  const respuesta = await pedirApi(
    urlApiPublica(),
    `${rutaCarta(empresa, sucursal)}/pedidos/${encodeURIComponent(id)}`,
    { credentials: 'omit', cache: 'no-store', signal: señal },
  );
  const dato: unknown = await respuesta.json().catch(() => null);
  if (
    !esObjeto(dato) ||
    typeof dato.id !== 'string' ||
    typeof dato.numero !== 'number' ||
    typeof dato.estado !== 'string' ||
    !ESTADOS.includes(dato.estado) ||
    typeof dato.venceEn !== 'string'
  ) {
    throw new ErrorApi(502, 'Respuesta ilegible');
  }
  const whatsapp = esObjeto(dato.whatsapp) ? dato.whatsapp.url : '';
  return {
    id: dato.id,
    numero: dato.numero,
    estado: dato.estado as EstadoDelPedido,
    venceEn: dato.venceEn,
    tiempoEstimadoMinutos:
      typeof dato.tiempoEstimadoMinutos === 'number' ? dato.tiempoEstimadoMinutos : null,
    whatsappUrl: typeof whatsapp === 'string' ? whatsapp : '',
  };
}
