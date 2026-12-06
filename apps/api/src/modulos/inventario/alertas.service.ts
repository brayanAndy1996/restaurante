import { Inject, Injectable } from '@nestjs/common';
import type {
  AlertasStockRespuesta,
  StockMinimoEntrada,
  StockProducto,
} from '@restaurante/contratos';
import { bajoMinimo, instanteDeCierre } from '@restaurante/dominio/inventario';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { AuditoriaService } from '../auditoria';
import { CartaConsultaService } from '../carta';
import { SesionActual } from '../seguridad';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import { noEncontrado } from './errores-inventario';
import { InventarioConsultaService } from './inventario-consulta.service';
import { cierreDe, MovimientosDeStock } from './movimientos';

interface FilaMinimo {
  producto_id: string;
  saldo: number;
  dia_saldo: string | null;
  stock_minimo: number;
  bajo_minimo_desde: Date | null;
}

/**
 * Stock mínimo y alertas de la sucursal activa (historia 007, entrega 7b, criterios 86 a 89). El mínimo vive en
 * `stock_sucursal.stock_minimo` y `bajo_minimo_desde` dice desde cuándo el producto está bajo él; ambos los escribe
 * `MovimientosDeStock` (el único que escribe `stock_sucursal`) y publica `inventario.alerta` cuando el producto cruza
 * su mínimo, también cuando lo cruza una venta, una merma, un cierre, un ingreso o un ajuste.
 *
 * Orden de los cerrojos (plan, "Carga, ajuste, merma"): `producto` `FOR KEY SHARE` (antes de leer el tipo de control) →
 * `stock_sucursal`. Cambiar un mínimo no escribe el kardex.
 */
@Injectable()
export class AlertasService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(CartaConsultaService) private readonly carta: CartaConsultaService,
    @Inject(MovimientosDeStock) private readonly movimientos: MovimientosDeStock,
    @Inject(InventarioConsultaService) private readonly consultas: InventarioConsultaService,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * Criterio 86: fija o quita (`null`) el mínimo y devuelve el `stockProducto` de la sucursal activa; 404 si el
   * producto es de otra empresa o no existe; 422 `REFERENCIA_INVALIDA` sin control; audita `configurar_stock_minimo`
   * (sin fila si no cambia). Publica `inventario.alerta` si cruza (criterio 89).
   */
  async fijarMinimo(productoId: string, entrada: StockMinimoEntrada): Promise<StockProducto> {
    const sucursalId = this.sesion.sucursalActiva();
    const id = productoId.toLowerCase();
    const nuevo = entrada.stockMinimo;

    const controles = await this.carta.bloquearYLeerControlDeStock([id]);
    const control = controles.get(id);
    if (control === undefined) throw noEncontrado('El producto');
    if (control.tipoControlStock === 'SIN_CONTROL') {
      throw new ErrorAplicacion(
        422,
        'REFERENCIA_INVALIDA',
        'Una de las referencias no existe o no es válida',
        [{ campo: 'productoId', mensaje: 'Debe ser un producto con control de stock' }],
      );
    }

    // Quitar el mínimo de un producto que no tiene fila de stock no cambia nada: no se crea la fila (`abrir` la crea en 0) ni se
    // escribe nada (ronda 1, falla C3). Sin la fila no hay mínimo ni saldo; con ella, `abrir` la toma y compara.
    if (nuevo === null && !(await this.movimientos.conFilaDeStock(sucursalId, [id])).has(id)) {
      return this.consultas.stockDeProducto(id, sucursalId);
    }
    const dia = await this.movimientos.diaDe(sucursalId);
    const lote = await this.movimientos.abrir(
      sucursalId,
      [{ productoId: id, tipoControlStock: 'UNIDADES' }],
      dia,
      controles,
    );
    const antes = lote.productos.get(id)?.stockMinimo ?? null;
    if (antes !== nuevo) {
      // Registra además el cierre pendiente de una porción, como toda escritura (criterio 36).
      await this.movimientos.registrar(lote, [], { minimos: new Map([[id, nuevo]]) });
      await this.auditoria.registrar({
        accion: 'configurar_stock_minimo',
        entidad: 'producto',
        entidadId: id,
        sucursalId,
        detalle: {
          nombre: control.nombre,
          antes: { stockMinimo: antes },
          despues: { stockMinimo: nuevo },
        },
      });
    }
    return this.consultas.stockDeProducto(id, sucursalId);
  }

  /**
   * Criterio 88: los productos bajo mínimo de la sucursal activa, del que bajó hace más tiempo al más reciente. Se
   * miden con el saldo vigente (con el cierre pendiente aplicado, criterio 36), igual que `bajoMinimo` de
   * `GET /inventario/stock`. Un producto inactivo se avisa igual que uno activo; uno que hoy es `SIN_CONTROL` nunca está bajo mínimo y no se avisa.
   */
  async alertas(): Promise<AlertasStockRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
    const dia = await this.movimientos.diaDe(sucursalId);
    const filas = await this.conexion.query<FilaMinimo>(
      `SELECT producto_id, saldo, dia_saldo::text AS dia_saldo, stock_minimo, bajo_minimo_desde
         FROM stock_sucursal
        WHERE sucursal_id = $1 AND stock_minimo IS NOT NULL`,
      { bind: [sucursalId], type: QueryTypes.SELECT },
    );
    const controles = await this.carta.controlDeStock(filas.map((f) => f.producto_id));
    const alertas = filas.flatMap((fila) => {
      const control = controles.get(fila.producto_id);
      // Un producto inactivo bajo su mínimo sí se avisa (coincide con `bajoMinimo` del stock y con el aviso en tiempo real); uno
      // que hoy es `SIN_CONTROL` nunca está bajo mínimo.
      if (control === undefined || control.tipoControlStock === 'SIN_CONTROL') return [];
      const tipo = control.tipoControlStock === 'PORCIONES' ? 'PORCIONES' : 'UNIDADES';
      const cierre = cierreDe(tipo, control.destinoSobrantes, fila.saldo, fila.dia_saldo, dia.hoy);
      const saldo = cierre?.accion === 'MERMA' ? 0 : fila.saldo;
      if (!bajoMinimo(saldo, fila.stock_minimo)) return [];
      // Bajó con un movimiento o un cambio de mínimo ya registrado, o por un cierre que todavía nadie registró.
      const desde =
        fila.bajo_minimo_desde ??
        (cierre?.accion === 'MERMA'
          ? instanteDeCierre(cierre.diaCerrado, dia.horaCorte)
          : dia.ahora);
      return [
        {
          productoId: fila.producto_id,
          nombre: control.nombre,
          saldo,
          stockMinimo: fila.stock_minimo,
          desde,
        },
      ];
    });
    alertas.sort(
      (a, b) =>
        a.desde.getTime() - b.desde.getTime() ||
        a.nombre.localeCompare(b.nombre, 'es') ||
        a.productoId.localeCompare(b.productoId),
    );
    return {
      sucursalId,
      alertas: alertas.map((a) => ({ ...a, desde: a.desde.toISOString() })),
    };
  }
}
