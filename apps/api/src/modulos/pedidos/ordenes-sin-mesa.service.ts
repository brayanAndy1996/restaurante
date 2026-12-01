import { Injectable } from '@nestjs/common';
import type { EnvioRespuesta, LineaEnvioEntradaValidada } from '@restaurante/contratos';
import type { CanalOrden, EstadoOrden, TipoOrden } from '@restaurante/dominio';

/** Las dos clases de orden sin mesa (historia 008): para llevar y delivery. */
export type TipoOrdenSinMesa = Extract<TipoOrden, 'PARA_LLEVAR' | 'DELIVERY'>;

/** Lo que `crearPendiente` necesita (criterio 21). */
export interface CrearPendienteEntrada {
  /** El id de la orden: el que genera el navegador del cliente. */
  id: string;
  sucursalId: string;
  tipo: TipoOrdenSinMesa;
  clienteNombre: string;
  venceEn: Date;
}

/** La orden bloqueada con `FOR UPDATE` (confirmar, rechazar, el costo de envío): su estado y sus cobros. */
export interface OrdenSinMesaBloqueada {
  estado: EstadoOrden;
  tipo: TipoOrden;
  canal: CanalOrden;
  venceEn: Date | null;
  /** Cuántos cobros tiene la orden (el puerto `COBROS`). */
  cobros: number;
}

/** Lo que `abrirYEnviar` necesita (criterio 53). */
export interface AbrirYEnviarEntrada {
  /** El id de la orden y del envío (los dos iguales). */
  id: string;
  sucursalId: string;
  tipo: TipoOrdenSinMesa;
  canal: Extract<CanalOrden, 'TELEFONO'>;
  clienteNombre: string;
  lineas: readonly LineaEnvioEntradaValidada[];
}

/** El cargo de envío vigente de una orden (el ítem del producto de envío que no se anuló). */
export interface CargoDeEnvioVigente {
  itemId: string;
  monto: string;
}

/** Filtro de `resumenes`: los estados y la ventana de tiempo de cada lista de la bandeja (criterio 33). */
export interface FiltroResumenes {
  estados: readonly EstadoOrden[];
  /** Solo las que cambiaron de estado desde este instante (la última hora de "recientes"). */
  desde?: Date;
  /** Cuántas devolver como máximo (30 en "recientes"). */
  limite?: number;
}

/** Una orden para llevar o delivery en la bandeja, con lo que `pedidoResumen` necesita de ella (criterio 33). */
export interface ResumenOrdenSinMesa {
  ordenId: string;
  numero: number;
  tipo: TipoOrdenSinMesa;
  canal: CanalOrden;
  estado: EstadoOrden;
  clienteNombre: string;
  creadoEn: Date;
  venceEn: Date | null;
  abiertaEn: Date | null;
  /** El saldo de la cuenta (por `CuentasDePedidos`); `null` si la orden no tiene cuenta (pendiente, rechazada, vencida). */
  saldo: string | null;
}

/**
 * Las órdenes sin mesa (historia 008, `plan.md` "`OrdenesSinMesaService`"): `pedidos` es dueño de `orden` y de
 * `contador_pedido`, y este servicio es la única puerta de `delivery` a ellas. Todo corre dentro de la transacción de
 * quien llama. **Firmas** de la fase A: la lógica se implementa en los grupos C2 a C4 (T9, T12 y T16).
 */
@Injectable()
export class OrdenesSinMesaService {
  /**
   * Toma el siguiente número del pedido de la sucursal en su día operativo (`contador_pedido`) e inserta la orden
   * `PENDIENTE` (criterios 21 y 22). Sin fila insertada, el id ya es de otra orden: 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
   */
  crearPendiente(entrada: CrearPendienteEntrada): Promise<{ numero: number }> {
    void entrada;
    throw new Error('No implementado');
  }

  /** Bloquea la orden (`FOR UPDATE`). 404 si no es de la sucursal activa, es de otra empresa o no es `PARA_LLEVAR` ni `DELIVERY`. */
  bloquear(ordenId: string): Promise<OrdenSinMesaBloqueada> {
    void ordenId;
    throw new Error('No implementado');
  }

  /**
   * Confirma un pedido `PENDIENTE`: la pasa a `ABIERTA` y envía sus líneas con `EnviosService.enviar` (el id del envío es
   * el de la orden, cada línea con tiempo 1 y `paraLlevar`). Si el envío lanza, nada queda guardado (criterio 38).
   */
  confirmarYEnviar(entrada: {
    ordenId: string;
    lineas: readonly LineaEnvioEntradaValidada[];
  }): Promise<EnvioRespuesta> {
    void entrada;
    throw new Error('No implementado');
  }

  /** Pasa la orden `PENDIENTE` a `RECHAZADA` (criterio 47). */
  rechazar(ordenId: string, instante: Date): Promise<void> {
    void ordenId;
    void instante;
    throw new Error('No implementado');
  }

  /** Pasa la orden `PENDIENTE` a `VENCIDA` con `descartada_en` igual a su `vence_en` (criterio 50). */
  guardarVencida(ordenId: string): Promise<void> {
    void ordenId;
    throw new Error('No implementado');
  }

  /** Registra un pedido por teléfono: la orden `ABIERTA` con su número y su envío de 004, sin cobro (criterio 53). */
  abrirYEnviar(entrada: AbrirYEnviarEntrada): Promise<{ numero: number; envio: EnvioRespuesta }> {
    void entrada;
    throw new Error('No implementado');
  }

  /**
   * Agrega el cargo de envío: un ítem del producto de envío con cantidad 1 y `monto` como precio, en un envío propio sin
   * comandas, trabajos ni movimientos de stock (criterios 39 y 60). Con cobros, 409 `CUENTA_EN_COBRO`.
   */
  agregarCargo(entrada: { ordenId: string; productoId: string; monto: string }): Promise<void> {
    void entrada;
    throw new Error('No implementado');
  }

  /** El cargo de envío vigente de la orden, o `null` si no tiene. */
  cargoVigente(ordenId: string): Promise<CargoDeEnvioVigente | null> {
    void ordenId;
    throw new Error('No implementado');
  }

  /**
   * Las órdenes `PARA_LLEVAR` y `DELIVERY` de la sucursal por estado y ventana de tiempo, con un número fijo de consultas
   * (criterio 33).
   */
  resumenes(
    sucursalId: string,
    filtro: FiltroResumenes,
    ahora: Date,
  ): Promise<ResumenOrdenSinMesa[]> {
    void sucursalId;
    void filtro;
    void ahora;
    throw new Error('No implementado');
  }
}
