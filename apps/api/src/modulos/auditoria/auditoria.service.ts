import { Inject, Injectable } from '@nestjs/common';
import {
  CAMPO_DE_MONTO_POR_ACCION,
  TIPO_NOTA_CAMBIO_A_FACTURA,
} from '@restaurante/dominio/reportes';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { principalActual } from '../../nucleo/principal';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import type {
  EntradaAuditoria,
  EntradaAuditoriaPlataforma,
  FiltroDeControl,
  FilaDeControl,
  PosicionDeControl,
  TotalDeControl,
} from './tipos';

/**
 * Inserta una fila de `auditoria`. El actor (`actor_usuario_id`, `actor_superadministrador_id` o
 * `actor_sistema`) y el equipo no se envían: los pone el trigger de la base a partir del contexto de
 * actor de la transacción (criterio 119), así que la fila y el cambio que registra tienen siempre el
 * mismo actor y nadie puede falsearlo desde la API. La única excepción es `entrada.actorSistema` (ver `EntradaAuditoria`):
 * la base solo lo respeta para el agotado que dispara el cierre del día.
 */
const SQL_INSERTAR = `INSERT INTO auditoria
    (empresa_id, sucursal_id, ocurrido_en, origen, accion, sesion_id, autorizado_por_id,
     autorizacion_id, motivo, entidad, entidad_id, detalle, actor_sistema)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)`;

function accionValida(accion: unknown): string {
  if (typeof accion !== 'string' || accion.trim() === '') {
    throw new TypeError('La acción de la auditoría es obligatoria');
  }
  return accion.trim();
}

function detalleJson(detalle: unknown): string {
  return JSON.stringify(detalle ?? {}) ?? '{}';
}

/** Los intervalos `[desde, hasta)` por sucursal del reporte de control, como tabla en línea (`$1` a `$3`). */
const SQL_INTERVALOS = `WITH i AS (
  SELECT * FROM unnest($1::uuid[], $2::timestamptz[], $3::timestamptz[]) AS t(sucursal_id, desde, hasta)
)`;

/**
 * El campo del `detalle` con el monto de cada acción de control: la misma correspondencia de `montoDeDetalle`. La nota de
 * un cambio de boleta a factura no tiene monto (criterio 83): sin campo, la fila cuenta pero no suma, igual que
 * `montoDeDetalle` da `null`.
 */
const SQL_CAMPO_DE_MONTO = `CASE
  WHEN a.accion = 'emitir_nota_credito' AND a.detalle ->> 'tipoNota' = '${TIPO_NOTA_CAMBIO_A_FACTURA}' THEN NULL
  ELSE CASE a.accion ${Object.entries(CAMPO_DE_MONTO_POR_ACCION)
    .map(([accion, campo]) => `WHEN '${accion}' THEN '${campo}'`)
    .join(' ')} END
END`;

function bindIntervalos(filtro: Pick<FiltroDeControl, 'intervalos'>): [string[], Date[], Date[]] {
  return [
    filtro.intervalos.map((i) => i.sucursalId),
    filtro.intervalos.map((i) => i.desde),
    filtro.intervalos.map((i) => i.hasta),
  ];
}

/**
 * Auditoría general (RF-13, RNF-09): una tabla inmutable con quién hizo qué, en el módulo dueño de
 * `auditoria`, sin dependencias de otros módulos.
 */
@Injectable()
export class AuditoriaService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /**
   * Registra una fila dentro del contexto de empresa de la petición, en la misma transacción que el
   * cambio que audita: o quedan los dos o no queda ninguno (criterio 58). La empresa sale del
   * contexto; la sesión y, si la entrada no trae sucursal, la sucursal activa, del principal de la
   * petición; la hora, del reloj de la API (criterio 60). Fuera de un contexto de empresa lanza
   * `ContextoEmpresaAusenteError`.
   */
  async registrar(entrada: EntradaAuditoria): Promise<void> {
    const empresaId = this.contexto.empresaActual();
    const principal = principalActual();
    await this.conexion.query(SQL_INSERTAR, {
      bind: [
        empresaId,
        entrada.sucursalId ?? principal?.sucursalId ?? null,
        this.reloj.ahora(),
        'empresa',
        accionValida(entrada.accion),
        principal?.sesionId ?? null,
        entrada.autorizadoPorId ?? null,
        entrada.autorizacionId ?? null,
        entrada.motivo ?? null,
        entrada.entidad ?? null,
        entrada.entidadId ?? null,
        detalleJson(entrada.detalle),
        entrada.actorSistema ?? null,
      ],
      type: QueryTypes.INSERT,
    });
  }

  /**
   * Detalle de la primera fila de la acción `accion` de la sesión `sesionId` en la empresa del contexto
   * (la RLS limita a la propia empresa), o `null` si no hay. Es la lectura que otros módulos pueden hacer de
   * `auditoria` sin consultar su tabla (por ejemplo, el soporte lee quién inició la sesión de la fila
   * `inicio_soporte`).
   */
  async detalleDeAccionDeSesion(
    sesionId: string,
    accion: string,
  ): Promise<Record<string, unknown> | null> {
    const filas = await this.conexion.query<{ detalle: Record<string, unknown> | null }>(
      `SELECT detalle FROM auditoria WHERE sesion_id = $1 AND accion = $2
        ORDER BY ocurrido_en LIMIT 1`,
      { bind: [sesionId, accion], type: QueryTypes.SELECT },
    );
    return filas[0]?.detalle ?? null;
  }

  /**
   * Una página de eventos de control (historia 009, criterio 34 y 40): las filas de `filtro` del más nuevo al más antiguo
   * por (`ocurrido_en`, `id`), a partir de `despuesDe` (excluyéndola) y a lo más `limite`. Es la única lectura de
   * `auditoria` que hace el reporte de control. Corre en la transacción de la petición: la RLS limita a la empresa.
   */
  async eventosDeControl(
    filtro: FiltroDeControl & { despuesDe?: PosicionDeControl; limite: number },
  ): Promise<FilaDeControl[]> {
    if (filtro.intervalos.length === 0 || filtro.acciones.length === 0) return [];
    // `ocurrido_en` siempre lo escribe la API con su reloj (milisegundos), igual que el instante del cursor.
    const filas = await this.conexion.query<{
      id: string;
      accion: string;
      ocurrido_en: Date;
      sucursal_id: string | null;
      actor_usuario_id: string | null;
      actor_superadministrador_id: string | null;
      actor_sistema: string | null;
      equipo_id: string | null;
      autorizado_por_id: string | null;
      autorizacion_id: string | null;
      motivo: string | null;
      entidad: string | null;
      entidad_id: string | null;
      detalle: Record<string, unknown> | null;
    }>(
      `${SQL_INTERVALOS}
       SELECT a.id, a.accion, a.ocurrido_en, a.sucursal_id, a.actor_usuario_id, a.actor_superadministrador_id,
              a.actor_sistema, a.equipo_id, a.autorizado_por_id, a.autorizacion_id, a.motivo, a.entidad, a.entidad_id,
              a.detalle
         FROM auditoria a JOIN i ON i.sucursal_id = a.sucursal_id
        WHERE a.empresa_id = empresa_actual()
          AND a.ocurrido_en >= i.desde AND a.ocurrido_en < i.hasta
          AND a.accion = ANY($4::text[])
          AND ($5::uuid IS NULL OR a.actor_usuario_id = $5 OR a.autorizado_por_id = $5)
          AND ($6::timestamptz IS NULL OR (a.ocurrido_en, a.id) < ($6::timestamptz, $7::uuid))
        ORDER BY a.ocurrido_en DESC, a.id DESC
        LIMIT $8`,
      {
        bind: [
          ...bindIntervalos(filtro),
          [...filtro.acciones],
          filtro.usuarioId ?? null,
          filtro.despuesDe?.ocurridoEn ?? null,
          filtro.despuesDe?.id ?? null,
          filtro.limite,
        ],
        type: QueryTypes.SELECT,
      },
    );
    return filas.map((f) => ({
      id: f.id,
      accion: f.accion,
      ocurridoEn: f.ocurrido_en,
      sucursalId: f.sucursal_id,
      actorUsuarioId: f.actor_usuario_id,
      actorSuperadministradorId: f.actor_superadministrador_id,
      actorSistema: f.actor_sistema,
      equipoId: f.equipo_id,
      autorizadoPorId: f.autorizado_por_id,
      autorizacionId: f.autorizacion_id,
      motivo: f.motivo,
      entidad: f.entidad,
      entidadId: f.entidad_id,
      detalle: f.detalle,
    }));
  }

  /**
   * Por acción, cuántos eventos hay en todo el filtro y la suma de su monto, sumada en SQL con `NUMERIC` (criterio 36);
   * no pagina. Solo salen las acciones que tienen eventos. El monto de cada fila es el del `detalle` redondeado a 2
   * decimales (la misma regla de `montoDeDetalle`); una fila sin monto cuenta pero no suma.
   */
  async totalesDeControl(filtro: FiltroDeControl): Promise<TotalDeControl[]> {
    if (filtro.intervalos.length === 0 || filtro.acciones.length === 0) return [];
    const filas = await this.conexion.query<{ accion: string; cantidad: number; monto: string }>(
      `${SQL_INTERVALOS}
       SELECT a.accion, count(*)::int AS cantidad,
              coalesce(sum(m.monto), 0)::numeric(14, 2)::text AS monto
         FROM auditoria a JOIN i ON i.sucursal_id = a.sucursal_id
         CROSS JOIN LATERAL (
           SELECT CASE WHEN jsonb_typeof(a.detalle -> c.campo) = 'string'
                        AND a.detalle ->> c.campo ~ '^-?[0-9]+(\\.[0-9]+)?$'
                       THEN round((a.detalle ->> c.campo)::numeric, 2) END AS monto
             FROM (SELECT ${SQL_CAMPO_DE_MONTO} AS campo) c
         ) m
        WHERE a.empresa_id = empresa_actual()
          AND a.ocurrido_en >= i.desde AND a.ocurrido_en < i.hasta
          AND a.accion = ANY($4::text[])
          AND ($5::uuid IS NULL OR a.actor_usuario_id = $5 OR a.autorizado_por_id = $5)
        GROUP BY a.accion`,
      {
        bind: [...bindIntervalos(filtro), [...filtro.acciones], filtro.usuarioId ?? null],
        type: QueryTypes.SELECT,
      },
    );
    return filas.map((f) => ({ accion: f.accion, cantidad: f.cantidad, monto: f.monto }));
  }

  /**
   * Los ids distintos de las personas que aparecen como actor o autorizador en el filtro (criterio 38); `usuarioId` del
   * filtro no se usa.
   */
  async usuariosDeControl(filtro: Omit<FiltroDeControl, 'usuarioId'>): Promise<string[]> {
    if (filtro.intervalos.length === 0 || filtro.acciones.length === 0) return [];
    const filas = await this.conexion.query<{ id: string }>(
      `${SQL_INTERVALOS}
       SELECT DISTINCT p.id
         FROM auditoria a JOIN i ON i.sucursal_id = a.sucursal_id
         CROSS JOIN LATERAL (VALUES (a.actor_usuario_id), (a.autorizado_por_id)) AS p(id)
        WHERE a.empresa_id = empresa_actual()
          AND a.ocurrido_en >= i.desde AND a.ocurrido_en < i.hasta
          AND a.accion = ANY($4::text[])
          AND p.id IS NOT NULL`,
      { bind: [...bindIntervalos(filtro), [...filtro.acciones]], type: QueryTypes.SELECT },
    );
    return filas.map((f) => f.id);
  }
}

/**
 * Inserta una fila de origen plataforma con la transacción que recibe (la de `OperacionPlataforma`, que ya
 * fijó su actor). Es una función y no un proveedor para evitar dependencias circulares entre módulos.
 * La hora (`ocurridoEn`) la da quien llama, con el reloj de la API.
 */
export async function insertarAuditoriaPlataforma(
  transaccion: Transaction,
  entrada: EntradaAuditoriaPlataforma,
): Promise<void> {
  const sequelize = (transaccion as Transaction & { sequelize: Sequelize }).sequelize;
  await sequelize.query(SQL_INSERTAR, {
    transaction: transaccion,
    bind: [
      entrada.empresaId ?? null,
      entrada.sucursalId ?? null,
      entrada.ocurridoEn,
      'plataforma',
      accionValida(entrada.accion),
      entrada.sesionId ?? null,
      null,
      null,
      entrada.motivo ?? null,
      entrada.entidad ?? null,
      entrada.entidadId ?? null,
      detalleJson(entrada.detalle),
      null,
    ],
    type: QueryTypes.INSERT,
  });
}
