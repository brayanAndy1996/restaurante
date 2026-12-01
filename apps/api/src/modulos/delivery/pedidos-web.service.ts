import { Inject, Injectable } from '@nestjs/common';
import {
  condicionesPedidoSchema,
  estadoPedidoPublicoSchema,
  pedidoPublicoSchema,
  uuidSchema,
  type CondicionesPedido,
  type EstadoPedidoPublicoRespuesta,
  type PedidoPublico,
  type PedidoWebEntradaValidada,
} from '@restaurante/contratos';
import {
  LIMITE_PEDIDOS_IP,
  MAXIMO_PENDIENTES_SUCURSAL,
  TIPOS_PEDIDO,
  VERSION_CONSENTIMIENTO,
  aceptaPedidosWeb,
  costoDeEnvio,
  cumplePedidoMinimo,
  decidirLimite,
  enlaceWhatsapp,
  estadoVigentePedido,
  faltaParaMinimo,
  modalidadesDisponibles,
  normalizarTelefono,
  resumenParaWhatsapp,
  sumarMontos,
  totalesDePedido,
  venceEnPedido,
  type EstadoOrden,
  type EstadoPedidoPublico,
  type TramoHorario,
  vueltoEstimado,
} from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { ENTORNO, type Entorno } from '../../config/entorno';
import { CONEXION_API, SQLSTATE, sqlstateDe } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { derivarClaveHuellaIp, huellaDeIp } from '../../nucleo/http/ip-cliente';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { CartaVentaService } from '../carta';
import {
  CartaWebConsultaService,
  ContextoPublico,
  MODULO_DE_PEDIDOS_WEB,
  cartaNoDisponible,
  direccionNormalizada,
} from '../carta-web';
import { OrdenesSinMesaService } from '../pedidos';
import { SucursalesConsultaService, SuscripcionService } from '../plataforma';
import { DeliveryConfiguracionService } from './configuracion.service';
import { Entregas } from './entregas';
import {
  celularInvalido,
  conflictoDeCreacion,
  consentimientoRequerido,
  datosInvalidos,
  demasiadosPedidos,
  distritoSinCobertura,
  fueraDeHorario,
  idReutilizado,
  modalidadNoDisponible,
  montoFueraDeRango,
  pagaConInsuficiente,
  pedidoMinimo,
  pedidoPendiente,
  pedidosNoDisponibles,
} from './errores-delivery';
import { EventosDelivery } from './eventos-delivery';
import { prepararLineasDelPedido } from './lineas-del-pedido';
import { huellaDeEntradaWeb, normalizarEntradaWeb, type EntradaWebNormalizada } from './replica';
import { TopeDeCreaciones } from './tope-de-creaciones';

const MS_POR_MINUTO = 60_000;

/** Lo que se resuelve de la dirección pública de una sucursal, siempre dentro del contexto de su empresa. */
interface LugarPublico {
  sucursalId: string;
  /** El nombre de la carta web (el "restaurante" del resumen de WhatsApp). */
  restaurante: string;
  sucursal: string;
  whatsapp: string | null;
  horario: TramoHorario[];
}

/** La orden de un pedido web tal como se lee para su estado público. */
interface FilaPedidoWeb {
  sucursal_id: string;
  huella_entrada: Buffer;
  respuesta_creacion: unknown;
  total: string;
}

/** El estado de la orden tal como lo ve el cliente (criterio 32). */
const ESTADO_PARA_EL_CLIENTE: Record<EstadoOrden, EstadoPedidoPublico> = {
  PENDIENTE: 'PENDIENTE',
  VENCIDA: 'VENCIDO',
  RECHAZADA: 'RECHAZADO',
  ABIERTA: 'CONFIRMADO',
  EN_PRECUENTA: 'CONFIRMADO',
  CERRADA: 'CONFIRMADO',
  UNIDA: 'CONFIRMADO',
  ANULADA: 'ANULADO',
};

/** Las órdenes que ya son una cuenta: su total sale de la cuenta y no del pedido (criterio 32). */
const ESTADOS_CON_CUENTA: readonly EstadoOrden[] = ['ABIERTA', 'EN_PRECUENTA', 'CERRADA'];

/**
 * El pedido web visto por el cliente (historia 008, criterios 15 a 32; ruta crítica P2): las condiciones, crear el pedido
 * y su estado. Todo corre en un contexto público (`ContextoPublico`, actor `carta-web`): una sola transacción, la
 * empresa sale de la dirección y nunca de la petición.
 *
 * Crear sigue el orden de `plan.md` ("Crear un pedido web"). Los candados consultivos van siempre en el mismo orden (id
 * del pedido, celular, conexión) y después el contador del día, que turna las creaciones de la sucursal; nadie los toma
 * en otro orden y ninguno toma productos ni stock. Lo barato va antes que validar la carta (criterio 29). Crear no crea
 * envío, ítem, comanda ni trabajo de impresión, no llama al inventario y no publica `cocina.*`, `salon.cambio` ni
 * `orden.cambio`: nada llega a cocina hasta que el cajero lo confirma (criterio 23). El único efecto es `pedido.nuevo`,
 * que sale después de confirmar la transacción.
 */
@Injectable()
export class PedidosWebService {
  private readonly claveIp: Buffer;

  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ENTORNO) entorno: Entorno,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(ContextoPublico) private readonly publico: ContextoPublico,
    @Inject(CartaWebConsultaService) private readonly cartaWeb: CartaWebConsultaService,
    @Inject(SuscripcionService) private readonly suscripciones: SuscripcionService,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(CartaVentaService) private readonly carta: CartaVentaService,
    @Inject(DeliveryConfiguracionService)
    private readonly configuracion: DeliveryConfiguracionService,
    @Inject(OrdenesSinMesaService) private readonly ordenes: OrdenesSinMesaService,
    @Inject(Entregas) private readonly entregas: Entregas,
    @Inject(EventosDelivery) private readonly eventos: EventosDelivery,
    @Inject(TopeDeCreaciones) private readonly tope: TopeDeCreaciones,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {
    this.claveIp = derivarClaveHuellaIp(entorno.PIN_PEPPER);
  }

  // ---------------------------------------------------------------------------------------------------
  // Condiciones (criterio 15)
  // ---------------------------------------------------------------------------------------------------

  /**
   * `GET …/condiciones-pedido` (criterio 15): si la sucursal recibe pedidos ahora, por qué no, las modalidades y las
   * condiciones del pedido, con exactamente las claves de `condicionesPedido` (nada del WhatsApp, del producto de envío
   * ni de ids). 404 en los casos del criterio 14 de 005.
   */
  async condiciones(empresaSlug: string, sucursalSlug: string): Promise<CondicionesPedido> {
    exigirDirecciones(empresaSlug, sucursalSlug);
    return this.publico.porDireccion(empresaSlug, async () => {
      const lugar = await this.resolverLugar(empresaSlug, sucursalSlug);
      const ahora = this.reloj.ahora();
      const config = await this.configuracion.configuracion(lugar.sucursalId);
      const paraAceptar = this.configuracion.paraAceptar(config);
      const acepta = aceptaPedidosWeb({
        config: paraAceptar,
        whatsapp: lugar.whatsapp,
        horario: lugar.horario,
        ahora,
      });
      const disponibles = modalidadesDisponibles(paraAceptar);
      return condicionesPedidoSchema.parse({
        recibePedidos: acepta.acepta,
        motivo: acepta.acepta ? null : acepta.motivo,
        recojo: disponibles.recojo,
        envio: disponibles.envio,
        costoEnvio: {
          modo: config.costoEnvio.modo,
          fijo: config.costoEnvio.fijo,
          distritos: config.costoEnvio.distritos.map((d) => ({ nombre: d.nombre, costo: d.costo })),
        },
        pedidoMinimo: config.pedidoMinimo,
        formasPago: config.formasPago,
        tiempoEstimadoMinutos: config.tiempoEstimadoMinutos,
      });
    });
  }

  // ---------------------------------------------------------------------------------------------------
  // Crear (criterios 16 a 31)
  // ---------------------------------------------------------------------------------------------------

  /**
   * `POST …/pedidos` (criterios 16 a 31). `ip` es la dirección de la conexión (para la huella del criterio 27): la IP
   * nunca se guarda, solo su huella.
   */
  async crear(
    empresaSlug: string,
    sucursalSlug: string,
    entrada: PedidoWebEntradaValidada,
    ip: string | undefined,
  ): Promise<PedidoPublico> {
    // Forma (400): el celular. Va antes de tocar la base, junto con el 400 del esquema.
    const telefono = normalizarTelefono(entrada.cliente.telefono);
    if (telefono === null || !telefono.celular) throw celularInvalido();
    const normalizada = normalizarEntradaWeb(entrada, telefono.e164);
    const huella = huellaDeEntradaWeb(normalizada);

    // Una dirección mal formada responde 404 sin consultar nada ni ocupar un lugar del tope.
    const empresa = direccionNormalizada(empresaSlug);
    const sucursal = direccionNormalizada(sucursalSlug);
    if (empresa === null || sucursal === null) throw cartaNoDisponible();
    const soltar = this.tope.entrar(
      `${empresa}/${sucursal}`,
      normalizada.id,
      huella.toString('hex'),
    );
    try {
      return await this.publico.porDireccion(empresaSlug, () =>
        this.crearDentro(empresaSlug, sucursalSlug, entrada, normalizada, huella, ip),
      );
    } finally {
      soltar();
    }
  }

  private async crearDentro(
    empresaSlug: string,
    sucursalSlug: string,
    entrada: PedidoWebEntradaValidada,
    normalizada: EntradaWebNormalizada,
    huella: Buffer,
    ip: string | undefined,
  ): Promise<PedidoPublico> {
    const ahora = this.reloj.ahora();
    const id = normalizada.id;
    const telefono = normalizada.cliente.telefono;

    // 404 de la carta (criterio 14 de 005): publicada, con `PEDIDOS_WEB`.
    const lugar = await this.resolverLugar(empresaSlug, sucursalSlug);
    const sucursalId = lugar.sucursalId;

    // Cerrojo consultivo 1 · el id del pedido. Serializa las réplicas simultáneas: la segunda ve el pedido ya guardado.
    await this.cerrojo(`pedido-id:${id}`);

    // Réplica por id (criterio 25): antes del horario, los límites y las líneas; no cuenta para ningún límite.
    const replica = await this.buscarReplica(id, sucursalId, huella);
    if (replica !== null) return replica;

    // Horario y sucursal sin pedidos (criterio 20).
    const config = await this.configuracion.configuracion(sucursalId);
    const paraAceptar = this.configuracion.paraAceptar(config);
    const acepta = aceptaPedidosWeb({
      config: paraAceptar,
      whatsapp: lugar.whatsapp,
      horario: lugar.horario,
      ahora,
    });
    if (!acepta.acepta) {
      throw acepta.motivo === 'FUERA_DE_HORARIO' ? fueraDeHorario() : pedidosNoDisponibles();
    }

    // Consentimiento, modalidad, forma de pago y distrito (criterio 18).
    if (entrada.consentimiento !== true) throw consentimientoRequerido();
    const disponibles = modalidadesDisponibles(paraAceptar);
    if (entrada.tipo === 'RECOJO' ? !disponibles.recojo : !disponibles.envio) {
      throw modalidadNoDisponible();
    }
    if (!config.formasPago.includes(entrada.pago.forma)) {
      throw datosInvalidos('Elige una de las formas de pago del local', [
        { campo: 'pago.forma', mensaje: 'Esa forma de pago no está disponible en este local' },
      ]);
    }
    const distrito = normalizada.entrega?.distrito ?? null;
    if (
      entrada.tipo === 'ENVIO' &&
      config.costoEnvio.modo === 'POR_DISTRITO' &&
      distrito === null
    ) {
      throw datosInvalidos('Elige el distrito de la entrega', [
        { campo: 'entrega.distrito', mensaje: 'Elige el distrito de la entrega' },
      ]);
    }

    // Cerrojo consultivo 2 · el celular. Uno pendiente por teléfono (criterio 26): un vencido se guarda como tal y no
    // bloquea. Las órdenes pendientes se toman con `FOR UPDATE`, así confirmar y vencer se turnan (criterio 44).
    await this.cerrojo(`pedido-telefono:${sucursalId}:${telefono}`);
    const previos = await this.ordenes.pendientesDe(
      await this.entregas.ordenIdsDeTelefono(sucursalId, telefono),
    );
    const vigentes = previos.filter(
      (p) =>
        estadoVigentePedido({ estado: 'PENDIENTE', venceEn: p.venceEn }, ahora) === 'PENDIENTE',
    );
    if (vigentes.length > 0) throw pedidoPendiente();
    for (const vencido of previos) await this.ordenes.guardarVencida(vencido.ordenId);

    // Cerrojo consultivo 3 · la conexión. Cinco pedidos cada 30 minutos por sucursal (criterio 27).
    const huellaIp = huellaDeIp(this.claveIp, ip ?? '');
    await this.cerrojo(`pedido-ip:${sucursalId}:${huellaIp.toString('hex')}`);
    const porConexion = await this.limitePorConexion(sucursalId, huellaIp, ahora);
    if (!porConexion.permitido) throw demasiadosPedidos(porConexion.reintentarEnSegundos);

    // Cerrojo consultivo 4 · el tope de la sucursal (criterio 28, ronda 4). Turna TODAS las creaciones de la sucursal,
    // antes de contar los pendientes vigentes: el contador del día es de un solo día operativo, así que dos creaciones
    // a los dos lados de la hora de corte tomarían filas distintas y no se verían entre sí.
    await this.cerrojo(`pedido-tope:${sucursalId}`);

    // El contador del día (solo para el número visible) y, después, el tope de pendientes vigentes de la sucursal.
    const venceEn = venceEnPedido(ahora);
    const { numero } = await this.ordenes.crearPendiente({
      id,
      sucursalId,
      tipo: TIPOS_PEDIDO[entrada.tipo],
      clienteNombre: normalizada.cliente.nombre,
      venceEn,
    });
    const pendientes = await this.ordenes.contarPendientesVigentes(sucursalId, ahora, id);
    if (pendientes >= MAXIMO_PENDIENTES_SUCURSAL) {
      throw demasiadosPedidos(60, 'Estamos recibiendo muchos pedidos. Escríbenos por WhatsApp');
    }

    // Líneas con la carta, todo o nada (criterio 17), y los montos (criterio 19).
    const lineas = await prepararLineasDelPedido(
      this.carta,
      sucursalId,
      entrada.lineas.map((l, i) => ({
        productoId: l.productoId,
        modificadorIds: l.modificadorIds,
        cantidad: l.cantidad,
        observacion: normalizada.lineas[i]!.observacion ?? undefined,
      })),
      ahora,
    );
    const envio = costoDeEnvio(config.costoEnvio, entrada.tipo, distrito);
    if ('error' in envio) throw distritoSinCobertura();
    const totalesLineas = lineas.map((l) => l.total);
    const totales = totalesDePedido(totalesLineas, envio.monto);
    const subtotal = 'error' in totales ? sumarMontos(totalesLineas) : totales.subtotal;
    if (!cumplePedidoMinimo({ tipo: entrada.tipo, subtotal, minimo: config.pedidoMinimo })) {
      throw pedidoMinimo(
        config.pedidoMinimo!,
        faltaParaMinimo({ tipo: entrada.tipo, subtotal, minimo: config.pedidoMinimo }),
      );
    }
    let vuelto: string | null = null;
    if (!('error' in totales)) {
      const calculado = vueltoEstimado({
        total: totales.total,
        pagaCon: normalizada.pago.pagaCon,
        envioPorCoordinar: totales.envioPorCoordinar,
      });
      if (calculado !== null && typeof calculado === 'object') throw pagaConInsuficiente();
      vuelto = calculado;
    }
    if ('error' in totales) {
      throw montoFueraDeRango([
        { campo: 'lineas', mensaje: 'El total del pedido supera el máximo' },
      ]);
    }

    // La respuesta que ve el cliente (criterio 16) y el enlace de WhatsApp (criterio 24).
    const lineasPublicas = lineas.map((l) => ({
      nombre: l.nombre,
      modificadores: l.modificadores.map((m) => m.nombre),
      cantidad: l.cantidad,
      observacion: l.observacion,
      precioUnitario: l.precioUnitario,
      total: l.total,
    }));
    const resumen = resumenParaWhatsapp({
      restaurante: lugar.restaurante,
      sucursal: lugar.sucursal,
      numero,
      tipo: entrada.tipo,
      lineas: lineasPublicas,
      subtotal: totales.subtotal,
      costoEnvio: totales.costoEnvio,
      total: totales.total,
      envioPorCoordinar: totales.envioPorCoordinar,
      pago: {
        forma: entrada.pago.forma,
        pagaCon: normalizada.pago.pagaCon,
        vueltoEstimado: vuelto,
      },
      cliente: { nombre: normalizada.cliente.nombre, telefono },
      entrega: normalizada.entrega,
      ruc: normalizada.ruc,
      nota: normalizada.nota,
    });
    const respuesta = pedidoPublicoSchema.parse({
      id,
      numero,
      tipo: entrada.tipo,
      estado: 'PENDIENTE',
      creadoEn: ahora.toISOString(),
      venceEn: venceEn.toISOString(),
      lineas: lineasPublicas,
      subtotal: totales.subtotal,
      costoEnvio: totales.costoEnvio,
      envioPorCoordinar: totales.envioPorCoordinar,
      total: totales.total,
      vueltoEstimado: vuelto,
      whatsapp: { url: enlaceWhatsapp(lugar.whatsapp!, resumen) },
    });

    // Lo que queda guardado (criterio 21): el `pedido_web` y la `entrega`; la orden ya está.
    await this.insertarPedidoWeb({
      ordenId: id,
      sucursalId,
      lineas,
      subtotal: totales.subtotal,
      total: totales.total,
      huellaEntrada: huella,
      huellaIp,
      respuesta,
      ahora,
    });
    await this.entregas.insertarDePedidoWeb({
      ordenId: id,
      sucursalId,
      nombre: normalizada.cliente.nombre,
      telefono,
      direccion: normalizada.entrega?.direccion ?? null,
      referencia: normalizada.entrega?.referencia ?? null,
      distrito,
      formaPago: entrada.pago.forma,
      pagaCon: normalizada.pago.pagaCon,
      ruc: normalizada.ruc,
      nota: normalizada.nota,
      modoCostoEnvio: config.costoEnvio.modo,
      costoEnvio: totales.costoEnvio,
      consentimientoVersion: VERSION_CONSENTIMIENTO,
      consentimientoEn: ahora,
      creadoEn: ahora,
    });

    // Aviso a la bandeja después de confirmar (criterio 30).
    this.eventos.nuevo(sucursalId, { ordenId: id, numero, tipo: TIPOS_PEDIDO[entrada.tipo] });
    return respuesta;
  }

  // ---------------------------------------------------------------------------------------------------
  // Estado (criterio 32)
  // ---------------------------------------------------------------------------------------------------

  /**
   * `GET …/pedidos/:id` (criterio 32). El mismo 404 para todo lo que no se ve: un `id` que no es UUID, de otra sucursal,
   * de otra empresa, inexistente o de un pedido que no es web. Un pendiente cuyo `venceEn` ya pasó sale `VENCIDO` sin
   * escribir nada (criterio 35).
   */
  async estado(
    empresaSlug: string,
    sucursalSlug: string,
    id: string,
  ): Promise<EstadoPedidoPublicoRespuesta> {
    exigirDirecciones(empresaSlug, sucursalSlug);
    if (typeof id !== 'string' || !uuidSchema.safeParse(id).success) throw cartaNoDisponible();
    return this.publico.porDireccion(empresaSlug, async () => {
      const lugar = await this.resolverLugar(empresaSlug, sucursalSlug);
      const ahora = this.reloj.ahora();
      const ordenId = id.toLowerCase();
      const orden = await this.ordenes.paraEstadoPublico(ordenId, lugar.sucursalId);
      if (orden === null) throw cartaNoDisponible();
      const filas = await this.conexion.query<FilaPedidoWeb>(
        `SELECT sucursal_id, huella_entrada, respuesta_creacion, total::text AS total
           FROM pedido_web WHERE orden_id = $1 AND sucursal_id = $2`,
        { bind: [ordenId, lugar.sucursalId], type: QueryTypes.SELECT },
      );
      const pedido = filas[0];
      if (pedido === undefined) throw cartaNoDisponible();

      const vigente = estadoVigentePedido({ estado: orden.estado, venceEn: orden.venceEn }, ahora);
      const total = ESTADOS_CON_CUENTA.includes(vigente)
        ? ((await this.ordenes.totalesDeCuentas([ordenId])).get(ordenId) ?? pedido.total)
        : pedido.total;
      const venceEn = orden.venceEn;
      if (venceEn === null) throw cartaNoDisponible();
      return estadoPedidoPublicoSchema.parse({
        id: ordenId,
        numero: orden.numero,
        tipo: orden.tipo === 'DELIVERY' ? 'ENVIO' : 'RECOJO',
        estado: ESTADO_PARA_EL_CLIENTE[vigente],
        venceEn: venceEn.toISOString(),
        total,
        tiempoEstimadoMinutos: await this.entregas.tiempoEstimado(ordenId),
        whatsapp: {
          url:
            lugar.whatsapp === null
              ? ''
              : enlaceWhatsapp(lugar.whatsapp, `Hola, consulto por mi pedido ${orden.numero}`),
        },
      });
    });
  }

  // ---------------------------------------------------------------------------------------------------
  // Apoyo
  // ---------------------------------------------------------------------------------------------------

  /**
   * Dentro del contexto de la empresa: la marca, la sucursal publicada con esa dirección y con `PEDIDOS_WEB` en su plan
   * (si no, el mismo 404 de siempre) y su contacto (nombre, WhatsApp y horario).
   */
  private async resolverLugar(empresaSlug: string, sucursalSlug: string): Promise<LugarPublico> {
    const slugEmpresa = direccionNormalizada(empresaSlug);
    const slugSucursal = direccionNormalizada(sucursalSlug);
    if (slugEmpresa === null || slugSucursal === null) throw cartaNoDisponible();
    const marca = await this.cartaWeb.resolverEmpresa(slugEmpresa);
    if (marca === null) throw cartaNoDisponible();
    const publicada = await this.cartaWeb.sucursalPorSlug(slugSucursal);
    if (publicada === null) throw cartaNoDisponible();
    const modulos: readonly string[] = await this.suscripciones.modulosDeSucursal(
      publicada.sucursalId,
    );
    if (!modulos.includes(MODULO_DE_PEDIDOS_WEB)) throw cartaNoDisponible();
    const contacto = await this.sucursales.contactoPublico(publicada.sucursalId);
    if (contacto === null) throw cartaNoDisponible();
    return {
      sucursalId: publicada.sucursalId,
      restaurante: marca.nombre,
      sucursal: contacto.nombre,
      whatsapp: contacto.whatsapp,
      horario: contacto.horario,
    };
  }

  /** Cerrojo consultivo de la transacción: las creaciones con la misma clave (de la misma empresa) se turnan. */
  private async cerrojo(clave: string): Promise<void> {
    await this.conexion.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', {
      bind: [`${this.contexto.empresaActual()}:${clave}`],
      type: QueryTypes.SELECT,
    });
  }

  /**
   * La réplica por `id` (criterio 25): si el pedido ya existe en esta empresa, con la misma sucursal y la misma entrada,
   * la respuesta de la primera vez; si es otra sucursal u otra entrada, 422. `null` si el `id` es nuevo.
   */
  private async buscarReplica(
    id: string,
    sucursalId: string,
    huella: Buffer,
  ): Promise<PedidoPublico | null> {
    const filas = await this.conexion.query<FilaPedidoWeb>(
      `SELECT sucursal_id, huella_entrada, respuesta_creacion, total::text AS total
         FROM pedido_web WHERE orden_id = $1`,
      { bind: [id], type: QueryTypes.SELECT },
    );
    const existente = filas[0];
    if (existente === undefined) return null;
    if (existente.sucursal_id !== sucursalId || !huella.equals(existente.huella_entrada)) {
      throw idReutilizado();
    }
    return pedidoPublicoSchema.parse(existente.respuesta_creacion);
  }

  /** Cinco pedidos cada 30 minutos por conexión (huella de la IP) y sucursal (criterio 27), con el reloj de la API. */
  private async limitePorConexion(sucursalId: string, huellaIp: Buffer, ahora: Date) {
    const desde = new Date(ahora.getTime() - LIMITE_PEDIDOS_IP.ventanaMinutos * MS_POR_MINUTO);
    const filas = await this.conexion.query<{ creado_en: Date }>(
      `SELECT creado_en FROM pedido_web
        WHERE sucursal_id = $1 AND huella_ip = $3 AND creado_en > $2`,
      { bind: [sucursalId, desde, huellaIp], type: QueryTypes.SELECT },
    );
    return decidirLimite(
      filas.map((f) => new Date(f.creado_en)),
      ahora,
      LIMITE_PEDIDOS_IP,
    );
  }

  private async insertarPedidoWeb(fila: {
    ordenId: string;
    sucursalId: string;
    lineas: unknown;
    subtotal: string;
    total: string;
    huellaEntrada: Buffer;
    huellaIp: Buffer;
    respuesta: PedidoPublico;
    ahora: Date;
  }): Promise<void> {
    try {
      await this.conexion.query(
        `INSERT INTO pedido_web (empresa_id, orden_id, sucursal_id, lineas, subtotal, total, huella_entrada,
                                 huella_ip, respuesta_creacion, creado_en, actualizado_en)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9::jsonb, $10, $10)`,
        {
          bind: [
            this.contexto.empresaActual(),
            fila.ordenId,
            fila.sucursalId,
            JSON.stringify(fila.lineas),
            fila.subtotal,
            fila.total,
            fila.huellaEntrada,
            fila.huellaIp,
            JSON.stringify(fila.respuesta),
            fila.ahora,
          ],
          type: QueryTypes.INSERT,
        },
      );
    } catch (error) {
      // Dos creaciones del mismo id que se cruzaron: la transacción ya no sirve y la petición se puede repetir (una
      // réplica responde 201).
      if (sqlstateDe(error) === SQLSTATE.VIOLACION_UNICIDAD) throw conflictoDeCreacion();
      throw error;
    }
  }
}

/** Una dirección con forma inválida responde 404 sin consultar la base (criterio 14 de 005). */
function exigirDirecciones(empresaSlug: string, sucursalSlug: string): void {
  if (direccionNormalizada(empresaSlug) === null || direccionNormalizada(sucursalSlug) === null) {
    throw cartaNoDisponible();
  }
}
