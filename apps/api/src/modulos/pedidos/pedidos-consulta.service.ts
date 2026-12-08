import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { CanalOrden, EstadoOrden, TipoOrden } from '@restaurante/dominio';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { OrdenesVigentes } from '../impresion';
import { UsoDeMesas } from '../salon';

/** Los estados de una orden abierta: la que tiene cuenta viva en una mesa. */
type EstadoDeOrdenAbierta = Extract<EstadoOrden, 'ABIERTA' | 'EN_PRECUENTA'>;

/** La orden abierta vigente de una mesa, con su mozo responsable (historia 005, criterios 35, 36 y 48). */
export interface OrdenVigenteDeMesa {
  mesaId: string;
  /** La orden en la que está la mesa: la principal si la mesa se unió a otra. */
  ordenId: string;
  estado: EstadoDeOrdenAbierta;
  mozoId: string | null;
}

/** Lo que el reporte de ventas lee de una orden (historia 009, criterios 15 y 31): su tipo, su canal y su mozo vigente. */
export interface DatosDeOrdenParaReporte {
  ordenId: string;
  tipo: TipoOrden;
  canal: CanalOrden;
  /** El mozo vigente de la orden; `null` en mostrador, para llevar y delivery. */
  mozoId: string | null;
}

/** El producto de un ítem de pedido, con el nombre que se guardó en el ítem (historia 009, criterio 26). */
export interface ProductoDeItemParaReporte {
  itemId: string;
  productoId: string;
  nombre: string;
}

/**
 * Lecturas de las órdenes para otros módulos (historia 004): `pedidos` es dueño de las tablas y nadie más las
 * consulta. La sección 4 usa `hayOrdenesAbiertas` para impedir el cierre de caja con mesas o pedidos abiertos.
 * Corren en la transacción de la empresa del contexto activo.
 *
 * Al arrancar registra en `UsoDeMesas` (módulo de salón) cómo saber qué mesas tienen una orden abierta, para que
 * desactivar una mesa en uso responda 409 `EN_USO` (criterio 4).
 */
@Injectable()
export class PedidosConsultaService implements OnModuleInit {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(UsoDeMesas) private readonly usos: UsoDeMesas,
    @Inject(OrdenesVigentes) private readonly vigentes: OrdenesVigentes,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  onModuleInit(): void {
    this.usos.registrar((mesaIds, transaccion) => this.mesasConOrdenAbierta(mesaIds, transaccion));
    // 3b: la lista de trabajos de impresión muestra la cuenta principal de las órdenes que se unieron (criterio 128).
    this.vigentes.registrar(
      (ordenIds) => this.ordenesPrincipales(ordenIds),
      (ordenId) => this.ordenesUnidasA(ordenId),
    );
  }

  /**
   * De cada orden pedida, la orden en la que quedó: ella misma o, si se unió a otra (y esa a otra), la principal
   * al final de la cadena de uniones.
   */
  async ordenesPrincipales(ordenIds: readonly string[]): Promise<Map<string, string>> {
    const filas = await this.conexion.query<{ origen: string; id: string }>(
      `WITH RECURSIVE cadena AS (
         SELECT o.id AS origen, o.id, o.empresa_id, o.unida_a_orden_id
           FROM orden o WHERE o.id = ANY($1::uuid[])
         UNION
         SELECT c.origen, s.id, s.empresa_id, s.unida_a_orden_id
           FROM cadena c JOIN orden s ON s.id = c.unida_a_orden_id AND s.empresa_id = c.empresa_id)
       SELECT origen, id FROM cadena WHERE unida_a_orden_id IS NULL`,
      { bind: [[...ordenIds]], type: QueryTypes.SELECT },
    );
    return new Map(filas.map((f) => [f.origen, f.id]));
  }

  /**
   * La orden pedida y todas las que terminaron unidas a ella (la cadena de uniones al revés), con la misma regla de
   * `ordenesPrincipales`: solo si la orden pedida es una principal (no se unió a otra). Una orden `UNIDA`, o que no
   * existe, no tiene cuenta propia: lista vacía.
   */
  async ordenesUnidasA(ordenId: string): Promise<string[]> {
    const filas = await this.conexion.query<{ id: string }>(
      `WITH RECURSIVE absorbidas AS (
         SELECT o.id, o.empresa_id FROM orden o WHERE o.id = $1 AND o.unida_a_orden_id IS NULL
         UNION
         SELECT h.id, h.empresa_id
           FROM orden h JOIN absorbidas a ON h.unida_a_orden_id = a.id AND h.empresa_id = a.empresa_id)
       SELECT id FROM absorbidas`,
      { bind: [ordenId], type: QueryTypes.SELECT },
    );
    return filas.map((f) => f.id);
  }

  /**
   * De cada mesa pedida que tenga una orden abierta (`ABIERTA` o `EN_PRECUENTA`), esa orden con su mozo
   * responsable; la principal si la mesa se unió a otra (al unir, las mesas pasan a la principal en `orden_mesa`).
   * Las mesas libres no aparecen. Es la lectura que usa el módulo de llamados (historia 005); solo lee.
   */
  async ordenesVigentesDeMesas(
    mesaIds: readonly string[],
    transaccion?: Transaction,
  ): Promise<Map<string, OrdenVigenteDeMesa>> {
    const resultado = new Map<string, OrdenVigenteDeMesa>();
    if (mesaIds.length === 0) return resultado;
    const filas = await this.conexion.query<{
      mesa_id: string;
      orden_id: string;
      estado: EstadoDeOrdenAbierta;
      mozo_id: string | null;
    }>(
      `SELECT om.mesa_id, o.id AS orden_id, o.estado, o.mozo_id
         FROM orden_mesa om
         JOIN orden o ON o.id = om.orden_id AND o.empresa_id = om.empresa_id
        WHERE om.mesa_id = ANY($1::uuid[]) AND om.hasta IS NULL
          AND o.estado IN ('ABIERTA', 'EN_PRECUENTA')
        ORDER BY om.desde, om.id`,
      { bind: [[...new Set(mesaIds)]], type: QueryTypes.SELECT, transaction: transaccion },
    );
    for (const f of filas) {
      resultado.set(f.mesa_id, {
        mesaId: f.mesa_id,
        ordenId: f.orden_id,
        estado: f.estado,
        mozoId: f.mozo_id,
      });
    }
    return resultado;
  }

  /**
   * `true` si la sucursal tiene alguna orden `ABIERTA` o `EN_PRECUENTA` o, desde la historia 008 (criterio 65), un pedido web
   * `PENDIENTE` vigente: con `vence_en` posterior a `ahora`. Los vencidos (guardados o no) no cuentan. `ahora` es el instante
   * del reloj de la API (sin él, el reloj inyectado, no el `now()` de PostgreSQL, así `RelojManual` gobierna las pruebas).
   */
  async hayOrdenesAbiertas(
    sucursalId: string,
    transaccion?: Transaction,
    ahora?: Date,
  ): Promise<boolean> {
    const filas = await this.conexion.query<{ hay: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM orden
                       WHERE sucursal_id = $1
                         AND (estado IN ('ABIERTA', 'EN_PRECUENTA')
                              OR (estado = 'PENDIENTE' AND vence_en > $2))) AS hay`,
      {
        bind: [sucursalId, ahora ?? this.reloj.ahora()],
        type: QueryTypes.SELECT,
        transaction: transaccion,
      },
    );
    return filas[0]?.hay === true;
  }

  /**
   * Cuántas órdenes bloquean el cierre de caja (el `ordenes` del 409 `CIERRE_BLOQUEADO`, historia 006 criterio 33 y 008
   * criterio 65): las `ABIERTA` y `EN_PRECUENTA` más los pedidos web `PENDIENTE` vigentes. La misma condición que
   * `hayOrdenesAbiertas`.
   */
  async contarOrdenesAbiertas(
    sucursalId: string,
    transaccion?: Transaction,
    ahora?: Date,
  ): Promise<number> {
    const filas = await this.conexion.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM orden
        WHERE sucursal_id = $1
          AND (estado IN ('ABIERTA', 'EN_PRECUENTA') OR (estado = 'PENDIENTE' AND vence_en > $2))`,
      {
        bind: [sucursalId, ahora ?? this.reloj.ahora()],
        type: QueryTypes.SELECT,
        transaction: transaccion,
      },
    );
    return filas[0]?.n ?? 0;
  }

  /** De las mesas pedidas, las que están en una orden abierta (relación vigente en `orden_mesa`). */
  private async mesasConOrdenAbierta(
    mesaIds: readonly string[],
    transaccion?: Transaction,
  ): Promise<string[]> {
    const filas = await this.conexion.query<{ mesa_id: string }>(
      `SELECT DISTINCT om.mesa_id
         FROM orden_mesa om
         JOIN orden o ON o.id = om.orden_id AND o.empresa_id = om.empresa_id
        WHERE om.mesa_id = ANY($1::uuid[]) AND om.hasta IS NULL
          AND o.estado IN ('ABIERTA', 'EN_PRECUENTA')`,
      { bind: [[...mesaIds]], type: QueryTypes.SELECT, transaction: transaccion },
    );
    return filas.map((f) => f.mesa_id);
  }

  /**
   * De cada orden pedida, su tipo, su canal y su mozo vigente (historia 009, criterios 15 y 31). Una orden de otra
   * empresa o inexistente no aparece. Una sola consulta por lote de ids.
   */
  async datosDeOrdenes(ordenIds: readonly string[]): Promise<DatosDeOrdenParaReporte[]> {
    const ids = [...new Set(ordenIds)];
    if (ids.length === 0) return [];
    const filas = await this.conexion.query<{
      id: string;
      tipo: TipoOrden;
      canal: CanalOrden;
      mozo_id: string | null;
    }>('SELECT id, tipo, canal, mozo_id FROM orden WHERE id = ANY($1::uuid[])', {
      bind: [ids],
      type: QueryTypes.SELECT,
    });
    return filas.map((f) => ({
      ordenId: f.id,
      tipo: f.tipo,
      canal: f.canal,
      mozoId: f.mozo_id,
    }));
  }

  /**
   * De cada ítem pedido, su producto y el nombre guardado (historia 009, criterio 26). Un ítem de otra empresa o
   * inexistente no aparece. Una sola consulta por lote de ids.
   */
  async productosDeItems(itemIds: readonly string[]): Promise<ProductoDeItemParaReporte[]> {
    const ids = [...new Set(itemIds)];
    if (ids.length === 0) return [];
    const filas = await this.conexion.query<{ id: string; producto_id: string; nombre: string }>(
      'SELECT id, producto_id, nombre FROM item WHERE id = ANY($1::uuid[])',
      { bind: [ids], type: QueryTypes.SELECT },
    );
    return filas.map((f) => ({ itemId: f.id, productoId: f.producto_id, nombre: f.nombre }));
  }
}
