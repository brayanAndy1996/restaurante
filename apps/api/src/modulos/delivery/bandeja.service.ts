import { Inject, Injectable } from '@nestjs/common';
import {
  bandejaRespuestaSchema,
  pedidoDetalleSchema,
  type BandejaRespuesta,
  type CostoEnvioEntrada,
  type LineaDePedido,
  type MensajesRespuesta,
  type PedidoDetalle,
  type PedidoResumen,
  type TicketPedidoRespuesta,
} from '@restaurante/contratos';
import {
  estadoVigentePedido,
  normalizarTelefono,
  sumarMontos,
  totalOrden,
  vueltoEstimado,
  type EstadoOrden,
} from '@restaurante/dominio';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { CartaVentaService } from '../carta';
import {
  OrdenesSinMesaService,
  type OrdenSinMesaLeida,
  type ResumenOrdenSinMesa,
} from '../pedidos';
import { SesionActual, UsuariosConsultaService } from '../seguridad';
import { ClientesService } from './clientes.service';
import { DeliveryConfiguracionService } from './configuracion.service';
import { Entregas, type EntregaLeida } from './entregas';
import {
  cargoDeEnvioYaExiste,
  envioSoloDelivery,
  noEncontrado,
  ordenNoAbiertaDelPedido,
  pedidoCerrado,
  productoEnvioNoConfigurado,
  sinImpresora,
} from './errores-delivery';
import { revisionDeLinea } from './lineas-del-pedido';
import { MensajesDePedido } from './mensajes';
import { PedidoWebGuardado, type PedidoWebLeido } from './pedido-web-guardado';
import { TicketDePedido } from './ticket-de-pedido';

const MS_POR_HORA = 3_600_000;
/** Cuántas órdenes cerradas, rechazadas, vencidas o anuladas salen en "recientes" (criterio 33). */
const MAXIMO_RECIENTES = 30;

/**
 * La bandeja de pedidos del cajero (historia 008, criterios 33, 34, 60, 63 y 67): la lista, el detalle, el costo de
 * envío que se agrega después y el ticket. Todo corre en la transacción de la petición con la sucursal activa de la sesión;
 * la lista se arma con un número fijo de consultas (el mismo con 3 que con 60 pedidos). Un pendiente cuyo `venceEn` ya
 * pasó sale `VENCIDA` sin escribir nada (criterio 35, `estadoVigentePedido` con el reloj de la API). Los mensajes por
 * WhatsApp (criterio 67) usan las plantillas de la empresa (`MensajesDePedido`).
 */
@Injectable()
export class BandejaService {
  constructor(
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(OrdenesSinMesaService) private readonly ordenes: OrdenesSinMesaService,
    @Inject(Entregas) private readonly entregas: Entregas,
    @Inject(PedidoWebGuardado) private readonly pedidosWeb: PedidoWebGuardado,
    @Inject(CartaVentaService) private readonly carta: CartaVentaService,
    @Inject(UsuariosConsultaService) private readonly usuarios: UsuariosConsultaService,
    @Inject(ClientesService) private readonly clientes: ClientesService,
    @Inject(DeliveryConfiguracionService)
    private readonly configuracion: DeliveryConfiguracionService,
    @Inject(TicketDePedido) private readonly ticket: TicketDePedido,
    @Inject(MensajesDePedido) private readonly mensajesDePedido: MensajesDePedido,
  ) {}

  // ---------------------------------------------------------------------------------------------------
  // La lista (criterio 33)
  // ---------------------------------------------------------------------------------------------------

  /**
   * `GET /pedidos`: `porConfirmar` (los web pendientes vigentes, del más antiguo al más nuevo), `enCurso` (los abiertos, por
   * número) y `recientes` (los rechazados, vencidos —también los pendientes ya vencidos—, cobrados y anulados de la última
   * hora, hasta 30, de la más reciente a la más antigua). `paraEtag` es la respuesta sin `ahora`, que cambia en cada
   * petición.
   */
  async lista(): Promise<{ respuesta: BandejaRespuesta; paraEtag: unknown }> {
    const sucursalId = this.sesion.sucursalActiva();
    const ahora = this.reloj.ahora();
    const porConfirmar = await this.ordenes.resumenes(
      sucursalId,
      { estados: ['PENDIENTE'], orden: 'CREACION' },
      ahora,
    );
    const enCurso = await this.ordenes.resumenes(
      sucursalId,
      { estados: ['ABIERTA', 'EN_PRECUENTA'], orden: 'NUMERO' },
      ahora,
    );
    const recientes = await this.ordenes.resumenes(
      sucursalId,
      {
        estados: ['RECHAZADA', 'VENCIDA', 'CERRADA', 'ANULADA'],
        desde: new Date(ahora.getTime() - MS_POR_HORA),
        limite: MAXIMO_RECIENTES,
        orden: 'RECIENTES',
      },
      ahora,
    );
    const ids = [...porConfirmar, ...enCurso, ...recientes].map((r) => r.ordenId);
    const contactos = await this.entregas.contactos(ids);
    const web = await this.pedidosWeb.resumenes(ids);

    const fila = (r: ResumenOrdenSinMesa): PedidoResumen => {
      const contacto = contactos.get(r.ordenId);
      const pedido = web.get(r.ordenId);
      const confirmadoEn =
        pedido !== undefined
          ? pedido.confirmadoEn
          : r.estado === 'ABIERTA' ||
              r.estado === 'EN_PRECUENTA' ||
              r.estado === 'CERRADA' ||
              r.estado === 'ANULADA'
            ? r.abiertaEn
            : null;
      // Lo que se cobra sale de la cuenta mientras está abierta o cerrada; si no, lo que vio el cliente.
      const deLaCuenta =
        r.estado === 'ABIERTA' || r.estado === 'EN_PRECUENTA' || r.estado === 'CERRADA';
      return {
        ordenId: r.ordenId,
        numero: r.numero,
        tipo: r.tipo,
        canal: r.canal,
        estado: r.estado,
        cliente: {
          nombre: contacto?.nombre ?? r.clienteNombre,
          telefono: contacto?.telefono ?? '',
        },
        distrito: contacto?.distrito ?? null,
        total: (deLaCuenta ? r.total : (pedido?.total ?? r.total)) ?? '0.00',
        saldo: r.saldo,
        creadoEn: r.creadoEn.toISOString(),
        venceEn: r.venceEn === null ? null : r.venceEn.toISOString(),
        confirmadoEn: confirmadoEn === null ? null : confirmadoEn.toISOString(),
      };
    };
    const paraEtag = {
      porConfirmar: porConfirmar.map(fila),
      enCurso: enCurso.map(fila),
      recientes: recientes.map(fila),
    };
    const respuesta = bandejaRespuestaSchema.parse({ ahora: ahora.toISOString(), ...paraEtag });
    return { respuesta, paraEtag };
  }

  // ---------------------------------------------------------------------------------------------------
  // El detalle (criterio 34)
  // ---------------------------------------------------------------------------------------------------

  /** `GET /pedidos/:id`: 404 si la orden es de otra sucursal, de otra empresa, inexistente o no es un pedido. */
  detalle(ordenId: string): Promise<PedidoDetalle> {
    return this.armarDetalle(ordenId);
  }

  /**
   * El detalle del pedido tal como está ahora (también lo usan confirmar, rechazar y registrar por teléfono para su
   * respuesta). Un pendiente web vigente trae cada línea con lo que vio el cliente y su revisión con la carta de hoy; uno
   * vencido, rechazado, o ya confirmado, las líneas sin revisión. La cuenta sale desde que se confirma.
   */
  async armarDetalle(ordenIdEntrada: string): Promise<PedidoDetalle> {
    const ordenId = ordenIdEntrada.toLowerCase();
    const orden = await this.ordenes.leer(ordenId);
    const entrega = await this.entregas.deOrden(ordenId);
    if (orden === null || entrega === null) throw noEncontrado('El pedido');
    const web = await this.pedidosWeb.leer(ordenId);
    const ahora = this.reloj.ahora();

    const estado: EstadoOrden =
      orden.estado === 'PENDIENTE' && orden.venceEn !== null
        ? estadoVigentePedido({ estado: 'PENDIENTE', venceEn: orden.venceEn }, ahora)
        : orden.estado;
    const pendienteVigente = estado === 'PENDIENTE';
    const delPedido =
      web !== null &&
      (orden.estado === 'PENDIENTE' || orden.estado === 'RECHAZADA' || orden.estado === 'VENCIDA');

    // Las líneas y los totales de ahora.
    let lineas: LineaDePedido[];
    let subtotalActual: string;
    let totalActual: string;
    if (delPedido) {
      const revisiones = pendienteVigente
        ? await this.revisar(entrega.sucursalId, web, ahora)
        : web.lineas.map(() => null);
      lineas = web.lineas.map((l, posicion) => ({
        posicion,
        productoId: l.productoId,
        nombre: l.nombre,
        modificadores: l.modificadores.map((m) => ({
          id: m.id,
          nombre: m.nombre,
          precioExtra: m.precioExtra,
        })),
        cantidad: l.cantidad,
        observacion: l.observacion,
        precioCliente: l.precioUnitario,
        revision: revisiones[posicion] ?? null,
      }));
      if (pendienteVigente) {
        subtotalActual = totalOrden(
          lineas.flatMap((l, i) => {
            const revision = revisiones[i];
            return revision?.disponible === true
              ? [
                  {
                    precioUnitario: revision.precioUnitario,
                    cantidad: l.cantidad,
                    cantidadAnulada: 0,
                  },
                ]
              : [];
          }),
        );
        totalActual = sumarMontos([subtotalActual, entrega.costoEnvio ?? '0.00']);
      } else {
        subtotalActual = web.subtotal;
        totalActual = web.total;
      }
    } else {
      lineas = orden.lineas.map((l, posicion) => ({
        posicion,
        productoId: l.productoId,
        nombre: l.nombre,
        modificadores: l.modificadores,
        cantidad: l.cantidad,
        observacion: l.observacion,
        precioCliente: null,
        revision: null,
      }));
      subtotalActual = orden.cuenta?.subtotal ?? '0.00';
      totalActual = orden.cuenta?.total ?? '0.00';
    }

    // El vuelto estimado: con el total del pedido mientras está pendiente y con la cuenta después.
    const envioPorCoordinar = orden.tipo === 'DELIVERY' && entrega.costoEnvio === null;
    const paraElVuelto = orden.cuenta?.total ?? web?.total ?? totalActual;
    const vuelto = vueltoEstimado({
      total: paraElVuelto,
      pagaCon: entrega.pagaCon,
      envioPorCoordinar,
    });

    const personas = await this.nombres([
      web?.confirmadoPor.usuarioId,
      web?.rechazadoPor.usuarioId,
      entrega.creadoPorUsuarioId,
    ]);
    const persona = (id: string | null | undefined) =>
      id === null || id === undefined ? null : { id, nombre: personas.get(id) ?? '' };

    const conocido = await this.clientes.conocidoDe(entrega.telefono);
    return pedidoDetalleSchema.parse({
      ordenId,
      numero: orden.numero,
      tipo: orden.tipo,
      canal: orden.canal,
      estado,
      creadoEn: orden.creadoEn.toISOString(),
      venceEn: orden.venceEn === null ? null : orden.venceEn.toISOString(),
      entrega: aEntregaDetalle(
        entrega,
        vuelto !== null && typeof vuelto === 'object' ? null : vuelto,
      ),
      clienteConocido:
        conocido === null
          ? null
          : {
              id: conocido.id,
              pedidosConfirmados: conocido.pedidosConfirmados,
              ultimoPedidoEn:
                conocido.ultimoPedidoEn === null ? null : conocido.ultimoPedidoEn.toISOString(),
            },
      lineas,
      subtotalCliente: web === null ? null : web.subtotal,
      totalCliente: web === null ? null : web.total,
      subtotalActual,
      totalActual,
      confirmado: confirmadoDe(
        orden,
        web,
        persona(web === null ? entrega.creadoPorUsuarioId : web.confirmadoPor.usuarioId),
      ),
      rechazado:
        web?.rechazadoEn == null
          ? null
          : {
              por: persona(web.rechazadoPor.usuarioId),
              en: web.rechazadoEn.toISOString(),
              motivo: web.motivoRechazo ?? '',
            },
      cuenta:
        orden.cuenta === null
          ? null
          : { total: orden.cuenta.total, saldo: orden.cuenta.saldo, cobrado: orden.cuenta.cobrado },
      creadoPor: persona(entrega.creadoPorUsuarioId),
    });
  }

  // ---------------------------------------------------------------------------------------------------
  // El costo de envío después (criterio 60)
  // ---------------------------------------------------------------------------------------------------

  /**
   * `POST /pedidos/:id/costo-envio`: agrega el cargo de envío a un `DELIVERY` abierto que no tiene uno vigente ni cobros.
   * Con la orden bloqueada: 404, 409 `ORDEN_NO_ABIERTA`, 409 `CONFLICTO` si es para llevar o ya tiene un cargo,
   * 409 `CUENTA_EN_COBRO` si ya se cobró algo y 409 `PRODUCTO_ENVIO_NO_CONFIGURADO` si la sucursal no tiene un producto de
   * envío que sirva. Sube `orden.version` y publica `orden.cambio`.
   */
  async agregarCostoEnvio(
    ordenIdEntrada: string,
    entrada: CostoEnvioEntrada,
  ): Promise<PedidoDetalle> {
    const ordenId = ordenIdEntrada.toLowerCase();
    const sucursalId = this.sesion.sucursalActiva();
    const orden = await this.ordenes.bloquear(ordenId);
    if (orden.estado !== 'ABIERTA' && orden.estado !== 'EN_PRECUENTA') {
      throw ordenNoAbiertaDelPedido();
    }
    if (orden.tipo !== 'DELIVERY') throw envioSoloDelivery();
    if ((await this.ordenes.cargoVigente(ordenId)) !== null) throw cargoDeEnvioYaExiste();
    // Con cobros, `agregarCargo` responde 409 `CUENTA_EN_COBRO`.
    const config = await this.configuracion.configuracion(sucursalId);
    if (config.productoEnvioId === null) throw productoEnvioNoConfigurado();
    const monto = sumarMontos([entrada.costoEnvio]);
    await this.ordenes.agregarCargo({ ordenId, productoId: config.productoEnvioId, monto });
    await this.entregas.fijarCostoEnvio(ordenId, monto, this.reloj.ahora());
    return this.armarDetalle(ordenId);
  }

  // ---------------------------------------------------------------------------------------------------
  // El ticket (criterio 63)
  // ---------------------------------------------------------------------------------------------------

  /**
   * `POST /pedidos/:id/ticket`: vuelve a imprimir el ticket del pedido con los datos y montos de este momento (también
   * después de adiciones). 409 `PEDIDO_CERRADO` si el pedido sigue pendiente, o lo rechazaron o venció; 409 `SIN_IMPRESORA`
   * si la sucursal no tiene impresora de caja.
   */
  async imprimirTicket(ordenIdEntrada: string): Promise<TicketPedidoRespuesta> {
    const ordenId = ordenIdEntrada.toLowerCase();
    const orden = await this.ordenes.leer(ordenId);
    if (orden === null) throw noEncontrado('El pedido');
    const estado: EstadoOrden =
      orden.estado === 'PENDIENTE' && orden.venceEn !== null
        ? estadoVigentePedido({ estado: 'PENDIENTE', venceEn: orden.venceEn }, this.reloj.ahora())
        : orden.estado;
    if (estado === 'PENDIENTE' || estado === 'RECHAZADA' || estado === 'VENCIDA') {
      throw pedidoCerrado(estado);
    }
    const resultado = await this.ticket.encolar(ordenId, { reimpresion: true });
    if (resultado.trabajoId === null) throw sinImpresora();
    return resultado;
  }

  // ---------------------------------------------------------------------------------------------------
  // Los mensajes al cliente (criterios 67 a 69)
  // ---------------------------------------------------------------------------------------------------

  /**
   * `GET /pedidos/:id/mensajes`: las cuatro plantillas de la empresa llenas con los datos del pedido y, con un celular, el
   * enlace de WhatsApp al cliente (`url` es `null` con un fijo). La API no envía nada (criterio 68). `{total}` es el de la
   * cuenta, o el del pedido si todavía está pendiente; `{tiempo}`, el de la entrega o, si aún no tiene, el de la
   * configuración; `{motivo}`, el del rechazo. 404 si el pedido no es de la sucursal activa.
   */
  async mensajes(ordenIdEntrada: string): Promise<MensajesRespuesta> {
    const ordenId = ordenIdEntrada.toLowerCase();
    const sucursalId = this.sesion.sucursalActiva();
    const detalle = await this.armarDetalle(ordenId);
    const tiempo =
      detalle.entrega.tiempoEstimadoMinutos ??
      (await this.configuracion.configuracion(sucursalId)).tiempoEstimadoMinutos;
    const mensajes = await this.mensajesDePedido.todos({
      sucursalId,
      nombre: detalle.entrega.nombre,
      telefono: detalle.entrega.telefono,
      numero: detalle.numero,
      total: detalle.cuenta?.total ?? detalle.totalCliente ?? detalle.totalActual,
      tiempoEstimadoMinutos: tiempo,
      motivo: detalle.rechazado?.motivo ?? null,
    });
    return { mensajes };
  }

  // ---------------------------------------------------------------------------------------------------
  // Apoyo
  // ---------------------------------------------------------------------------------------------------

  /** Cada línea guardada preparada de nuevo con la cantidad del cliente: disponible o el motivo en palabras. */
  private async revisar(sucursalId: string, web: PedidoWebLeido, ahora: Date) {
    if (web.lineas.length === 0) return [];
    const resultados = await this.carta.prepararLineas(
      sucursalId,
      web.lineas.map((l) => ({
        productoId: l.productoId,
        modificadorIds: l.modificadorIds,
        cantidad: l.cantidad,
      })),
      ahora,
    );
    return resultados.map((r, i) => revisionDeLinea(r, web.lineas[i]!));
  }

  /** El nombre de cada usuario pedido (una sola consulta, sin importar cuántos). */
  private async nombres(ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
    const usuarios = ids.filter((id): id is string => typeof id === 'string');
    return this.usuarios.nombres(usuarios);
  }
}

/** Quién confirmó y cuándo: el `pedido_web` en un pedido web; la apertura de la orden en uno por teléfono (nace confirmado). */
function confirmadoDe(
  orden: OrdenSinMesaLeida,
  web: PedidoWebLeido | null,
  quien: { id: string; nombre: string } | null,
): { por: { id: string; nombre: string } | null; en: string } | null {
  if (web !== null) {
    return web.confirmadoEn === null ? null : { por: quien, en: web.confirmadoEn.toISOString() };
  }
  return orden.abiertaEn === null ? null : { por: quien, en: orden.abiertaEn.toISOString() };
}

/** Los datos de entrega del detalle (criterio 34). */
function aEntregaDetalle(entrega: EntregaLeida, vuelto: string | null) {
  const telefono = normalizarTelefono(entrega.telefono);
  return {
    nombre: entrega.nombre,
    telefono: entrega.telefono,
    celular: telefono?.celular ?? false,
    direccion: entrega.direccion,
    referencia: entrega.referencia,
    distrito: entrega.distrito,
    formaPago: entrega.formaPago,
    pagaCon: entrega.pagaCon,
    vueltoEstimado: vuelto,
    ruc: entrega.ruc,
    nota: entrega.nota,
    costoEnvio: entrega.costoEnvio,
    modoCostoEnvio: entrega.modoCostoEnvio,
    tiempoEstimadoMinutos: entrega.tiempoEstimadoMinutos,
    consentimiento:
      entrega.consentimiento === null
        ? null
        : { version: entrega.consentimiento.version, en: entrega.consentimiento.en.toISOString() },
  };
}
