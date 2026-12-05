import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { EnvioRespuesta, LineaEnvioEntradaValidada } from '@restaurante/contratos';
import {
  diaOperativo,
  excedeMontoMaximo,
  fechaLima,
  totalOrden,
  type CanalOrden,
  type EstadoOrden,
  type TipoOrden,
} from '@restaurante/dominio';
import { calcularCuenta, montoIcbperVigente, restarMontos } from '@restaurante/dominio/caja';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { conMontosConsistentes } from '../../nucleo/errores/montos-inconsistentes';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { CartaVentaService } from '../carta';
import { SucursalesConsultaService } from '../plataforma';
import { SesionActual } from '../seguridad';
import { cuentaDeDatos, leerDatosDeCuentas } from './cuenta-de-orden';
import { EnviosService } from './envios.service';
import {
  cuentaConCobrosSinCargo,
  idDeClienteReutilizado,
  montoFueraDeRango,
  montosInconsistentes,
  ordenNoEncontrada,
  pedidoYaNoPendiente,
  sinTurnoAbierto,
} from './errores-pedidos';
import { EventosPedidos } from './eventos-pedidos';
import { RegistroDeTurnos, type ResultadoDeTurnos } from './turnos';
import { VistaOrdenService } from './vista-orden';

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
  /**
   * El producto con el que se cobrará el envío, si el pedido lleva cargo: se bloquea en la misma pasada ascendente que las
   * líneas (ronda 1 de ataque, falla F2) y no después, en `agregarCargo`.
   */
  productoEnvioId?: string | null;
}

/** El cargo de envío vigente de una orden (el ítem del producto de envío que no se anuló). */
export interface CargoDeEnvioVigente {
  itemId: string;
  monto: string;
}

/**
 * Filtro de `resumenes`: los estados (los **vigentes**: un `PENDIENTE` con `vence_en` ya pasado cuenta como `VENCIDA` y uno
 * que sigue vigente, como `PENDIENTE`) y la ventana de tiempo de cada lista de la bandeja (criterio 33).
 */
export interface FiltroResumenes {
  estados: readonly EstadoOrden[];
  /** Solo las que cambiaron de estado desde este instante (la última hora de "recientes"). */
  desde?: Date;
  /** Cuántas devolver como máximo (30 en "recientes"). */
  limite?: number;
  /** `CREACION`: de la más antigua a la más nueva; `NUMERO`: por día y número del pedido; `RECIENTES`: la última en cambiar primero. */
  orden?: 'CREACION' | 'NUMERO' | 'RECIENTES';
}

/** Una orden para llevar o delivery en la bandeja, con lo que `pedidoResumen` necesita de ella (criterio 33). */
export interface ResumenOrdenSinMesa {
  ordenId: string;
  numero: number;
  tipo: TipoOrdenSinMesa;
  canal: CanalOrden;
  /** El estado vigente: un pendiente ya vencido sale `VENCIDA`. */
  estado: EstadoOrden;
  clienteNombre: string;
  creadoEn: Date;
  venceEn: Date | null;
  abiertaEn: Date | null;
  /** El total de la cuenta (por `calcularCuenta`); `null` si la orden no tiene cuenta (pendiente, rechazada, vencida). */
  total: string | null;
  /** El saldo de la cuenta (el total menos lo cobrado) en una orden abierta o cerrada; `null` en las demás. */
  saldo: string | null;
}

/** Un ítem vigente de la orden, para el detalle del pedido. */
export interface LineaVigenteDeOrden {
  itemId: string;
  productoId: string;
  nombre: string;
  modificadores: { id: string; nombre: string; precioExtra: string }[];
  cantidad: number;
  observacion: string | null;
  precioUnitario: string;
  total: string;
}

/** Lo que el detalle del pedido lee de la orden (criterio 34), todo de la orden de la sucursal activa. */
export interface OrdenSinMesaLeida {
  ordenId: string;
  numero: number;
  tipo: TipoOrdenSinMesa;
  canal: CanalOrden;
  /** El estado guardado (sin aplicar el vencimiento: lo decide `estadoVigentePedido`). */
  estado: EstadoOrden;
  creadoEn: Date;
  venceEn: Date | null;
  abiertaEn: Date | null;
  clienteNombre: string;
  /** `orden.version`: sube con todo lo que cambia la cuenta. */
  version: number;
  /** Los ítems vigentes de productos, sin el cargo de envío. */
  lineas: LineaVigenteDeOrden[];
  cargo: CargoDeEnvioVigente | null;
  /** La cuenta, si la orden es (o fue) una cuenta: abierta, en pre-cuenta, cerrada o anulada. */
  cuenta: { total: string; cobrado: string; saldo: string; subtotal: string } | null;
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
 * quien llama. Sus operaciones: `crearPendiente`, `bloquear`, `guardarVencida` y lo que el pedido web público lee de la
 * orden (`pendientesDe`, `contarPendientesVigentes`, `paraEstadoPublico` y `totalesDeCuentas`); `confirmarYEnviar`,
 * `rechazar`, `agregarCargo`, `cargoVigente`, `resumenes` y `leer` (el detalle) para la bandeja; y `abrirYEnviar` (el
 * pedido por teléfono) con `envioDe` (su réplica).
 */
@Injectable()
export class OrdenesSinMesaService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(EnviosService) private readonly envios: EnviosService,
    @Inject(CartaVentaService) private readonly carta: CartaVentaService,
    @Inject(EventosPedidos) private readonly eventos: EventosPedidos,
    @Inject(VistaOrdenService) private readonly vista: VistaOrdenService,
    @Inject(RegistroDeTurnos) private readonly turnos: RegistroDeTurnos,
  ) {}

  /**
   * Toma los turnos abiertos de la sucursal con `FOR SHARE` hasta el final de la transacción (historia 008, ronda 2 de
   * ataque adversarial, falla F6, criterio 65). Quien confirma un pedido web lo llama **antes** de `bloquear` la orden: el
   * cierre Z toma esos turnos `FOR UPDATE`, así que se serializa con la confirmación en vuelo (si la confirmación llegó
   * primero, el Z espera y después ve la orden abierta; si el Z llegó primero, la confirmación espera y al reanudar ve el
   * turno cerrado: `exigirTurno` la rechaza). Una sucursal sin ningún turno abierto no cambia nada: confirmar no exige
   * un turno, solo que no se cierre debajo de la operación.
   */
  tomarTurnos(sucursalId: string): Promise<ResultadoDeTurnos> {
    return this.turnos.bloquearAbiertos(sucursalId);
  }

  /** 409 `TURNO_CERRADO` si el cierre Z cerró el último turno mientras la operación esperaba: no queda dónde cobrar. */
  exigirTurno(turnos: ResultadoDeTurnos): void {
    if (turnos.habia > 0 && turnos.abiertos === 0) throw sinTurnoAbierto();
  }

  /**
   * Toma el siguiente número del pedido de la sucursal en su día operativo (`contador_pedido`) e inserta la orden
   * `PENDIENTE` (criterios 21 y 22). Sin fila insertada, el id ya es de otra orden: 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
   *
   * El número se toma con una sola sentencia atómica (como `LlamadosMostrador` de 006): crea la fila del día con 1 o
   * suma 1 a la que ya existe. La fila queda bloqueada hasta que la transacción termina, así las creaciones de la misma
   * sucursal y día se turnan, y una creación revertida no consume el número. Un pedido rechazado o vencido no lo
   * devuelve (deja un hueco). La orden nace sin mozo, con 1 comensal y sin `abierta_en` (se "abre" al
   * confirmarla, decisión 18; la creación queda en `creado_en`).
   */
  async crearPendiente(entrada: CrearPendienteEntrada): Promise<{ numero: number }> {
    const empresaId = this.contexto.empresaActual();
    const ahora = this.reloj.ahora();
    const id = entrada.id.toLowerCase();
    const { numero, dia } = await this.tomarNumero(entrada.sucursalId, ahora);
    const insertada = await this.conexion.query<{ id: string }>(
      `INSERT INTO orden (id, empresa_id, sucursal_id, tipo, canal, estado, mozo_id, comensales, abierta_en,
                          sin_consumo, version, vence_en, cliente_nombre, numero_pedido, dia_operativo_pedido,
                          creado_en, actualizado_en)
       VALUES ($1, $2, $3, $4, 'WEB', 'PENDIENTE', NULL, 1, NULL, false, 1, $6, $7, $8, $9::date, $5, $5)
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
    // Las mismas consultas aunque no haya órdenes: la bandeja cuenta las suyas y no deben variar con los datos.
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
              // El ICBPER vigente forma parte del total que se cobra (el saldo de la cuenta lo incluye).
              { tasaIgv: null, montoIcbper: montoIcbperVigente(fechaLima(this.reloj.ahora())) },
            ),
          ),
        ).totales.total,
      ]),
    );
  }

  /**
   * Confirma un pedido `PENDIENTE` (criterio 38): la pasa a `ABIERTA` con `abierta_en` igual al instante de la confirmación
   * y envía sus líneas con `EnviosService.enviar` (el id del envío es el de la orden, cada línea con el tiempo y el "para
   * llevar" que trae). Quien llama ya bloqueó la orden (`bloquear`) y comprobó que sigue vigente. Si el envío lanza (líneas
   * rechazadas, `STOCK_INSUFICIENTE`, `MONTO_FUERA_DE_RANGO`), la transacción se revierte entera, también el cambio de
   * estado: el pedido sigue `PENDIENTE`. El id del envío es el de la orden: un segundo envío con ese id es la réplica de
   * 004, así nunca quedan dos envíos ni dos descuentos de stock del mismo pedido.
   */
  async confirmarYEnviar(entrada: {
    ordenId: string;
    lineas: readonly LineaEnvioEntradaValidada[];
    /** El producto del cargo de envío, si lo hay: entra en la misma pasada de candados que las líneas. */
    productoEnvioId?: string | null;
  }): Promise<EnvioRespuesta> {
    const ordenId = entrada.ordenId.toLowerCase();
    const ahora = this.reloj.ahora();
    const abierta = await this.conexion.query<{ id: string }>(
      `UPDATE orden SET estado = 'ABIERTA', abierta_en = $2, version = version + 1, actualizado_en = $2
        WHERE id = $1 AND estado = 'PENDIENTE'
        RETURNING id`,
      { bind: [ordenId, ahora], type: QueryTypes.SELECT },
    );
    // Quien llama la bloqueó y la vio pendiente: que no esté es una carrera que no debería pasar; se rechaza sin cambios.
    if (abierta.length === 0) throw pedidoYaNoPendiente();
    return this.envios.enviar(
      ordenId,
      { id: ordenId, lineas: [...entrada.lineas] },
      entrada.productoEnvioId == null ? [] : [entrada.productoEnvioId],
    );
  }

  /**
   * Pasa la orden `PENDIENTE` a `RECHAZADA` con `descartada_en` igual a `instante` (criterio 47). No crea envío, ítems,
   * comandas ni movimientos de stock y no devuelve el número del pedido. Quien llama ya la bloqueó.
   */
  async rechazar(ordenId: string, instante: Date): Promise<void> {
    const rechazada = await this.conexion.query<{ id: string }>(
      `UPDATE orden SET estado = 'RECHAZADA', descartada_en = $2, actualizado_en = $2
        WHERE id = $1 AND estado = 'PENDIENTE'
        RETURNING id`,
      { bind: [ordenId.toLowerCase(), instante], type: QueryTypes.SELECT },
    );
    if (rechazada.length === 0) throw pedidoYaNoPendiente();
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

  /**
   * Registra un pedido por teléfono (criterio 53): toma el número del pedido, crea la orden `ABIERTA` de canal `TELEFONO`
   * (sin mozo, 1 comensal, `abierta_en` igual a ahora, `cliente_nombre`, sin vencimiento) y envía sus líneas con el envío de
   * 004 (`EnviosService.enviar`, con el id del envío igual al de la orden; cada línea con el tiempo y el "para llevar" que
   * trae). Todo en la transacción de quien llama: si el envío lanza (líneas rechazadas, `STOCK_INSUFICIENTE`,
   * `MONTO_FUERA_DE_RANGO`) o algo falla después (el cargo, el "paga con"), la orden, el número, el envío, las comandas y la
   * llamada al inventario se revierten juntos y el número no se consume. La réplica por `id` la resuelve quien llama antes de
   * abrir nada: un `id` que ya es de otra orden es 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
   */
  async abrirYEnviar(
    entrada: AbrirYEnviarEntrada,
  ): Promise<{ numero: number; envio: EnvioRespuesta }> {
    // El turno `FOR SHARE` antes que el número y la orden (ronda 2, falla F6): el cierre Z se serializa con este registro.
    this.exigirTurno(await this.tomarTurnos(entrada.sucursalId));
    const empresaId = this.contexto.empresaActual();
    const ahora = this.reloj.ahora();
    const id = entrada.id.toLowerCase();
    const { numero, dia } = await this.tomarNumero(entrada.sucursalId, ahora);
    const insertada = await this.conexion.query<{ id: string }>(
      `INSERT INTO orden (id, empresa_id, sucursal_id, tipo, canal, estado, mozo_id, comensales, abierta_en,
                          sin_consumo, version, vence_en, cliente_nombre, numero_pedido, dia_operativo_pedido,
                          creado_en, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, 'ABIERTA', NULL, 1, $6, false, 1, NULL, $7, $8, $9::date, $6, $6)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      {
        bind: [
          id,
          empresaId,
          entrada.sucursalId,
          entrada.tipo,
          entrada.canal,
          ahora,
          entrada.clienteNombre,
          numero,
          dia,
        ],
        type: QueryTypes.SELECT,
      },
    );
    // El `id` ya es de otra orden de la empresa (de un pedido distinto, web, una mesa…): no es una réplica de este.
    if (insertada.length === 0) throw idDeClienteReutilizado();
    const envio = await this.envios.enviar(
      id,
      { id, lineas: [...entrada.lineas] },
      entrada.productoEnvioId == null ? [] : [entrada.productoEnvioId],
    );
    return { numero, envio };
  }

  /**
   * El envío de 004 de la orden tal como salió (el que lleva el id de la orden): la réplica de un pedido por teléfono
   * (criterio 56) lo arma igual que la primera vez, sin crear nada. 404 si la orden no es de la sucursal activa.
   */
  envioDe(ordenId: string): Promise<EnvioRespuesta> {
    return this.vista.armarEnvio(ordenId.toLowerCase(), this.sesion.sucursalActiva());
  }

  /**
   * El siguiente número del pedido de la sucursal en su día operativo (`contador_pedido`): una sola sentencia atómica que
   * crea la fila del día con 1 o suma 1 a la que ya existe, como `LlamadosMostrador` de 006. La fila queda bloqueada hasta
   * que la transacción termina: las creaciones de la sucursal y el día se turnan y una revertida no consume el número.
   */
  private async tomarNumero(
    sucursalId: string,
    ahora: Date,
  ): Promise<{ numero: number; dia: string }> {
    const empresaId = this.contexto.empresaActual();
    const horaCorte = await this.sucursales.horaCorte(sucursalId);
    const dia = diaOperativo(ahora, horaCorte ?? '00:00');
    const [contador] = await this.conexion.query<{ ultimo: number }>(
      `INSERT INTO contador_pedido (empresa_id, sucursal_id, dia_operativo, ultimo, creado_en, actualizado_en)
       VALUES ($1, $2, $3::date, 1, $4, $4)
       ON CONFLICT (empresa_id, sucursal_id, dia_operativo)
       DO UPDATE SET ultimo = contador_pedido.ultimo + 1, actualizado_en = EXCLUDED.actualizado_en
       RETURNING ultimo`,
      { bind: [empresaId, sucursalId, dia, ahora], type: QueryTypes.SELECT },
    );
    return { numero: contador!.ultimo, dia };
  }

  /**
   * Agrega el cargo de envío (criterios 39 y 60): un ítem del producto de envío con cantidad 1 y `monto` como precio, en
   * un envío propio sin comandas, sin trabajos de impresión y sin movimientos de stock (el producto es `SIN_CONTROL` y sin
   * estación, así que no hay partes para el inventario). La línea la arma `CartaVentaService.prepararCargo` (409
   * `PRODUCTO_ENVIO_NO_CONFIGURADO` si el producto ya no sirve). Con cobros, 409 `CUENTA_EN_COBRO`. Quien llama ya bloqueó la
   * orden (`bloquear`) y comprobó que está abierta y que no tiene ya un cargo. Sube `orden.version`; con `avisar`
   * (por defecto) registra `orden.cambio` para después de confirmar la transacción (al confirmar un pedido, el envío de 004
   * ya lo avisó).
   *
   * El envío del cargo se reconoce por su huella (`HUELLA_CARGO`): es lo que distingue al cargo de un ítem cualquiera del
   * mismo producto que alguien agregara después con el comandero.
   */
  async agregarCargo(entrada: {
    ordenId: string;
    productoId: string;
    monto: string;
    avisar?: boolean;
  }): Promise<void> {
    const empresaId = this.contexto.empresaActual();
    const ordenId = entrada.ordenId.toLowerCase();
    const ahora = this.reloj.ahora();
    const [orden] = await this.conexion.query<{ sucursal_id: string; cobros: number }>(
      'SELECT sucursal_id, cobros FROM orden WHERE id = $1',
      { bind: [ordenId], type: QueryTypes.SELECT },
    );
    if (orden === undefined) throw ordenNoEncontrada();
    if (orden.cobros > 0) throw cuentaConCobrosSinCargo();

    const linea = await this.carta.prepararCargo({
      sucursalId: orden.sucursal_id,
      productoId: entrada.productoId,
      precio: entrada.monto,
      instante: ahora,
    });

    // Con el cargo, el total de la orden no pasa del máximo (como cualquier envío).
    const existentes = await this.conexion.query<{
      precio_unitario: string;
      cantidad: number;
      cantidad_anulada: number;
    }>('SELECT precio_unitario::text, cantidad, cantidad_anulada FROM item WHERE orden_id = $1', {
      bind: [ordenId],
      type: QueryTypes.SELECT,
    });
    const total = totalOrden([
      ...existentes.map((i) => ({
        precioUnitario: i.precio_unitario,
        cantidad: i.cantidad,
        cantidadAnulada: i.cantidad_anulada,
      })),
      { precioUnitario: linea.precioUnitario, cantidad: 1, cantidadAnulada: 0 },
    ]);
    if (excedeMontoMaximo(total)) {
      throw montoFueraDeRango([
        { campo: 'costoEnvio', mensaje: 'El total de la orden supera el máximo' },
      ]);
    }

    const [siguiente] = await this.conexion.query<{ numero: number; hay_items: boolean }>(
      `SELECT coalesce(max(numero), 0) + 1 AS numero,
              EXISTS (SELECT 1 FROM item WHERE orden_id = $1) AS hay_items
         FROM envio WHERE orden_id = $1`,
      { bind: [ordenId], type: QueryTypes.SELECT },
    );
    const envioId = randomUUID();
    await this.conexion.query(
      `INSERT INTO envio (id, empresa_id, orden_id, numero, es_adicion, huella_entrada, creado_en, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
      {
        bind: [
          envioId,
          empresaId,
          ordenId,
          siguiente!.numero,
          siguiente!.hay_items,
          HUELLA_CARGO,
          ahora,
        ],
        type: QueryTypes.INSERT,
      },
    );
    await this.conexion.query(
      `INSERT INTO item (id, empresa_id, orden_id, envio_id, producto_id, nombre, tipo_producto, cantidad,
                         cantidad_anulada, precio_unitario, total, afectacion_igv, aplica_icbper, linea,
                         observacion, tiempo, para_llevar, es_adicion, estado, posicion, creado_en,
                         actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 1, 0, $8, $9, $10, $11, $12::jsonb, NULL, 1, true, $13,
               'ENVIADO', 1, $14, $14)`,
      {
        bind: [
          randomUUID(),
          empresaId,
          ordenId,
          envioId,
          linea.productoId,
          linea.nombre,
          linea.tipo,
          linea.precioUnitario,
          linea.total,
          linea.afectacionIgv,
          linea.aplicaIcbper,
          JSON.stringify(linea),
          siguiente!.hay_items,
          ahora,
        ],
        type: QueryTypes.INSERT,
      },
    );
    await this.conexion.query(
      'UPDATE orden SET version = version + 1, actualizado_en = $2 WHERE id = $1',
      {
        bind: [ordenId, ahora],
        type: QueryTypes.UPDATE,
      },
    );
    if (entrada.avisar !== false) this.eventos.ordenCambio(orden.sucursal_id, ordenId);
  }

  /** El cargo de envío vigente de la orden (su ítem sin anular), o `null` si no tiene. */
  async cargoVigente(ordenId: string): Promise<CargoDeEnvioVigente | null> {
    const filas = await this.conexion.query<{ id: string; precio_unitario: string }>(
      `SELECT i.id, i.precio_unitario::text AS precio_unitario
         FROM item i JOIN envio e ON e.id = i.envio_id AND e.empresa_id = i.empresa_id
        WHERE i.orden_id = $1 AND e.huella_entrada = $2 AND i.cantidad > i.cantidad_anulada
        ORDER BY e.numero LIMIT 1`,
      { bind: [ordenId.toLowerCase(), HUELLA_CARGO], type: QueryTypes.SELECT },
    );
    const fila = filas[0];
    return fila === undefined ? null : { itemId: fila.id, monto: fila.precio_unitario };
  }

  /**
   * Las órdenes `PARA_LLEVAR` y `DELIVERY` de la sucursal con los estados **vigentes** del filtro, con un número fijo de
   * consultas (una para las órdenes y tres para las cuentas, sin importar cuántas sean; criterio 33). Un `PENDIENTE` cuyo
   * `vence_en` ya pasó cuenta como `VENCIDA` (sin escribir nada). Cada una trae el total y el saldo de su cuenta si la
   * tiene.
   */
  async resumenes(
    sucursalId: string,
    filtro: FiltroResumenes,
    ahora: Date,
  ): Promise<ResumenOrdenSinMesa[]> {
    const orden = {
      CREACION: 'x.creado_en, x.id',
      NUMERO: 'x.dia_operativo_pedido, x.numero_pedido, x.id',
      RECIENTES: 'x.cambio_en DESC, x.id DESC',
    }[filtro.orden ?? 'CREACION'];
    const filas = await this.conexion.query<{
      id: string;
      numero_pedido: number;
      tipo: TipoOrdenSinMesa;
      canal: CanalOrden;
      estado: EstadoOrden;
      cliente_nombre: string | null;
      creado_en: Date;
      vence_en: Date | null;
      abierta_en: Date | null;
      monto_cobrado: string;
    }>(
      `SELECT x.id, x.numero_pedido, x.tipo, x.canal, x.estado, x.cliente_nombre, x.creado_en, x.vence_en,
              x.abierta_en, x.monto_cobrado::text AS monto_cobrado
         FROM (SELECT o.id, o.numero_pedido, o.dia_operativo_pedido, o.tipo, o.canal, o.cliente_nombre, o.creado_en,
                      o.vence_en, o.abierta_en, o.monto_cobrado,
                      CASE WHEN o.estado = 'PENDIENTE' AND o.vence_en <= $2 THEN 'VENCIDA' ELSE o.estado END AS estado,
                      coalesce(o.descartada_en, o.cerrada_en, o.anulada_en, o.vence_en) AS cambio_en
                 FROM orden o
                WHERE o.sucursal_id = $1 AND o.tipo IN ('PARA_LLEVAR', 'DELIVERY')
                  AND o.numero_pedido IS NOT NULL) x
        WHERE x.estado = ANY($3::text[])
          AND ($4::timestamptz IS NULL OR x.cambio_en >= $4)
        ORDER BY ${orden}
        LIMIT $5`,
      {
        bind: [sucursalId, ahora, [...filtro.estados], filtro.desde ?? null, filtro.limite ?? 1000],
        type: QueryTypes.SELECT,
      },
    );
    const conCuenta = filas.filter((f) => ESTADOS_CON_CUENTA.includes(f.estado));
    const totales = await this.totalesDeCuentas(conCuenta.map((f) => f.id));
    return filas.map((f): ResumenOrdenSinMesa => {
      const total = totales.get(f.id) ?? null;
      const saldoVisible =
        f.estado === 'ABIERTA' || f.estado === 'EN_PRECUENTA' || f.estado === 'CERRADA';
      return {
        ordenId: f.id,
        numero: f.numero_pedido,
        tipo: f.tipo,
        canal: f.canal,
        estado: f.estado,
        clienteNombre: f.cliente_nombre ?? '',
        creadoEn: new Date(f.creado_en),
        venceEn: f.vence_en === null ? null : new Date(f.vence_en),
        abiertaEn: f.abierta_en === null ? null : new Date(f.abierta_en),
        total,
        saldo:
          total === null || !saldoVisible
            ? null
            : conMontosConsistentes(`el saldo de la orden ${f.id}`, montosInconsistentes, () =>
                restarMontos(total, f.monto_cobrado),
              ),
      };
    });
  }

  /**
   * Lo que el detalle del pedido lee de la orden de la sucursal activa (criterio 34): el estado guardado, los ítems vigentes
   * (sin el cargo de envío), el cargo y la cuenta. `null` si la orden no es de la sucursal, es de otra empresa o no es un
   * pedido para llevar o delivery (los tres dan el mismo 404 a quien llama). No bloquea.
   */
  async leer(ordenId: string): Promise<OrdenSinMesaLeida | null> {
    const sucursalId = this.sesion.sucursalActiva();
    const id = ordenId.toLowerCase();
    const filas = await this.conexion.query<{
      numero_pedido: number | null;
      tipo: TipoOrdenSinMesa;
      canal: CanalOrden;
      estado: EstadoOrden;
      cliente_nombre: string | null;
      creado_en: Date;
      vence_en: Date | null;
      abierta_en: Date | null;
      version: number;
      monto_cobrado: string;
    }>(
      `SELECT numero_pedido, tipo, canal, estado, cliente_nombre, creado_en, vence_en, abierta_en, version,
              monto_cobrado::text AS monto_cobrado
         FROM orden
        WHERE id = $1 AND sucursal_id = $2 AND tipo IN ('PARA_LLEVAR', 'DELIVERY')`,
      { bind: [id, sucursalId], type: QueryTypes.SELECT },
    );
    const orden = filas[0];
    if (orden === undefined || orden.numero_pedido === null) return null;

    const items = await this.conexion.query<{
      id: string;
      producto_id: string;
      nombre: string;
      cantidad: number;
      cantidad_anulada: number;
      precio_unitario: string;
      linea: { modificadores?: { id: string; nombre: string; precioExtra: string }[] };
      observacion: string | null;
      es_cargo: boolean;
    }>(
      `SELECT i.id, i.producto_id, i.nombre, i.cantidad, i.cantidad_anulada, i.precio_unitario::text AS precio_unitario,
              i.linea, i.observacion, (e.huella_entrada = $2) AS es_cargo
         FROM item i JOIN envio e ON e.id = i.envio_id AND e.empresa_id = i.empresa_id
        WHERE i.orden_id = $1
        ORDER BY e.numero, i.posicion, i.id`,
      { bind: [id, HUELLA_CARGO], type: QueryTypes.SELECT },
    );
    const vigentes = items.filter((i) => i.cantidad > i.cantidad_anulada);
    const lineas = vigentes
      .filter((i) => !i.es_cargo)
      .map((i): LineaVigenteDeOrden => {
        const cantidad = i.cantidad - i.cantidad_anulada;
        return {
          itemId: i.id,
          productoId: i.producto_id,
          nombre: i.nombre,
          modificadores: (i.linea.modificadores ?? []).map((m) => ({
            id: m.id,
            nombre: m.nombre,
            precioExtra: m.precioExtra,
          })),
          cantidad,
          observacion: i.observacion,
          precioUnitario: i.precio_unitario,
          total: totalOrden([
            {
              precioUnitario: i.precio_unitario,
              cantidad: i.cantidad,
              cantidadAnulada: i.cantidad_anulada,
            },
          ]),
        };
      });
    const cargoItem = vigentes.find((i) => i.es_cargo);

    let cuenta: OrdenSinMesaLeida['cuenta'] = null;
    if (ESTADOS_CON_CUENTA.includes(orden.estado)) {
      const total = (await this.totalesDeCuentas([id])).get(id)!;
      cuenta = conMontosConsistentes(`la cuenta de la orden ${id}`, montosInconsistentes, () => ({
        total,
        cobrado: orden.monto_cobrado,
        saldo: restarMontos(total, orden.monto_cobrado),
        subtotal: totalOrden(
          vigentes
            .filter((i) => !i.es_cargo)
            .map((i) => ({
              precioUnitario: i.precio_unitario,
              cantidad: i.cantidad,
              cantidadAnulada: i.cantidad_anulada,
            })),
        ),
      }));
    }
    return {
      ordenId: id,
      numero: orden.numero_pedido,
      tipo: orden.tipo,
      canal: orden.canal,
      estado: orden.estado,
      creadoEn: new Date(orden.creado_en),
      venceEn: orden.vence_en === null ? null : new Date(orden.vence_en),
      abiertaEn: orden.abierta_en === null ? null : new Date(orden.abierta_en),
      clienteNombre: orden.cliente_nombre ?? '',
      version: orden.version,
      lineas,
      cargo:
        cargoItem === undefined ? null : { itemId: cargoItem.id, monto: cargoItem.precio_unitario },
      cuenta,
    };
  }
}

/**
 * Los estados de una orden que ya es una cuenta (tiene ítems): su total sale de `calcularCuenta`. La orden es la dueña de
 * esta lista; `delivery` la usa para decidir de dónde sale el total público de un pedido.
 */
export const ESTADOS_CON_CUENTA: readonly EstadoOrden[] = [
  'ABIERTA',
  'EN_PRECUENTA',
  'CERRADA',
  'ANULADA',
];

/**
 * Lo que marca al envío del cargo de envío (criterios 39 y 60): su `huella_entrada`. Los envíos de 004 guardan la huella
 * de sus líneas; esta es la huella fija del cargo, así `cargoVigente` lo distingue de cualquier otro ítem del mismo
 * producto.
 */
const HUELLA_CARGO = createHash('sha256').update('008:cargo-de-envio', 'utf8').digest();
