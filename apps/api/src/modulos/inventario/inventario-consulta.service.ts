import { Inject, Injectable } from '@nestjs/common';
import type {
  KardexConsultaValidada,
  KardexRespuesta,
  MovimientoKardex,
  PorcionesRespuesta,
  StockConsulta,
  StockProducto,
  StockSucursalRespuesta,
} from '@restaurante/contratos';
import { instanteDeCierre } from '@restaurante/dominio/inventario';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { CartaConsultaService, CartaDisponibilidadService } from '../carta';
import { SesionActual, UsuariosConsultaService } from '../seguridad';
import { autorDe, nombresDeAutores, type AutorDeFila } from './autores';
import { noEncontrado } from './errores-inventario';
import { cierreDe, MovimientosDeStock, vigenteDe, type ControlConStock } from './movimientos';

interface FilaStock {
  producto_id: string;
  saldo: number;
  dia_saldo: string | null;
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
   * aunque estén inactivos, por familia y nombre. En 7a no hay costos ni mínimos (la entrega 7b los llena).
   */
  async stock(consulta: StockConsulta): Promise<StockSucursalRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
    const dia = await this.movimientos.diaDe(sucursalId);
    const filas = await this.filasDeStock(sucursalId);
    // Los inactivos entran por tener saldo distinto de 0, y `saldo` es el vigente: el filtro se aplica sobre el saldo con
    // el cierre pendiente aplicado, no sobre el guardado (criterios 36 y 46; ronda 8, falla 2).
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
            cierreDe(tipo, control.destinoSobrantes, f.saldo, f.dia_saldo, dia.hoy),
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
    const ultimos = await this.ultimosMovimientos(
      sucursalId,
      productos.map((p) => p.productoId),
    );
    return {
      sucursalId,
      diaOperativo: dia.hoy,
      productos: productos.map((p): StockProducto => {
        const fila = filas.get(p.productoId);
        const tipo = p.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';
        const saldo =
          fila === undefined
            ? 0
            : vigenteDe(
                fila.saldo,
                cierreDe(tipo, p.destinoSobrantes, fila.saldo, fila.dia_saldo, dia.hoy),
              );
        return {
          productoId: p.productoId,
          nombre: p.nombre,
          familia: p.familia,
          tipoControlStock: p.tipoControlStock,
          activo: p.activo,
          saldo,
          costoPromedio: null,
          valorizado: null,
          stockMinimo: null,
          bajoMinimo: false,
          ultimoMovimientoEn: ultimos.get(p.productoId)?.toISOString() ?? null,
        };
      }),
      // En 7a ningún `valorizado` existe: la suma es 0 (la 7b la calcula, criterio 85).
      totalValorizado: '0.00',
    };
  }

  /**
   * Criterio 47: el kardex de un producto en la sucursal activa, del más nuevo al más viejo, con el cierre pendiente
   * (si lo hay) arriba de todo en la primera página. Un producto de otra empresa o inexistente es un 404, y también el
   * que no tiene control ni historia en la sucursal; uno que hoy es `SIN_CONTROL` pero conserva su fila de stock se
   * muestra igual (historia 007, ronda 1, falla 6).
   */
  async kardex(productoId: string, consulta: KardexConsultaValidada): Promise<KardexRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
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
              motivo, creado_por_usuario_id, creado_por_superadministrador_id, creado_por_sistema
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

    const movimientos: MovimientoKardex[] = pagina.map((f) => ({
      numero: f.numero,
      pendiente: false,
      fecha: f.fecha.toISOString(),
      diaOperativo: f.dia_operativo,
      tipo: f.tipo,
      origen: { tipo: f.origen, id: f.origen_id },
      cantidad: f.cantidad,
      saldo: f.saldo,
      costoUnitario: null,
      costoTotal: null,
      costoPromedio: null,
      motivo: f.motivo,
      autor: autorDe(f, nombres),
    }));

    // El cierre que todavía nadie registró se muestra como el movimiento que será, arriba de todo (criterio 47).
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
        costoUnitario: null,
        costoTotal: null,
        costoPromedio: null,
        motivo: `Sobrantes del día ${cierre.diaCerrado}`,
        autor: { tipo: 'SISTEMA' },
      });
    }

    return {
      producto: { id, nombre: control.nombre, tipoControlStock: control.tipoControlStock },
      sucursalId,
      saldo,
      costoPromedio: null,
      valorizado: null,
      movimientos,
      siguiente: hayMas ? (pagina[pagina.length - 1]?.numero ?? null) : null,
    };
  }

  /** Las filas de stock de la sucursal (todas, o las de los productos pedidos) por producto, sin bloquearlas. */
  private async filasDeStock(
    sucursalId: string,
    productoIds?: readonly string[],
  ): Promise<Map<string, FilaStock>> {
    const filas = await this.conexion.query<FilaStock>(
      `SELECT producto_id, saldo, dia_saldo::text AS dia_saldo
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
