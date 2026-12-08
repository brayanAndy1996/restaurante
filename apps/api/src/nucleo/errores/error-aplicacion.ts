import { HttpException } from '@nestjs/common';
import type {
  CampoError,
  CodigoError,
  ErrorRespuesta,
  SeQuita,
  UsadoEn,
} from '@restaurante/contratos';
import type { EstadoLlamado, EstadoOrden, MedioPago } from '@restaurante/dominio';
import type { ZodError } from 'zod';

/**
 * Datos extra de un 409: de la carta (historia 003, criterios 10b y 10c), `usadoEn` solo en `EN_USO` de un cambio
 * de tipo y `seQuita` solo en `CONFIRMACION_REQUERIDA`; de los pedidos (historia 004, criterios 11 y 29),
 * `ordenId` en `MESA_OCUPADA` (la orden que ocupa la mesa) y en `ORDEN_NO_ABIERTA` cuando la orden se unió a otra.
 */
export interface DetalleDeError {
  usadoEn?: UsadoEn;
  seQuita?: SeQuita;
  ordenId?: string;
  /** Solo en `LLAMADO_TOMADO` (historia 005, criterio 43): quién ya está atendiendo el llamado. */
  atendidoPor?: { id: string; nombre: string };
  /**
   * Solo en `LLAMADO_CERRADO` (historia 005, criterios 44 y 53): el estado en que quedó el llamado; y en `PEDIDO_CERRADO`
   * (historia 008, criterios 42, 43 y 47): el estado en que quedó la orden del pedido.
   */
  estado?: EstadoLlamado | EstadoOrden;
  /** Solo en `YA_REEMPLAZADO` (historia 006, criterio 134): el comprobante que ya reemplazó al rechazado. */
  comprobanteId?: string;
  /** Solo en `TURNO_YA_ABIERTO` (historia 006, criterio 26): el turno que ya está abierto. */
  turnoId?: string;
  /** Solo en `RUC_NO_ENCONTRADO` (historia 006, criterio 139): el instante de la carga activa del padrón. */
  padronAl?: string;
  /** Solo en `CUENTA_CAMBIO` (historia 006, criterio 49): la versión actual de la cuenta. */
  version?: number;
  /** Solo en `CIERRE_BLOQUEADO` (historia 006, criterio 33): cuántas órdenes siguen abiertas. */
  ordenes?: number;
  /** Solo en `DIFERENCIA_SIN_MOTIVO` (historia 006, criterios 31 y 32): los medios que no cuadran, sin montos. */
  diferencias?: { medio: MedioPago }[];
  /** Solo en `STOCK_INSUFICIENTE` (historia 007, criterios 6 y 12): lo que no alcanza, ordenado por nombre. */
  faltantes?: NonNullable<ErrorRespuesta['faltantes']>;
  /** Solo en `PEDIDO_MINIMO` (historia 008, criterio 19): lo que falta para el pedido mínimo, con 2 decimales. */
  faltante?: string;
  /** Solo en `PEDIDO_CERRADO` (historia 008, criterio 42): quién confirmó el pedido, si lo confirmó otra persona. */
  confirmadoPor?: { id: string; nombre: string };
}

/** Opciones de un `ErrorAplicacion` que no son parte de su respuesta HTTP. */
export interface OpcionesDeError {
  /** Ver `ErrorAplicacion.conservarCambios`. */
  conservarCambios?: boolean;
}

/** Error de negocio con código estable; el filtro global lo responde como `{ codigo, mensaje, campos? }`. */
export class ErrorAplicacion extends HttpException {
  /**
   * Solo de lectura y fijado al construir el error (opción `conservarCambios`), nunca después. Si es `true`, la
   * petición responde este error **pero confirma** lo que ya escribió (en lugar de revertirlo):
   * `ContextoEmpresa.ejecutar` hace `COMMIT` y la idempotencia libera la clave. Solo para el caso de que el rechazo
   * deba dejar constancia en la base, como guardar un llamado vencido al intentar atenderlo (historia 005, criterio
   * 44). Quien lo usa escribe únicamente lo que quiere conservar antes de lanzarlo: cualquier otro cambio de la
   * petición también se confirmaría. Los eventos registrados con `alConfirmar` no se publican.
   */
  readonly conservarCambios: boolean;

  constructor(
    estado: number,
    readonly codigo: CodigoError,
    mensaje: string,
    readonly campos?: CampoError[],
    /** Solo en 429 (`BLOQUEO_TEMPORAL`, `DEMASIADAS_PETICIONES`, `EXPORTACION_OCUPADA`): segundos que faltan; el filtro lo pone también en `Retry-After`. */
    readonly reintentarEnSegundos?: number,
    /** Solo en los 409 del cambio de tipo de un producto (criterios 10b y 10c de 003). */
    readonly detalle?: DetalleDeError,
    opciones: OpcionesDeError = {},
  ) {
    super(mensaje, estado);
    this.conservarCambios = opciones.conservarCambios === true;
  }
}

/** 400 DATOS_INVALIDOS a partir de un error de zod, con la lista de campos. */
export function errorDatosInvalidos(error: ZodError): ErrorAplicacion {
  const campos = error.issues.map((issue) => ({
    campo: issue.path.join('.'),
    mensaje: issue.message,
  }));
  return new ErrorAplicacion(400, 'DATOS_INVALIDOS', 'Los datos enviados no son válidos', campos);
}
