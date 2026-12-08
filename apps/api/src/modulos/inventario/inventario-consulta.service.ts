import { Inject, Injectable } from '@nestjs/common';
import type {
  KardexConsultaValidada,
  KardexRespuesta,
  MermaDeReporte,
  MovimientoKardex,
  OrigenMerma,
  PorcionesRespuesta,
  StockConsulta,
  StockProducto,
  StockSucursalRespuesta,
  TotalDeMermas,
} from '@restaurante/contratos';
import {
  bajoMinimo,
  costoDeSalida,
  instanteDeCierre,
  sumarTotales,
  valorizado,
  type CierreDePorciones,
} from '@restaurante/dominio/inventario';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import {
  CartaConsultaService,
  CartaDisponibilidadService,
  type ProductoConControl,
} from '../carta';
import { SesionActual, UsuariosConsultaService } from '../seguridad';
import { autorDe, nombresDeAutores, type AutorDeFila } from './autores';
import { noEncontrado } from './errores-inventario';
import { cierreDe, MovimientosDeStock, vigenteDe, type ControlConStock } from './movimientos';

export interface FilaStock {
  producto_id: string;
  saldo: number;
  dia_saldo: string | null;
  costo_promedio: string | null;
  stock_minimo: number | null;
  bajo_minimo_desde: Date | null;
}

/** Un producto de la lista de stock con la fila guardada y su cierre pendiente (la regla de visibilidad compartida). */
export interface ProductoVisibleDeStock {
  producto: ProductoConControl;
  fila: FilaStock | undefined;
  cierre: CierreDePorciones | null;
}

/** El detalle de origen de un movimiento `INGRESO` (criterio 84): proveedor y documento del ingreso. */
interface FilaOrigenIngreso {
  id: string;
  proveedor_id: string;
  proveedor_nombre: string;
  proveedor_ruc: string | null;
  documento_tipo: NonNullable<MovimientoKardex['origen']['detalle']>['documento']['tipo'];
  documento_numero: string | null;
}

interface FilaUltimoMovimiento {
  producto_id: string;
  ultimo: Date;
}

interface FilaDelDia {
  producto_id: string;
  cargadas: number;
  vendidas: number;
}

interface FilaKardex extends AutorDeFila {
  numero: number;
  fecha: Date;
  dia_operativo: string;
  tipo: MovimientoKardex['tipo'];
  origen: MovimientoKardex['origen']['tipo'];
  origen_id: string | null;
  cantidad: number;
  saldo: number;
  motivo: string | null;
  costo_unitario: string | null;
  costo_total: string | null;
  costo_promedio: string | null;
}

/**
 * Dónde sigue la lista de mermas (historia 009, criterio 57): la fecha (ISO) y el id del último movimiento de la página
 * anterior; la lista va del más nuevo al más antiguo. Lo firma y lo decodifica `CursorDeReportes`, no este servicio.
 */
export interface PosicionDeMerma {
  fecha: string;
  id: string;
}

/** Lo que pide el reporte de mermas (historia 009, criterio 57): las sucursales ya filtradas por `INVENTARIO`, el rango de días operativos y la página. */
export interface FiltroDeMermas {
  sucursalIds: readonly string[];
  /** Día operativo `AAAA-MM-DD`, inclusive. */
  desde: string;
  /** Día operativo `AAAA-MM-DD`, inclusive. */
  hasta: string;
  origen?: OrigenMerma | undefined;
  /** La última fila de la página anterior; ausente en la primera. */
  despuesDe?: PosicionDeMerma | undefined;
  /** Filas por página; el servicio lee una más para saber si hay siguiente. */
  limite: number;
}

/** Una merma de la lista: como `mermaDeReporte` pero con el id de la sucursal; el nombre lo pone reportes. */
export type MermaDeSucursal = Omit<MermaDeReporte, 'sucursal'> & { sucursalId: string };

/** La respuesta de `InventarioConsultaService.mermas`: los totales cubren todo el filtro, no solo la página. */
export interface MermasDeSucursales {
  totales: TotalDeMermas[];
  mermas: MermaDeSucursal[];
  siguiente: PosicionDeMerma | null;
}

/** Lo común de las dos consultas de mermas guardadas (la lista y los totales). */
interface FiltroSqlDeMermas {
  sucursalIds: readonly string[];
  desde: string;
  hasta: string;
  origen: OrigenMerma | null;
}

interface FilaMerma extends AutorDeFila {
  id: string;
  sucursal_id: string;
  producto_id: string;
  fecha: Date;
  dia_operativo: string;
  origen: OrigenMerma;
  cantidad: number;
  motivo: string | null;
  costo_total: string | null;
}

/** Una merma de la lista, guardada o pendiente, con la clave que la ordena y la identifica en el cursor. */
type MermaCandidata = {
  clave: string;
  sucursalId: string;
  productoId: string;
  fecha: Date;
  diaOperativo: string;
  origen: OrigenMerma;
  /** Positiva. */
  cantidad: number;
  motivo: string | null;
  costoTotal: string | null;
} & ({ tipo: 'GUARDADA'; autor: AutorDeFila } | { tipo: 'PENDIENTE' });

/** Los orígenes de una merma, en el orden de los totales. */
const ORIGENES_DE_MERMA: readonly OrigenMerma[] = ['MERMA', 'ANULACION', 'CIERRE_DIA'];

/** Orden de las claves: el de la base con `COLLATE "C"` (por código de carácter, sin reglas de idioma). */
function comparar(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `true` si (`fecha`, `clave`) va después de `posicion` en una lista del más nuevo al más antiguo. */
function enOrdenDespuesDe(fecha: Date, clave: string, posicion: PosicionDeMerma): boolean {
  const instante = new Date(posicion.fecha).getTime();
  return fecha.getTime() < instante || (fecha.getTime() === instante && clave < posicion.id);
}

/**
 * Lecturas del inventario (historia 007, criterios 30, 46 y 47): las porciones del día, el stock de la sucursal y el
 * kardex de un producto, siempre con el saldo vigente (cierre pendiente aplicado, criterio 36) y sin escribir ni
 * bloquear nada. Cada lectura hace un número fijo de consultas, el mismo con 5 que con 100 productos. Son de la sucursal
 * activa de la sesión.
 */
@Injectable()
export class InventarioConsultaService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(MovimientosDeStock) private readonly movimientos: MovimientosDeStock,
    @Inject(CartaConsultaService) private readonly carta: CartaConsultaService,
    @Inject(CartaDisponibilidadService) private readonly disponibilidad: CartaDisponibilidadService,
    @Inject(UsuariosConsultaService) private readonly usuarios: UsuariosConsultaService,
  ) {}

  /** Criterio 30: los productos por porciones de la sucursal activa, en el orden de la carta. */
  async porciones(): Promise<PorcionesRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
    const dia = await this.movimientos.diaDe(sucursalId);
    const productos = await this.carta.productosConControl(sucursalId, {
      control: 'PORCIONES',
      orden: 'CARTA',
    });
    const ids = productos.map((p) => p.productoId);
    const vigentes = await this.movimientos.leerVigentes(
      sucursalId,
      new Map(productos.map((p) => [p.productoId, p])),
      dia,
    );
    const delDia = await this.delDia(sucursalId, ids, dia.hoy);
    const agotados = await this.disponibilidad.agotadosVigentes(sucursalId, ids);
    return {
      sucursalId,
      diaOperativo: dia.hoy,
      productos: productos.map((p) => ({
        productoId: p.productoId,
        nombre: p.nombre,
        familia: p.familia,
        disponible: vigentes.get(p.productoId) ?? 0,
        cargadasHoy: delDia.get(p.productoId)?.cargadas ?? 0,
        vendidasHoy: delDia.get(p.productoId)?.vendidas ?? 0,
        destinoSobrantes: p.destinoSobrantes,
        agotado: agotados.has(p.productoId),
      })),
    };
  }

  /**
   * Criterio 46: los productos con control activos y disponibles en la sucursal, más los que tienen saldo distinto de 0
   * aunque estén inactivos, por familia y nombre, con su costo promedio, su valorizado y su mínimo (entrega 7b).
   */
  async stock(consulta: StockConsulta): Promise<StockSucursalRespuesta> {
    return this.stockDeSucursal(this.sesion.sucursalActiva(), consulta);
  }

  /**
   * Criterios 54 y 55 de 009: el stock de **cualquier** sucursal de la empresa (no solo la activa), con el mismo cuerpo que
   * `stock`, que delega aquí con la sucursal activa. Corre en la transacción de la petición, sin bloquear ni escribir; quien
   * llama decide si la sucursal está en su alcance.
   */
  async stockDeSucursal(
    sucursalId: string,
    consulta: StockConsulta,
  ): Promise<StockSucursalRespuesta> {
    const dia = await this.movimientos.diaDe(sucursalId);
    const visibles = await this.productosVisibles(sucursalId, dia.hoy, consulta);
    const ultimos = await this.ultimosMovimientos(
      sucursalId,
      visibles.map((v) => v.producto.productoId),
    );
    const filasDeLista = visibles.map((v): StockProducto =>
      this.productoDeStock(v.producto, v.fila, dia.hoy, ultimos.get(v.producto.productoId)),
    );
    return {
      sucursalId,
      diaOperativo: dia.hoy,
      productos: filasDeLista,
      // La suma de los valorizados de la lista (los productos sin promedio no suman; criterio 85).
      totalValorizado: sumarTotales(
        filasDeLista.flatMap((p) => (p.valorizado === null ? [] : [p.valorizado])),
      ),
    };
  }

  /**
   * La regla de visibilidad de la lista de stock (criterio 46), compartida con las alertas (criterio 88) para que coincidan
   * siempre: los productos con control activos y disponibles en la sucursal, más los que tienen un saldo VIGENTE distinto de
   * 0 aunque estén inactivos (el filtro se aplica sobre el saldo con el cierre pendiente aplicado, no sobre el guardado;
   * criterios 36 y 46; ronda 8, falla 2). No bloquea ni escribe.
   */
  async productosVisibles(
    sucursalId: string,
    hoy: string,
    consulta: Pick<StockConsulta, 'control' | 'buscar'>,
  ): Promise<ProductoVisibleDeStock[]> {
    const filas = await this.filasDeStock(sucursalId);
    const guardados = [...filas.values()].filter((f) => f.saldo !== 0);
    const controles = await this.carta.controlDeStock(guardados.map((f) => f.producto_id));
    const conSaldo = guardados
      .filter((f) => {
        const control = controles.get(f.producto_id);
        if (control === undefined) return true;
        const tipo = control.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';
        return (
          vigenteDe(
            f.saldo,
            cierreDe(tipo, control.destinoSobrantes, f.saldo, f.dia_saldo, hoy),
          ) !== 0
        );
      })
      .map((f) => f.producto_id);
    const productos = await this.carta.productosConControl(sucursalId, {
      control: consulta.control,
      buscar: consulta.buscar,
      incluirIds: conSaldo,
      orden: 'NOMBRE',
    });
    return productos.map((producto) => {
      const fila = filas.get(producto.productoId);
      const tipo = producto.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';
      return {
        producto,
        fila,
        cierre:
          fila === undefined
            ? null
            : cierreDe(tipo, producto.destinoSobrantes, fila.saldo, fila.dia_saldo, hoy),
      };
    });
  }

  /**
   * El `stockProducto` de un producto con control en la sucursal activa (criterios 46 y 86): lo que devuelve fijar un
   * mínimo. 404 si el producto es de otra empresa o no existe; uno sin control (`SIN_CONTROL`) sin saldo previo es una
   * referencia inválida que decide quien llama.
   */
  async stockDeProducto(productoId: string, sucursalId: string): Promise<StockProducto> {
    const id = productoId.toLowerCase();
    const control = (await this.carta.controlDeStock([id])).get(id);
    if (control === undefined) throw noEncontrado('El producto');
    const dia = await this.movimientos.diaDe(sucursalId);
    const fila = (await this.filasDeStock(sucursalId, [id])).get(id);
    const ultimo = (await this.ultimosMovimientos(sucursalId, [id])).get(id);
    return this.productoDeStock({ productoId: id, ...control }, fila, dia.hoy, ultimo);
  }

  /** Una fila de la lista de stock: saldo vigente, costo, valorizado y mínimo (criterios 46, 70, 85 y 87). */
  private productoDeStock(
    p: {
      productoId: string;
      nombre: string;
      familia: StockProducto['familia'];
      tipoControlStock: StockProducto['tipoControlStock'];
      activo: boolean;
      destinoSobrantes: Parameters<typeof cierreDe>[1];
    },
    fila: FilaStock | undefined,
    hoy: string,
    ultimo: Date | undefined,
  ): StockProducto {
    const tipo = p.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';
    const saldo =
      fila === undefined
        ? 0
        : vigenteDe(
            fila.saldo,
            cierreDe(tipo, p.destinoSobrantes, fila.saldo, fila.dia_saldo, hoy),
          );
    // Una porción nunca tiene promedio ni valorizado (criterio 79); un `SIN_CONTROL` nunca está bajo mínimo (criterio 87).
    const esPorcion = p.tipoControlStock === 'PORCIONES';
    const costoPromedio = esPorcion ? null : (fila?.costo_promedio ?? null);
    const stockMinimo = fila?.stock_minimo ?? null;
    return {
      productoId: p.productoId,
      nombre: p.nombre,
      familia: p.familia,
      tipoControlStock: p.tipoControlStock,
      activo: p.activo,
      saldo,
      costoPromedio,
      valorizado: esPorcion ? null : valorizado(saldo, costoPromedio),
      stockMinimo,
      bajoMinimo: p.tipoControlStock !== 'SIN_CONTROL' && bajoMinimo(saldo, stockMinimo),
      ultimoMovimientoEn: ultimo?.toISOString() ?? null,
    };
  }

  /**
   * Criterio 47: el kardex de un producto en la sucursal activa, del más nuevo al más viejo, con el cierre pendiente
   * (si lo hay) arriba de todo en la primera página. Un producto de otra empresa o inexistente es un 404, y también el
   * que no tiene control ni historia en la sucursal; uno que hoy es `SIN_CONTROL` pero conserva su fila de stock se
   * muestra igual (historia 007, ronda 1, falla 6).
   */
  async kardex(productoId: string, consulta: KardexConsultaValidada): Promise<KardexRespuesta> {
    return this.kardexDeSucursal(productoId, this.sesion.sucursalActiva(), consulta);
  }

  /**
   * Criterio 56 de 009: el kardex de un producto en **cualquier** sucursal de la empresa, con el mismo cuerpo que `kardex`
   * (el cierre pendiente arriba), que delega aquí con la sucursal activa. Quien llama decide si la sucursal está en su
   * alcance; un producto de otra empresa o inexistente es 404.
   */
  async kardexDeSucursal(
    productoId: string,
    sucursalId: string,
    consulta: KardexConsultaValidada,
  ): Promise<KardexRespuesta> {
    const id = productoId.toLowerCase();
    const control = (await this.carta.controlDeStock([id])).get(id);
    if (control === undefined) throw noEncontrado('El producto');
    const fila = (await this.filasDeStock(sucursalId, [id])).get(id);
    if (control.tipoControlStock === 'SIN_CONTROL' && fila === undefined) {
      throw noEncontrado('El producto');
    }
    const tipo: ControlConStock =
      control.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';
    const dia = await this.movimientos.diaDe(sucursalId);
    const cierre =
      fila === undefined
        ? null
        : cierreDe(tipo, control.destinoSobrantes, fila.saldo, fila.dia_saldo, dia.hoy);
    const saldo = fila === undefined ? 0 : vigenteDe(fila.saldo, cierre);

    const limite = consulta.limite;
    const filas = await this.conexion.query<FilaKardex>(
      `SELECT numero, fecha, dia_operativo::text AS dia_operativo, tipo, origen, origen_id, cantidad, saldo,
              motivo, costo_unitario::text AS costo_unitario, costo_total::text AS costo_total,
              costo_promedio::text AS costo_promedio, creado_por_usuario_id,
              creado_por_superadministrador_id, creado_por_sistema
         FROM movimiento_kardex
        WHERE sucursal_id = $1 AND producto_id = $2
          AND ($3::date IS NULL OR dia_operativo >= $3::date)
          AND ($4::date IS NULL OR dia_operativo <= $4::date)
          AND ($5::int IS NULL OR numero < $5::int)
        ORDER BY numero DESC
        LIMIT $6`,
      {
        bind: [
          sucursalId,
          id,
          consulta.desde ?? null,
          consulta.hasta ?? null,
          consulta.antesDe ?? null,
          limite + 1,
        ],
        type: QueryTypes.SELECT,
      },
    );
    const hayMas = filas.length > limite;
    const pagina = hayMas ? filas.slice(0, limite) : filas;
    const nombres = await nombresDeAutores(this.usuarios, pagina);
    const ingresos = await this.origenesDeIngreso(
      pagina.flatMap((f) => (f.tipo === 'INGRESO' && f.origen_id !== null ? [f.origen_id] : [])),
    );

    const movimientos: MovimientoKardex[] = pagina.map((f) => {
      const ingreso =
        f.tipo === 'INGRESO' && f.origen_id !== null ? ingresos.get(f.origen_id) : undefined;
      return {
        numero: f.numero,
        pendiente: false,
        fecha: f.fecha.toISOString(),
        diaOperativo: f.dia_operativo,
        tipo: f.tipo,
        origen: {
          tipo: f.origen,
          id: f.origen_id,
          ...(ingreso === undefined
            ? {}
            : {
                detalle: {
                  proveedor: {
                    id: ingreso.proveedor_id,
                    nombre: ingreso.proveedor_nombre,
                    ruc: ingreso.proveedor_ruc,
                  },
                  documento: { tipo: ingreso.documento_tipo, numero: ingreso.documento_numero },
                },
              }),
        },
        cantidad: f.cantidad,
        saldo: f.saldo,
        costoUnitario: f.costo_unitario,
        costoTotal: f.costo_total,
        costoPromedio: f.costo_promedio,
        motivo: f.motivo,
        autor: autorDe(f, nombres),
      };
    });

    // El cierre que todavía nadie registró se muestra como el movimiento que será, arriba de todo (criterio 47).
    const esPorcion = control.tipoControlStock === 'PORCIONES';
    const costoPromedio = esPorcion ? null : (fila?.costo_promedio ?? null);
    if (
      cierre?.accion === 'MERMA' &&
      consulta.antesDe === undefined &&
      (consulta.desde === undefined || cierre.diaCerrado >= consulta.desde) &&
      (consulta.hasta === undefined || cierre.diaCerrado <= consulta.hasta)
    ) {
      movimientos.unshift({
        numero: null,
        pendiente: true,
        fecha: instanteDeCierre(cierre.diaCerrado, dia.horaCorte).toISOString(),
        diaOperativo: cierre.diaCerrado,
        tipo: 'MERMA',
        origen: { tipo: 'CIERRE_DIA', id: null },
        cantidad: -cierre.cantidad,
        saldo: 0,
        // Como todo movimiento que sale: al promedio vigente (las porciones no tienen promedio: `null`).
        ...costosDelCierre(cierre.cantidad, costoPromedio),
        motivo: `Sobrantes del día ${cierre.diaCerrado}`,
        autor: { tipo: 'SISTEMA' },
      });
    }

    return {
      producto: { id, nombre: control.nombre, tipoControlStock: control.tipoControlStock },
      sucursalId,
      saldo,
      costoPromedio,
      valorizado: esPorcion ? null : valorizado(saldo, costoPromedio),
      movimientos,
      siguiente: hayMas ? (pagina[pagina.length - 1]?.numero ?? null) : null,
    };
  }

  /**
   * Criterios 57 a 59 de 009: los movimientos `MERMA` guardados de las sucursales con día operativo en el rango, más los
   * cierres del día de porciones que ya corresponden y todavía no se registraron (los mismos que muestra el kardex, con el
   * mismo `cierreDe`), del más nuevo al más antiguo por (`fecha`, `id`). `cantidad` va en positivo. Los `totales` por origen
   * cubren todo el filtro, no solo la página; los movimientos sin costo (porciones y cierres) no suman en `costo` y se
   * cuentan en `sinCosto`. Solo lee: un cierre pendiente no se registra aquí.
   */
  async mermas(filtro: FiltroDeMermas): Promise<MermasDeSucursales> {
    const sucursalIds = [...new Set(filtro.sucursalIds)];
    const origen = filtro.origen ?? null;
    const pendientes =
      origen === null || origen === 'CIERRE_DIA'
        ? await this.cierresPendientesEnRango(sucursalIds, filtro.desde, filtro.hasta)
        : [];
    const filtroGuardadas = { sucursalIds, desde: filtro.desde, hasta: filtro.hasta, origen };
    const guardadas =
      sucursalIds.length === 0
        ? []
        : await this.mermasGuardadas(filtroGuardadas, filtro.despuesDe ?? null, filtro.limite + 1);
    const totales = await this.totalesDeMermas(filtroGuardadas, pendientes);

    // Mezcla de las dos fuentes con el mismo orden (fecha, id) que usa la consulta: del más nuevo al más antiguo.
    const despuesDe = filtro.despuesDe;
    const candidatas = [
      ...guardadas,
      ...pendientes.filter(
        (p) => despuesDe === undefined || enOrdenDespuesDe(p.fecha, p.clave, despuesDe),
      ),
    ].sort((a, b) => b.fecha.getTime() - a.fecha.getTime() || comparar(b.clave, a.clave));
    const hayMas = candidatas.length > filtro.limite;
    const pagina = hayMas ? candidatas.slice(0, filtro.limite) : candidatas;

    const productos = await this.carta.controlDeStock(pagina.map((f) => f.productoId));
    const nombres = await nombresDeAutores(
      this.usuarios,
      pagina.flatMap((f) => (f.tipo === 'GUARDADA' ? [f.autor] : [])),
    );
    const ultima = pagina[pagina.length - 1];
    return {
      totales,
      mermas: pagina.map((f): MermaDeSucursal => {
        const producto = productos.get(f.productoId);
        return {
          sucursalId: f.sucursalId,
          fecha: f.fecha.toISOString(),
          diaOperativo: f.diaOperativo,
          pendiente: f.tipo === 'PENDIENTE',
          producto: {
            id: f.productoId,
            nombre: producto?.nombre ?? 'Producto',
            familia: producto?.familia ?? { id: f.productoId, nombre: 'Sin familia' },
          },
          cantidad: f.cantidad,
          origen: f.origen,
          motivo: f.motivo,
          costoTotal: f.costoTotal,
          autor: f.tipo === 'GUARDADA' ? autorDe(f.autor, nombres) : { tipo: 'SISTEMA' },
        };
      }),
      siguiente:
        hayMas && ultima !== undefined
          ? { fecha: ultima.fecha.toISOString(), id: ultima.clave }
          : null,
    };
  }

  /** Los movimientos `MERMA` guardados del filtro, del más nuevo al más antiguo, a partir de `despuesDe`. */
  private async mermasGuardadas(
    filtro: FiltroSqlDeMermas,
    despuesDe: PosicionDeMerma | null,
    limite: number,
  ): Promise<MermaCandidata[]> {
    const filas = await this.conexion.query<FilaMerma>(
      `SELECT m.id::text AS id, m.sucursal_id, m.producto_id, m.fecha, m.dia_operativo::text AS dia_operativo,
              m.origen, m.cantidad, m.motivo, m.costo_total::text AS costo_total, m.creado_por_usuario_id,
              m.creado_por_superadministrador_id, m.creado_por_sistema
         FROM movimiento_kardex m
        WHERE m.sucursal_id = ANY($1::uuid[]) AND m.tipo = 'MERMA'
          AND m.dia_operativo BETWEEN $2::date AND $3::date
          AND ($4::text IS NULL OR m.origen = $4::text)
          AND ($5::timestamptz IS NULL
               OR (m.fecha, m.id::text COLLATE "C") < ($5::timestamptz, $6::text COLLATE "C"))
        ORDER BY m.fecha DESC, m.id::text COLLATE "C" DESC
        LIMIT $7`,
      {
        bind: [
          [...filtro.sucursalIds],
          filtro.desde,
          filtro.hasta,
          filtro.origen,
          despuesDe?.fecha ?? null,
          despuesDe?.id ?? '',
          limite,
        ],
        type: QueryTypes.SELECT,
      },
    );
    return filas.map((f): MermaCandidata => ({
      tipo: 'GUARDADA',
      clave: f.id,
      sucursalId: f.sucursal_id,
      productoId: f.producto_id,
      fecha: f.fecha,
      diaOperativo: f.dia_operativo,
      origen: f.origen,
      cantidad: Math.abs(f.cantidad),
      motivo: f.motivo,
      costoTotal: f.costo_total,
      autor: f,
    }));
  }

  /** Los totales por origen de todo el filtro: lo guardado (suma en SQL, en `NUMERIC`) más los cierres pendientes. */
  private async totalesDeMermas(
    filtro: FiltroSqlDeMermas,
    pendientes: readonly MermaCandidata[],
  ): Promise<TotalDeMermas[]> {
    const filas =
      filtro.sucursalIds.length === 0
        ? []
        : await this.conexion.query<{
            origen: OrigenMerma;
            movimientos: number;
            cantidad: string;
            costo: string;
            sin_costo: number;
          }>(
            `SELECT origen, count(*)::int AS movimientos, (-sum(cantidad))::text AS cantidad,
                    coalesce(sum(costo_total), 0.00)::text AS costo,
                    (count(*) FILTER (WHERE costo_total IS NULL))::int AS sin_costo
               FROM movimiento_kardex
              WHERE sucursal_id = ANY($1::uuid[]) AND tipo = 'MERMA'
                AND dia_operativo BETWEEN $2::date AND $3::date
                AND ($4::text IS NULL OR origen = $4::text)
              GROUP BY origen`,
            {
              bind: [[...filtro.sucursalIds], filtro.desde, filtro.hasta, filtro.origen],
              type: QueryTypes.SELECT,
            },
          );
    return ORIGENES_DE_MERMA.flatMap((origen): TotalDeMermas[] => {
      const guardado = filas.find((f) => f.origen === origen);
      const delOrigen = origen === 'CIERRE_DIA' ? pendientes : [];
      const movimientos = (guardado?.movimientos ?? 0) + delOrigen.length;
      if (movimientos === 0) return [];
      return [
        {
          origen,
          movimientos,
          cantidad:
            Number(guardado?.cantidad ?? 0) + delOrigen.reduce((suma, p) => suma + p.cantidad, 0),
          // Los cierres pendientes son porciones: sin costo (criterio 59).
          costo: guardado?.costo ?? '0.00',
          sinCosto: (guardado?.sin_costo ?? 0) + delOrigen.length,
        },
      ];
    });
  }

  /**
   * Los cierres del día que ya corresponden y no se registraron, de las sucursales pedidas, con el día cerrado dentro del
   * rango: lo que el kardex muestra arriba de todo (`pendiente: true`), calculado con el mismo `cierreDe`. Las porciones no
   * tienen costo.
   */
  private async cierresPendientesEnRango(
    sucursalIds: readonly string[],
    desde: string,
    hasta: string,
  ): Promise<MermaCandidata[]> {
    const pendientes: MermaCandidata[] = [];
    for (const sucursalId of sucursalIds) {
      const dia = await this.movimientos.diaDe(sucursalId);
      // Solo las filas que pueden tener un cierre que mermar: con saldo, de un día anterior al de hoy.
      const posibles = [...(await this.filasDeStock(sucursalId)).values()].filter(
        (f) => f.saldo > 0 && f.dia_saldo !== null && f.dia_saldo < dia.hoy,
      );
      const controles = await this.carta.controlDeStock(posibles.map((f) => f.producto_id));
      for (const fila of posibles) {
        const control = controles.get(fila.producto_id);
        if (control === undefined) continue;
        const tipo: ControlConStock =
          control.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';
        const cierre = cierreDe(
          tipo,
          control.destinoSobrantes,
          fila.saldo,
          fila.dia_saldo,
          dia.hoy,
        );
        if (cierre?.accion !== 'MERMA' || cierre.diaCerrado < desde || cierre.diaCerrado > hasta) {
          continue;
        }
        pendientes.push({
          tipo: 'PENDIENTE',
          clave: `pendiente:${sucursalId}:${fila.producto_id}`,
          sucursalId,
          productoId: fila.producto_id,
          fecha: instanteDeCierre(cierre.diaCerrado, dia.horaCorte),
          diaOperativo: cierre.diaCerrado,
          origen: 'CIERRE_DIA',
          cantidad: cierre.cantidad,
          motivo: `Sobrantes del día ${cierre.diaCerrado}`,
          // Una porción nunca tiene promedio: sin costo (criterio 79 de 007).
          costoTotal: costosDelCierre(cierre.cantidad, null).costoTotal,
        });
      }
    }
    return pendientes;
  }

  /** El proveedor y el documento de cada ingreso pedido (criterio 84), en una sola consulta. */
  private async origenesDeIngreso(ids: readonly string[]): Promise<Map<string, FilaOrigenIngreso>> {
    if (ids.length === 0) return new Map();
    const filas = await this.conexion.query<FilaOrigenIngreso>(
      `SELECT i.id, p.id AS proveedor_id, p.nombre AS proveedor_nombre, p.ruc AS proveedor_ruc,
              i.documento_tipo, i.documento_numero
         FROM ingreso_mercaderia i
         JOIN proveedor p ON p.id = i.proveedor_id AND p.empresa_id = i.empresa_id
        WHERE i.id = ANY($1::uuid[])`,
      { bind: [[...new Set(ids)]], type: QueryTypes.SELECT },
    );
    return new Map(filas.map((f) => [f.id, f]));
  }

  /** Las filas de stock de la sucursal (todas, o las de los productos pedidos) por producto, sin bloquearlas. */
  private async filasDeStock(
    sucursalId: string,
    productoIds?: readonly string[],
  ): Promise<Map<string, FilaStock>> {
    const filas = await this.conexion.query<FilaStock>(
      `SELECT producto_id, saldo, dia_saldo::text AS dia_saldo, costo_promedio::text AS costo_promedio,
              stock_minimo, bajo_minimo_desde
         FROM stock_sucursal
        WHERE sucursal_id = $1 AND ($2::uuid[] IS NULL OR producto_id = ANY($2::uuid[]))`,
      { bind: [sucursalId, productoIds ?? null], type: QueryTypes.SELECT },
    );
    return new Map(filas.map((f) => [f.producto_id, f]));
  }

  /** La fecha del último movimiento de cada producto en la sucursal. */
  private async ultimosMovimientos(
    sucursalId: string,
    productoIds: readonly string[],
  ): Promise<Map<string, Date>> {
    if (productoIds.length === 0) return new Map();
    const filas = await this.conexion.query<FilaUltimoMovimiento>(
      `SELECT producto_id, max(fecha) AS ultimo
         FROM movimiento_kardex
        WHERE sucursal_id = $1 AND producto_id = ANY($2::uuid[])
        GROUP BY producto_id`,
      { bind: [sucursalId, [...productoIds]], type: QueryTypes.SELECT },
    );
    return new Map(filas.map((f) => [f.producto_id, f.ultimo]));
  }

  /**
   * Lo cargado y lo vendido (neto de devoluciones) del día operativo de hoy por producto (criterio 30). Las `VENTA`
   * y las `DEVOLUCION` suman con su signo; lo vendido es lo contrario de esa suma.
   */
  private async delDia(
    sucursalId: string,
    productoIds: readonly string[],
    hoy: string,
  ): Promise<Map<string, { cargadas: number; vendidas: number }>> {
    if (productoIds.length === 0) return new Map();
    const filas = await this.conexion.query<FilaDelDia>(
      `SELECT producto_id,
              coalesce(sum(cantidad) FILTER (WHERE tipo = 'CARGA'), 0)::int AS cargadas,
              (-coalesce(sum(cantidad) FILTER (WHERE tipo IN ('VENTA', 'DEVOLUCION')), 0))::int AS vendidas
         FROM movimiento_kardex
        WHERE sucursal_id = $1 AND producto_id = ANY($2::uuid[]) AND dia_operativo = $3::date
        GROUP BY producto_id`,
      { bind: [sucursalId, [...productoIds], hoy], type: QueryTypes.SELECT },
    );
    return new Map(
      filas.map((f) => [f.producto_id, { cargadas: f.cargadas, vendidas: f.vendidas }]),
    );
  }
}

/** El costo del cierre pendiente, que sale como toda salida: al promedio vigente (criterio 78). */
function costosDelCierre(
  cantidad: number,
  costoPromedio: string | null,
): { costoUnitario: string | null; costoTotal: string | null; costoPromedio: string | null } {
  return { ...costoDeSalida(cantidad, costoPromedio), costoPromedio };
}
