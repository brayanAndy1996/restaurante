import { Inject, Injectable } from '@nestjs/common';
import type {
  ProveedorEntrada,
  ProveedorModificarEntrada,
  ProveedorRespuesta,
  ProveedoresConsultaValidada,
} from '@restaurante/contratos';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API, SQLSTATE, restriccionDe, sqlstateDe } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { AuditoriaService } from '../auditoria';
import { noEncontrado, proveedorRepetido } from './errores-inventario';

/** Índices únicos de `proveedor` (migración `202612060001-inventario-compras`). */
const INDICE_NOMBRE = 'proveedor_nombre_unico';
const INDICE_RUC = 'proveedor_ruc_unico';

interface FilaProveedor {
  id: string;
  nombre: string;
  ruc: string | null;
  telefono: string | null;
  activo: boolean;
}

const COLUMNAS = 'id, nombre, ruc, telefono, activo';

/** Lo que se compara y se audita de un proveedor (el antes y el después de `crear_proveedor` y `modificar_proveedor`). */
interface DatosDeProveedor {
  nombre: string;
  ruc: string | null;
  telefono: string | null;
  activo: boolean;
}

const datosDe = (fila: FilaProveedor): DatosDeProveedor => ({
  nombre: fila.nombre,
  ruc: fila.ruc,
  telefono: fila.telefono,
  activo: fila.activo,
});

const respuestaDe = (fila: FilaProveedor): ProveedorRespuesta => ({
  id: fila.id,
  nombre: fila.nombre,
  ruc: fila.ruc,
  telefono: fila.telefono,
  activo: fila.activo,
});

/**
 * Nombre sin distinguir mayúsculas ni espacios repetidos: sin espacios al borde, con cada tramo de espacios en uno
 * solo y en minúsculas (criterio 63). Es lo que guarda `proveedor.nombre_normalizado`, con su índice único por empresa.
 */
export const normalizarNombreDeProveedor = (nombre: string): string =>
  nombre.trim().replace(/\s+/gu, ' ').toLowerCase();

/** Texto sin diacríticos y en minúsculas, para `buscar` (el mismo algoritmo que aplica la consulta al nombre). */
const normalizarBusqueda = (texto: string): string =>
  texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Proveedores de la empresa (historia 007, entrega 7b, criterios 63 a 65): dueño de la tabla `proveedor`. Son de la
 * empresa, no de una sucursal. El nombre (sin distinguir mayúsculas ni espacios repetidos) y el RUC son únicos en la
 * empresa (409 `CONFLICTO` con `campos`); un proveedor no se borra, se desactiva. Deja `crear_proveedor` y
 * `modificar_proveedor` en la auditoría con el antes y el después; repetir sin cambios responde 200 sin fila. Un
 * proveedor de otra empresa y uno inexistente dan el mismo 404.
 *
 * Los ingresos (`ingresos.service.ts`) lo toman `FOR SHARE` para que no se desactive a mitad de un registro; aquí la
 * edición lo toma `FOR UPDATE`, así que se turnan.
 */
@Injectable()
export class ProveedoresService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  /** Criterio 63: 201; 409 `CONFLICTO` con `campos.nombre` o `campos.ruc`; audita `crear_proveedor`. */
  async crear(entrada: ProveedorEntrada): Promise<ProveedorRespuesta> {
    const datos: DatosDeProveedor = {
      nombre: entrada.nombre,
      ruc: entrada.ruc ?? null,
      telefono: entrada.telefono ?? null,
      activo: true,
    };
    await this.exigirSinRepetidos(null, datos);
    const ahora = this.reloj.ahora();
    let fila: FilaProveedor;
    try {
      fila = (
        await this.conexion.query<FilaProveedor>(
          `INSERT INTO proveedor
             (empresa_id, nombre, nombre_normalizado, ruc, telefono, activo, creado_en, actualizado_en)
           VALUES ($1, $2, $3, $4, $5, true, $6, $6)
           RETURNING ${COLUMNAS}`,
          {
            bind: [
              this.contexto.empresaActual(),
              datos.nombre,
              normalizarNombreDeProveedor(datos.nombre),
              datos.ruc,
              datos.telefono,
              ahora,
            ],
            type: QueryTypes.SELECT,
          },
        )
      )[0]!;
    } catch (error) {
      throw traducirUnicidad(error);
    }
    await this.auditoria.registrar({
      accion: 'crear_proveedor',
      entidad: 'proveedor',
      entidadId: fila.id,
      detalle: { antes: null, despues: datosDe(fila) },
    });
    return respuestaDe(fila);
  }

  /**
   * Criterio 64: por nombre; por defecto solo activos. `buscar` filtra por nombre sin distinguir mayúsculas ni tildes
   * y, si es de dígitos, también por el comienzo del RUC.
   */
  async listar(consulta: ProveedoresConsultaValidada): Promise<ProveedorRespuesta[]> {
    const buscar = consulta.buscar === undefined ? '' : normalizarBusqueda(consulta.buscar.trim());
    const filas = await this.conexion.query<FilaProveedor>(
      `SELECT ${COLUMNAS} FROM proveedor
        WHERE ($1::boolean OR activo)
          AND ($2 = '' OR strpos(
                lower(regexp_replace(normalize(nombre, NFD), '[\\u0300-\\u036f]', '', 'g')), $2) > 0
              OR (ruc IS NOT NULL AND left(ruc, char_length($2)) = $2))
        ORDER BY nombre_normalizado, id`,
      { bind: [consulta.incluirInactivos === true, buscar], type: QueryTypes.SELECT },
    );
    return filas.map(respuestaDe);
  }

  /**
   * Criterios 64 y 65: 200 (sin fila de auditoría si no cambia nada); 404; 409 `CONFLICTO`; audita
   * `modificar_proveedor`. La fila se toma `FOR UPDATE`: dos cambios del mismo proveedor se turnan y el antes de la
   * auditoría es exacto. `ruc` y `telefono` admiten `null` para quitarlos.
   */
  async modificar(id: string, entrada: ProveedorModificarEntrada): Promise<ProveedorRespuesta> {
    const actual = (
      await this.conexion.query<FilaProveedor>(
        `SELECT ${COLUMNAS} FROM proveedor WHERE id = $1 FOR UPDATE`,
        { bind: [id.toLowerCase()], type: QueryTypes.SELECT },
      )
    )[0];
    if (actual === undefined) throw noEncontrado('El proveedor');

    const antes = datosDe(actual);
    const despues: DatosDeProveedor = {
      nombre: entrada.nombre ?? antes.nombre,
      ruc: entrada.ruc === undefined ? antes.ruc : entrada.ruc,
      telefono: entrada.telefono === undefined ? antes.telefono : entrada.telefono,
      activo: entrada.activo ?? antes.activo,
    };
    const cambio =
      antes.nombre !== despues.nombre ||
      antes.ruc !== despues.ruc ||
      antes.telefono !== despues.telefono ||
      antes.activo !== despues.activo;
    if (!cambio) return respuestaDe(actual);

    await this.exigirSinRepetidos(actual.id, despues);
    let fila: FilaProveedor;
    try {
      fila = (
        await this.conexion.query<FilaProveedor>(
          `UPDATE proveedor
              SET nombre = $2, nombre_normalizado = $3, ruc = $4, telefono = $5, activo = $6,
                  actualizado_en = $7
            WHERE id = $1
            RETURNING ${COLUMNAS}`,
          {
            bind: [
              actual.id,
              despues.nombre,
              normalizarNombreDeProveedor(despues.nombre),
              despues.ruc,
              despues.telefono,
              despues.activo,
              this.reloj.ahora(),
            ],
            type: QueryTypes.SELECT,
          },
        )
      )[0]!;
    } catch (error) {
      throw traducirUnicidad(error);
    }
    await this.auditoria.registrar({
      accion: 'modificar_proveedor',
      entidad: 'proveedor',
      entidadId: fila.id,
      detalle: { antes, despues: datosDe(fila) },
    });
    return respuestaDe(fila);
  }

  /**
   * 409 `CONFLICTO` si el nombre o el RUC son de otro proveedor de la empresa (`campos` nombra cada uno que choca, los
   * dos si es el caso). Es una lectura previa para dar los dos campos; el índice único sigue siendo la red cuando
   * dos altas llegan a la vez (`traducirUnicidad`).
   */
  private async exigirSinRepetidos(
    propioId: string | null,
    datos: DatosDeProveedor,
  ): Promise<void> {
    const filas = await this.conexion.query<{ mismo_nombre: boolean; mismo_ruc: boolean }>(
      `SELECT bool_or(nombre_normalizado = $2) AS mismo_nombre,
              bool_or($3::text IS NOT NULL AND ruc = $3::text) AS mismo_ruc
         FROM proveedor
        WHERE ($1::uuid IS NULL OR id <> $1::uuid)`,
      {
        bind: [propioId, normalizarNombreDeProveedor(datos.nombre), datos.ruc],
        type: QueryTypes.SELECT,
      },
    );
    const campos: ('nombre' | 'ruc')[] = [];
    if (filas[0]?.mismo_nombre === true) campos.push('nombre');
    if (filas[0]?.mismo_ruc === true) campos.push('ruc');
    if (campos.length > 0) throw proveedorRepetido(campos);
  }
}

/** 23505 sobre el nombre o el RUC → 409 `CONFLICTO` con su campo; cualquier otro error sigue su camino. */
function traducirUnicidad(error: unknown): unknown {
  if (sqlstateDe(error) === SQLSTATE.VIOLACION_UNICIDAD) {
    const restriccion = restriccionDe(error);
    if (restriccion === INDICE_NOMBRE) return proveedorRepetido(['nombre']);
    if (restriccion === INDICE_RUC) return proveedorRepetido(['ruc']);
  }
  return error;
}
