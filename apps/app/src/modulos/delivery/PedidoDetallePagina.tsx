import type {
  ConfirmacionEntrada,
  ConfirmacionRespuesta,
  LineaDePedido,
  MensajeAlCliente,
  PedidoDetalle,
  RechazoRespuesta,
} from '@restaurante/contratos';
import { totalOrden } from '@restaurante/dominio';
import {
  Aviso,
  Boton,
  CampoMonto,
  CampoTexto,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  Icono,
  IconoAlerta,
  IconoCuenta,
  IconoDocumento,
  IconoOk,
  IconoPago,
  IconoPedido,
  IconoWhatsapp,
  SelectorDeCantidad,
} from '@restaurante/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { AvisoPendiente } from '../../componentes/PendienteDeEnvio';
import { nuevaClaveDeIdempotencia } from '../../lib/api';
import { useEnvioPendiente } from '../../lib/envios';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { montoEnSoles, montoEsCero } from '../../lib/monto';
import { useSesionActiva } from '../acceso/sesion';
import { rutaDeComandero } from '../salon/salon';
import {
  ETIQUETA_DE_TIPO_PEDIDO,
  RUTA_DE_BANDEJA,
  agregarCostoEnvio,
  claveBandeja,
  claveDetallePedido,
  claveMensajesPedido,
  confirmarPedido,
  consultarMensajesPedido,
  imprimirTicketPedido,
} from './delivery';
import { useCondicionesPedido, useDetallePedido } from './useDelivery';
import { HojaDeRechazo } from './HojaDeRechazo';
import './delivery.css';

/** El celular sin el `+` (criterio 89): abre WhatsApp sin texto, para que el cajero escriba a su manera. */
function enlaceWhatsappSinTexto(telefono: string): string {
  return `https://wa.me/${telefono.replace(/[^\d]/g, '')}`;
}

/** El subtotal de las líneas que quedarían, con los precios de hoy (`revision`), sin calcular montos a mano. */
function subtotalEditado(
  lineas: readonly LineaDePedido[],
  cantidades: Readonly<Record<number, number>>,
  quitadas: ReadonlySet<number>,
): string {
  const incluidas = lineas.filter(
    (l) => !quitadas.has(l.posicion) && l.revision?.disponible === true,
  );
  return totalOrden(
    incluidas.map((l) => ({
      precioUnitario: l.revision?.disponible === true ? l.revision.precioUnitario : '0.00',
      cantidad: cantidades[l.posicion] ?? l.cantidad,
      cantidadAnulada: 0,
    })),
  );
}

function MensajeTrasAccion({ mensaje }: { mensaje: MensajeAlCliente }) {
  return (
    <Aviso tipo="ok" titulo="Pedido actualizado">
      <p>{mensaje.texto}</p>
      {mensaje.url ? (
        <a
          href={mensaje.url}
          target="_blank"
          rel="noreferrer"
          className="ui-boton ui-boton--principal"
        >
          <Icono icono={IconoWhatsapp} tamano={20} />
          Enviar mensaje por WhatsApp
        </a>
      ) : (
        <p className="texto-ayuda">El teléfono del cliente es fijo: no tiene WhatsApp.</p>
      )}
    </Aviso>
  );
}

/** `/caja/pedidos/:id` (criterios 89 y 90): por confirmar y en curso. */
export function PedidoDetallePagina() {
  const { id = '' } = useParams();
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';
  const consulta = useDetallePedido(id);

  if (
    consulta.isError &&
    !consulta.data &&
    consulta.error instanceof ErrorApi &&
    consulta.error.codigo === 'NO_ENCONTRADO'
  ) {
    return <Navigate to={RUTA_DE_BANDEJA} replace />;
  }

  return (
    <Pagina titulo="Pedido" atras={{ a: RUTA_DE_BANDEJA, etiqueta: 'Pedidos' }}>
      {consulta.isPending ? (
        <EsqueletoDeLista etiqueta="Cargando el pedido" filas={4} />
      ) : consulta.isError && !consulta.data ? (
        <ErrorDeCarga
          titulo="No pudimos cargar el pedido"
          onReintentar={() => void consulta.refetch()}
          reintentando={consulta.isFetching}
        >
          {mensajeDeError(consulta.error)}
        </ErrorDeCarga>
      ) : consulta.data ? (
        consulta.data.estado === 'PENDIENTE' ? (
          <PorConfirmar pedidoId={id} sucursalId={sucursalId} detalle={consulta.data} />
        ) : consulta.data.estado === 'ABIERTA' || consulta.data.estado === 'EN_PRECUENTA' ? (
          <EnCurso pedidoId={id} detalle={consulta.data} />
        ) : (
          <Cerrado detalle={consulta.data} />
        )
      ) : null}
    </Pagina>
  );
}

// --- Por confirmar (criterio 89) --------------------------------------------------------------------

function LineaPorConfirmar({
  linea,
  cantidad,
  quitada,
  onCantidad,
  onQuitar,
}: {
  linea: LineaDePedido;
  cantidad: number;
  quitada: boolean;
  onCantidad: (valor: number) => void;
  onQuitar: () => void;
}) {
  // En un pedido web pendiente la revisión siempre viene (criterio 34); el valor por defecto solo evita un
  // `null` imposible en el tipo.
  const revision = linea.revision ?? {
    disponible: true as const,
    precioUnitario: '0.00',
    total: '0.00',
  };
  const precioCambio =
    revision.disponible &&
    linea.precioCliente !== null &&
    linea.precioCliente !== revision.precioUnitario;
  return (
    <li className="pedidos__linea">
      <div className="pedidos__linea-texto">
        <b>{linea.nombre}</b>
        {linea.modificadores.length > 0 ? (
          <div className="texto-ayuda">{linea.modificadores.map((m) => m.nombre).join(', ')}</div>
        ) : null}
        {linea.observacion ? <div className="texto-ayuda">Nota: {linea.observacion}</div> : null}
        {!revision.disponible ? (
          <Aviso tipo="alerta" titulo="Ya no está disponible">
            {revision.motivo}
          </Aviso>
        ) : precioCambio ? (
          <div className="texto-ayuda pedidos__linea-precio-viejo">
            El cliente vio {montoEnSoles(linea.precioCliente)}
          </div>
        ) : null}
      </div>
      {!revision.disponible ? (
        <Boton variante="peligro" onClick={onQuitar} disabled={quitada}>
          {quitada ? 'Quitada' : 'Quitar'}
        </Boton>
      ) : quitada ? (
        <Boton variante="texto" onClick={() => onCantidad(linea.cantidad)}>
          Deshacer
        </Boton>
      ) : (
        <div className="pedidos__linea-acciones">
          <SelectorDeCantidad
            nombre={linea.nombre}
            valor={cantidad}
            maximo={999}
            onCambio={onCantidad}
          />
          <Boton variante="texto" onClick={onQuitar}>
            Quitar
          </Boton>
        </div>
      )}
    </li>
  );
}

function PorConfirmar({
  pedidoId,
  sucursalId,
  detalle,
}: {
  pedidoId: string;
  sucursalId: string;
  detalle: PedidoDetalle;
}) {
  const clientes = useQueryClient();
  const envio = useEnvioPendiente();
  const condiciones = useCondicionesPedido();
  const [cantidades, setCantidades] = useState<Record<number, number>>({});
  const [quitadas, setQuitadas] = useState<Set<number>>(new Set());
  const [costoEnvio, setCostoEnvio] = useState('0.00');
  const [tiempoEstimado, setTiempoEstimado] = useState('');
  const [errores, setErrores] = useState<{ costoEnvio?: string; tiempoEstimado?: string }>({});
  const [fallo, setFallo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [rechazando, setRechazando] = useState(false);
  const [mensaje, setMensaje] = useState<MensajeAlCliente | null>(null);
  const clave = useRef(nuevaClaveDeIdempotencia());

  const aCoordinar =
    detalle.entrega.modoCostoEnvio === 'A_COORDINAR' && detalle.tipo === 'DELIVERY';
  const vigentes = detalle.lineas.filter((l) => !quitadas.has(l.posicion));
  const subtotal = subtotalEditado(detalle.lineas, cantidades, quitadas);
  const costoMostrado = aCoordinar ? costoEnvio : (detalle.entrega.costoEnvio ?? '0.00');
  const total = totalOrden([
    { precioUnitario: subtotal, cantidad: 1, cantidadAnulada: 0 },
    { precioUnitario: costoMostrado, cantidad: 1, cantidadAnulada: 0 },
  ]);
  const tiempoPorDefecto =
    condiciones.data?.tiempoEstimadoMinutos ?? detalle.entrega.tiempoEstimadoMinutos;

  async function confirmar() {
    if (enviando) return;
    const nuevosErrores: typeof errores = {};
    if (aCoordinar && !/^\d{1,3}(\.\d{1,2})?$/.test(costoEnvio)) {
      nuevosErrores.costoEnvio = 'Escribe el costo del envío';
    }
    if (vigentes.length === 0) {
      setFallo('Deja al menos una línea para poder confirmar.');
      return;
    }
    if (vigentes.some((l) => l.revision?.disponible !== true)) {
      setFallo('Quita lo que ya no está disponible antes de confirmar.');
      return;
    }
    setErrores(nuevosErrores);
    if (Object.keys(nuevosErrores).length > 0) return;
    setFallo(null);
    setEnviando(true);
    const entrada: ConfirmacionEntrada = {
      lineas: vigentes.map((l) => ({
        posicion: l.posicion,
        cantidad: cantidades[l.posicion] ?? l.cantidad,
      })),
      ...(aCoordinar ? { costoEnvio } : {}),
      ...(tiempoEstimado.trim() !== '' ? { tiempoEstimadoMinutos: Number(tiempoEstimado) } : {}),
    };
    try {
      const respuesta: ConfirmacionRespuesta = await envio.enviar(
        (extra) => confirmarPedido(pedidoId, entrada, extra),
        undefined,
        undefined,
        clave.current,
      );
      void clientes.invalidateQueries({ queryKey: claveBandeja(sucursalId) });
      void clientes.invalidateQueries({ queryKey: claveDetallePedido(pedidoId) });
      setMensaje(respuesta.mensaje);
    } catch (error) {
      if (!envio.sigueMontada()) return;
      void clientes.invalidateQueries({ queryKey: claveDetallePedido(pedidoId) });
      setFallo(mensajeDeError(error));
    } finally {
      if (envio.sigueMontada()) setEnviando(false);
    }
  }

  if (mensaje) {
    return (
      <div className="pedidos__detalle">
        <MensajeTrasAccion mensaje={mensaje} />
        <Link to={RUTA_DE_BANDEJA} className="ui-boton ui-boton--principal ui-boton--bloque">
          Volver a la bandeja
        </Link>
      </div>
    );
  }

  return (
    <div className="pedidos__detalle">
      <section aria-label="Datos de entrega">
        <h2 className="ui-titulo">
          Pedido {detalle.numero} · {ETIQUETA_DE_TIPO_PEDIDO[detalle.tipo] ?? detalle.tipo}
        </h2>
        <p>
          <b>{detalle.entrega.nombre}</b> · {detalle.entrega.telefono}
        </p>
        {detalle.clienteConocido ? (
          <EtiquetaDeEstado tono="info">
            Cliente conocido · {detalle.clienteConocido.pedidosConfirmados}{' '}
            {detalle.clienteConocido.pedidosConfirmados === 1 ? 'pedido' : 'pedidos'}
          </EtiquetaDeEstado>
        ) : null}
        {detalle.tipo === 'DELIVERY' ? (
          <p className="texto-ayuda">
            {detalle.entrega.direccion}
            {detalle.entrega.distrito ? `, ${detalle.entrega.distrito}` : ''}
            {detalle.entrega.referencia ? ` · ${detalle.entrega.referencia}` : ''}
          </p>
        ) : null}
        {detalle.entrega.nota ? <p className="texto-ayuda">Nota: {detalle.entrega.nota}</p> : null}
      </section>

      <ul className="ui-lista" aria-label="Líneas del pedido">
        {detalle.lineas.map((l) => (
          <LineaPorConfirmar
            key={l.posicion}
            linea={l}
            cantidad={cantidades[l.posicion] ?? l.cantidad}
            quitada={quitadas.has(l.posicion)}
            onCantidad={(valor) => setCantidades((c) => ({ ...c, [l.posicion]: valor }))}
            onQuitar={() =>
              setQuitadas((q) => {
                const nuevo = new Set(q);
                if (nuevo.has(l.posicion)) nuevo.delete(l.posicion);
                else nuevo.add(l.posicion);
                return nuevo;
              })
            }
          />
        ))}
      </ul>

      <section className="formulario">
        <div className="pedidos__total">
          <span>Subtotal</span>
          <span>{montoEnSoles(subtotal)}</span>
        </div>
        {aCoordinar ? (
          <CampoMonto
            etiqueta="Costo de envío (a coordinar con el cliente)"
            value={costoEnvio}
            onValor={setCostoEnvio}
            error={errores.costoEnvio}
          />
        ) : detalle.tipo === 'DELIVERY' ? (
          <div className="pedidos__total">
            <span>Envío</span>
            <span>{montoEnSoles(costoMostrado)}</span>
          </div>
        ) : null}
        <CampoTexto
          etiqueta="Tiempo estimado (minutos)"
          inputMode="numeric"
          placeholder={tiempoPorDefecto ? String(tiempoPorDefecto) : '40'}
          value={tiempoEstimado}
          onChange={(e) => setTiempoEstimado(e.target.value.replace(/[^\d]/g, ''))}
        />
        <div className="pedidos__total">
          <span>Total</span>
          <span>{montoEnSoles(total)}</span>
        </div>
      </section>

      <AvisoPendiente pendiente={envio.pendiente} />
      {fallo ? (
        <Aviso tipo="error" titulo="No pudimos confirmar el pedido">
          {fallo}
        </Aviso>
      ) : null}

      <Boton
        variante="principal"
        bloque
        icono={IconoOk}
        cargando={enviando}
        textoCargando={envio.pendiente ? 'Pendiente de envío' : 'Confirmando…'}
        onClick={() => void confirmar()}
      >
        Confirmar y enviar a cocina
      </Boton>
      <div className="ui-acciones ui-acciones__separada">
        <a
          href={enlaceWhatsappSinTexto(detalle.entrega.telefono)}
          className="ui-boton"
          target="_blank"
          rel="noreferrer"
        >
          <Icono icono={IconoWhatsapp} tamano={20} />
          Escribir por WhatsApp
        </a>
        <Boton variante="peligro" icono={IconoAlerta} onClick={() => setRechazando(true)}>
          Rechazar
        </Boton>
      </div>

      {rechazando ? (
        <HojaDeRechazo
          pedidoId={pedidoId}
          sucursalId={sucursalId}
          onCerrar={() => setRechazando(false)}
          onRechazado={(respuesta: RechazoRespuesta) => {
            setRechazando(false);
            setMensaje(respuesta.mensaje);
          }}
        />
      ) : null}
    </div>
  );
}

// --- En curso (criterio 90) --------------------------------------------------------------------------

function useMensajesDisponibles(pedidoId: string, habilitado: boolean) {
  return useQuery({
    queryKey: claveMensajesPedido(pedidoId),
    enabled: habilitado,
    queryFn: ({ signal }) => consultarMensajesPedido(pedidoId, signal),
  });
}

function EnCurso({ pedidoId, detalle }: { pedidoId: string; detalle: PedidoDetalle }) {
  const envio = useEnvioPendiente();
  const [fallo, setFallo] = useState<string | null>(null);
  const [impresa, setImpresa] = useState(false);
  const mensajes = useMensajesDisponibles(pedidoId, true);
  const tipoMensaje = detalle.tipo === 'DELIVERY' ? 'EN_CAMINO' : 'LISTO_PARA_RECOGER';
  const mensajeSugerido = mensajes.data?.mensajes.find((m) => m.tipo === tipoMensaje);
  const claveImpresion = useRef(nuevaClaveDeIdempotencia());

  async function imprimir() {
    setFallo(null);
    try {
      await envio.enviar(
        (extra) => imprimirTicketPedido(pedidoId, extra),
        undefined,
        undefined,
        claveImpresion.current,
      );
      setImpresa(true);
    } catch (error) {
      if (envio.sigueMontada()) setFallo(mensajeDeError(error));
    }
  }

  return (
    <div className="pedidos__detalle">
      <section aria-label="Datos de entrega">
        <h2 className="ui-titulo">
          Pedido {detalle.numero} · {ETIQUETA_DE_TIPO_PEDIDO[detalle.tipo] ?? detalle.tipo}
        </h2>
        <p>
          <b>{detalle.entrega.nombre}</b> · {detalle.entrega.telefono}
        </p>
        {detalle.tipo === 'DELIVERY' ? (
          <p className="texto-ayuda">
            {detalle.entrega.direccion}
            {detalle.entrega.distrito ? `, ${detalle.entrega.distrito}` : ''}
          </p>
        ) : null}
      </section>

      {detalle.cuenta ? (
        <section className="formulario" aria-label="Cuenta">
          <div className="pedidos__total">
            <span>Total</span>
            <span>{montoEnSoles(detalle.cuenta.total)}</span>
          </div>
          <div className="pedidos__total">
            <span>Cobrado</span>
            <span>{montoEnSoles(detalle.cuenta.cobrado)}</span>
          </div>
          <div className="pedidos__total">
            <b>Saldo</b>
            <b>{montoEnSoles(detalle.cuenta.saldo)}</b>
          </div>
        </section>
      ) : null}

      <div className="ui-acciones">
        <Link
          to={rutaDeComandero(detalle.ordenId)}
          state={{
            pedido: {
              titulo: `Pedido ${detalle.numero} · ${ETIQUETA_DE_TIPO_PEDIDO[detalle.tipo] ?? ''}`,
            },
          }}
          className="ui-boton"
        >
          <Icono icono={IconoPedido} tamano={20} />
          Agregar
        </Link>
        {detalle.cuenta && !montoEsCero(detalle.cuenta.saldo) ? (
          <Link
            to={`/caja/cuentas/${detalle.ordenId}/cobrar`}
            state={{
              desde: 'pedido',
              sugerido: {
                ...(detalle.entrega.ruc
                  ? { tipoComprobante: 'FACTURA', ruc: detalle.entrega.ruc }
                  : {}),
                ...(detalle.entrega.formaPago === 'EFECTIVO' && detalle.entrega.pagaCon
                  ? { pagaConEfectivo: detalle.entrega.pagaCon }
                  : {}),
              },
            }}
            className="ui-boton ui-boton--principal"
          >
            <Icono icono={IconoPago} tamano={20} />
            Cobrar
          </Link>
        ) : null}
        <Boton
          icono={IconoDocumento}
          cargando={envio.pendiente}
          textoCargando="Pendiente de envío"
          onClick={() => void imprimir()}
        >
          Imprimir ticket
        </Boton>
      </div>
      {impresa ? <Aviso tipo="ok" titulo="Ticket enviado a la impresora" /> : null}
      {fallo ? (
        <Aviso tipo="error" titulo="No pudimos imprimir el ticket">
          {fallo}
        </Aviso>
      ) : null}

      {detalle.tipo === 'DELIVERY' &&
      (detalle.entrega.costoEnvio === null || montoEsCero(detalle.entrega.costoEnvio)) &&
      (!detalle.cuenta || montoEsCero(detalle.cuenta.cobrado)) ? (
        <CostoDeEnvioFaltante pedidoId={pedidoId} ordenId={detalle.ordenId} />
      ) : null}

      {mensajeSugerido ? (
        <div className="ui-acciones ui-acciones__separada">
          <a
            href={mensajeSugerido.url ?? undefined}
            target="_blank"
            rel="noreferrer"
            aria-disabled={!mensajeSugerido.url || undefined}
            className="ui-boton"
          >
            <Icono icono={IconoWhatsapp} tamano={20} />
            {detalle.tipo === 'DELIVERY' ? 'Avisar "En camino"' : 'Avisar "Listo para recoger"'}
          </a>
        </div>
      ) : null}
    </div>
  );
}

/**
 * "Agregar costo de envío" (criterio 90 y 60): cuando el delivery no tiene un cargo vigente (se supo
 * después, o se anuló uno mal puesto) y todavía no tiene cobros.
 */
function CostoDeEnvioFaltante({ pedidoId, ordenId }: { pedidoId: string; ordenId: string }) {
  const clientes = useQueryClient();
  const envio = useEnvioPendiente();
  const [abierto, setAbierto] = useState(false);
  const [costo, setCosto] = useState('0.00');
  const [error, setError] = useState<string | undefined>();
  const [fallo, setFallo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const clave = useRef(nuevaClaveDeIdempotencia());

  async function agregar() {
    if (enviando) return;
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(costo) || montoEsCero(costo)) {
      setError('Escribe un costo mayor que 0');
      return;
    }
    setError(undefined);
    setFallo(null);
    setEnviando(true);
    try {
      await envio.enviar(
        (extra) => agregarCostoEnvio(pedidoId, { costoEnvio: costo }, extra),
        undefined,
        undefined,
        clave.current,
      );
      void clientes.invalidateQueries({ queryKey: claveDetallePedido(pedidoId) });
      setAbierto(false);
    } catch (error_) {
      if (envio.sigueMontada()) setFallo(mensajeDeError(error_));
    } finally {
      if (envio.sigueMontada()) setEnviando(false);
    }
  }

  if (!abierto) {
    return (
      <Boton icono={IconoPago} onClick={() => setAbierto(true)}>
        Agregar costo de envío
      </Boton>
    );
  }
  return (
    <section className="formulario" aria-label={`Costo de envío del pedido ${ordenId}`}>
      <CampoMonto etiqueta="Costo de envío" value={costo} onValor={setCosto} error={error} />
      <AvisoPendiente pendiente={envio.pendiente} />
      {fallo ? (
        <Aviso tipo="error" titulo="No pudimos agregar el costo de envío">
          {fallo}
        </Aviso>
      ) : null}
      <Boton
        variante="principal"
        cargando={enviando}
        textoCargando={envio.pendiente ? 'Pendiente de envío' : 'Agregando…'}
        onClick={() => void agregar()}
      >
        Agregar
      </Boton>
    </section>
  );
}

// --- Rechazado, vencido, cobrado o anulado (para que no quede un enlace muerto) ----------------------

const ETIQUETA_CERRADO: Record<string, string> = {
  CERRADA: 'Cobrado',
  RECHAZADA: 'Rechazado',
  VENCIDA: 'Venció sin confirmar',
  ANULADA: 'Anulado',
};

function Cerrado({ detalle }: { detalle: PedidoDetalle }) {
  return (
    <div className="pedidos__detalle">
      <EstadoVacio icono={IconoCuenta} titulo={ETIQUETA_CERRADO[detalle.estado] ?? detalle.estado}>
        Pedido {detalle.numero} · {detalle.entrega.nombre} · {montoEnSoles(detalle.totalActual)}
        {detalle.rechazado ? <p>Motivo: {detalle.rechazado.motivo}</p> : null}
      </EstadoVacio>
    </div>
  );
}
