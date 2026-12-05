import {
  errorRespuestaSchema,
  type CampoError,
  type DiferenciaDeArqueo,
  type SeQuita,
  type UsadoEn,
} from '@restaurante/contratos';

/** Un producto que no alcanza en un `STOCK_INSUFICIENTE` (007, criterio 6): lo que queda y lo que se pedía. */
export interface FaltanteDeStock {
  productoId: string;
  nombre: string;
  disponible: number;
  pedido: number;
}

/** Códigos que solo existen en el cliente. */
export type CodigoCliente = 'SIN_CONEXION' | 'RESPUESTA_INVALIDA' | 'ENVIO_CANCELADO';

/** Error de una llamada a la API: siempre con estado, código y campos, listo para mostrarse. */
export class ErrorApi extends Error {
  readonly estado: number;
  readonly codigo: string;
  readonly campos: CampoError[];
  readonly reintentarEnSegundos: number | undefined;
  /** Solo en `EN_USO` de un cambio de tipo: dónde se usa el producto (003, criterio 10c). */
  readonly usadoEn: UsadoEn | undefined;
  /** Solo en `CONFIRMACION_REQUERIDA`: lo que el cambio de tipo quitaría (003, criterio 10b). */
  readonly seQuita: SeQuita | undefined;
  /** La escritura se reintentó por un corte antes de fallar: pudo haberse aplicado una vez. */
  readonly reintentada: boolean;
  /** Solo en `MESA_OCUPADA` y `ORDEN_NO_ABIERTA`: la orden que ya está abierta o a la que se unió (004). */
  readonly ordenId: string | undefined;
  /** Solo en `LLAMADO_TOMADO` (005): quién está atendiendo el llamado. */
  readonly atendidoPor: { id: string; nombre: string } | undefined;
  /** Solo en `LLAMADO_CERRADO` (005): el estado en que quedó el llamado. */
  readonly estadoDelLlamado: string | undefined;
  /** Solo en `TURNO_YA_ABIERTO` (006): el turno que ya está abierto. */
  readonly turnoId: string | undefined;
  /** Solo en `CIERRE_BLOQUEADO` (006): cuántas órdenes siguen abiertas. */
  readonly ordenes: number | undefined;
  /** Solo en `DIFERENCIA_SIN_MOTIVO` (006): lo contado y la diferencia de cada medio, sin el esperado. */
  readonly diferencias: DiferenciaDeArqueo[] | undefined;
  /** Solo en `YA_REEMPLAZADO` (006, 6b): el comprobante que ya reemplazó al rechazado. */
  readonly comprobanteId: string | undefined;
  /** Solo en `RUC_NO_ENCONTRADO` (006, 6b): el instante de la carga activa del padrón de SUNAT. */
  readonly padronAl: string | undefined;
  /** Solo en `STOCK_INSUFICIENTE` (007): lo que no alcanza, con cuánto queda de cada producto. */
  readonly faltantes: FaltanteDeStock[] | undefined;
  /** Solo en `PEDIDO_MINIMO` (008): "Te faltan S/ 12.00", en palabras. */
  readonly faltante: string | undefined;
  /** Solo en `PEDIDO_CERRADO` (008): quién ya confirmó o rechazó el pedido. */
  readonly confirmadoPor: { id: string; nombre: string } | undefined;

  constructor(datos: {
    estado: number;
    codigo: string;
    mensaje: string;
    campos?: CampoError[];
    reintentarEnSegundos?: number;
    usadoEn?: UsadoEn;
    seQuita?: SeQuita;
    reintentada?: boolean;
    ordenId?: string;
    atendidoPor?: { id: string; nombre: string };
    estadoDelLlamado?: string;
    turnoId?: string;
    ordenes?: number;
    diferencias?: DiferenciaDeArqueo[];
    comprobanteId?: string;
    padronAl?: string;
    faltantes?: FaltanteDeStock[];
    faltante?: string;
    confirmadoPor?: { id: string; nombre: string };
  }) {
    super(datos.mensaje);
    this.name = 'ErrorApi';
    this.estado = datos.estado;
    this.codigo = datos.codigo;
    this.campos = datos.campos ?? [];
    this.reintentarEnSegundos = datos.reintentarEnSegundos;
    this.usadoEn = datos.usadoEn;
    this.seQuita = datos.seQuita;
    this.reintentada = datos.reintentada ?? false;
    this.ordenId = datos.ordenId;
    this.atendidoPor = datos.atendidoPor;
    this.estadoDelLlamado = datos.estadoDelLlamado;
    this.turnoId = datos.turnoId;
    this.ordenes = datos.ordenes;
    this.diferencias = datos.diferencias;
    this.comprobanteId = datos.comprobanteId;
    this.padronAl = datos.padronAl;
    this.faltantes = datos.faltantes;
    this.faltante = datos.faltante;
    this.confirmadoPor = datos.confirmadoPor;
  }

  /** `true` si el servidor no llegó a contestar (red caída, tiempo agotado). */
  get sinConexion(): boolean {
    return this.codigo === 'SIN_CONEXION';
  }
}

/** Convierte el cuerpo de un error HTTP en un `ErrorApi`; tolera cuerpos que no son JSON. */
export function errorDeRespuesta(estado: number, cuerpo: unknown, reintentada = false): ErrorApi {
  const analizado = errorRespuestaSchema.safeParse(cuerpo);
  if (analizado.success) {
    const e = analizado.data;
    return new ErrorApi({
      estado,
      codigo: e.codigo,
      mensaje: e.mensaje,
      campos: e.campos ?? [],
      ...(e.reintentarEnSegundos === undefined
        ? {}
        : { reintentarEnSegundos: e.reintentarEnSegundos }),
      ...(e.usadoEn === undefined ? {} : { usadoEn: e.usadoEn }),
      ...(e.seQuita === undefined ? {} : { seQuita: e.seQuita }),
      ...(e.ordenId === undefined ? {} : { ordenId: e.ordenId }),
      ...(e.atendidoPor === undefined ? {} : { atendidoPor: e.atendidoPor }),
      ...(e.estado === undefined ? {} : { estadoDelLlamado: e.estado }),
      ...(e.turnoId === undefined ? {} : { turnoId: e.turnoId }),
      ...(e.ordenes === undefined ? {} : { ordenes: e.ordenes }),
      ...(e.diferencias === undefined ? {} : { diferencias: e.diferencias }),
      ...(e.comprobanteId === undefined ? {} : { comprobanteId: e.comprobanteId }),
      ...(e.padronAl === undefined ? {} : { padronAl: e.padronAl }),
      ...(e.faltantes === undefined ? {} : { faltantes: e.faltantes }),
      ...(e.faltante === undefined ? {} : { faltante: e.faltante }),
      ...(e.confirmadoPor === undefined ? {} : { confirmadoPor: e.confirmadoPor }),
      reintentada,
    });
  }
  return new ErrorApi({
    estado,
    codigo: estado >= 500 ? 'ERROR_INTERNO' : 'PETICION_INVALIDA',
    mensaje: `Respuesta inesperada (${estado})`,
    reintentada,
  });
}

/** "5 minutos", "1 minuto", "40 segundos": lo que falta para poder volver a intentar. */
export function textoDeEspera(segundos: number): string {
  if (segundos < 60) return `${Math.max(1, Math.ceil(segundos))} segundos`;
  const minutos = Math.ceil(segundos / 60);
  return minutos === 1 ? '1 minuto' : `${minutos} minutos`;
}

/**
 * Mensaje en español, en trato de "tú", que dice el problema y la salida. Nunca muestra códigos HTTP
 * ni jerga. `porCodigo` deja a cada pantalla decir algo más preciso para un código concreto.
 */
export function mensajeDeError(error: unknown, porCodigo: Record<string, string> = {}): string {
  if (!(error instanceof ErrorApi)) {
    return 'Algo salió mal. Inténtalo de nuevo.';
  }
  const propio = porCodigo[error.codigo];
  if (propio) return propio;
  switch (error.codigo) {
    case 'SIN_CONEXION':
      return 'No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.';
    case 'ENVIO_CANCELADO':
      // Ya trae el motivo en palabras ("No se envió: cambiaste de usuario.").
      return error.message;
    case 'RESPUESTA_INVALIDA':
      return 'Recibimos una respuesta que no entendemos. Actualiza la aplicación e inténtalo de nuevo.';
    case 'CREDENCIALES_INVALIDAS':
      return 'Tu usuario o contraseña no son correctos. Revisa y vuelve a intentar.';
    case 'BLOQUEO_TEMPORAL':
      return error.reintentarEnSegundos === undefined
        ? 'Hiciste demasiados intentos. Espera unos minutos y vuelve a probar.'
        : `Hiciste demasiados intentos. Vuelve a probar en ${textoDeEspera(error.reintentarEnSegundos)}.`;
    case 'FUERA_DE_HORARIO':
      return 'Ahora estás fuera de tu horario de acceso. Pide a tu administrador que lo revise.';
    case 'SESION_EXPIRADA':
      return 'Tu sesión se cerró por inactividad. Vuelve a ingresar.';
    case 'NO_AUTENTICADO':
      return 'Tu sesión ya no es válida. Vuelve a ingresar.';
    case 'CAMBIO_CONTRASENA_REQUERIDO':
      return 'Antes de seguir, cambia tu contraseña temporal.';
    case 'PROHIBIDO':
      return 'No tienes permiso para hacer esto.';
    case 'NO_ENCONTRADO':
      return 'No encontramos lo que buscas. Puede que ya no exista.';
    case 'ULTIMO_ADMINISTRADOR':
      return 'La empresa no puede quedarse sin un administrador activo. Nombra a otro antes de hacer este cambio.';
    case 'SUCURSAL_INVALIDA':
      return 'Una de las sucursales elegidas no es válida. Actualiza la pantalla e inténtalo de nuevo.';
    case 'SUCURSAL_NO_ELEGIDA':
      return 'Elige primero tu sucursal.';
    case 'DATOS_INVALIDOS':
      return 'Revisa los datos marcados e inténtalo de nuevo.';
    case 'DEMASIADAS_PETICIONES':
      return 'Hiciste muchas solicitudes seguidas. Espera un momento e inténtalo de nuevo.';
    case 'EQUIPO_NO_RECONOCIDO':
      return 'Este equipo ya no está registrado. Ingresa con tu usuario y contraseña.';
    case 'PLAN_INVALIDO':
      return 'El plan elegido no existe o está desactivado. Elige otro.';
    case 'MESA_OCUPADA':
      return 'Otra persona acaba de abrir esta mesa.';
    case 'CLAVE_IDEMPOTENCIA_REUTILIZADA':
      return 'Esta operación ya se había enviado con otros datos. Vuelve a abrir la pantalla e inténtalo de nuevo.';
    case 'CONFLICTO':
      return 'Esto choca con algo que ya existe. Revisa los datos e inténtalo de nuevo.';
    case 'REFERENCIA_INVALIDA':
      return 'Algo de lo que elegiste ya no existe o está desactivado. Actualiza la pantalla e inténtalo de nuevo.';
    case 'EN_USO':
      return 'Esto se está usando en otro lugar. Quítalo de ahí antes de desactivarlo.';
    case 'CONFIRMACION_REQUERIDA':
      return 'Este cambio necesita tu confirmación antes de aplicarse.';
    case 'FOTO_INVALIDA':
      return 'No pudimos usar esa foto. Elige otra en JPEG, PNG o WebP, de al menos 200 píxeles de lado.';
    case 'CUERPO_DEMASIADO_GRANDE':
      return 'Lo que enviaste pesa demasiado. Elige un archivo más liviano.';
    case 'TIPO_NO_SOPORTADO':
      return 'Ese tipo de archivo no se admite.';
    case 'PEDIDO_PENDIENTE':
      return 'Ya recibimos un pedido con este celular. Escríbele por WhatsApp si quiere cambiarlo.';
    case 'PEDIDO_VENCIDO':
      return 'Pasaron los 30 minutos: el pedido ya venció. No se puede confirmar ni rechazar.';
    case 'PEDIDO_CERRADO':
      return 'Este pedido ya no está pendiente. Actualizamos la pantalla.';
    case 'DISTRITO_SIN_COBERTURA':
      return 'No hacemos delivery a ese distrito.';
    case 'PEDIDO_MINIMO':
      return error.faltante ?? 'No llega al pedido mínimo para delivery.';
    case 'PAGA_CON_INSUFICIENTE':
      return 'Lo que paga no alcanza para el total.';
    case 'CONSENTIMIENTO_REQUERIDO':
      return 'Hace falta el consentimiento del cliente para guardar sus datos.';
    case 'MODALIDAD_NO_DISPONIBLE':
      return 'Esta sucursal no tiene activada esa modalidad.';
    case 'COSTO_ENVIO_REQUERIDO':
      return 'Escribe el costo del envío.';
    case 'PRODUCTO_ENVIO_NO_CONFIGURADO':
      return 'No hay un producto de envío configurado. Pide al administrador que lo elija en Ajustes › Delivery.';
    case 'CUENTA_EN_COBRO':
      return 'Esta cuenta ya está en cobro. No se puede cambiar el envío.';
    case 'ORDEN_SIN_MESA':
      return 'Este pedido no es de una mesa.';
    case 'CIERRE_BLOQUEADO':
      return 'Hay pedidos o mesas abiertas. Atiéndelos antes de cerrar la caja.';
    case 'DEMASIADOS_PEDIDOS':
      return error.reintentarEnSegundos === undefined
        ? 'Estamos recibiendo muchos pedidos. Inténtalo de nuevo en un momento.'
        : `Estamos recibiendo muchos pedidos. Vuelve a intentarlo en ${textoDeEspera(error.reintentarEnSegundos)}.`;
    case 'PEDIDOS_NO_DISPONIBLES':
      return 'Este local no está recibiendo pedidos por ahora.';
    default:
      return error.estado >= 500
        ? 'Algo falló de nuestro lado. Inténtalo de nuevo en un momento.'
        : 'No pudimos completar la acción. Inténtalo de nuevo.';
  }
}

/** Errores por campo (`DATOS_INVALIDOS`): `campo` usa puntos para anidar (`accesos.0.rol`). */
export function erroresPorCampo(error: unknown): Record<string, string> {
  if (!(error instanceof ErrorApi)) return {};
  const mapa: Record<string, string> = {};
  for (const c of error.campos) mapa[c.campo] = c.mensaje;
  return mapa;
}

/**
 * Errores de las líneas de una lista (`DATOS_INVALIDOS` con `campos` como `lineas.3.cantidadContada`): el mensaje de
 * cada línea por su posición en lo que se envió (0 es la primera). Si una línea trae varios, queda el primero. Los
 * campos que no son de una línea (`motivo`, `lineas`) no entran.
 */
export function erroresPorLinea(error: unknown, coleccion = 'lineas'): Record<number, string> {
  if (!(error instanceof ErrorApi)) return {};
  const patron = new RegExp(`^${coleccion}\\.(\\d+)(\\.|$)`);
  const mapa: Record<number, string> = {};
  for (const c of error.campos) {
    const coincide = patron.exec(c.campo);
    if (!coincide) continue;
    const indice = Number(coincide[1]);
    if (mapa[indice] === undefined) mapa[indice] = mensajeDeCampo(c.mensaje);
  }
  return mapa;
}

/** Mensajes de campo de zod que llegan en inglés: se reemplazan por uno en español que dice qué hacer. */
const PREFIJOS_EN_INGLES =
  /^(Too (small|big)|Invalid|Unrecognized|Expected|Required|String must|Number must)/i;

/**
 * Mensaje de un campo devuelto por la API (`DATOS_INVALIDOS`). Los que ya vienen en español se muestran
 * tal cual; los de las validaciones genéricas (en inglés) se cambian por un texto neutro, porque la
 * pantalla ya valida cada campo con su propio mensaje antes de enviar.
 */
export function mensajeDeCampo(mensaje: string): string {
  return PREFIJOS_EN_INGLES.test(mensaje.trim()) ? 'Revisa este dato' : mensaje;
}
