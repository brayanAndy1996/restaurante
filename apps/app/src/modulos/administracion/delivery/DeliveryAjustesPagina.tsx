import type { CostoEnvioConfigEntrada, DeliverySucursalEntrada } from '@restaurante/contratos';
import { FORMAS_PAGO_PEDIDO, MODOS_COSTO_ENVIO } from '@restaurante/dominio/delivery';
import {
  Aviso,
  Boton,
  CampoMonto,
  CampoSeleccion,
  CampoTexto,
  Casilla,
  EditorDeHorario,
  ErrorDeCarga,
  EsqueletoDeLista,
  Icono,
  IconoBasura,
  IconoMas,
  Interruptor,
  OpcionesConAyuda,
  type OpcionConAyuda,
} from '@restaurante/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { AvisoPendiente } from '../../../componentes/PendienteDeEnvio';
import { useEnvioPendiente } from '../../../lib/envios';
import { mensajeDeError } from '../../../lib/errores';
import { useSesionActiva } from '../../acceso/sesion';
import { listarProductos } from '../../carta/carta';
import { MarcoDeAjustes } from '../MarcoDeAjustes';
import {
  TEXTO_DE_FALTANTE,
  claveDeliverySucursal,
  claveSucursalDeDelivery,
  configurarSucursal,
  guardarDeliverySucursal,
  leerDeliverySucursal,
  leerSucursal,
} from './delivery-ajustes';
import '../../delivery/delivery.css';

const NOMBRE_FORMA_PAGO: Record<string, string> = {
  EFECTIVO: 'Efectivo',
  YAPE: 'Yape',
  PLIN: 'Plin',
  TARJETA: 'Tarjeta',
};

const OPCIONES_DE_MODO: readonly OpcionConAyuda<(typeof MODOS_COSTO_ENVIO)[number]>[] = [
  { valor: 'FIJO', titulo: 'Costo fijo', ayuda: 'Un mismo monto para cualquier delivery' },
  {
    valor: 'POR_DISTRITO',
    titulo: 'Por distrito',
    ayuda: 'Una tarifa distinta para cada distrito',
  },
  {
    valor: 'A_COORDINAR',
    titulo: 'A coordinar',
    ayuda: 'Lo fija el cajero al confirmar el pedido',
  },
];

/** `/administracion/delivery` (criterios 1, 2 y 92): modalidades, costo de envío y producto de envío. */
export function DeliveryAjustesPagina() {
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';
  const config = useQuery({
    queryKey: claveDeliverySucursal(sucursalId),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => leerDeliverySucursal(sucursalId, signal),
  });
  const sucursal = useQuery({
    queryKey: claveSucursalDeDelivery(sucursalId),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => leerSucursal(sucursalId, signal),
  });
  const productos = useQuery({
    queryKey: ['delivery-ajustes', 'productos-validos'],
    queryFn: ({ signal }) => listarProductos(signal),
  });

  return (
    <MarcoDeAjustes actual="delivery" ancho="estrecho">
      {!sesion.sucursal ? (
        <Aviso tipo="alerta" titulo="Elige una sucursal">
          La configuración de delivery es de una sucursal. Elígela arriba, junto a tu nombre.
        </Aviso>
      ) : config.isPending || sucursal.isPending || productos.isPending ? (
        <EsqueletoDeLista etiqueta="Cargando la configuración" filas={4} conInicial={false} />
      ) : config.isError || sucursal.isError ? (
        <ErrorDeCarga
          titulo="No pudimos cargar la configuración"
          onReintentar={() => {
            void config.refetch();
            void sucursal.refetch();
          }}
        >
          {mensajeDeError(config.error ?? sucursal.error)}
        </ErrorDeCarga>
      ) : config.data && sucursal.data ? (
        <Formulario
          sucursalId={sucursalId}
          config={config.data}
          sucursal={sucursal.data}
          productosValidos={(productos.data ?? []).filter(
            (p) =>
              p.tipo === 'SIMPLE' &&
              p.estacionId === null &&
              p.tipoControlStock === 'SIN_CONTROL' &&
              p.activo,
          )}
        />
      ) : null}
    </MarcoDeAjustes>
  );
}

function Formulario({
  sucursalId,
  config,
  sucursal,
  productosValidos,
}: {
  sucursalId: string;
  config: Awaited<ReturnType<typeof leerDeliverySucursal>>;
  sucursal: Awaited<ReturnType<typeof leerSucursal>>;
  productosValidos: { id: string; nombre: string }[];
}) {
  const clientes = useQueryClient();
  const envio = useEnvioPendiente();
  const idBase = useId();

  const [recibePedidosWeb, setRecibePedidosWeb] = useState(config.recibePedidosWeb);
  const [recojo, setRecojo] = useState(config.recojo);
  const [envioActivo, setEnvioActivo] = useState(config.envio);
  const [modo, setModo] = useState(config.costoEnvio.modo);
  const [fijo, setFijo] = useState(config.costoEnvio.fijo ?? '0.00');
  const [distritos, setDistritos] = useState(config.costoEnvio.distritos);
  const [pedidoMinimo, setPedidoMinimo] = useState(config.pedidoMinimo ?? '');
  const [formasPago, setFormasPago] = useState<readonly string[]>(config.formasPago);
  const [tiempoEstimado, setTiempoEstimado] = useState(
    config.tiempoEstimadoMinutos != null ? String(config.tiempoEstimadoMinutos) : '',
  );
  const [productoEnvioId, setProductoEnvioId] = useState(config.productoEnvio?.id ?? '');
  const [fallo, setFallo] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState('');
  const [guardando, setGuardando] = useState(false);

  const [whatsapp, setWhatsapp] = useState(sucursal.whatsapp ?? '');
  const [horario, setHorario] = useState(sucursal.horario);
  const [falloSucursal, setFalloSucursal] = useState<string | null>(null);
  const [confirmacionSucursal, setConfirmacionSucursal] = useState('');
  const [guardandoSucursal, setGuardandoSucursal] = useState(false);

  async function guardar() {
    if (guardando) return;
    setFallo(null);
    setConfirmacion('');
    setGuardando(true);
    const costoEnvio: CostoEnvioConfigEntrada =
      modo === 'FIJO'
        ? { modo, fijo, distritos: [] }
        : modo === 'POR_DISTRITO'
          ? { modo, fijo: null, distritos }
          : { modo, fijo: null, distritos: [] };
    const entrada: DeliverySucursalEntrada = {
      recibePedidosWeb,
      recojo,
      envio: envioActivo,
      costoEnvio,
      pedidoMinimo: pedidoMinimo.trim() === '' ? null : pedidoMinimo,
      formasPago: formasPago as DeliverySucursalEntrada['formasPago'],
      productoEnvioId: productoEnvioId === '' ? null : productoEnvioId,
      tiempoEstimadoMinutos: tiempoEstimado.trim() === '' ? null : Number(tiempoEstimado),
    };
    try {
      const nueva = await envio.enviar((extra) =>
        guardarDeliverySucursal(sucursalId, entrada, extra),
      );
      clientes.setQueryData(claveDeliverySucursal(sucursalId), nueva);
      setConfirmacion('Cambios guardados.');
    } catch (error) {
      if (envio.sigueMontada()) setFallo(mensajeDeError(error));
    } finally {
      if (envio.sigueMontada()) setGuardando(false);
    }
  }

  async function guardarDatosDeSucursal() {
    if (guardandoSucursal) return;
    setFalloSucursal(null);
    setConfirmacionSucursal('');
    setGuardandoSucursal(true);
    try {
      const nueva = await envio.enviar((extra) =>
        configurarSucursal(
          sucursalId,
          { whatsapp: whatsapp.trim() === '' ? null : whatsapp.trim(), horario },
          extra,
        ),
      );
      clientes.setQueryData(claveSucursalDeDelivery(sucursalId), nueva);
      setConfirmacionSucursal('Cambios guardados.');
    } catch (error) {
      if (envio.sigueMontada()) setFalloSucursal(mensajeDeError(error));
    } finally {
      if (envio.sigueMontada()) setGuardandoSucursal(false);
    }
  }

  return (
    <div className="formulario">
      {config.faltantes.length > 0 ? (
        <Aviso tipo="alerta" titulo="Todavía no recibe pedidos por la web">
          <ul className="pedidos__faltantes">
            {config.faltantes.map((f) => {
              const dato = TEXTO_DE_FALTANTE[f];
              return (
                <li key={f}>
                  {dato?.enlace ? <a href={dato.enlace}>{dato.texto}</a> : (dato?.texto ?? f)}
                </li>
              );
            })}
          </ul>
        </Aviso>
      ) : null}

      <AvisoPendiente pendiente={envio.pendiente} />
      <Interruptor
        etiqueta="Recibir pedidos por la web"
        marcado={recibePedidosWeb}
        onCambio={setRecibePedidosWeb}
      />
      <Interruptor etiqueta="Para recoger" marcado={recojo} onCambio={setRecojo} />
      <Interruptor etiqueta="Delivery" marcado={envioActivo} onCambio={setEnvioActivo} />

      {envioActivo ? (
        <>
          <OpcionesConAyuda
            etiqueta="Costo de envío"
            opciones={OPCIONES_DE_MODO}
            valor={modo}
            onCambio={setModo}
          />
          {modo === 'FIJO' ? (
            <CampoMonto etiqueta="Costo fijo" value={fijo} onValor={setFijo} />
          ) : modo === 'POR_DISTRITO' ? (
            <div id="producto-de-envio" className="pedidos__distritos">
              {distritos.map((d, i) => (
                <div key={i} className="pedidos__distrito-fila">
                  <CampoTexto
                    etiqueta="Distrito"
                    value={d.nombre}
                    onChange={(e) =>
                      setDistritos((ds) =>
                        ds.map((x, j) => (j === i ? { ...x, nombre: e.target.value } : x)),
                      )
                    }
                  />
                  <CampoMonto
                    etiqueta="Costo"
                    value={d.costo}
                    onValor={(valor) =>
                      setDistritos((ds) => ds.map((x, j) => (j === i ? { ...x, costo: valor } : x)))
                    }
                  />
                  <Boton
                    variante="peligro"
                    onClick={() => setDistritos((ds) => ds.filter((_, j) => j !== i))}
                  >
                    <Icono icono={IconoBasura} tamano={20} />
                  </Boton>
                </div>
              ))}
              <Boton
                icono={IconoMas}
                onClick={() => setDistritos((ds) => [...ds, { nombre: '', costo: '0.00' }])}
              >
                Agregar distrito
              </Boton>
            </div>
          ) : null}
        </>
      ) : null}

      <CampoMonto
        etiqueta="Pedido mínimo"
        opcional
        value={pedidoMinimo}
        onValor={setPedidoMinimo}
      />

      <fieldset className="formulario__grupo">
        <legend className="ui-campo__etiqueta">Formas de pago</legend>
        {FORMAS_PAGO_PEDIDO.map((f) => (
          <Casilla
            key={f}
            etiqueta={NOMBRE_FORMA_PAGO[f] ?? f}
            marcada={formasPago.includes(f)}
            onCambio={(marcada) =>
              setFormasPago((previas) =>
                marcada ? [...previas, f] : previas.filter((p) => p !== f),
              )
            }
          />
        ))}
      </fieldset>

      <CampoTexto
        etiqueta="Tiempo estimado (minutos)"
        opcional
        inputMode="numeric"
        value={tiempoEstimado}
        onChange={(e) => setTiempoEstimado(e.target.value.replace(/\D/g, ''))}
      />

      <CampoSeleccion
        etiqueta="Producto de envío"
        value={productoEnvioId}
        onChange={(e) => setProductoEnvioId(e.target.value)}
      >
        <option value="">Ninguno</option>
        {productosValidos.map((p) => (
          <option key={p.id} value={p.id}>
            {p.nombre}
          </option>
        ))}
      </CampoSeleccion>
      <Link to="/carta/productos/nuevo" className="ui-boton">
        Crear producto «Delivery»
      </Link>

      {fallo ? (
        <Aviso tipo="error" titulo="No pudimos guardar">
          {fallo}
        </Aviso>
      ) : null}
      {confirmacion ? <Aviso tipo="ok" titulo={confirmacion} /> : null}
      <Boton
        variante="principal"
        bloque
        cargando={guardando}
        textoCargando={envio.pendiente ? 'Pendiente de envío' : 'Guardando…'}
        onClick={() => void guardar()}
      >
        Guardar
      </Boton>

      <section className="ui-acciones__separada" aria-labelledby={`${idBase}-contacto`}>
        <h2 className="ui-titulo" id={`${idBase}-contacto`}>
          Contacto y horario
        </h2>
        <p className="texto-ayuda">
          El cliente recibe este WhatsApp al pedir y el local solo acepta pedidos dentro de este
          horario.
        </p>
        <CampoTexto
          id="whatsapp-de-la-sucursal"
          etiqueta="WhatsApp de la sucursal"
          opcional
          placeholder="+51987654321"
          value={whatsapp}
          onChange={(e) => setWhatsapp(e.target.value)}
        />
        <div id="horario-de-la-sucursal">
          <span className="ui-campo__etiqueta">Horario de atención</span>
          <EditorDeHorario valor={horario} onCambio={setHorario} />
        </div>
        {falloSucursal ? (
          <Aviso tipo="error" titulo="No pudimos guardar">
            {falloSucursal}
          </Aviso>
        ) : null}
        {confirmacionSucursal ? <Aviso tipo="ok" titulo={confirmacionSucursal} /> : null}
        <Boton
          variante="principal"
          bloque
          cargando={guardandoSucursal}
          textoCargando="Guardando…"
          onClick={() => void guardarDatosDeSucursal()}
        >
          Guardar contacto y horario
        </Boton>
      </section>
    </div>
  );
}
