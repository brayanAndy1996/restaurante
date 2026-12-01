import { Inject, Injectable } from '@nestjs/common';
import {
  registroTelefonicoRespuestaSchema,
  type EnvioRespuesta,
  type LineaEnvioEntradaValidada,
  type PedidoDetalle,
  type PedidoTelefonicoEntradaValidada,
  type RegistroTelefonicoRespuesta,
  type TicketPedidoRespuesta,
} from '@restaurante/contratos';
import {
  TIPOS_PEDIDO,
  VERSION_CONSENTIMIENTO,
  costoDeEnvio,
  normalizarTelefono,
  sumarMontos,
  vueltoEstimado,
} from '@restaurante/dominio';
import { compararMontos } from '@restaurante/dominio/caja';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { IMPRESION, OrdenesSinMesaService, type ImpresionPuerto } from '../pedidos';
import { SesionActual } from '../seguridad';
import { BandejaService } from './bandeja.service';
import { ClientesService } from './clientes.service';
import { DeliveryConfiguracionService } from './configuracion.service';
import { Entregas } from './entregas';
import {
  costoEnvioNoAceptado,
  costoEnvioRequerido,
  distritoSinCobertura,
  idReutilizado,
  modalidadNoDisponible,
  pagaConInsuficiente,
  productoEnvioNoConfigurado,
  telefonoInvalido,
} from './errores-delivery';
import { EventosDelivery } from './eventos-delivery';
import { MensajesDePedido } from './mensajes';
import {
  huellaDeEntradaTelefonica,
  normalizarEntradaTelefonica,
  type EntradaTelefonicaNormalizada,
} from './replica';
import { TicketDePedido } from './ticket-de-pedido';

/**
 * El pedido por teléfono (historia 008, criterios 53 a 57; ruta crítica P3): el cajero registra lo que le dicta el cliente
 * y el pedido nace `ABIERTA` y va a cocina en el mismo paso. Todo o nada, en la transacción de la petición:
 *
 * 1. Forma y teléfono (400), el consultivo del `id` y la réplica por `id` (criterio 56): el mismo `id` con la misma entrada
 *    normalizada devuelve lo guardado, sin otra orden, número, envío, comanda, cargo, trabajo ni movimiento de stock; con
 *    otra entrada o de otra sucursal, 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`.
 * 2. El costo de envío con las reglas de la sucursal (criterio 55), antes de tocar nada.
 * 3. La orden y su envío de 004 (con su stock y sus comandas), el cargo de envío, la entrega, el "paga con", la ficha del
 *    cliente (solo con consentimiento), el ticket y, después de confirmar, `pedido.cambio`.
 *
 * Cualquier 422 o 409 revierte la transacción entera: no queda orden, número, cargo, cliente, ticket ni eventos. No se
 * exigen el horario, el pedido mínimo, `recibePedidosWeb` ni los límites de la web (criterio 54), pero sí que la modalidad
 * (recojo o envío) esté disponible: 422 `MODALIDAD_NO_DISPONIBLE`.
 *
 * Orden de los cerrojos (plan): consultivo `pedido-id` → `contador_pedido` → orden nueva → el envío de 004 → cargo →
 * entrega → consultivo `cliente` → `cliente` y sus direcciones.
 */
@Injectable()
export class PedidosTelefonicosService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(IMPRESION) private readonly impresion: ImpresionPuerto,
    @Inject(OrdenesSinMesaService) private readonly ordenes: OrdenesSinMesaService,
    @Inject(Entregas) private readonly entregas: Entregas,
    @Inject(ClientesService) private readonly clientes: ClientesService,
    @Inject(DeliveryConfiguracionService)
    private readonly configuracion: DeliveryConfiguracionService,
    @Inject(BandejaService) private readonly bandeja: BandejaService,
    @Inject(MensajesDePedido) private readonly mensajes: MensajesDePedido,
    @Inject(TicketDePedido) private readonly ticket: TicketDePedido,
    @Inject(EventosDelivery) private readonly eventos: EventosDelivery,
  ) {}

  /** `POST /pedidos` (criterio 53). */
  async registrar(entrada: PedidoTelefonicoEntradaValidada): Promise<RegistroTelefonicoRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();

    // Forma (400): un celular o un fijo peruano.
    const telefono = normalizarTelefono(entrada.cliente.telefono);
    if (telefono === null) {
      throw telefonoInvalido(
        'cliente.telefono',
        'Escribe un teléfono de Perú: celular de 9 dígitos o fijo',
      );
    }
    const normalizada = normalizarEntradaTelefonica(entrada, telefono.e164);
    const huella = huellaDeEntradaTelefonica(normalizada);
    const id = normalizada.id;

    // Cerrojo consultivo · el id del pedido (el mismo de los pedidos web: un id es de una sola orden). Serializa las
    // réplicas simultáneas: la segunda ve el pedido ya guardado.
    await this.conexion.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', {
      bind: [`${this.contexto.empresaActual()}:pedido-id:${id}`],
      type: QueryTypes.SELECT,
    });
    const replica = await this.buscarReplica(id, sucursalId, huella, telefono.celular);
    if (replica !== null) return replica;

    const ahora = this.reloj.ahora();
    const config = await this.configuracion.configuracion(sucursalId);

    // La modalidad sí se exige (criterio 54, precisión de la ronda 1): no hay envío ni recojo si la sucursal no los tiene
    // activados, igual que en el pedido web (criterio 18). Antes de mirar el costo y de tocar nada. Aquí solo cuenta el
    // interruptor de la modalidad: un producto de envío que ya no sirve no la apaga (a diferencia de la web), tiene su
    // propio rechazo, 409 `PRODUCTO_ENVIO_NO_CONFIGURADO`, que sigue en pie (criterio 55).
    if (entrada.tipo === 'RECOJO' ? !config.recojo : !config.envio) throw modalidadNoDisponible();

    // El costo de envío (criterio 55): lo decide la sucursal, o el cajero cuando está "a coordinar".
    const costo = this.costoDelPedido(entrada, normalizada, config.costoEnvio);
    const hayCargo = entrada.tipo === 'ENVIO' && compararMontos(costo, '0.00') > 0;
    if (hayCargo && (config.productoEnvio === null || config.productoEnvioId === null)) {
      throw productoEnvioNoConfigurado();
    }
    const tiempoEstimado = entrada.tiempoEstimadoMinutos ?? config.tiempoEstimadoMinutos;

    // La orden y el envío de 004 (criterio 53): cada línea con tiempo 1 y "para llevar" (RF-26).
    const lineas: LineaEnvioEntradaValidada[] = entrada.lineas.map((l) => ({
      productoId: l.productoId,
      modificadorIds: [...l.modificadorIds],
      cantidad: l.cantidad,
      ...(l.observacion === undefined ? {} : { observacion: l.observacion }),
      tiempo: 1,
      paraLlevar: true,
    }));
    const { envio } = await this.ordenes.abrirYEnviar({
      id,
      sucursalId,
      tipo: TIPOS_PEDIDO[entrada.tipo],
      canal: 'TELEFONO',
      clienteNombre: normalizada.cliente.nombre,
      lineas,
      // El producto del cargo se bloquea con los de las líneas, en una sola pasada ascendente (ronda 1, falla F2).
      productoEnvioId: hayCargo ? config.productoEnvioId : null,
    });

    // El cargo de envío: un ítem más de la cuenta (el envío de 004 ya avisó `orden.cambio`).
    if (hayCargo) {
      await this.ordenes.agregarCargo({
        ordenId: id,
        productoId: config.productoEnvioId!,
        monto: costo,
        avisar: false,
      });
    }

    await this.entregas.insertarDePedidoTelefonico({
      ordenId: id,
      sucursalId,
      nombre: normalizada.cliente.nombre,
      telefono: telefono.e164,
      direccion: normalizada.entrega?.direccion ?? null,
      referencia: normalizada.entrega?.referencia ?? null,
      distrito: normalizada.entrega?.distrito ?? null,
      formaPago: entrada.pago.forma,
      pagaCon: normalizada.pago.pagaCon,
      ruc: normalizada.ruc,
      nota: normalizada.nota,
      modoCostoEnvio: config.costoEnvio.modo,
      costoEnvio: costo,
      consentimiento: entrada.consentimiento
        ? { version: VERSION_CONSENTIMIENTO, en: ahora }
        : null,
      huellaEntrada: huella,
      tiempoEstimadoMinutos: tiempoEstimado,
      creadoEn: ahora,
    });

    // "Paga con" contra el total de la cuenta, con el cargo (criterio 55).
    if (normalizada.pago.pagaCon !== null) {
      const orden = await this.ordenes.leer(id);
      const vuelto = vueltoEstimado({
        total: orden?.cuenta?.total ?? '0.00',
        pagaCon: normalizada.pago.pagaCon,
        envioPorCoordinar: false,
      });
      if (vuelto !== null && typeof vuelto === 'object') throw pagaConInsuficiente();
    }

    // La ficha del cliente, solo con su consentimiento (criterios 40, 71 y 72).
    if (entrada.consentimiento) {
      const clienteId = await this.clientes.guardar({
        nombre: normalizada.cliente.nombre,
        telefono: telefono.e164,
        direccion: normalizada.entrega?.direccion ?? null,
        referencia: normalizada.entrega?.referencia ?? null,
        distrito: normalizada.entrega?.distrito ?? null,
        canal: 'TELEFONO',
        consentimiento: { version: VERSION_CONSENTIMIENTO, en: ahora },
        en: ahora,
      });
      await this.entregas.asignarCliente(id, clienteId, ahora);
    }

    // El ticket del pedido (criterio 63) y la respuesta.
    const ticket = await this.ticket.encolar(id, { reimpresion: false });
    const respuesta = await this.armarRespuesta(id, envio, ticket, telefono.celular);

    this.eventos.cambio(sucursalId, { ordenId: id, estado: 'ABIERTA' });
    return respuesta;
  }

  // ---------------------------------------------------------------------------------------------------
  // Apoyo
  // ---------------------------------------------------------------------------------------------------

  /**
   * La réplica por `id` (criterio 56): si la orden ya existe con una entrega de pedido por teléfono, de esta sucursal y con la
   * misma entrada normalizada, la respuesta se rearma desde la base (sin escribir nada y sin evento). Un `id` que es de un
   * pedido web, de otra sucursal o de otra entrada, 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`. `null` si el `id` es nuevo para las
   * entregas (si es de otra orden —una mesa, un mostrador—, lo rechaza `abrirYEnviar` con el mismo 422).
   */
  private async buscarReplica(
    id: string,
    sucursalId: string,
    huella: Buffer,
    celular: boolean,
  ): Promise<RegistroTelefonicoRespuesta | null> {
    const existente = await this.entregas.huellaDeOrden(id);
    if (existente === null) return null;
    if (
      existente.sucursalId !== sucursalId ||
      existente.huellaEntrada === null ||
      !existente.huellaEntrada.equals(huella)
    ) {
      throw idReutilizado();
    }
    const envio = await this.ordenes.envioDe(id);
    const trabajoId = await this.impresion.trabajoDePedido(id);
    const ticket: TicketPedidoRespuesta =
      trabajoId === null
        ? { trabajoId: null, impresion: 'SIN_IMPRESORA' }
        : { trabajoId, impresion: 'EN_COLA' };
    return this.armarRespuesta(id, envio, ticket, celular);
  }

  /** `registroTelefonicoRespuesta`: el pedido tal como está, el envío, el mensaje `CONFIRMADO` (sin él con un fijo) y el ticket. */
  private async armarRespuesta(
    ordenId: string,
    envio: EnvioRespuesta,
    ticket: TicketPedidoRespuesta,
    celular: boolean,
  ): Promise<RegistroTelefonicoRespuesta> {
    const detalle: PedidoDetalle = await this.bandeja.armarDetalle(ordenId);
    const mensaje = celular
      ? await this.mensajes.de('CONFIRMADO', {
          sucursalId: this.sesion.sucursalActiva(),
          nombre: detalle.entrega.nombre,
          telefono: detalle.entrega.telefono,
          numero: detalle.numero,
          total: detalle.cuenta?.total ?? detalle.totalActual,
          tiempoEstimadoMinutos: detalle.entrega.tiempoEstimadoMinutos,
        })
      : null;
    return registroTelefonicoRespuestaSchema.parse({
      pedido: detalle,
      envio,
      mensaje,
      impresion: ticket.impresion,
      trabajoId: ticket.trabajoId,
    });
  }

  /**
   * El costo de envío del pedido (criterio 55): `0.00` en un recojo; en un delivery, el de la sucursal (fijo o por distrito,
   * sin aceptar `costoEnvio` en la entrada) o, "a coordinar", el que escribe el cajero (obligatorio).
   */
  private costoDelPedido(
    entrada: PedidoTelefonicoEntradaValidada,
    normalizada: EntradaTelefonicaNormalizada,
    costoEnvio: Parameters<typeof costoDeEnvio>[0],
  ): string {
    if (entrada.tipo === 'RECOJO') {
      if (entrada.costoEnvio !== undefined) throw costoEnvioNoAceptado();
      return '0.00';
    }
    const resultado = costoDeEnvio(costoEnvio, 'ENVIO', normalizada.entrega?.distrito ?? null);
    if ('error' in resultado) throw distritoSinCobertura();
    if (resultado.aCoordinar) {
      if (entrada.costoEnvio === undefined) throw costoEnvioRequerido();
      return sumarMontos([entrada.costoEnvio]);
    }
    if (entrada.costoEnvio !== undefined) throw costoEnvioNoAceptado();
    return resultado.monto;
  }
}
