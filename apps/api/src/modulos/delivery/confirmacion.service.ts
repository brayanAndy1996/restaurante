import { Inject, Injectable } from '@nestjs/common';
import {
  confirmacionRespuestaSchema,
  rechazoRespuestaSchema,
  type CampoError,
  type ConfirmacionEntrada,
  type ConfirmacionRespuesta,
  type EnvioRespuesta,
  type LineaEnvioEntradaValidada,
  type RechazoEntrada,
  type RechazoRespuesta,
} from '@restaurante/contratos';
import { estadoVigentePedido, sumarMontos } from '@restaurante/dominio';
import { compararMontos } from '@restaurante/dominio/caja';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { OrdenesSinMesaService, type OrdenSinMesaBloqueada } from '../pedidos';
import { SesionActual, UsuariosConsultaService } from '../seguridad';
import { BandejaService } from './bandeja.service';
import { ClientesService } from './clientes.service';
import { DeliveryConfiguracionService } from './configuracion.service';
import { Entregas, type EntregaLeida } from './entregas';
import {
  costoEnvioNoAceptado,
  costoEnvioRequerido,
  pedidoCerrado,
  pedidoVencido,
  posicionesInvalidas,
  productoEnvioNoConfigurado,
} from './errores-delivery';
import { EventosDelivery } from './eventos-delivery';
import { MensajesDePedido } from './mensajes';
import { PedidoWebGuardado, autorDe, type PedidoWebLeido } from './pedido-web-guardado';
import { huellaDeConfirmacion } from './replica';
import { TicketDePedido } from './ticket-de-pedido';

/**
 * Quién es "la misma persona" que confirmó o rechazó (criterio 42): una persona con usuario es la misma desde cualquier
 * sesión o equipo; una sesión de soporte no tiene usuario, así que "la misma" es solo la misma sesión. Sin sesión guardada
 * no se puede afirmar que sea la misma.
 */
function esLaMismaPersona(
  actual: { usuarioId: string | null; sesionId: string | null },
  autor: { usuarioId: string | null; sesionId: string | null },
): boolean {
  if (actual.usuarioId !== null) return autor.usuarioId === actual.usuarioId;
  return autor.usuarioId === null && actual.sesionId !== null && autor.sesionId === actual.sesionId;
}

/**
 * Confirmar y rechazar un pedido web (historia 008, criterios 36 a 51; ruta crítica P2 y P4), con el flujo de `plan.md`:
 *
 * 1. La orden se bloquea (`FOR UPDATE`; 404 si no es de la sucursal, es de B o no es un pedido): las confirmaciones, los
 *    rechazos y quien guarda un vencido se turnan por ella (criterio 44). Después, `pedido_web` y `entrega` con `FOR UPDATE`.
 * 2. Con el reloj de la API **después de bloquear**: un pendiente vencido se guarda como `VENCIDA` y responde 409
 *    `PEDIDO_VENCIDO` confirmando esa escritura (el error lleva `conservarCambios`); un pedido ya confirmado responde, a la
 *    misma persona con la misma entrada, su respuesta original, y a cualquiera otro 409 `PEDIDO_CERRADO`.
 * 3. Las posiciones y el costo de envío; el envío de 004 con los precios de ahora (`confirmarYEnviar`); el cargo de envío;
 *    quién confirmó; el ticket; el evento. Todo en la transacción de la petición: cualquier 422 la revierte entera.
 *
 * Orden de los cerrojos (plan): el turno abierto de la sucursal (`FOR SHARE`, ronda 2), orden, `pedido_web` y `entrega`, el envío de 004 (productos de las líneas y el producto de
 * envío, en una sola pasada ascendente, y el stock de 007, en su orden) y el cliente: nadie toma una orden después del
 * stock ni un cliente antes de una orden. `prepararCargo` vuelve a pedir el producto de envío, que ya es suyo.
 */
@Injectable()
export class ConfirmacionService {
  constructor(
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(UsuariosConsultaService) private readonly usuarios: UsuariosConsultaService,
    @Inject(OrdenesSinMesaService) private readonly ordenes: OrdenesSinMesaService,
    @Inject(Entregas) private readonly entregas: Entregas,
    @Inject(PedidoWebGuardado) private readonly pedidosWeb: PedidoWebGuardado,
    @Inject(BandejaService) private readonly bandeja: BandejaService,
    @Inject(MensajesDePedido) private readonly mensajes: MensajesDePedido,
    @Inject(TicketDePedido) private readonly ticket: TicketDePedido,
    @Inject(DeliveryConfiguracionService)
    private readonly configuracion: DeliveryConfiguracionService,
    @Inject(EventosDelivery) private readonly eventos: EventosDelivery,
    @Inject(ClientesService) private readonly clientes: ClientesService,
  ) {}

  // ---------------------------------------------------------------------------------------------------
  // Confirmar (criterios 36 a 46)
  // ---------------------------------------------------------------------------------------------------

  /** `POST /pedidos/:id/confirmacion`: la orden pasa a `ABIERTA` y sus líneas van a cocina con el envío de 004. */
  async confirmar(
    ordenIdEntrada: string,
    entrada: ConfirmacionEntrada,
  ): Promise<ConfirmacionRespuesta> {
    const ordenId = ordenIdEntrada.toLowerCase();
    const sucursalId = this.sesion.sucursalActiva();
    const principal = this.sesion.principal();

    // Antes que la orden: el turno abierto de la sucursal con `FOR SHARE` (ronda 2, falla F6, criterio 65), como la venta de
    // mostrador de 006. El cierre Z lo toma `FOR UPDATE`: si ya lo tiene, esperamos y al reanudar vemos que no queda
    // turno; si lo tenemos nosotros, el Z espera a que esta confirmación termine y entonces la cuenta como orden abierta.
    const turnos = await this.ordenes.tomarTurnos(sucursalId);
    const orden = await this.ordenes.bloquear(ordenId);
    const pedido = await this.pedidosWeb.leer(ordenId, true);
    const entrega = await this.entregas.deOrden(ordenId, true);
    // Un pedido por teléfono (sin `pedido_web`) ya nació confirmado.
    if (pedido === null || entrega === null) throw pedidoCerrado(orden.estado);

    // El instante que decide si venció es el del reloj de la API después de bloquear la orden (criterio 43).
    const ahora = this.reloj.ahora();
    const huella = huellaDeConfirmacion(entrada);
    if (orden.estado !== 'PENDIENTE') {
      return this.yaResuelto(orden, pedido, huella, principal);
    }
    await this.exigirVigente(ordenId, orden, ahora);
    // Una réplica y un vencido responden como siempre; confirmar de verdad falla si el Z cerró el último turno mientras esperábamos.
    this.ordenes.exigirTurno(turnos);

    // La entrada: posiciones y costo de envío (criterios 36 y 39).
    this.validarPosiciones(pedido, entrada);
    const costoEnvio = this.costoDeEnvio(entrega, entrada);
    const config = await this.configuracion.configuracion(sucursalId);
    const hayCargo = orden.tipo === 'DELIVERY' && compararMontos(costoEnvio, '0.00') > 0;
    // Sin un producto de envío que sirva no se confirma un delivery con costo (criterio 39).
    if (hayCargo && (config.productoEnvio === null || config.productoEnvioId === null)) {
      throw productoEnvioNoConfigurado();
    }
    const tiempoEstimado = entrada.tiempoEstimadoMinutos ?? config.tiempoEstimadoMinutos;

    // El envío de 004: cada línea se prepara de nuevo con la carta de ahora (criterio 37), con tiempo 1 y "para llevar".
    const lineasEnvio: LineaEnvioEntradaValidada[] = entrada.lineas.map((l) => {
      const guardada = pedido.lineas[l.posicion]!;
      return {
        productoId: guardada.productoId,
        modificadorIds: [...guardada.modificadorIds],
        cantidad: l.cantidad,
        ...(guardada.observacion === null ? {} : { observacion: guardada.observacion }),
        tiempo: 1,
        paraLlevar: true,
      };
    });
    let envio: EnvioRespuesta;
    try {
      envio = await this.ordenes.confirmarYEnviar({
        ordenId,
        lineas: lineasEnvio,
        // El producto del cargo se bloquea con los de las líneas, en una sola pasada ascendente (ronda 1, falla F2).
        productoEnvioId: hayCargo ? config.productoEnvioId : null,
      });
    } catch (error) {
      throw conPosiciones(error, entrada);
    }

    // El cargo de envío: un ítem más de la cuenta (criterio 39). El envío de 004 ya avisó `orden.cambio`.
    if (hayCargo) {
      await this.ordenes.agregarCargo({
        ordenId,
        productoId: config.productoEnvioId!,
        monto: costoEnvio,
        avisar: false,
      });
    }
    // La ficha del cliente se escribe aquí, al confirmar (criterios 40 y 71), con su consentimiento y después de la
    // orden y la entrega; crear el pedido no la toca.
    if (entrega.consentimiento !== null) {
      const clienteId = await this.clientes.guardar({
        nombre: entrega.nombre,
        telefono: entrega.telefono,
        direccion: entrega.direccion,
        referencia: entrega.referencia,
        distrito: entrega.distrito,
        canal: 'WEB',
        consentimiento: entrega.consentimiento,
        en: ahora,
      });
      await this.entregas.asignarCliente(ordenId, clienteId, ahora);
    }

    // Quién confirmó, cuándo, las líneas, el costo y el tiempo (criterios 41 y 78).
    const lineasConfirmadas = [...entrada.lineas]
      .map(({ posicion, cantidad }) => ({ posicion, cantidad }))
      .sort((a, b) => a.posicion - b.posicion);
    await this.pedidosWeb.marcarConfirmado({
      ordenId,
      autor: autorDe(principal),
      en: ahora,
      lineasConfirmadas,
      huella,
    });
    await this.entregas.alConfirmar(ordenId, {
      costoEnvio,
      tiempoEstimadoMinutos: tiempoEstimado,
      en: ahora,
    });

    // La respuesta: el pedido ya confirmado, el mensaje al cliente y el ticket (criterio 63).
    const detalle = await this.bandeja.armarDetalle(ordenId);
    const mensaje = await this.mensajes.de('CONFIRMADO', {
      sucursalId,
      nombre: entrega.nombre,
      telefono: entrega.telefono,
      numero: detalle.numero,
      total: detalle.cuenta?.total ?? detalle.totalActual,
      tiempoEstimadoMinutos: tiempoEstimado,
    });
    const ticket = await this.ticket.encolar(ordenId, { reimpresion: false });
    const respuesta = confirmacionRespuestaSchema.parse({
      pedido: detalle,
      envio,
      mensaje,
      impresion: ticket.impresion,
      trabajoId: ticket.trabajoId,
    });
    await this.pedidosWeb.guardarRespuestaDeConfirmacion(ordenId, respuesta);

    this.eventos.cambio(sucursalId, { ordenId, estado: 'ABIERTA' });
    return respuesta;
  }

  // ---------------------------------------------------------------------------------------------------
  // Rechazar (criterios 47 y 48)
  // ---------------------------------------------------------------------------------------------------

  /** `POST /pedidos/:id/rechazo`: la orden queda `RECHAZADA` con quién, cuándo y el motivo. No toca nada más. */
  async rechazar(ordenIdEntrada: string, entrada: RechazoEntrada): Promise<RechazoRespuesta> {
    const ordenId = ordenIdEntrada.toLowerCase();
    const sucursalId = this.sesion.sucursalActiva();
    const principal = this.sesion.principal();

    const orden = await this.ordenes.bloquear(ordenId);
    const pedido = await this.pedidosWeb.leer(ordenId, true);
    const entrega = await this.entregas.deOrden(ordenId, true);
    if (pedido === null || entrega === null) throw pedidoCerrado(orden.estado);

    const ahora = this.reloj.ahora();
    if (orden.estado === 'RECHAZADA') {
      // La misma persona con el mismo motivo recibe la respuesta original (criterio 47).
      if (
        pedido.rechazadoEn !== null &&
        esLaMismaPersona(principal, pedido.rechazadoPor) &&
        pedido.motivoRechazo === entrada.motivo
      ) {
        return this.respuestaDeRechazo(ordenId, entrega, pedido.total, entrada.motivo);
      }
      throw pedidoCerrado('RECHAZADA');
    }
    if (orden.estado !== 'PENDIENTE') {
      throw await this.cerrado(orden, pedido, principal);
    }
    await this.exigirVigente(ordenId, orden, ahora);

    await this.ordenes.rechazar(ordenId, ahora);
    await this.pedidosWeb.marcarRechazado({
      ordenId,
      autor: autorDe(principal),
      en: ahora,
      motivo: entrada.motivo,
    });
    const respuesta = await this.respuestaDeRechazo(ordenId, entrega, pedido.total, entrada.motivo);
    this.eventos.cambio(sucursalId, { ordenId, estado: 'RECHAZADA' });
    return respuesta;
  }

  // ---------------------------------------------------------------------------------------------------
  // Apoyo
  // ---------------------------------------------------------------------------------------------------

  /** El detalle del pedido rechazado y el mensaje `RECHAZADO` (criterio 47). */
  private async respuestaDeRechazo(
    ordenId: string,
    entrega: EntregaLeida,
    total: string,
    motivo: string,
  ): Promise<RechazoRespuesta> {
    const detalle = await this.bandeja.armarDetalle(ordenId);
    const mensaje = await this.mensajes.de('RECHAZADO', {
      sucursalId: entrega.sucursalId,
      nombre: entrega.nombre,
      telefono: entrega.telefono,
      numero: detalle.numero,
      total,
      motivo,
    });
    return rechazoRespuestaSchema.parse({ pedido: detalle, mensaje });
  }

  /**
   * Un pendiente que ya venció (criterio 43): se guarda `VENCIDA` (con `descartada_en` igual a su `vence_en`) y se responde
   * 409 `PEDIDO_VENCIDO` confirmando esa escritura. Un pendiente vigente sigue.
   */
  private async exigirVigente(
    ordenId: string,
    orden: OrdenSinMesaBloqueada,
    ahora: Date,
  ): Promise<void> {
    if (orden.venceEn === null) return;
    if (estadoVigentePedido({ estado: 'PENDIENTE', venceEn: orden.venceEn }, ahora) === 'VENCIDA') {
      await this.ordenes.guardarVencida(ordenId);
      throw pedidoVencido();
    }
  }

  /**
   * Un pedido que ya no está pendiente. Si lo confirmó la misma persona con la misma entrada (aunque la `Idempotency-Key`
   * sea otra), su respuesta original; si no, 409 `PEDIDO_CERRADO` con el estado y, si lo confirmó otra persona, quién.
   */
  private async yaResuelto(
    orden: OrdenSinMesaBloqueada,
    pedido: PedidoWebLeido,
    huella: Buffer,
    principal: ReturnType<SesionActual['principal']>,
  ): Promise<ConfirmacionRespuesta> {
    // Una orden que se anuló después ya no es lo que dice la respuesta original: 409 `PEDIDO_CERRADO` con su estado.
    if (
      orden.estado !== 'ANULADA' &&
      pedido.confirmadoEn !== null &&
      pedido.huellaConfirmacion !== null &&
      esLaMismaPersona(principal, pedido.confirmadoPor) &&
      pedido.huellaConfirmacion.equals(huella)
    ) {
      return confirmacionRespuestaSchema.parse(pedido.respuestaConfirmacion);
    }
    throw await this.cerrado(orden, pedido, principal);
  }

  /** El 409 `PEDIDO_CERRADO` de un pedido que ya no está pendiente, con quién lo confirmó si fue otra persona. */
  private async cerrado(
    orden: OrdenSinMesaBloqueada,
    pedido: PedidoWebLeido,
    principal: ReturnType<SesionActual['principal']>,
  ): Promise<ErrorAplicacion> {
    const otraPersona =
      pedido.confirmadoEn !== null &&
      pedido.confirmadoPor.usuarioId !== null &&
      !esLaMismaPersona(principal, pedido.confirmadoPor);
    if (!otraPersona) return pedidoCerrado(orden.estado);
    const usuarioId = pedido.confirmadoPor.usuarioId!;
    const nombres = await this.usuarios.nombres([usuarioId]);
    return pedidoCerrado(orden.estado, { id: usuarioId, nombre: nombres.get(usuarioId) ?? '' });
  }

  /** 422 `DATOS_INVALIDOS` con `campos` si una `posicion` no es de una línea del pedido o se repite (criterio 36). */
  private validarPosiciones(pedido: PedidoWebLeido, entrada: ConfirmacionEntrada): void {
    const campos: CampoError[] = [];
    const vistas = new Set<number>();
    for (const linea of entrada.lineas) {
      if (linea.posicion >= pedido.lineas.length) {
        campos.push({
          campo: `lineas.${linea.posicion}`,
          mensaje: 'La posición no es de una línea del pedido',
        });
      } else if (vistas.has(linea.posicion)) {
        campos.push({ campo: `lineas.${linea.posicion}`, mensaje: 'La posición está repetida' });
      }
      vistas.add(linea.posicion);
    }
    if (campos.length > 0) throw posicionesInvalidas(campos);
  }

  /**
   * El costo de envío del pedido (criterio 39): el que quedó guardado al crearlo (`FIJO`, `POR_DISTRITO` y el recojo, que
   * no lo aceptan en la entrada), o el que escribe el cajero cuando estaba "a coordinar" (obligatorio).
   */
  private costoDeEnvio(entrega: EntregaLeida, entrada: ConfirmacionEntrada): string {
    if (entrega.costoEnvio === null) {
      if (entrada.costoEnvio === undefined) throw costoEnvioRequerido();
      return sumarMontos([entrada.costoEnvio]);
    }
    if (entrada.costoEnvio !== undefined) throw costoEnvioNoAceptado();
    return entrega.costoEnvio;
  }
}

/**
 * El envío de 004 numera sus líneas por su lugar en la lista; al cajero se le habla de las posiciones del pedido
 * (`lineas.<posición>`, como 005). Con un 422 por líneas, cada `campos.lineas.<i>` pasa a la posición de esa línea.
 */
function conPosiciones(error: unknown, entrada: ConfirmacionEntrada): unknown {
  if (!(error instanceof ErrorAplicacion) || error.campos === undefined) return error;
  const campos = error.campos.map((c) => {
    const coincide = /^lineas\.(\d+)$/.exec(c.campo);
    const linea = coincide === null ? undefined : entrada.lineas[Number(coincide[1])];
    return linea === undefined ? c : { ...c, campo: `lineas.${linea.posicion}` };
  });
  return new ErrorAplicacion(
    error.getStatus(),
    error.codigo,
    error.message,
    campos,
    error.reintentarEnSegundos,
    error.detalle,
    { conservarCambios: error.conservarCambios },
  );
}
