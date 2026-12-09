import type {
  ClienteRespuesta,
  PedidoTelefonicoEntrada,
  ProductoDeVenta,
} from '@restaurante/contratos';
import { TEXTO_CONSENTIMIENTO, type CostoEnvioConfigurado } from '@restaurante/dominio/delivery';
import {
  costoDeEnvio,
  totalesDePedido,
  vueltoEstimado,
} from '@restaurante/dominio/delivery/montos';
import {
  Aviso,
  Boton,
  CampoAreaTexto,
  CampoMonto,
  CampoSeleccion,
  CampoTexto,
  Casilla,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  IconoCarta,
  IconoOk,
  Segmentos,
  type OpcionDeSegmento,
} from '@restaurante/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { AvisoPendiente } from '../../componentes/PendienteDeEnvio';
import { mensajeDeError } from '../../lib/errores';
import { useEnvioPendiente } from '../../lib/envios';
import { montoEnSoles } from '../../lib/monto';
import { useSesionActiva } from '../acceso/sesion';
import { useVistaDeSucursal } from '../disponibilidad/useVistaDeSucursal';
import {
  claveDeBorrador,
  totalDelBorrador,
  useBorrador,
  type LineaBorrador,
} from '../salon/borrador';
import { CartaDelComandero } from '../salon/CartaDelComandero';
import { familiasParaVender } from '../salon/comandero';
import { HojaDeProducto } from '../salon/HojaDeProducto';
import { PorEnviar } from '../salon/PorEnviar';
import {
  buscarClientePorTelefono,
  registrarPedidoTelefonico,
  RUTA_DE_BANDEJA,
  rutaDePedido,
} from './delivery';
import {
  aLineaDePedidoTelefonico,
  claveDePedidoTelefonicoEnCurso,
  idDePedidoTelefonicoEnCurso,
  soltarPedidoTelefonicoEnCurso,
} from './telefono';
import { useCondicionesPedido } from './useDelivery';
import './delivery.css';

type TipoPedido = 'RECOJO' | 'ENVIO';

const SEGMENTOS_TIPO: readonly OpcionDeSegmento<TipoPedido>[] = [
  { valor: 'RECOJO', etiqueta: 'Para recoger' },
  { valor: 'ENVIO', etiqueta: 'Delivery' },
];

const NOMBRE_FORMA_PAGO: Record<string, string> = {
  EFECTIVO: 'Efectivo',
  YAPE: 'Yape',
  PLIN: 'Plin',
  TARJETA: 'Tarjeta',
};

/** Deja solo dígitos; sirve para decidir cuándo buscar al cliente. */
const soloDigitos = (texto: string) => texto.replace(/\D/g, '');

/** `/caja/pedidos/telefono` (criterio 91): registrar un pedido por teléfono. */
export function PedidoTelefonicoPagina() {
  const sesion = useSesionActiva();
  const condiciones = useCondicionesPedido();
  if (!sesion.sucursal) {
    return (
      <Pagina titulo="Pedido por teléfono" atras={{ a: RUTA_DE_BANDEJA, etiqueta: 'Pedidos' }}>
        <EstadoVacio icono={IconoCarta} titulo="Elige una sucursal">
          Los pedidos son de una sucursal. Elígela arriba, junto a tu nombre.
        </EstadoVacio>
      </Pagina>
    );
  }
  return (
    <Pagina titulo="Pedido por teléfono" atras={{ a: RUTA_DE_BANDEJA, etiqueta: 'Pedidos' }}>
      {condiciones.isPending ? (
        <EsqueletoDeLista etiqueta="Cargando las condiciones" filas={3} />
      ) : condiciones.isError ? (
        <ErrorDeCarga
          titulo="No pudimos cargar las condiciones de delivery"
          onReintentar={() => void condiciones.refetch()}
          reintentando={condiciones.isFetching}
        >
          {mensajeDeError(condiciones.error)}
        </ErrorDeCarga>
      ) : condiciones.data ? (
        <Formulario
          empresaId={sesion.empresaId}
          usuarioId={sesion.usuario?.id ?? null}
          sucursalId={sesion.sucursal.id}
          condiciones={condiciones.data}
        />
      ) : null}
    </Pagina>
  );
}

interface PropsFormulario {
  empresaId: string;
  usuarioId: string | null;
  sucursalId: string;
  condiciones: {
    recojo: boolean;
    envio: boolean;
    costoEnvio: CostoEnvioConfigurado;
    pedidoMinimo: string | null;
    formasPago: readonly string[];
    tiempoEstimadoMinutos: number | null;
  };
}

function Formulario({ empresaId, usuarioId, sucursalId, condiciones }: PropsFormulario) {
  const navegar = useNavigate();
  const envio = useEnvioPendiente();
  const consultaCarta = useVistaDeSucursal(sucursalId);
  const carta = consultaCarta.data?.vista;
  const familias = useMemo(() => familiasParaVender(carta?.familias ?? []), [carta]);

  const claveEnCurso = claveDePedidoTelefonicoEnCurso(empresaId, usuarioId);
  const [pedidoId] = useState(() => idDePedidoTelefonicoEnCurso(claveEnCurso));
  const borrador = useBorrador(claveDeBorrador(empresaId, usuarioId, pedidoId));
  const [abierto, setAbierto] = useState<{
    producto: ProductoDeVenta;
    linea: LineaBorrador | null;
  } | null>(null);

  const [telefono, setTelefono] = useState('');
  const [nombre, setNombre] = useState('');
  const [tipo, setTipo] = useState<TipoPedido>(condiciones.recojo ? 'RECOJO' : 'ENVIO');
  const [direccion, setDireccion] = useState('');
  const [referencia, setReferencia] = useState('');
  const [distrito, setDistrito] = useState('');
  const [formaPago, setFormaPago] = useState(condiciones.formasPago[0] ?? 'EFECTIVO');
  const [pagaCon, setPagaCon] = useState('');
  const [ruc, setRuc] = useState('');
  const [nota, setNota] = useState('');
  const [consentimiento, setConsentimiento] = useState(false);
  const [cliente, setCliente] = useState<ClienteRespuesta | null>(null);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [fallo, setFallo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const buscadoRef = useRef<string | null>(null);

  // Al completar 9 dígitos (celular) o de 7 a 9 (fijo) se busca al cliente (criterio 91).
  useEffect(() => {
    const digitos = soloDigitos(telefono);
    if (digitos.length < 7 || digitos.length > 9 || buscadoRef.current === digitos) return;
    buscadoRef.current = digitos;
    let cancelado = false;
    buscarClientePorTelefono(telefono)
      .then((encontrado) => {
        if (cancelado) return;
        setCliente(encontrado);
        if (nombre.trim() === '') setNombre(encontrado.nombre);
      })
      .catch(() => {
        if (!cancelado) setCliente(null);
      });
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [telefono]);

  const modoCosto = condiciones.costoEnvio.modo;
  const resultadoCosto =
    tipo === 'ENVIO' ? costoDeEnvio(condiciones.costoEnvio, 'ENVIO', distrito || null) : null;
  const costoEnvioMonto =
    resultadoCosto && 'monto' in resultadoCosto ? resultadoCosto.monto : '0.00';
  const aCoordinar =
    resultadoCosto !== null && 'aCoordinar' in resultadoCosto && resultadoCosto.aCoordinar;
  const [costoEnvioEscrito, setCostoEnvioEscrito] = useState('0.00');

  const subtotal = totalDelBorrador(borrador.lineas);
  const totales = totalesDePedido(
    borrador.lineas.map((l) => l.precioUnitario),
    aCoordinar ? null : costoEnvioMonto,
  );
  const total = 'error' in totales ? subtotal : totales.total;
  const vuelto =
    formaPago === 'EFECTIVO' && pagaCon.trim() !== '' && !('error' in totales)
      ? vueltoEstimado({ total, pagaCon, envioPorCoordinar: totales.envioPorCoordinar })
      : null;

  function elegir(producto: ProductoDeVenta) {
    setAbierto({ producto, linea: null });
  }
  function editar(linea: LineaBorrador) {
    const producto = (carta?.familias ?? [])
      .flatMap((f) => f.productos)
      .find((p) => p.id === linea.productoId);
    if (producto) setAbierto({ producto, linea });
  }
  function guardarLinea(linea: LineaBorrador) {
    if (abierto?.linea) borrador.reemplazar(abierto.linea.clave, linea);
    else borrador.agregar(linea);
    setAbierto(null);
  }

  async function registrar() {
    if (enviando) return;
    const nuevosErrores: Record<string, string> = {};
    if (borrador.lineas.length === 0) nuevosErrores.lineas = 'Agrega al menos un producto';
    if (soloDigitos(telefono).length < 7)
      nuevosErrores.telefono = 'Escribe el teléfono del cliente';
    if (nombre.trim() === '') nuevosErrores.nombre = 'Escribe el nombre del cliente';
    if (tipo === 'ENVIO') {
      if (direccion.trim() === '') nuevosErrores.direccion = 'Escribe la dirección';
      if (referencia.trim() === '') nuevosErrores.referencia = 'Escribe una referencia';
      if (modoCosto === 'POR_DISTRITO' && distrito.trim() === '')
        nuevosErrores.distrito = 'Elige el distrito';
    }
    if (
      formaPago === 'EFECTIVO' &&
      vuelto !== null &&
      typeof vuelto === 'object' &&
      'error' in vuelto
    ) {
      nuevosErrores.pagaCon = 'Lo que paga no alcanza para el total';
    }
    setErrores(nuevosErrores);
    if (Object.keys(nuevosErrores).length > 0) return;

    setFallo(null);
    setEnviando(true);
    const entrada: PedidoTelefonicoEntrada = {
      id: pedidoId,
      tipo,
      lineas: borrador.lineas.map(aLineaDePedidoTelefonico),
      cliente: { nombre: nombre.trim(), telefono },
      ...(tipo === 'ENVIO'
        ? {
            entrega: {
              direccion: direccion.trim(),
              referencia: referencia.trim(),
              ...(distrito.trim() !== '' ? { distrito: distrito.trim() } : {}),
            },
          }
        : {}),
      pago: {
        forma: formaPago as PedidoTelefonicoEntrada['pago']['forma'],
        ...(formaPago === 'EFECTIVO' && pagaCon.trim() !== '' ? { pagaCon } : {}),
      },
      ...(ruc.trim() !== '' ? { ruc: ruc.trim() } : {}),
      ...(nota.trim() !== '' ? { nota: nota.trim() } : {}),
      ...(aCoordinar ? { costoEnvio: costoEnvioEscrito } : {}),
      consentimiento,
    } as PedidoTelefonicoEntrada;

    try {
      const respuesta = await envio.enviar(
        (extra) => registrarPedidoTelefonico(entrada, extra),
        undefined,
        undefined,
        pedidoId,
      );
      soltarPedidoTelefonicoEnCurso(claveEnCurso);
      navegar(rutaDePedido(respuesta.pedido.ordenId), { replace: true });
    } catch (error) {
      if (!envio.sigueMontada()) return;
      setFallo(
        mensajeDeError(error, {
          STOCK_INSUFICIENTE: 'No se registró nada: no alcanza el stock de algún producto.',
          PRODUCTO_NO_VENDIBLE: 'No se registró nada: algún producto ya no se puede vender.',
        }),
      );
    } finally {
      if (envio.sigueMontada()) setEnviando(false);
    }
  }

  return (
    <div className="formulario">
      <CampoTexto
        etiqueta="Teléfono"
        inputMode="tel"
        value={telefono}
        onChange={(e) => setTelefono(e.target.value)}
        error={errores.telefono}
        autoComplete="tel"
      />
      {cliente ? (
        <Aviso tipo="info" titulo="Cliente conocido">
          <p>
            {cliente.pedidosConfirmados} {cliente.pedidosConfirmados === 1 ? 'pedido' : 'pedidos'}{' '}
            confirmados.
          </p>
          {cliente.direcciones.length > 0 ? (
            <div className="pedidos__direcciones">
              {cliente.direcciones.map((d) => (
                <Boton
                  key={d.id}
                  variante="secundario"
                  onClick={() => {
                    setTipo('ENVIO');
                    setDireccion(d.direccion);
                    setReferencia(d.referencia);
                    setDistrito(d.distrito ?? '');
                  }}
                >
                  {d.direccion}
                  {d.distrito ? `, ${d.distrito}` : ''}
                </Boton>
              ))}
            </div>
          ) : null}
        </Aviso>
      ) : null}
      <CampoTexto
        etiqueta="Nombre"
        value={nombre}
        onChange={(e) => setNombre(e.target.value)}
        error={errores.nombre}
      />

      {condiciones.recojo && condiciones.envio ? (
        <Segmentos etiqueta="Modalidad" opciones={SEGMENTOS_TIPO} valor={tipo} onCambio={setTipo} />
      ) : null}

      {tipo === 'ENVIO' ? (
        <>
          <CampoTexto
            etiqueta="Dirección"
            value={direccion}
            onChange={(e) => setDireccion(e.target.value)}
            error={errores.direccion}
          />
          <CampoTexto
            etiqueta="Referencia"
            value={referencia}
            onChange={(e) => setReferencia(e.target.value)}
            error={errores.referencia}
          />
          {modoCosto === 'POR_DISTRITO' ? (
            <CampoSeleccion
              etiqueta="Distrito"
              value={distrito}
              onChange={(e) => setDistrito(e.target.value)}
              error={errores.distrito}
            >
              <option value="">Elige un distrito</option>
              {condiciones.costoEnvio.distritos.map((d) => (
                <option key={d.nombre} value={d.nombre}>
                  {d.nombre} · {montoEnSoles(d.costo)}
                </option>
              ))}
            </CampoSeleccion>
          ) : null}
          {!aCoordinar ? (
            <p className="texto-ayuda">Costo de envío: {montoEnSoles(costoEnvioMonto)}</p>
          ) : (
            <CampoMonto
              etiqueta="Costo de envío (a coordinar con el cliente)"
              value={costoEnvioEscrito}
              onValor={setCostoEnvioEscrito}
            />
          )}
        </>
      ) : null}

      <CampoSeleccion
        etiqueta="Forma de pago"
        value={formaPago}
        onChange={(e) => setFormaPago(e.target.value)}
      >
        {condiciones.formasPago.map((f) => (
          <option key={f} value={f}>
            {NOMBRE_FORMA_PAGO[f] ?? f}
          </option>
        ))}
      </CampoSeleccion>
      {formaPago === 'EFECTIVO' ? (
        <CampoMonto
          etiqueta="¿Con cuánto paga?"
          opcional
          value={pagaCon}
          onValor={setPagaCon}
          error={errores.pagaCon}
        />
      ) : null}
      <CampoTexto
        etiqueta="RUC"
        opcional
        value={ruc}
        onChange={(e) => setRuc(e.target.value.replace(/\D/g, ''))}
      />
      <CampoAreaTexto
        etiqueta="Nota"
        opcional
        value={nota}
        onChange={(e) => setNota(e.target.value)}
        rows={2}
      />

      <section aria-label="Productos">
        <h2 className="ui-titulo">Productos</h2>
        {consultaCarta.isPending ? (
          <EsqueletoDeLista etiqueta="Cargando la carta" filas={4} conInicial={false} />
        ) : familias.length === 0 ? (
          <EstadoVacio icono={IconoCarta} titulo="La carta no tiene productos para vender">
            Pide al administrador que cargue los productos de esta sucursal.
          </EstadoVacio>
        ) : (
          <CartaDelComandero familias={familias} onElegir={elegir} />
        )}
        {errores.lineas ? (
          <div className="ui-campo__mensaje" role="alert">
            {errores.lineas}
          </div>
        ) : null}
        <PorEnviar borrador={borrador} onEditar={editar} modo="mostrador" />
      </section>

      <div className="pedidos__total">
        <span>Subtotal</span>
        <span>{montoEnSoles(subtotal)}</span>
      </div>
      {tipo === 'ENVIO' ? (
        <div className="pedidos__total">
          <span>Envío</span>
          <span>
            {aCoordinar ? montoEnSoles(costoEnvioEscrito) : montoEnSoles(costoEnvioMonto)}
          </span>
        </div>
      ) : null}
      <div className="pedidos__total">
        <b>Total</b>
        <b>{montoEnSoles(total)}</b>
      </div>
      {vuelto !== null && typeof vuelto === 'string' ? (
        <p className="texto-ayuda">Vuelto: {montoEnSoles(vuelto)}</p>
      ) : null}

      <Casilla
        etiqueta="El cliente aceptó que guardemos sus datos"
        ayuda={TEXTO_CONSENTIMIENTO.replace('{restaurante}', 'nuestro restaurante')}
        marcada={consentimiento}
        onCambio={setConsentimiento}
      />

      <AvisoPendiente pendiente={envio.pendiente} />
      {fallo ? (
        <Aviso tipo="error" titulo="No pudimos registrar el pedido">
          {fallo}
        </Aviso>
      ) : null}
      <Boton
        variante="principal"
        bloque
        icono={IconoOk}
        cargando={enviando}
        textoCargando={envio.pendiente ? 'Pendiente de envío' : 'Registrando…'}
        onClick={() => void registrar()}
      >
        Registrar y enviar a cocina
      </Boton>

      <HojaDeProducto
        producto={abierto?.producto ?? null}
        linea={abierto?.linea ?? null}
        onGuardar={guardarLinea}
        onCerrar={() => setAbierto(null)}
        paraLlevarPorDefecto
      />
    </div>
  );
}
