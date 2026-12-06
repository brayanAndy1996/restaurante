import type { CondicionesPedido, PedidoWebEntrada } from '@restaurante/contratos';
import type { FormaPagoPedido } from '@restaurante/dominio/delivery';
import { ErrorApi } from './api';
import { esperaEnPalabras, rechazosDeLineas, type TonoDeAviso } from './llamados';
import type { LineaPedido } from './pedido';
import type { NombreDeIcono } from '@/componentes/Iconos';

/**
 * El formulario de datos del pedido web (historia 008, 8b, criterios 97, 98 y 104): lo que el cliente escribe, las
 * reglas que se le comprueban antes de enviar (las mismas de `packages/dominio`, no una copia), el cuerpo que viaja a
 * la API y lo que se le dice a cada código de rechazo, en palabras (`DESIGN.md`, "Avisos y estados del pedido web").
 * Los montos (envío, total, mínimo, vuelto) los calcula `packages/dominio`; aquí no se suma nada.
 */

export type Modalidad = 'RECOJO' | 'ENVIO';

export interface DatosFormulario {
  /** `null` mientras el cliente no elige (solo si la sucursal tiene las dos). */
  modalidad: Modalidad | null;
  nombre: string;
  /** Solo los dígitos: la máscara "987 111 222" es de la pantalla. */
  celular: string;
  direccion: string;
  referencia: string;
  distrito: string;
  formaPago: FormaPagoPedido | null;
  pagaCon: string;
  conFactura: boolean;
  ruc: string;
  nota: string;
  consentimiento: boolean;
  recordar: boolean;
}

export type CampoFormulario =
  | 'modalidad'
  | 'nombre'
  | 'celular'
  | 'direccion'
  | 'referencia'
  | 'distrito'
  | 'formaPago'
  | 'pagaCon'
  | 'ruc'
  | 'nota'
  | 'consentimiento';

/** El orden en que están en la pantalla: a donde va el foco cuando falta algo es al primero de esta lista. */
export const ORDEN_DE_CAMPOS: readonly CampoFormulario[] = [
  'modalidad',
  'nombre',
  'celular',
  'direccion',
  'referencia',
  'distrito',
  'formaPago',
  'pagaCon',
  'ruc',
  'nota',
  'consentimiento',
];

export type ErroresFormulario = Partial<Record<CampoFormulario, string>>;

export const LARGO_NOMBRE = 80;
export const LARGO_DIRECCION = 200;
export const LARGO_RUC = 11;

export const FORMULARIO_VACIO: DatosFormulario = {
  modalidad: null,
  nombre: '',
  celular: '',
  direccion: '',
  referencia: '',
  distrito: '',
  formaPago: null,
  pagaCon: '',
  conFactura: false,
  ruc: '',
  nota: '',
  consentimiento: false,
  recordar: false,
};

/** Las modalidades que la sucursal tiene: con una sola, el formulario arranca ya decidido (`PRODUCT.md`). */
export function modalidadesDe(
  condiciones: Pick<CondicionesPedido, 'recojo' | 'envio'>,
): Modalidad[] {
  return [
    ...(condiciones.recojo ? (['RECOJO'] as const) : []),
    ...(condiciones.envio ? (['ENVIO'] as const) : []),
  ];
}

export const NOMBRE_DE_MODALIDAD: Record<Modalidad, string> = {
  RECOJO: 'Para recoger',
  ENVIO: 'Delivery',
};

export const NOMBRE_DE_FORMA_DE_PAGO: Record<FormaPagoPedido, string> = {
  EFECTIVO: 'Efectivo',
  YAPE: 'Yape',
  PLIN: 'Plin',
  TARJETA: 'Tarjeta',
};

// ---------------------------------------------------------------------------------------------------
// Máscaras: lo que se ve no es lo que se envía
// ---------------------------------------------------------------------------------------------------

/**
 * Lo que el cliente escribió o pegó, reducido a los dígitos del celular (9 como máximo): "+51 987 111 222" y
 * "987-111-222" dan lo mismo, y el navegador puede autorrellenar con el prefijo del país sin romper nada.
 */
export function digitosDeCelular(texto: string): string {
  let digitos = texto.replace(/\D/g, '');
  if (digitos.startsWith('0051')) digitos = digitos.slice(4);
  else if (digitos.length > 9 && digitos.startsWith('51')) digitos = digitos.slice(2);
  return digitos.slice(0, 9);
}

/** "987111222" → "987 111 222" (a medio escribir también: "9871" → "987 1"). */
export function celularConMascara(digitos: string): string {
  return [digitos.slice(0, 3), digitos.slice(3, 6), digitos.slice(6, 9)].filter(Boolean).join(' ');
}

/** Solo dígitos, hasta 11: el RUC. */
export function digitosDeRuc(texto: string): string {
  return texto.replace(/\D/g, '').slice(0, LARGO_RUC);
}

/**
 * "100", "100.5" o "100,50" → "100.00"/"100.50"; `null` si no es un monto en soles de 0.01 en adelante
 * (la misma forma que acepta la API: hasta 8 enteros y 2 decimales).
 */
export function montoEscrito(texto: string): string | null {
  const limpio = texto.trim().replace(',', '.').replace(/\s/g, '');
  const partes = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(limpio);
  if (!partes) return null;
  const decimales = (partes[2] ?? '').padEnd(2, '0');
  if (!/[1-9]/.test(`${partes[1]}${decimales}`)) return null;
  return `${partes[1]!.replace(/^0+(?=\d)/, '')}.${decimales}`;
}

// ---------------------------------------------------------------------------------------------------
// Validación (criterio 97): las reglas de `packages/dominio`
// ---------------------------------------------------------------------------------------------------

export const MENSAJES = {
  modalidad: 'Elige cómo quieres tu pedido',
  nombre: 'Escribe tu nombre',
  celular: 'Escribe un celular de 9 dígitos',
  direccion: 'Escribe tu dirección',
  referencia: 'Escribe una referencia para encontrarte',
  distrito: 'Elige tu distrito',
  formaPago: 'Elige cómo vas a pagar',
  pagaConFormato: 'Escribe un monto en soles, por ejemplo 100',
  pagaConInsuficiente: 'Lo que escribiste no alcanza para pagar el pedido.',
  ruc: 'Escribe un RUC válido de 11 dígitos',
  consentimiento: 'Acepta el uso de tus datos para enviar tu pedido',
} as const;

const COMO_SE_DICE: Partial<Record<CampoFormulario, string>> = {
  modalidad: 'cómo quieres tu pedido',
  nombre: 'tu nombre',
  celular: 'tu celular',
  direccion: 'tu dirección',
  referencia: 'una referencia',
  distrito: 'tu distrito',
  formaPago: 'cómo pagas',
  pagaCon: 'con cuánto pagas',
  ruc: 'tu RUC',
};

/** "tu nombre, tu celular y cómo pagas". */
function enumerar(partes: readonly string[]): string {
  if (partes.length <= 1) return partes.join('');
  return `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;
}

/**
 * Por qué "Enviar pedido" está apagado, en una frase (nunca un botón apagado sin motivo). `null` si se puede enviar.
 * El consentimiento solo se dice cuando es lo único que falta: la casilla puede estar al fondo de una pantalla larga.
 */
export function motivoDeBloqueo(
  errores: ErroresFormulario,
  {
    hayProblemasEnLineas,
    faltaElMinimo,
  }: { hayProblemasEnLineas: boolean; faltaElMinimo: boolean },
): string | null {
  if (hayProblemasEnLineas) return 'Vuelve a la carta y quita lo que ya no está disponible.';
  const pendientes = ORDEN_DE_CAMPOS.flatMap((campo) =>
    errores[campo] !== undefined && COMO_SE_DICE[campo] !== undefined ? [COMO_SE_DICE[campo]!] : [],
  );
  if (pendientes.length > 0) return `Revisa ${enumerar(pendientes)}.`;
  if (faltaElMinimo) return 'Agrega más platos para llegar al pedido mínimo del delivery.';
  if (errores.consentimiento) return `${MENSAJES.consentimiento}.`;
  return null;
}

// ---------------------------------------------------------------------------------------------------
// Lo que viaja a la API (criterio 98)
// ---------------------------------------------------------------------------------------------------

/** El pedido sin su `id` (que se genera al pulsar y se conserva en los reintentos). */
export type CuerpoDelPedido = PedidoWebEntrada extends infer T
  ? T extends unknown
    ? Omit<T, 'id'>
    : never
  : never;

/**
 * El cuerpo de `POST …/pedidos` (criterio 16): `RECOJO` no lleva `entrega`; el distrito solo viaja con
 * `POR_DISTRITO`; "paga con" solo con efectivo; el RUC solo si pidió factura. Se supone que `validarFormulario` ya
 * no encontró nada.
 */
export function cuerpoDelPedido(
  datos: DatosFormulario,
  lineas: readonly LineaPedido[],
  condiciones: Pick<CondicionesPedido, 'costoEnvio'>,
): CuerpoDelPedido {
  const nota = datos.nota.trim();
  const pagaCon = datos.formaPago === 'EFECTIVO' ? montoEscrito(datos.pagaCon) : null;
  const comun = {
    lineas: lineas.map((l) => {
      const observacion = l.observacion.trim();
      return {
        productoId: l.productoId,
        modificadorIds: l.modificadorIds,
        cantidad: l.cantidad,
        ...(observacion === '' ? {} : { observacion }),
      };
    }),
    cliente: { nombre: datos.nombre.trim(), telefono: datos.celular },
    pago: { forma: datos.formaPago!, ...(pagaCon === null ? {} : { pagaCon }) },
    ...(datos.conFactura ? { ruc: datos.ruc } : {}),
    ...(nota === '' ? {} : { nota }),
    consentimiento: datos.consentimiento,
  };
  if (datos.modalidad === 'ENVIO') {
    return {
      tipo: 'ENVIO',
      ...comun,
      entrega: {
        direccion: datos.direccion.trim(),
        referencia: datos.referencia.trim(),
        ...(condiciones.costoEnvio.modo === 'POR_DISTRITO' ? { distrito: datos.distrito } : {}),
      },
    };
  }
  return { tipo: 'RECOJO', ...comun };
}

/**
 * Dos cuerpos que piden lo mismo tienen la misma firma: así un reintento conserva el `id` y un cambio lo renueva.
 * Un hash (`SHA-256`, criterio 97): la firma se guarda en `localStorage` mientras el envío no termina (`lib/pedido-web.ts`,
 * `guardarEnvioPendiente`), y esa pantalla no tiene el consentimiento de "Recordar mis datos" para guardar nombre,
 * celular o dirección en claro — solo compararla por igualdad, nunca leerla de vuelta.
 */
export async function firmaDelPedido(cuerpo: CuerpoDelPedido): Promise<string> {
  const datos = new TextEncoder().encode(JSON.stringify(cuerpo));
  const hash = await crypto.subtle.digest('SHA-256', datos);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------------------------------
// Lo que se le dice al cliente (criterio 98; `DESIGN.md`, "Avisos y estados del pedido web")
// ---------------------------------------------------------------------------------------------------

/** Un aviso arriba del formulario: el problema en palabras con su icono (nunca un código). */
export interface AvisoDeFormulario {
  tono: TonoDeAviso;
  icono: NombreDeIcono;
  texto: string;
  /** `alert` para un error de envío; `status` para un estado (sin conexión). */
  rol: 'alert' | 'status';
  /** El aviso invita a ver el pedido que ya está esperando (`PEDIDO_PENDIENTE`). */
  conEnlaceAlPedido?: boolean;
  /** El aviso invita a volver a la carta a corregir lo que se rechazó. */
  conEnlaceALaCarta?: boolean;
}

export const AVISO_SIN_CONEXION: AvisoDeFormulario = {
  tono: 'aviso',
  icono: 'sin-red',
  texto: 'Sin conexión. Lo enviaremos cuando vuelva.',
  rol: 'status',
};

export const AVISO_REINTENTO_AGOTADO: AvisoDeFormulario = {
  tono: 'error',
  icono: 'alerta',
  texto: 'Inténtalo otra vez en un momento. Si sigue igual, escríbele por WhatsApp al local.',
  rol: 'alert',
};

const AVISO_GENERICO: AvisoDeFormulario = {
  tono: 'error',
  icono: 'alerta',
  texto: 'No pudimos enviar tu pedido. Escríbele por WhatsApp al local.',
  rol: 'alert',
};

export interface Rechazo {
  aviso: AvisoDeFormulario | null;
  /** Lo que se dice debajo de cada campo. */
  campos: ErroresFormulario;
  /** Líneas rechazadas por la carta: posición en el pedido → motivo en palabras. */
  lineas: Map<number, string>;
  /** `PEDIDO_MINIMO`: la frase de la API, que va junto al resumen. */
  minimo: string | null;
}

/** El nombre de cada campo de la API (`cliente.telefono`…) en el formulario. */
const CAMPO_DE_LA_API: Record<string, CampoFormulario> = {
  tipo: 'modalidad',
  'cliente.nombre': 'nombre',
  'cliente.telefono': 'celular',
  'entrega.direccion': 'direccion',
  'entrega.referencia': 'referencia',
  'entrega.distrito': 'distrito',
  'pago.forma': 'formaPago',
  'pago.pagaCon': 'pagaCon',
  ruc: 'ruc',
  nota: 'nota',
  consentimiento: 'consentimiento',
};

const objeto = (dato: unknown): dato is Record<string, unknown> =>
  typeof dato === 'object' && dato !== null;

/**
 * Un rechazo final de la API (4xx) dicho en palabras, en el lugar que corresponde: arriba del formulario, junto al
 * campo o sobre la línea. El consentimiento no es un aviso: se le marca a la casilla.
 */
export function traducirRechazo(
  error: ErrorApi,
  nombreDeOpcion: (id: string) => string | undefined,
): Rechazo {
  const vacio: Rechazo = { aviso: null, campos: {}, lineas: new Map(), minimo: null };
  const arriba = (aviso: AvisoDeFormulario): Rechazo => ({ ...vacio, aviso });
  const campo = (nombre: CampoFormulario, texto: string): Rechazo => ({
    ...vacio,
    campos: { [nombre]: texto },
  });

  switch (error.codigo) {
    case 'FUERA_DE_HORARIO':
      return arriba({
        tono: 'aviso',
        icono: 'reloj',
        texto: 'El local acaba de cerrar. Vuelve a pedir en su horario.',
        rol: 'alert',
      });
    case 'PEDIDOS_NO_DISPONIBLES':
      return arriba({
        tono: 'info',
        icono: 'campana-apagada',
        texto: 'El local dejó de recibir pedidos por la web. Escríbele por WhatsApp.',
        rol: 'alert',
      });
    case 'PEDIDO_PENDIENTE':
      return arriba({
        tono: 'info',
        icono: 'reloj',
        texto:
          'Ya tienes un pedido esperando confirmación con este celular. Escríbenos por WhatsApp si quieres cambiarlo.',
        rol: 'alert',
        conEnlaceAlPedido: true,
      });
    case 'DEMASIADOS_PEDIDOS':
      return arriba({
        tono: 'aviso',
        icono: 'reloj',
        texto: `Enviaste varios pedidos seguidos. Espera ${esperaEnPalabras(error.reintentarEnSegundos)} y vuelve a intentarlo.`,
        rol: 'alert',
      });
    case 'CONSENTIMIENTO_REQUERIDO':
      return campo('consentimiento', MENSAJES.consentimiento);
    case 'MODALIDAD_NO_DISPONIBLE':
      return campo(
        'modalidad',
        'Ese local ya no ofrece esa opción. Elige «Para recoger» o «Delivery».',
      );
    case 'DISTRITO_SIN_COBERTURA':
      return campo('distrito', 'No llegamos a ese distrito. Elige otro o escríbele por WhatsApp.');
    case 'PEDIDO_MINIMO':
      return { ...vacio, minimo: error.message };
    case 'PAGA_CON_INSUFICIENTE':
      return campo('pagaCon', MENSAJES.pagaConInsuficiente);
    case 'MONTO_FUERA_DE_RANGO':
      return arriba({
        tono: 'error',
        icono: 'alerta',
        texto: 'Tu pedido es demasiado grande. Quita algo e inténtalo otra vez.',
        rol: 'alert',
        conEnlaceALaCarta: true,
      });
  }

  const lineas = rechazosDeLineas(error.cuerpo, nombreDeOpcion);
  if (error.estado === 422 && lineas.size > 0) {
    return {
      ...vacio,
      lineas,
      aviso: {
        tono: 'error',
        icono: 'alerta',
        texto: 'Hay platos que ya no se pueden pedir. Vuelve a la carta y revisa tu pedido.',
        rol: 'alert',
        conEnlaceALaCarta: true,
      },
    };
  }

  // 400 o 422 con los campos que falló: el mensaje que la API da en palabras, junto a su campo.
  const campos: ErroresFormulario = {};
  const delCuerpo =
    objeto(error.cuerpo) && Array.isArray(error.cuerpo.campos) ? error.cuerpo.campos : [];
  for (const dato of delCuerpo) {
    if (!objeto(dato) || typeof dato.campo !== 'string' || typeof dato.mensaje !== 'string')
      continue;
    const nombre = CAMPO_DE_LA_API[dato.campo];
    if (nombre !== undefined) campos[nombre] = dato.mensaje;
  }
  if (Object.keys(campos).length > 0) return { ...vacio, campos };

  if (error.estado === 404) {
    return arriba({
      tono: 'error',
      icono: 'alerta',
      texto: 'Esta carta ya no está disponible.',
      rol: 'alert',
    });
  }
  return arriba(AVISO_GENERICO);
}
