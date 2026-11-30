import { Inject, Injectable } from '@nestjs/common';
import type { ParteDeStock } from '@restaurante/dominio';
import { evaluarSalida } from '@restaurante/dominio/inventario';
import { CartaConsultaService } from '../carta';
import { SuscripcionService } from '../plataforma';
import type {
  AlAnularDeEnviosEntrada,
  AlAnularEntrada,
  AlEnviarEntrada,
  DisponiblesEntrada,
  InventarioPuerto,
  PartesDeUnEnvio,
} from '../pedidos/inventario/inventario.puerto';
import {
  cantidadFueraDeRango,
  exigirEntradaEnRango,
  stockInsuficiente,
} from './errores-inventario';
import { MovimientosDeStock, type MovimientoNuevo } from './movimientos';
import { ReglasInventarioService } from './reglas.service';

/**
 * El inventario real (historia 007, entrega 7a): implementa el puerto `INVENTARIO` de pedidos sin cambiar su firma.
 * Descuenta al enviar, devuelve o mermea al anular y responde cuántos quedan (`disponibles`). Es dueño de
 * `inventario_sucursal`, `stock_sucursal`, `movimiento_kardex` y `operacion_stock` (por sus servicios; los demás
 * módulos nunca consultan esas tablas). Todo corre dentro de la transacción de quien lo llama: si lanza, esa
 * transacción se revierte entera (todo o nada, criterio 12).
 *
 * El tipo de control que manda para decidir si una venta o una devolución descuenta es el de cada parte tal como lo
 * guardó la línea (criterio 27). El cierre pendiente y el día del saldo de la fila, en cambio, siguen al tipo vigente del
 * producto en la carta (`MovimientosDeStock.abrir`). Una anulación solo devuelve lo que el envío de origen descontó.
 */
@Injectable()
export class InventarioService implements InventarioPuerto {
  constructor(
    @Inject(SuscripcionService) private readonly suscripciones: SuscripcionService,
    @Inject(ReglasInventarioService) private readonly reglas: ReglasInventarioService,
    @Inject(CartaConsultaService) private readonly carta: CartaConsultaService,
    @Inject(MovimientosDeStock) private readonly movimientos: MovimientosDeStock,
  ) {}

  /**
   * Llamado una vez por envío o venta de mostrador, dentro de su transacción (criterios 9 a 23). Sin partes, o sin el
   * módulo `INVENTARIO` en el plan de la sucursal, no lee ni escribe nada de inventario (criterios 10 y 11).
   */
  async alEnviar(entrada: AlEnviarEntrada): Promise<void> {
    const { sucursalId, envioId, partes } = entrada;
    if (partes.length === 0 || !(await this.controlActivo(sucursalId))) return;

    const bloquearUnidades = await this.reglas.bloqueaUnidades(sucursalId);
    const dia = await this.movimientos.diaDe(sucursalId);
    // El cierre pendiente se confirma aparte, antes: si la venta se rechaza y se revierte, el cierre no se pierde.
    await this.movimientos.cerrarPendientesAparte(
      sucursalId,
      partes.map((p) => p.productoId),
      dia,
    );
    const lote = await this.movimientos.abrir(
      sucursalId,
      partes.map((p) => ({ productoId: p.productoId, tipoControlStock: p.tipoControlStock })),
      dia,
    );
    const saldos = new Map(
      partes.map((p) => [
        p.productoId,
        lote.productos.get(p.productoId.toLowerCase())?.vigente ?? 0,
      ]),
    );
    const evaluacion = evaluarSalida({ partes, saldos, bloquearUnidades });
    if (!evaluacion.ok) {
      throw evaluacion.codigo === 'STOCK_INSUFICIENTE'
        ? stockInsuficiente(evaluacion.faltantes)
        : cantidadFueraDeRango();
    }
    await this.movimientos.registrar(
      lote,
      partes.map((p): MovimientoNuevo => ({
        productoId: p.productoId,
        tipo: 'VENTA',
        cantidad: -p.cantidad,
        origen: 'ENVIO',
        origenId: envioId,
      })),
    );
  }

  /**
   * Llamado una vez por anulación de ítem o de orden, dentro de su transacción (criterios 24 a 29): una `DEVOLUCION`
   * por parte y, con destino `MERMA`, además una `MERMA` de la misma cantidad (el saldo no cambia, la pérdida queda en
   * el kardex).
   */
  alAnular(entrada: AlAnularEntrada): Promise<void> {
    return this.anular(entrada, undefined);
  }

  /** La anulación con las partes agrupadas por envío: solo se devuelve lo que ese envío descontó (criterio 27 generalizado). */
  alAnularDeEnvios(entrada: AlAnularDeEnviosEntrada): Promise<void> {
    return this.anular(entrada, entrada.porEnvio);
  }

  private async anular(
    entrada: AlAnularEntrada,
    porEnvio: readonly PartesDeUnEnvio[] | undefined,
  ): Promise<void> {
    const { sucursalId, anulacionId, destino } = entrada;
    if (entrada.partes.length === 0 || !(await this.controlActivo(sucursalId))) return;

    // Solo se devuelve lo que el envío original descontó: si no hay una VENTA de ese envío y ese producto (el módulo
    // estaba apagado al enviar, o cualquier otro motivo), no hay nada que devolver (criterio 27 generalizado).
    const partes = await this.partesVendidas(sucursalId, entrada, porEnvio);
    if (partes.length === 0) return;

    const dia = await this.movimientos.diaDe(sucursalId);
    await this.movimientos.cerrarPendientesAparte(
      sucursalId,
      partes.map((p) => p.productoId),
      dia,
    );
    const lote = await this.movimientos.abrir(
      sucursalId,
      partes.map((p) => ({ productoId: p.productoId, tipoControlStock: p.tipoControlStock })),
      dia,
    );
    const movimientos: MovimientoNuevo[] = [];
    for (const parte of partes) {
      const vigente = lote.productos.get(parte.productoId.toLowerCase())?.vigente ?? 0;
      exigirEntradaEnRango(vigente, parte.cantidad);
      movimientos.push({
        productoId: parte.productoId,
        tipo: 'DEVOLUCION',
        cantidad: parte.cantidad,
        origen: 'ANULACION',
        origenId: anulacionId,
      });
      if (destino === 'MERMA') {
        movimientos.push({
          productoId: parte.productoId,
          tipo: 'MERMA',
          cantidad: -parte.cantidad,
          origen: 'ANULACION',
          origenId: anulacionId,
          motivo: 'Anulación',
        });
      }
    }
    await this.movimientos.registrar(lote, movimientos);
  }

  /** Las partes de la anulación que el envío de origen descontó, sumadas por producto. */
  private async partesVendidas(
    sucursalId: string,
    entrada: AlAnularEntrada,
    porEnvio: readonly PartesDeUnEnvio[] | undefined,
  ): Promise<ParteDeStock[]> {
    if (porEnvio === undefined) return [...entrada.partes];
    const vendidas = await this.movimientos.ventasRegistradas(
      sucursalId,
      porEnvio.flatMap((e) =>
        e.partes.map((p) => ({ envioId: e.envioId.toLowerCase(), productoId: p.productoId })),
      ),
    );
    const porProducto = new Map<string, ParteDeStock>();
    for (const envio of porEnvio) {
      for (const parte of envio.partes) {
        if (!vendidas.has(`${envio.envioId.toLowerCase()}:${parte.productoId.toLowerCase()}`))
          continue;
        const actual = porProducto.get(parte.productoId);
        if (actual === undefined) porProducto.set(parte.productoId, { ...parte });
        else actual.cantidad += parte.cantidad;
      }
    }
    return [...porProducto.values()];
  }

  /**
   * El saldo vigente de cada producto con control pedido (criterio 49); vacío sin el módulo (criterio 10). Cuatro
   * consultas fijas, las mismas con 2 que con 200 productos: los módulos del plan, la carta (qué productos tienen
   * control y el destino de sus sobrantes), la hora de corte y las filas de stock, sin bloquearlas.
   */
  async disponibles(entrada: DisponiblesEntrada): Promise<ReadonlyMap<string, number>> {
    const { sucursalId, productoIds } = entrada;
    if (productoIds.length === 0 || !(await this.controlActivo(sucursalId))) return new Map();
    const controles = await this.carta.controlDeStock(productoIds);
    for (const [id, control] of controles) {
      if (control.tipoControlStock === 'SIN_CONTROL') controles.delete(id);
    }
    if (controles.size === 0) return new Map();
    const dia = await this.movimientos.diaDe(sucursalId);
    return this.movimientos.leerVigentes(sucursalId, controles, dia);
  }

  private async controlActivo(sucursalId: string): Promise<boolean> {
    return (await this.suscripciones.modulosDeSucursal(sucursalId)).includes('INVENTARIO');
  }
}
