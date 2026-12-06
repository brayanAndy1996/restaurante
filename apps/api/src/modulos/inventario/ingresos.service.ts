import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AnulacionIngresoEntrada,
  IngresoEntrada,
  IngresoMercaderiaRespuesta,
  IngresosConsultaValidada,
  IngresosRespuesta,
} from '@restaurante/contratos';
import { diaOperativo } from '@restaurante/dominio';
import { costoUnitarioDeLinea, sumarTotales } from '@restaurante/dominio/inventario';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API, SQLSTATE, restriccionDe, sqlstateDe } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import { jsonCanonico } from '../../nucleo/idempotencia';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { AuditoriaService } from '../auditoria';
import { CartaConsultaService } from '../carta';
import { SesionActual, UsuariosConsultaService } from '../seguridad';
import { NOMBRE_DE_SOPORTE, personaDeOperacion, type AutorDeFila } from './autores';
import { idDeOperacionReutilizado, noEncontrado } from './errores-inventario';
import { MovimientosDeStock, type MovimientoNuevo } from './movimientos';

/** El índice único del documento de un ingreso (migración `202612060001-inventario-compras`). */
const INDICE_DOCUMENTO = 'ingreso_mercaderia_documento_unico';

/** Días hacia atrás que admite la fecha de un documento (criterio 72). */
const DIAS_MAXIMOS_DE_ANTIGUEDAD = 366;

type TipoDocumento = IngresoMercaderiaRespuesta['documento']['tipo'];

/** La cabecera de un ingreso con su proveedor y sus autores, tal como la lee la base. */
interface FilaIngreso extends AutorDeFila {
  id: string;
  sucursal_id: string;
  proveedor_id: string;
  proveedor_nombre: string;
  proveedor_ruc: string | null;
  documento_tipo: TipoDocumento;
  documento_numero: string | null;
  fecha_documento: string;
  observacion: string | null;
  total: string;
  huella_entrada: Buffer;
  creado_en: Date;
  anulado_en: Date | null;
  motivo_anulacion: string | null;
  anulado_por_usuario_id: string | null;
  actualizado_por_superadministrador_id: string | null;
}

interface FilaLinea {
  ingreso_id: string;
  producto_id: string;
  posicion: number;
  cantidad: number;
  costo_total: string;
  costo_unitario: string;
}

interface FilaMovimiento {
  origen_id: string;
  producto_id: string;
  saldo: number;
  costo_promedio: string | null;
}

/** Una línea ya normalizada de la entrada: el id en minúsculas y el costo con sus 2 decimales. */
interface LineaPedida {
  productoId: string;
  cantidad: number;
  costoTotal: string;
  costoUnitario: string;
}

const COLUMNAS_CABECERA = `i.id, i.sucursal_id, i.proveedor_id, p.nombre AS proveedor_nombre, p.ruc AS proveedor_ruc,
       i.documento_tipo, i.documento_numero, i.fecha_documento::text AS fecha_documento, i.observacion,
       i.total::text AS total, i.huella_entrada, i.creado_en, i.anulado_en, i.motivo_anulacion,
       i.anulado_por_usuario_id, i.actualizado_por_superadministrador_id, i.creado_por_usuario_id,
       i.creado_por_superadministrador_id, i.creado_por_sistema`;

const DESDE_CABECERA = `FROM ingreso_mercaderia i
       JOIN proveedor p ON p.id = i.proveedor_id AND p.empresa_id = i.empresa_id`;

/** 409 `CONFLICTO` con `campos.documento.numero` (criterio 72): el mismo proveedor, tipo y número ya están registrados. */
const documentoRepetido = (): ErrorAplicacion =>
  new ErrorAplicacion(409, 'CONFLICTO', 'Ese documento ya está registrado para el proveedor', [
    { campo: 'documento.numero', mensaje: 'Ese documento ya está registrado para el proveedor' },
  ]);

/** 409 `CONFLICTO` (criterio 82): el ingreso ya estaba anulado. */
const yaAnulado = (): ErrorAplicacion =>
  new ErrorAplicacion(409, 'CONFLICTO', 'El ingreso ya está anulado');

/**
 * 409 `CONFLICTO` (criterio 82, ronda 1 de 7b, C2): un producto del ingreso hoy se controla por porciones, que no admiten
 * un saldo negativo ni un promedio; el ingreso no se anula (todo o nada) hasta que vuelva a `UNIDADES`.
 */
const productoPorPorciones = (): ErrorAplicacion =>
  new ErrorAplicacion(
    409,
    'CONFLICTO',
    'El ingreso no se puede anular: uno de sus productos ahora se controla por porciones',
  );

/** 422 `REFERENCIA_INVALIDA` con `campos` (criterio 73): el mismo cuerpo para una referencia de otra empresa y una inexistente. */
const referenciasInvalidas = (
  campos: readonly { campo: string; mensaje: string }[],
): ErrorAplicacion =>
  new ErrorAplicacion(
    422,
    'REFERENCIA_INVALIDA',
    'Una de las referencias no existe o no es válida',
    [...campos],
  );

/** 400 `DATOS_INVALIDOS` de la fecha del documento (criterio 72). */
const fechaInvalida = (mensaje: string): ErrorAplicacion =>
  new ErrorAplicacion(400, 'DATOS_INVALIDOS', 'Los datos enviados no son válidos', [
    { campo: 'fechaDocumento', mensaje },
  ]);

/** Los días de `dia` (`AAAA-MM-DD`) antes: el día de hace `dias` días, en el calendario. */
function restarDias(dia: string, dias: number): string {
  const fecha = new Date(`${dia}T00:00:00.000Z`);
  fecha.setUTCDate(fecha.getUTCDate() - dias);
  return fecha.toISOString().slice(0, 10);
}

/**
 * La huella de una entrada (criterio 74): SHA-256 del proveedor, el documento, la fecha, las líneas normalizadas (ids en
 * minúsculas, costos con 2 decimales, ordenadas por producto) y la observación. Una réplica con las líneas en otro orden
 * da la misma huella.
 */
export function huellaDeIngreso(
  proveedorId: string,
  documento: { tipo: string; numero: string | null },
  fechaDocumento: string,
  lineas: readonly Pick<LineaPedida, 'productoId' | 'cantidad' | 'costoTotal'>[],
  observacion: string | null,
): Buffer {
  const normalizadas = lineas
    .map((l) => ({ productoId: l.productoId, cantidad: l.cantidad, costoTotal: l.costoTotal }))
    .sort((a, b) => (a.productoId < b.productoId ? -1 : a.productoId > b.productoId ? 1 : 0));
  return createHash('sha256')
    .update(
      jsonCanonico({
        proveedorId,
        documento,
        fechaDocumento,
        lineas: normalizadas,
        observacion,
      }),
      'utf8',
    )
    .digest();
}

/**
 * Ingresos de mercadería (historia 007, entrega 7b, criterios 71 a 83): dueño de `ingreso_mercaderia` e
 * `ingreso_mercaderia_linea`. El stock, el costo promedio y el kardex los escribe solo `MovimientosDeStock`: cada línea es
 * un movimiento `INGRESO` (o `ANULACION_INGRESO` al anular) que lleva su costo y el promedio de después.
 *
 * Idempotente por el `id` del cliente (criterio 74): un cerrojo consultivo de transacción por `(empresa, id)` serializa
 * las réplicas simultáneas; con el mismo `id` y la misma huella se devuelve lo guardado sin tocar el stock; con otra
 * huella (o en otra sucursal), 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
 *
 * Orden de los cerrojos (plan, "Ingreso y su anulación"): consultivo `ingreso:<empresaId>:<id>` → proveedor `FOR SHARE`
 * (que no se desactive en medio) → `producto` `FOR KEY SHARE` en orden de id (antes de leer el tipo de control) →
 * `stock_sucursal` en orden de `producto_id`. La cabecera se inserta antes de tocar el stock: dos ingresos simultáneos con
 * la misma factura se turnan en el índice único del documento, que no retienen filas de stock, y el segundo responde 409.
 * El registro de un ingreso no deja fila de auditoría (criterio 77); su anulación sí (`anular_ingreso`).
 */
@Injectable()
export class IngresosService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(CartaConsultaService) private readonly carta: CartaConsultaService,
    @Inject(MovimientosDeStock) private readonly movimientos: MovimientosDeStock,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(UsuariosConsultaService) private readonly usuarios: UsuariosConsultaService,
  ) {}

  /** Criterios 71 a 74: 201 (una réplica del mismo `id` y la misma huella devuelve el ingreso guardado). */
  async registrar(entrada: IngresoEntrada): Promise<IngresoMercaderiaRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
    const empresaId = this.contexto.empresaActual();
    const id = entrada.id.toLowerCase();
    const proveedorId = entrada.proveedorId.toLowerCase();
    const documento = {
      tipo: entrada.documento.tipo,
      numero: entrada.documento.numero ?? null,
    };
    const observacion = entrada.observacion ?? null;
    const lineas: LineaPedida[] = entrada.lineas.map((l) => ({
      productoId: l.productoId.toLowerCase(),
      cantidad: l.cantidad,
      costoTotal: sumarTotales([l.costoTotal]),
      costoUnitario: costoUnitarioDeLinea(sumarTotales([l.costoTotal]), l.cantidad),
    }));

    // Las réplicas simultáneas del mismo id se turnan: la segunda ve el ingreso que guardó la primera.
    await this.bloquearPorId(empresaId, id);
    const huella = huellaDeIngreso(
      proveedorId,
      documento,
      entrada.fechaDocumento,
      lineas,
      observacion,
    );
    const previo = (await this.cabeceras({ id }))[0];
    if (previo !== undefined) {
      if (previo.sucursal_id !== sucursalId || !previo.huella_entrada.equals(huella)) {
        throw idDeOperacionReutilizado();
      }
      return (await this.armar([previo]))[0]!;
    }

    const dia = await this.movimientos.diaDe(sucursalId);
    this.exigirFechaValida(entrada.fechaDocumento);
    if (documento.numero !== null) {
      await this.exigirDocumentoLibre(proveedorId, documento.tipo, documento.numero);
    }

    // El proveedor no se desactiva a mitad del registro: lo toma `FOR SHARE` (su edición lo toma `FOR UPDATE`).
    const proveedor = (
      await this.conexion.query<{ activo: boolean }>(
        'SELECT activo FROM proveedor WHERE id = $1 FOR SHARE',
        { bind: [proveedorId], type: QueryTypes.SELECT },
      )
    )[0];
    const productoIds = lineas.map((l) => l.productoId);
    const controles = await this.carta.bloquearYLeerControlDeStock(productoIds);
    const invalidas = [
      ...(proveedor?.activo === true
        ? []
        : [{ campo: 'proveedorId', mensaje: 'Debe ser un proveedor activo de la empresa' }]),
      ...lineas.flatMap((l, i) =>
        controles.get(l.productoId)?.tipoControlStock === 'UNIDADES'
          ? []
          : [
              {
                campo: `lineas.${i}.productoId`,
                mensaje: 'Debe ser un producto por unidades de la empresa',
              },
            ],
      ),
    ];
    if (invalidas.length > 0) throw referenciasInvalidas(invalidas);

    const ahora = this.reloj.ahora();
    try {
      await this.conexion.query(
        `INSERT INTO ingreso_mercaderia
           (id, empresa_id, sucursal_id, proveedor_id, documento_tipo, documento_numero, fecha_documento,
            observacion, total, dia_operativo, huella_entrada, creado_en, actualizado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
        {
          bind: [
            id,
            empresaId,
            sucursalId,
            proveedorId,
            documento.tipo,
            documento.numero,
            entrada.fechaDocumento,
            observacion,
            sumarTotales(lineas.map((l) => l.costoTotal)),
            dia.hoy,
            huella,
            ahora,
          ],
          type: QueryTypes.INSERT,
        },
      );
    } catch (error) {
      // La red de "dos ingresos con la misma factura al mismo tiempo" (criterio 72).
      if (
        sqlstateDe(error) === SQLSTATE.VIOLACION_UNICIDAD &&
        restriccionDe(error) === INDICE_DOCUMENTO
      ) {
        throw documentoRepetido();
      }
      throw error;
    }
    await this.conexion.query(
      `INSERT INTO ingreso_mercaderia_linea
         (empresa_id, ingreso_id, producto_id, posicion, cantidad, costo_total, costo_unitario,
          creado_en, actualizado_en)
       SELECT $1::uuid, $2::uuid, x.producto_id, x.posicion, x.cantidad, x.costo_total, x.costo_unitario,
              $4::timestamptz, $4::timestamptz
         FROM jsonb_to_recordset($3::jsonb)
                AS x(producto_id uuid, posicion int, cantidad int, costo_total numeric,
                     costo_unitario numeric)
        ORDER BY x.posicion`,
      {
        bind: [
          empresaId,
          id,
          JSON.stringify(
            lineas.map((l, posicion) => ({
              producto_id: l.productoId,
              posicion,
              cantidad: l.cantidad,
              costo_total: l.costoTotal,
              costo_unitario: l.costoUnitario,
            })),
          ),
          ahora,
        ],
        type: QueryTypes.INSERT,
      },
    );

    const lote = await this.movimientos.abrir(
      sucursalId,
      lineas.map((l) => ({ productoId: l.productoId, tipoControlStock: 'UNIDADES' as const })),
      dia,
      controles,
    );
    await this.movimientos.registrar(
      lote,
      lineas.map((l): MovimientoNuevo => ({
        productoId: l.productoId,
        tipo: 'INGRESO',
        cantidad: l.cantidad,
        origen: 'INGRESO',
        origenId: id,
        costo: { costoUnitario: l.costoUnitario, costoTotal: l.costoTotal },
      })),
    );
    return (await this.armar(await this.cabeceras({ id })))[0]!;
  }

  /**
   * Criterio 75: los ingresos de la sucursal activa, del más nuevo al más viejo (`registradoEn` y, si empatan, el id), por
   * día operativo del registro. El cursor `antesDe` lleva los dos (`<instante>_<id>`) para no perder ni repetir ingresos
   * que comparten instante entre páginas. Un `proveedorId` ajeno o inexistente solo es un filtro: lista vacía.
   */
  async listar(consulta: IngresosConsultaValidada): Promise<IngresosRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
    const limite = consulta.limite;
    const [instante, idDelCursor] = (consulta.antesDe ?? '').split('_') as [string, string?];
    const filas = await this.cabeceras({
      sucursalId,
      desde: consulta.desde,
      hasta: consulta.hasta,
      proveedorId: consulta.proveedorId?.toLowerCase(),
      antesDeInstante: consulta.antesDe === undefined ? undefined : instante,
      antesDeId: idDelCursor?.toLowerCase(),
      limite: limite + 1,
    });
    const hayMas = filas.length > limite;
    const pagina = hayMas ? filas.slice(0, limite) : filas;
    const ultimo = pagina[pagina.length - 1];
    return {
      sucursalId,
      ingresos: await this.armar(pagina),
      siguiente:
        hayMas && ultimo !== undefined ? `${ultimo.creado_en.toISOString()}_${ultimo.id}` : null,
    };
  }

  /** Criterio 75: 404 si es de otra sucursal, de otra empresa o no existe (el mismo cuerpo). */
  async obtener(id: string): Promise<IngresoMercaderiaRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
    const fila = (await this.cabeceras({ id: id.toLowerCase(), sucursalId }))[0];
    if (fila === undefined) throw noEncontrado('El ingreso');
    return (await this.armar([fila]))[0]!;
  }

  /**
   * Criterio 82: 200 con `anulacion`; 409 `CONFLICTO` si ya estaba anulado; audita `anular_ingreso`. Por cada línea sale
   * la misma cantidad al costo unitario de esa línea (no al promedio) y el promedio se recalcula (criterio 69). El saldo
   * puede quedar negativo. Libera el documento (el índice único solo cuenta los no anulados). Si un producto del ingreso hoy
   * es `PORCIONES`: 409 `CONFLICTO` sin cambios (uno `SIN_CONTROL` se anula igual). Un promedio nuevo que no cabe en lo que
   * se guarda (16 enteros): 422 `CANTIDAD_FUERA_DE_RANGO` sin cambios.
   */
  async anular(id: string, entrada: AnulacionIngresoEntrada): Promise<IngresoMercaderiaRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
    const empresaId = this.contexto.empresaActual();
    const ingresoId = id.toLowerCase();

    await this.bloquearPorId(empresaId, ingresoId);
    // La cabecera se toma `FOR UPDATE`: dos anulaciones del mismo ingreso se turnan y la segunda ve que ya está anulado.
    const cabecera = (
      await this.conexion.query<{ proveedor_id: string; anulado_en: Date | null }>(
        `SELECT proveedor_id, anulado_en FROM ingreso_mercaderia
          WHERE id = $1 AND sucursal_id = $2 FOR UPDATE`,
        { bind: [ingresoId, sucursalId], type: QueryTypes.SELECT },
      )
    )[0];
    if (cabecera === undefined) throw noEncontrado('El ingreso');
    if (cabecera.anulado_en !== null) throw yaAnulado();

    await this.conexion.query('SELECT id FROM proveedor WHERE id = $1 FOR SHARE', {
      bind: [cabecera.proveedor_id],
      type: QueryTypes.SELECT,
    });
    const lineas = await this.conexion.query<FilaLinea>(
      `SELECT ingreso_id, producto_id, posicion, cantidad, costo_total::text AS costo_total,
              costo_unitario::text AS costo_unitario
         FROM ingreso_mercaderia_linea WHERE ingreso_id = $1 ORDER BY posicion`,
      { bind: [ingresoId], type: QueryTypes.SELECT },
    );
    const controles = await this.carta.bloquearYLeerControlDeStock(
      lineas.map((l) => l.producto_id),
    );
    // El tipo se lee con los candados ya tomados: un producto que hoy es `PORCIONES` impide la anulación entera.
    if (lineas.some((l) => controles.get(l.producto_id)?.tipoControlStock === 'PORCIONES')) {
      throw productoPorPorciones();
    }
    const dia = await this.movimientos.diaDe(sucursalId);
    const lote = await this.movimientos.abrir(
      sucursalId,
      lineas.map((l) => ({ productoId: l.producto_id, tipoControlStock: 'UNIDADES' as const })),
      dia,
      controles,
    );
    await this.movimientos.registrar(
      lote,
      lineas.map((l): MovimientoNuevo => ({
        productoId: l.producto_id,
        tipo: 'ANULACION_INGRESO',
        cantidad: -l.cantidad,
        origen: 'ANULACION_INGRESO',
        origenId: ingresoId,
        motivo: entrada.motivo,
        costo: { costoUnitario: l.costo_unitario, costoTotal: l.costo_total },
      })),
    );

    // Quién anuló: el usuario o, en una sesión de soporte, el superadministrador que la trazabilidad guarda en
    // `actualizado_por_superadministrador_id` (la columna del usuario es una llave foránea y soporte no tiene usuario).
    await this.conexion.query(
      `UPDATE ingreso_mercaderia
          SET anulado_en = $2, motivo_anulacion = $3, anulado_por_usuario_id = $4, actualizado_en = $2
        WHERE id = $1`,
      {
        bind: [ingresoId, this.reloj.ahora(), entrada.motivo, this.sesion.principal().usuarioId],
        type: QueryTypes.UPDATE,
      },
    );
    await this.auditoria.registrar({
      accion: 'anular_ingreso',
      entidad: 'ingreso_mercaderia',
      entidadId: ingresoId,
      sucursalId,
      motivo: entrada.motivo,
      detalle: {
        motivo: entrada.motivo,
        lineas: lineas.map((l) => ({
          productoId: l.producto_id,
          nombre: controles.get(l.producto_id)?.nombre ?? '',
          cantidad: l.cantidad,
          costoTotal: l.costo_total,
          costoUnitario: l.costo_unitario,
        })),
      },
    });
    return (await this.armar(await this.cabeceras({ id: ingresoId })))[0]!;
  }

  /** Serializa las operaciones del mismo ingreso (réplicas y anulaciones simultáneas). */
  private async bloquearPorId(empresaId: string, id: string): Promise<void> {
    await this.conexion.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', {
      bind: [`ingreso:${empresaId}:${id}`],
      type: QueryTypes.SELECT,
    });
  }

  /** 400 si la fecha del documento es posterior a hoy (Lima) o anterior a 366 días (criterio 72). */
  private exigirFechaValida(fecha: string): void {
    const hoy = diaOperativo(this.reloj.ahora(), '00:00');
    if (fecha > hoy) throw fechaInvalida('La fecha del documento no puede ser posterior a hoy');
    if (fecha < restarDias(hoy, DIAS_MAXIMOS_DE_ANTIGUEDAD)) {
      throw fechaInvalida('La fecha del documento no puede ser anterior a 366 días');
    }
  }

  /**
   * 409 si el mismo proveedor, tipo y número ya están en otro ingreso no anulado de la empresa (criterio 72). Es una
   * lectura previa; el índice único es la red cuando dos registros llegan a la vez.
   */
  private async exigirDocumentoLibre(
    proveedorId: string,
    tipo: string,
    numero: string,
  ): Promise<void> {
    const repetido = await this.conexion.query(
      `SELECT 1 FROM ingreso_mercaderia
        WHERE proveedor_id = $1 AND documento_tipo = $2 AND documento_numero = $3 AND anulado_en IS NULL
        LIMIT 1`,
      { bind: [proveedorId, tipo, numero], type: QueryTypes.SELECT },
    );
    if (repetido.length > 0) throw documentoRepetido();
  }

  /** Las cabeceras que cumplen el filtro, del más nuevo al más viejo (`creado_en` y `id` descendentes). */
  private async cabeceras(filtro: {
    id?: string;
    sucursalId?: string;
    desde?: string;
    hasta?: string;
    proveedorId?: string;
    antesDeInstante?: string;
    antesDeId?: string;
    limite?: number;
  }): Promise<FilaIngreso[]> {
    return this.conexion.query<FilaIngreso>(
      `SELECT ${COLUMNAS_CABECERA}
         ${DESDE_CABECERA}
        WHERE ($1::uuid IS NULL OR i.id = $1::uuid)
          AND ($2::uuid IS NULL OR i.sucursal_id = $2::uuid)
          AND ($3::date IS NULL OR i.dia_operativo >= $3::date)
          AND ($4::date IS NULL OR i.dia_operativo <= $4::date)
          AND ($5::uuid IS NULL OR i.proveedor_id = $5::uuid)
          AND ($6::timestamptz IS NULL OR i.creado_en < $6::timestamptz
               OR ($7::uuid IS NOT NULL AND i.creado_en = $6::timestamptz AND i.id < $7::uuid))
        ORDER BY i.creado_en DESC, i.id DESC
        LIMIT $8`,
      {
        bind: [
          filtro.id ?? null,
          filtro.sucursalId ?? null,
          filtro.desde ?? null,
          filtro.hasta ?? null,
          filtro.proveedorId ?? null,
          filtro.antesDeInstante ?? null,
          filtro.antesDeId ?? null,
          filtro.limite ?? null,
        ],
        type: QueryTypes.SELECT,
      },
    );
  }

  /**
   * Las respuestas de varias cabeceras con un número fijo de consultas: sus líneas, el saldo y el promedio de después de
   * cada una (de su movimiento `INGRESO` en el kardex), los nombres de los productos (por la carta) y los de los autores.
   */
  private async armar(cabeceras: readonly FilaIngreso[]): Promise<IngresoMercaderiaRespuesta[]> {
    if (cabeceras.length === 0) return [];
    const ids = cabeceras.map((c) => c.id);
    const lineas = await this.conexion.query<FilaLinea>(
      `SELECT ingreso_id, producto_id, posicion, cantidad, costo_total::text AS costo_total,
              costo_unitario::text AS costo_unitario
         FROM ingreso_mercaderia_linea WHERE ingreso_id = ANY($1::uuid[])
        ORDER BY ingreso_id, posicion`,
      { bind: [ids], type: QueryTypes.SELECT },
    );
    const movimientos = await this.conexion.query<FilaMovimiento>(
      `SELECT origen_id, producto_id, saldo, costo_promedio::text AS costo_promedio
         FROM movimiento_kardex
        WHERE origen = 'INGRESO' AND tipo = 'INGRESO' AND origen_id = ANY($1::uuid[])`,
      { bind: [ids], type: QueryTypes.SELECT },
    );
    const despues = new Map(movimientos.map((m) => [`${m.origen_id}:${m.producto_id}`, m]));
    const productos = await this.carta.controlDeStock(lineas.map((l) => l.producto_id));
    const idsDeUsuarios = cabeceras.flatMap((c) => [
      ...(c.creado_por_usuario_id === null ? [] : [c.creado_por_usuario_id]),
      ...(c.anulado_por_usuario_id === null ? [] : [c.anulado_por_usuario_id]),
    ]);
    const nombres =
      idsDeUsuarios.length === 0
        ? new Map<string, string>()
        : await this.usuarios.nombres(idsDeUsuarios);

    return cabeceras.map((c): IngresoMercaderiaRespuesta => {
      return {
        id: c.id,
        sucursalId: c.sucursal_id,
        proveedor: { id: c.proveedor_id, nombre: c.proveedor_nombre, ruc: c.proveedor_ruc },
        documento: { tipo: c.documento_tipo, numero: c.documento_numero },
        fechaDocumento: c.fecha_documento,
        observacion: c.observacion,
        total: c.total,
        lineas: lineas
          .filter((l) => l.ingreso_id === c.id)
          .map((l) => {
            const movimiento = despues.get(`${c.id}:${l.producto_id}`);
            return {
              productoId: l.producto_id,
              nombre: productos.get(l.producto_id)?.nombre ?? '',
              cantidad: l.cantidad,
              costoTotal: l.costo_total,
              costoUnitario: l.costo_unitario,
              saldoDespues: movimiento?.saldo ?? 0,
              costoPromedioDespues: movimiento?.costo_promedio ?? l.costo_unitario,
            };
          }),
        registradoPor: personaDeOperacion(c, nombres),
        registradoEn: c.creado_en.toISOString(),
        anulacion:
          c.anulado_en === null
            ? null
            : {
                motivo: c.motivo_anulacion ?? '',
                anuladoPor: personaAnuladora(c, nombres),
                anuladoEn: c.anulado_en.toISOString(),
              },
      };
    });
  }
}

/** Quién anuló: el usuario o, en soporte, el superadministrador (decisión 156: id del superadministrador y nombre `Soporte`). */
function personaAnuladora(
  c: FilaIngreso,
  nombres: ReadonlyMap<string, string>,
): { id: string; nombre: string } {
  if (c.anulado_por_usuario_id !== null) {
    return {
      id: c.anulado_por_usuario_id,
      nombre: nombres.get(c.anulado_por_usuario_id) ?? 'Usuario',
    };
  }
  return {
    id: c.actualizado_por_superadministrador_id ?? '00000000-0000-0000-0000-000000000000',
    nombre: NOMBRE_DE_SOPORTE,
  };
}
