import { Inject, Injectable } from '@nestjs/common';
import type { EnvioRespuesta, LineaEnvioEntradaValidada } from '@restaurante/contratos';
import {
  diaOperativo,
  type CanalOrden,
  type EstadoOrden,
  type TipoOrden,
} from '@restaurante/dominio';
import { calcularCuenta } from '@restaurante/dominio/caja';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { conMontosConsistentes } from '../../nucleo/errores/montos-inconsistentes';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { SucursalesConsultaService } from '../plataforma';
import { SesionActual } from '../seguridad';
import { cuentaDeDatos, leerDatosDeCuentas } from './cuenta-de-orden';
import { idDeClienteReutilizado, montosInconsistentes, ordenNoEncontrada } from './errores-pedidos';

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

/** Un pedido web `PENDIENTE` tomado con `FOR UPDATE` para decidir si venció (criterio 26). */
export interface PendienteBloqueado {
  ordenId: string;
  venceEn: Date;
}

/** Lo que el estado público de un pedido web necesita de su orden (criterio 32). */
export interface OrdenParaEstadoPublico {
  numero: number;
  tipo: TipoOrdenSinMesa;
  estado: EstadoOrden;
  venceEn: Date | null;
}

/**
 * Las órdenes sin mesa (historia 008, `plan.md` "`OrdenesSinMesaService`"): `pedidos` es dueño de `orden` y de
 * `contador_pedido`, y este servicio es la única puerta de `delivery` a ellas. Todo corre dentro de la transacción de
 * quien llama. Grupo C2 (T9): `crearPendiente`, `bloquear`, `guardarVencida` y lo que el pedido web público lee de la
 * orden (`pendientesDe`, `contarPendientesVigentes`, `paraEstadoPublico` y `totalesDeCuentas`). El resto son **firmas**
 * de la fase A: la lógica llega en los grupos C3 y C4 (T12 y T16).
 */
@Injectable()
export class OrdenesSinMesaService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
  ) {}

  /**
   * Toma el siguiente número del pedido de la sucursal en su día operativo (`contador_pedido`) e inserta la orden
   * `PENDIENTE` (criterios 21 y 22). Sin fila insertada, el id ya es de otra orden: 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
   *
   * El número se toma con una sola sentencia atómica (como `LlamadosMostrador` de 006): crea la fila del día con 1 o
   * suma 1 a la que ya existe. La fila queda bloqueada hasta que la transacción termina, así las creaciones de la misma
   * sucursal y día se turnan, y una creación revertida no consume el número. Un pedido rechazado o vencido no lo
   * devuelve (deja un hueco). La orden nace sin mozo, con 1 comensal y `abierta_en` igual a su creación (la columna es
   * obligatoria; al confirmar se reemplaza por el instante de la confirmación).
   */
  async crearPendiente(entrada: CrearPendienteEntrada): Promise<{ numero: number }> {
    const empresaId = this.contexto.empresaActual();
    const ahora = this.reloj.ahora();
    const id = entrada.id.toLowerCase();
    const horaCorte = await this.sucursales.horaCorte(entrada.sucursalId);
    const dia = diaOperativo(ahora, horaCorte ?? '00:00');
    const [contador] = await this.conexion.query<{ ultimo: number }>(
      `INSERT INTO contador_pedido (empresa_id, sucursal_id, dia_operativo, ultimo, creado_en, actualizado_en)
       VALUES ($1, $2, $3::date, 1, $4, $4)
       ON CONFLICT (empresa_id, sucursal_id, dia_operativo)
       DO UPDATE SET ultimo = contador_pedido.ultimo + 1, actualizado_en = EXCLUDED.actualizado_en
       RETURNING ultimo`,
      { bind: [empresaId, entrada.sucursalId, dia, ahora], type: QueryTypes.SELECT },
    );
    const numero = contador!.ultimo;
    const insertada = await this.conexion.query<{ id: string }>(
      `INSERT INTO orden (id, empresa_id, sucursal_id, tipo, canal, estado, mozo_id, comensales, abierta_en,
                          sin_consumo, version, vence_en, cliente_nombre, numero_pedido, dia_operativo_pedido,
                          creado_en, actualizado_en)
       VALUES ($1, $2, $3, $4, 'WEB', 'PENDIENTE', NULL, 1, $5, false, 1, $6, $7, $8, $9::date, $5, $5)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      {
        bind: [
          id,
          empresaId,
          entrada.sucursalId,
          entrada.tipo,
          ahora,
          entrada.venceEn,
          entrada.clienteNombre,
          numero,
          dia,
        ],
        type: QueryTypes.SELECT,
      },
    );
    // El `id` ya es de otra orden de la empresa (de un pedido distinto, por teléfono, de una mesa…): no es una réplica.
    if (insertada.length === 0) throw idDeClienteReutilizado();
    return { numero };
  }

  /**
   * Bloquea la orden (`FOR UPDATE`). 404 si no es de la sucursal activa, es de otra empresa o no es `PARA_LLEVAR` ni
   * `DELIVERY`: los tres dan el mismo cuerpo.
   */
  async bloquear(ordenId: string): Promise<OrdenSinMesaBloqueada> {
    const sucursalId = this.sesion.sucursalActiva();
    const filas = await this.conexion.query<{
      estado: EstadoOrden;
      tipo: TipoOrden;
      canal: CanalOrden;
      vence_en: Date | null;
      cobros: number;
    }>(
      `SELECT estado, tipo, canal, vence_en, cobros FROM orden
        WHERE id = $1 AND sucursal_id = $2 AND tipo IN ('PARA_LLEVAR', 'DELIVERY') FOR UPDATE`,
      { bind: [ordenId, sucursalId], type: QueryTypes.SELECT },
    );
    const fila = filas[0];
    if (fila === undefined) throw ordenNoEncontrada();
    return {
      estado: fila.estado,
      tipo: fila.tipo,
      canal: fila.canal,
      venceEn: fila.vence_en === null ? null : new Date(fila.vence_en),
      cobros: fila.cobros,
    };
  }

  /**
   * De las órdenes dadas, las que siguen `PENDIENTE` con su `vence_en`, bloqueadas con `FOR UPDATE` en orden de id
   * (criterio 26: quien guarda un vencido y quien confirma o rechaza se turnan por la misma orden). Una orden que otro
   * confirmó o rechazó mientras tanto ya no aparece.
   */
  async pendientesDe(ordenIds: readonly string[]): Promise<PendienteBloqueado[]> {
    if (ordenIds.length === 0) return [];
    const filas = await this.conexion.query<{ id: string; vence_en: Date }>(
      `SELECT id, vence_en FROM orden
        WHERE id = ANY($1::uuid[]) AND estado = 'PENDIENTE' ORDER BY id FOR UPDATE`,
      { bind: [[...ordenIds]], type: QueryTypes.SELECT },
    );
    return filas.map((f) => ({ ordenId: f.id, venceEn: new Date(f.vence_en) }));
  }

  /**
   * Cuántos pedidos `PENDIENTE` vigentes (`vence_en` después de `ahora`) tiene la sucursal, sin contar `excepto` (el
   * que se está creando). Usa el índice parcial de los pendientes (criterio 28).
   */
  async contarPendientesVigentes(
    sucursalId: string,
    ahora: Date,
    excepto?: string,
  ): Promise<number> {
    const [fila] = await this.conexion.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM orden
        WHERE sucursal_id = $1 AND estado = 'PENDIENTE' AND vence_en > $2
          AND ($3::uuid IS NULL OR id <> $3::uuid)`,
      { bind: [sucursalId, ahora, excepto?.toLowerCase() ?? null], type: QueryTypes.SELECT },
    );
    return fila!.n;
  }

  /**
   * Lo que el estado público necesita de la orden de un pedido web de esa sucursal (criterio 32), sin leer la sesión
   * (la ruta es pública). `null` si no existe en la sucursal, es de otra empresa o no es un pedido web para llevar o
   * delivery.
   */
  async paraEstadoPublico(
    ordenId: string,
    sucursalId: string,
  ): Promise<OrdenParaEstadoPublico | null> {
    const filas = await this.conexion.query<{
      numero_pedido: number | null;
      tipo: TipoOrdenSinMesa;
      estado: EstadoOrden;
      vence_en: Date | null;
    }>(
      `SELECT numero_pedido, tipo, estado, vence_en FROM orden
        WHERE id = $1 AND sucursal_id = $2 AND canal = 'WEB' AND tipo IN ('PARA_LLEVAR', 'DELIVERY')`,
      { bind: [ordenId, sucursalId], type: QueryTypes.SELECT },
    );
    const fila = filas[0];
    if (fila === undefined || fila.numero_pedido === null) return null;
    return {
      numero: fila.numero_pedido,
      tipo: fila.tipo,
      estado: fila.estado,
      venceEn: fila.vence_en === null ? null : new Date(fila.vence_en),
    };
  }

  /**
   * El total de la cuenta de cada orden (sus ítems vigentes menos los descuentos, con el costo de envío como un ítem más),
   * con 2 decimales, en una consulta fija (criterios 32 y 33). Una orden sin ítems tiene `"0.00"`.
   */
  async totalesDeCuentas(ordenIds: readonly string[]): Promise<Map<string, string>> {
    const ids = [...new Set(ordenIds)];
    if (ids.length === 0) return new Map();
    const datos = await leerDatosDeCuentas(this.conexion, ids);
    return new Map(
      ids.map((id): [string, string] => [
        id,
        conMontosConsistentes(`la cuenta de la orden ${id}`, montosInconsistentes, () =>
          calcularCuenta(
            cuentaDeDatos(
              datos.get(id) ?? {
                items: [],
                descuentosDeItem: [],
                descuentoCuenta: null,
                cortesias: [],
              },
            ),
          ),
        ).totales.total,
      ]),
    );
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

  /**
   * Pasa la orden `PENDIENTE` a `VENCIDA` con `descartada_en` igual a su `vence_en`, el mismo valor sin importar quién la
   * guarde (criterio 50). Solo si ya venció según el reloj de la API: un pendiente vigente nunca se guarda vencido. No
   * hace nada si la orden ya no está `PENDIENTE`.
   */
  async guardarVencida(ordenId: string): Promise<void> {
    await this.conexion.query(
      `UPDATE orden SET estado = 'VENCIDA', descartada_en = vence_en, actualizado_en = $2
        WHERE id = $1 AND estado = 'PENDIENTE' AND vence_en <= $2`,
      { bind: [ordenId, this.reloj.ahora()], type: QueryTypes.UPDATE },
    );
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
