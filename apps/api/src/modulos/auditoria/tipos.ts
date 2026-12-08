/**
 * Entrada de una fila de auditoría. El actor y el equipo no forman parte de la entrada: los pone la
 * base a partir del contexto de actor de la transacción (criterio 119). La empresa, la sesión y la
 * sucursal activa salen del contexto y del principal de la petición; la hora, del reloj de la API.
 */
export interface EntradaAuditoria {
  /** Acción de la lista cerrada de la sección (`crear_usuario`, `autorizacion_otorgada`…). */
  accion: string;
  /** Sucursal de la entidad afectada; si falta, se usa la sucursal activa de la sesión. */
  sucursalId?: string | null;
  motivo?: string | null;
  entidad?: string | null;
  entidadId?: string | null;
  /** Quien autorizó con su PIN (clave de supervisor), si hubo. */
  autorizadoPorId?: string | null;
  autorizacionId?: string | null;
  /** Antes y después de los campos cambiados, sin secretos (criterio 59). */
  detalle?: unknown;
  /**
   * Pide que la fila quede a nombre de este actor de sistema en vez del actor de la transacción, sin sesión (historia 007,
   * ronda 12: el agotado que dispara el cierre del día). La base solo lo respeta para `marcar_agotado` de un `producto` con
   * `sistema:cierre-porciones`; en cualquier otro caso lo descarta y la fila queda con el actor de la transacción.
   */
  actorSistema?: string | null;
}

/** Fila de auditoría de una operación de plataforma (la escribe `OperacionPlataforma`). */
export interface EntradaAuditoriaPlataforma {
  accion: string;
  empresaId?: string | null;
  sucursalId?: string | null;
  motivo?: string | null;
  entidad?: string | null;
  entidadId?: string | null;
  sesionId?: string | null;
  detalle?: unknown;
  /** Hora de la fila: la del reloj de la API. */
  ocurridoEn: Date;
}

/**
 * Filtro común de las lecturas del reporte de control (historia 009, criterios 33 a 38). `intervalos` trae, por cada
 * sucursal del alcance, el rango `[desde, hasta)` de instantes que ya calculó quien llama con la hora de corte de esa
 * sucursal; `acciones` son las de auditoría que cuentan (las siete de control); `usuarioId` deja los eventos en que esa
 * persona es el actor o el autorizador.
 */
export interface FiltroDeControl {
  intervalos: readonly { sucursalId: string; desde: Date; hasta: Date }[];
  acciones: readonly string[];
  usuarioId?: string;
}

/** Posición del último evento de la página anterior: la lista va por (`ocurrido_en`, `id`) de mayor a menor. */
export interface PosicionDeControl {
  ocurridoEn: Date;
  id: string;
}

/** Una fila de auditoría de control tal como está guardada (criterio 41): sin recalcular nada. */
export interface FilaDeControl {
  id: string;
  accion: string;
  ocurridoEn: Date;
  sucursalId: string | null;
  actorUsuarioId: string | null;
  actorSuperadministradorId: string | null;
  actorSistema: string | null;
  equipoId: string | null;
  autorizadoPorId: string | null;
  autorizacionId: string | null;
  motivo: string | null;
  /** La entidad afectada (`orden` en una anulación de orden, cuyo `detalle` no repite el id de la orden). */
  entidad: string | null;
  entidadId: string | null;
  detalle: Record<string, unknown> | null;
}

/** Cuántos eventos de una acción hay en el filtro y la suma de su monto (texto con 2 decimales, solo los que lo traen). */
export interface TotalDeControl {
  accion: string;
  cantidad: number;
  monto: string;
}
