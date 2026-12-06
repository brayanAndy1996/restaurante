import type { PedidoWebEntrada } from '@restaurante/contratos';
import { ErrorApi, pedirApi, rutaCarta, urlApiPublica } from './api';

/**
 * El pedido web desde el navegador del cliente (historia 008, 8b, criterios 97 y 98): el envío a la API y lo poco
 * que se recuerda en `localStorage` por sucursal. Sin `zod`: el navegador solo comprueba la forma de lo que usa.
 */

/**
 * Lo que de la respuesta 201 usa esta pantalla: a dónde ir ahora y el enlace de WhatsApp con el resumen del pedido
 * (criterio 99). Ese resumen solo viene en el 201: el estado público (`GET …/pedidos/:id`) trae un enlace distinto
 * ("consulto por mi pedido N"), así que `/pedido` lo deja anotado para que la página del pedido lo abra.
 */
export interface PedidoCreado {
  id: string;
  numero: number;
  whatsappUrl: string | null;
}

const objeto = (dato: unknown): dato is Record<string, unknown> =>
  typeof dato === 'object' && dato !== null;

/**
 * `POST /publico/cartas/:empresa/:sucursal/pedidos`. El `id` del cuerpo es la clave de idempotencia (criterio 25): el
 * mismo `id` repite el envío sin duplicar el pedido, así que quien llama lo reintenta con el mismo cuerpo. Sin
 * `AbortSignal` a propósito: `pedirApi` le pone su propio tiempo máximo (8 s), que un reintento por falta de red necesita.
 */
export async function crearPedidoWeb(
  empresa: string,
  sucursal: string,
  cuerpo: PedidoWebEntrada,
): Promise<PedidoCreado> {
  const respuesta = await pedirApi(urlApiPublica(), `${rutaCarta(empresa, sucursal)}/pedidos`, {
    method: 'POST',
    json: cuerpo,
    credentials: 'omit',
  });
  const dato: unknown = await respuesta.json().catch(() => null);
  if (!objeto(dato) || typeof dato.id !== 'string' || typeof dato.numero !== 'number') {
    throw new ErrorApi(502, 'Respuesta ilegible');
  }
  const whatsapp = objeto(dato.whatsapp) ? dato.whatsapp.url : null;
  return {
    id: dato.id,
    numero: dato.numero,
    whatsappUrl: typeof whatsapp === 'string' && whatsapp !== '' ? whatsapp : null,
  };
}

// ---------------------------------------------------------------------------------------------------
// Lo que se recuerda en el celular
// ---------------------------------------------------------------------------------------------------

const clave = (prefijo: string, empresa: string, sucursal: string) =>
  `${prefijo}:${empresa}/${sucursal}`;

function leerJson(llave: string): unknown {
  try {
    const texto = localStorage.getItem(llave);
    return texto === null ? null : (JSON.parse(texto) as unknown);
  } catch {
    return null;
  }
}

function guardarJson(llave: string, valor: unknown): void {
  try {
    localStorage.setItem(llave, JSON.stringify(valor));
  } catch {
    // Sin almacenamiento (navegación privada, cuota agotada): sigue funcionando, solo que no se recuerda.
  }
}

function borrar(llave: string): void {
  try {
    localStorage.removeItem(llave);
  } catch {
    // Ver `guardarJson`.
  }
}

/** "Recordar mis datos en este celular" (criterio 97): solo nombre, celular y dirección; nunca el consentimiento. */
export interface ClienteGuardado {
  nombre: string;
  celular: string;
  direccion: string;
}

export function leerCliente(empresa: string, sucursal: string): ClienteGuardado | null {
  const dato = leerJson(clave('cliente', empresa, sucursal));
  if (!objeto(dato)) return null;
  const texto = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    nombre: texto(dato.nombre),
    celular: texto(dato.celular),
    direccion: texto(dato.direccion),
  };
}

export function guardarCliente(empresa: string, sucursal: string, cliente: ClienteGuardado): void {
  guardarJson(clave('cliente', empresa, sucursal), cliente);
}

export function olvidarCliente(empresa: string, sucursal: string): void {
  borrar(clave('cliente', empresa, sucursal));
}

/**
 * Un envío que todavía no tuvo respuesta final (criterio 98): su `id` y la firma del cuerpo que lo pidió. Si el cliente
 * cierra la página con el envío a medias y vuelve a pulsar "Enviar pedido" con lo mismo, sale con el mismo `id`.
 * Pasadas 24 horas (lo que dura el carrito) se descarta.
 */
export interface EnvioPendiente {
  id: string;
  firma: string;
}

const VIGENCIA_ENVIO_MS = 24 * 60 * 60 * 1000;

export function leerEnvioPendiente(
  empresa: string,
  sucursal: string,
  ahora: number = Date.now(),
): EnvioPendiente | null {
  const dato = leerJson(clave('pedido-en-envio', empresa, sucursal));
  if (
    !objeto(dato) ||
    typeof dato.id !== 'string' ||
    typeof dato.firma !== 'string' ||
    typeof dato.creadoEn !== 'number' ||
    ahora - dato.creadoEn > VIGENCIA_ENVIO_MS
  ) {
    return null;
  }
  return { id: dato.id, firma: dato.firma };
}

export function guardarEnvioPendiente(
  empresa: string,
  sucursal: string,
  envio: EnvioPendiente,
  ahora: number = Date.now(),
): void {
  guardarJson(clave('pedido-en-envio', empresa, sucursal), { ...envio, creadoEn: ahora });
}

export function borrarEnvioPendiente(empresa: string, sucursal: string): void {
  borrar(clave('pedido-en-envio', empresa, sucursal));
}

/**
 * El último pedido que se le recibió a este celular en esta sucursal: sirve para que `PEDIDO_PENDIENTE` pueda decir
 * "míralo aquí" con un enlace a `/pedido/<id>` (T38). Es solo un identificador que ya está en la dirección de esa página.
 */
export function leerUltimoPedido(empresa: string, sucursal: string): string | null {
  const dato = leerJson(clave('pedido-enviado', empresa, sucursal));
  return objeto(dato) && typeof dato.id === 'string' ? dato.id : null;
}

export function guardarUltimoPedido(empresa: string, sucursal: string, id: string): void {
  guardarJson(clave('pedido-enviado', empresa, sucursal), { id });
}

/**
 * El enlace de WhatsApp con el resumen del pedido recién enviado (criterio 99). Lleva el nombre, el celular y la
 * dirección del cliente, así que **no** va a `localStorage` (que sobreviviría sin que el cliente lo haya pedido, a
 * diferencia de "Recordar mis datos"): solo a `sessionStorage`, que se borra al cerrar la pestaña. En otra pestaña o
 * en otro celular la página del pedido usa el enlace del estado ("consulto por mi pedido N").
 */
const ENLACE_WHATSAPP_VALIDO = /^https:\/\/wa\.me\/\d{8,15}\?text=/;

export function guardarResumenWhatsapp(
  empresa: string,
  sucursal: string,
  id: string,
  url: string | null,
): void {
  if (url === null || !ENLACE_WHATSAPP_VALIDO.test(url)) return;
  try {
    sessionStorage.setItem(
      clave('pedido-whatsapp', empresa, sucursal),
      JSON.stringify({ id, url }),
    );
  } catch {
    // Sin almacenamiento: la página del pedido usa el enlace del estado.
  }
}

/** Solo el enlace guardado para **ese** pedido, y solo si es de `wa.me`: lo guardado no se toma por bueno. */
export function leerResumenWhatsapp(empresa: string, sucursal: string, id: string): string | null {
  try {
    const texto = sessionStorage.getItem(clave('pedido-whatsapp', empresa, sucursal));
    const dato: unknown = texto === null ? null : JSON.parse(texto);
    return objeto(dato) &&
      dato.id === id &&
      typeof dato.url === 'string' &&
      ENLACE_WHATSAPP_VALIDO.test(dato.url)
      ? dato.url
      : null;
  } catch {
    return null;
  }
}
