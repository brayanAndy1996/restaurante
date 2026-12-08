import { Inject, Injectable } from '@nestjs/common';
import type { TramoHorario } from '@restaurante/dominio';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';

/** Sucursal vista por otros módulos: solo su identidad. */
export interface SucursalVisible {
  id: string;
  nombre: string;
}

/** Lo que la carta web y la mesa pública muestran de una sucursal (historia 005, criterios 19 y 35). */
export interface DatosPublicosSucursal {
  id: string;
  nombre: string;
  direccion: string;
  /** Vacío si la sucursal no tiene horario cargado. */
  horario: TramoHorario[];
}

/** El contacto público de una sucursal para el pedido web (historia 008, criterios 8, 24 y 32). */
export interface ContactoPublicoSucursal {
  nombre: string;
  /** Celular en formato E.164 (`+519XXXXXXXX`), o `null` si la sucursal no lo tiene. */
  whatsapp: string | null;
  /** Vacío si la sucursal no tiene horario cargado. */
  horario: TramoHorario[];
}

/**
 * Lecturas de `sucursal` para los demás módulos (el de seguridad las usa para validar accesos y para armar
 * las sucursales elegibles): `plataforma` es dueño de la tabla y nadie más la consulta. Sin dependencias de
 * otros módulos —como `SuscripcionService`—, para que el módulo de seguridad lo use sin un ciclo con
 * `PlataformaModule`.
 *
 * Todas corren en la transacción de la empresa del contexto activo (la de `ContextoEmpresa.ejecutar`), así que
 * la RLS limita todo a la propia empresa: una sucursal de otra empresa es indistinguible de una inexistente.
 * Pasar `transaccion` es opcional y solo vale para la misma transacción del contexto.
 */
@Injectable()
export class SucursalesConsultaService {
  constructor(@Inject(CONEXION_API) private readonly conexion: Sequelize) {}

  /** `true` si todas las sucursales (sin contar repetidas) existen en la empresa del contexto. */
  async existen(ids: readonly string[], transaccion?: Transaction): Promise<boolean> {
    const unicas = [...new Set(ids)];
    if (unicas.length === 0) return true;
    const filas = await this.conexion.query<{ id: string }>(
      'SELECT id FROM sucursal WHERE id = ANY($1::uuid[])',
      { bind: [unicas], type: QueryTypes.SELECT, transaction: transaccion },
    );
    return filas.length === unicas.length;
  }

  /**
   * Sucursales de la empresa del contexto, ordenadas por nombre y luego por id: todas si `ids` es `null`, o
   * solo las que estén en `ids` (las que no existan no aparecen).
   */
  async listar(
    ids: readonly string[] | null,
    transaccion?: Transaction,
  ): Promise<SucursalVisible[]> {
    if (ids === null) {
      return this.conexion.query<SucursalVisible>(
        'SELECT id, nombre FROM sucursal ORDER BY nombre, id',
        { type: QueryTypes.SELECT, transaction: transaccion },
      );
    }
    if (ids.length === 0) return [];
    return this.conexion.query<SucursalVisible>(
      'SELECT id, nombre FROM sucursal WHERE id = ANY($1::uuid[]) ORDER BY nombre, id',
      { bind: [[...new Set(ids)]], type: QueryTypes.SELECT, transaction: transaccion },
    );
  }

  /**
   * Hora de corte (`HH:MM`) de una sucursal de la empresa del contexto, o `null` si no existe (una sucursal
   * de otra empresa es indistinguible de una inexistente). La usan la carta (agotados y menú del día) para
   * calcular el día operativo con el reloj de la API, nunca con `now()` de la base (historia 003).
   */
  async horaCorte(sucursalId: string, transaccion?: Transaction): Promise<string | null> {
    const filas = await this.conexion.query<{ hora: string }>(
      `SELECT to_char(hora_corte, 'HH24:MI') AS hora FROM sucursal WHERE id = $1`,
      { bind: [sucursalId], type: QueryTypes.SELECT, transaction: transaccion },
    );
    return filas[0]?.hora ?? null;
  }

  /**
   * Hora de corte (`HH:MM`) de cada sucursal pedida de la empresa del contexto, con una sola consulta (historia 009: los
   * reportes calculan el rango de cada sucursal con la suya). Las que no existen no aparecen en el mapa.
   */
  async horasDeCorte(
    ids: readonly string[],
    transaccion?: Transaction,
  ): Promise<Map<string, string>> {
    const unicas = [...new Set(ids)];
    const horas = new Map<string, string>();
    if (unicas.length === 0) return horas;
    const filas = await this.conexion.query<{ id: string; hora: string }>(
      `SELECT id, to_char(hora_corte, 'HH24:MI') AS hora FROM sucursal WHERE id = ANY($1::uuid[])`,
      { bind: [unicas], type: QueryTypes.SELECT, transaction: transaccion },
    );
    for (const f of filas) horas.set(f.id, f.hora);
    return horas;
  }

  /**
   * Nombre, dirección y horario de las sucursales pedidas (de la empresa del contexto; las que no existen no
   * aparecen), con una sola consulta fija (historia 005, criterios 19, 22 y 35). Nunca devuelve el establecimiento,
   * el RUC, el emisor ni el WhatsApp.
   */
  async datosPublicos(
    sucursalIds: readonly string[],
    transaccion?: Transaction,
  ): Promise<Map<string, DatosPublicosSucursal>> {
    const unicas = [...new Set(sucursalIds)];
    const datos = new Map<string, DatosPublicosSucursal>();
    if (unicas.length === 0) return datos;
    const filas = await this.conexion.query<{
      id: string;
      nombre: string;
      direccion: string;
      horario: TramoHorario[];
    }>('SELECT id, nombre, direccion, horario FROM sucursal WHERE id = ANY($1::uuid[])', {
      bind: [unicas],
      type: QueryTypes.SELECT,
      transaction: transaccion,
    });
    for (const f of filas) {
      datos.set(f.id, {
        id: f.id,
        nombre: f.nombre,
        direccion: f.direccion,
        horario: Array.isArray(f.horario) ? f.horario : [],
      });
    }
    return datos;
  }

  /**
   * Nombre, WhatsApp y horario de una sucursal de la empresa del contexto, o `null` si no existe (una de otra empresa es
   * indistinguible de una inexistente). Lo usa el pedido web (historia 008): `aceptaPedidosWeb` necesita el horario y el
   * WhatsApp, y el enlace de WhatsApp el número. Una sola consulta fija; sin horario cargado, la lista va vacía.
   */
  async contactoPublico(
    sucursalId: string,
    transaccion?: Transaction,
  ): Promise<ContactoPublicoSucursal | null> {
    const filas = await this.conexion.query<{
      nombre: string;
      whatsapp: string | null;
      horario: TramoHorario[] | null;
    }>('SELECT nombre, whatsapp, horario FROM sucursal WHERE id = $1', {
      bind: [sucursalId],
      type: QueryTypes.SELECT,
      transaction: transaccion,
    });
    const fila = filas[0];
    if (fila === undefined) return null;
    return {
      nombre: fila.nombre,
      whatsapp: fila.whatsapp,
      horario: Array.isArray(fila.horario) ? fila.horario : [],
    };
  }
}
