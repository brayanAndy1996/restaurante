import { Inject, Injectable } from '@nestjs/common';
import type { TicketPedidoRespuesta } from '@restaurante/contratos';
import { telefonoLegible, vueltoEstimado } from '@restaurante/dominio';
import { RELOJ, horaLocal, type Reloj } from '../../nucleo/reloj';
import { conMarcas, documentoDePedido } from '../impresion';
import {
  IMPRESION,
  OrdenesSinMesaService,
  type ImpresionPuerto,
  type OrdenSinMesaLeida,
} from '../pedidos';
import { SucursalesConsultaService } from '../plataforma';
import { Entregas, type EntregaLeida } from './entregas';
import { noEncontrado } from './errores-delivery';

/**
 * El ticket del pedido (historia 008, criterio 63; pregunta 9): la hoja que sale en la impresora de caja al confirmar un
 * pedido web o registrar uno por teléfono, con los datos de entrega y los montos, que acompaña la bolsa. **No es un
 * comprobante.** Se encola en la transacción de quien llama (la cola de 3b avisa al puente después de confirmar), como un
 * trabajo `PEDIDO` ligado a la orden. Sin impresora de caja, la operación se hace igual y no queda trabajo.
 *
 * Los montos son los de la cuenta en ese momento (el ticket de una reimpresión lleva también las adiciones), con el
 * subtotal sin el cargo de envío, que sale en su propia línea.
 */
@Injectable()
export class TicketDePedido {
  constructor(
    @Inject(IMPRESION) private readonly impresion: ImpresionPuerto,
    @Inject(OrdenesSinMesaService) private readonly ordenes: OrdenesSinMesaService,
    @Inject(Entregas) private readonly entregas: Entregas,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /**
   * Encola el ticket de la orden en la impresora de caja de su sucursal. `{ trabajoId: null, impresion: 'SIN_IMPRESORA' }`
   * si la sucursal no tiene una. Con `reimpresion`, el ticket lleva la marca "REIMPRESIÓN" y los datos de este instante.
   */
  async encolar(
    ordenId: string,
    opciones: { reimpresion: boolean },
  ): Promise<TicketPedidoRespuesta> {
    const orden = await this.ordenes.leer(ordenId);
    const entrega = await this.entregas.deOrden(ordenId);
    if (orden === null || entrega === null) throw noEncontrado('El pedido');
    const sucursalId = entrega.sucursalId;
    const impresora = await this.impresion.impresoraDeCaja(sucursalId);
    if (impresora === null) return { trabajoId: null, impresion: 'SIN_IMPRESORA' };

    const sucursal = await this.sucursales.contactoPublico(sucursalId);
    const documento = documentoDePedido(paraElTicket(orden, entrega), {
      sucursal: sucursal?.nombre ?? '',
      hora: horaLocal(this.reloj.ahora()),
    });
    // Una reimpresión lleva el id del trabajo de la emisión (así la réplica de un pedido por teléfono reconoce el original).
    const emision = opciones.reimpresion ? await this.impresion.trabajoDePedido(ordenId) : null;
    const [trabajoId] = await this.impresion.encolar([
      {
        sucursalId,
        impresoraId: impresora.id,
        estacionId: null,
        tipo: 'PEDIDO',
        comandaId: null,
        precuentaId: null,
        mesa: `${orden.tipo === 'DELIVERY' ? 'Delivery' : 'Para llevar'} ${orden.numero}`,
        ordenId: orden.ordenId,
        envioNumero: null,
        reimpresionDeId: emision,
        documento: opciones.reimpresion ? conMarcas(documento, { reimpresion: true }) : documento,
      },
    ]);
    return { trabajoId: trabajoId!, impresion: 'EN_COLA' };
  }
}

/** Lo que la plantilla toma del pedido: la cuenta de ahora y los datos de entrega. */
function paraElTicket(orden: OrdenSinMesaLeida, entrega: EntregaLeida) {
  const cuenta = orden.cuenta;
  const subtotal = cuenta?.subtotal ?? '0.00';
  const total = cuenta?.total ?? '0.00';
  const vuelto = vueltoEstimado({
    total,
    pagaCon: entrega.pagaCon,
    envioPorCoordinar: orden.tipo === 'DELIVERY' && entrega.costoEnvio === null,
  });
  return {
    numero: orden.numero,
    tipo: orden.tipo,
    cliente: { nombre: entrega.nombre, telefono: telefonoLegible(entrega.telefono) },
    direccion: entrega.direccion,
    referencia: entrega.referencia,
    distrito: entrega.distrito,
    lineas: orden.lineas.map((l) => ({
      cantidad: l.cantidad,
      nombre: l.nombre,
      modificadores: l.modificadores.map((m) => m.nombre),
      observacion: l.observacion,
      total: l.total,
    })),
    subtotal,
    costoEnvio: orden.cargo?.monto ?? entrega.costoEnvio,
    total,
    formaPago: entrega.formaPago,
    pagaCon: entrega.pagaCon,
    vueltoEstimado: vuelto !== null && typeof vuelto === 'object' ? null : vuelto,
    ruc: entrega.ruc,
    nota: entrega.nota,
  };
}
