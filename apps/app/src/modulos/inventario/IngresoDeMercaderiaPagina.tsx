import type { IngresoEntrada, ProveedorRespuesta } from '@restaurante/contratos';
import {
  Aviso,
  Boton,
  CampoMonto,
  CampoSeleccion,
  CampoTexto,
  ErrorDeCarga,
  EsqueletoDeLista,
  EtiquetaDeEstado,
  Hoja,
  IconoAlerta,
  IconoBasura,
  IconoBuscar,
  IconoMas,
  Icono,
  claseBoton,
} from '@restaurante/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { ahoraDelServidor, nuevaClaveDeIdempotencia } from '../../lib/api';
import { useEnvioPendiente } from '../../lib/envios';
import { ErrorApi, erroresPorCampo, erroresPorLinea, mensajeDeError } from '../../lib/errores';
import { diaDeLima, formatearFecha } from '../../lib/formato';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';
import { usePermiso } from '../acceso/permisos';
import { useSesionActiva } from '../acceso/sesion';
import {
  CLAVES_COMPRAS,
  ETIQUETA_DE_DOCUMENTO,
  TIPOS_DE_DOCUMENTO,
  borradorNuevo,
  buscarIngresoDelDocumento,
  buscarProductos,
  buscarProveedores,
  calcularLinea,
  consultarProductosDeIngreso,
  consultarProveedores,
  costoEnSoles,
  datosDeProveedor,
  esDocumentoRepetido,
  limpiarNumeroDeDocumento,
  registrarIngreso,
  revisarBorrador,
  textoDeDocumento,
  totalDelBorrador,
  totalEnSoles,
  type BorradorDeIngreso,
  type LineaDeBorrador,
  type ProductoDeIngreso,
} from './compras';
import { textoDeProductos } from './IngresosLista';
import { rutasDeMercaderia, type LugarDeMercaderia } from './rutas';
import { ProveedorHoja } from './ProveedorHoja';
import './inventario.css';

/** Cuántas coincidencias se muestran al buscar: más que esto, se escribe más para afinar. */
const OPCIONES_VISIBLES = 6;

/** Lo que se dice de un documento que ya se registró, mientras se busca el ingreso y después. */
type DocumentoRepetido =
  | { estado: 'buscando' }
  | { estado: 'encontrado'; id: string; resumen: string }
  | { estado: 'no-encontrado' };

/**
 * `Mercadería › Registrar ingreso` (007, criterios 71 a 73 y 91): el proveedor (se busca o se crea ahí mismo), el
 * documento (tipo, número y fecha) y los productos por unidades, cada uno con lo que llegó y lo que se pagó por él. El
 * costo de cada unidad y el total salen de las reglas de `packages/dominio` y se ven mientras se escribe. Antes de
 * registrar, una hoja resume todo: un ingreso no se edita, solo se anula y se registra de nuevo (criterio 83). El `id` del
 * ingreso y la clave de idempotencia nacen una vez por intento y se reusan en los reintentos.
 */
export function IngresoDeMercaderiaPagina({ lugar }: { lugar: LugarDeMercaderia }) {
  const rutas = rutasDeMercaderia(lugar);
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';
  const veElStock = usePermiso('AJUSTAR_STOCK') === 'permitido';
  const clientes = useQueryClient();
  const navegar = useNavigate();
  const { enviar, pendiente } = useEnvioPendiente();

  const hoy = diaDeLima(new Date(ahoraDelServidor()));
  const [borrador, setBorrador] = useState<BorradorDeIngreso>(() => borradorNuevo(hoy));
  const [abierta, setAbierta] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  const [repetido, setRepetido] = useState<DocumentoRepetido | null>(null);
  // Lo que la API no aceptó, por campo y por producto: se marca hasta que se vuelve a escribir.
  const [erroresDelServidor, setErroresDelServidor] = useState<{
    fecha?: string;
    proveedor?: string;
    lineas: Readonly<Record<string, string>>;
  }>({ lineas: {} });
  const intento = useRef<{ firma: string; id: string; clave: string } | null>(null);

  const productos = useQuery({
    queryKey: CLAVES_COMPRAS.productosDeIngreso(sucursalId, veElStock),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => consultarProductosDeIngreso(veElStock, signal),
    staleTime: 0,
  });

  const revision = useMemo(() => revisarBorrador(borrador, hoy), [borrador, hoy]);
  const total = totalDelBorrador(borrador.lineas);
  const faltantes = borrador.lineas.filter((l) => {
    const c = calcularLinea(l);
    return c.cantidad === null || c.costoTotal === null;
  });
  const lineasConProblema = borrador.lineas.filter((l) => calcularLinea(l).problema !== null);
  const puedeRevisar = revision.entrada !== null && !guardando;

  function cambiar(cambios: Partial<BorradorDeIngreso>) {
    setBorrador((previo) => ({ ...previo, ...cambios }));
  }
  function cambiarLinea(productoId: string, cambios: Partial<LineaDeBorrador>) {
    setBorrador((previo) => ({
      ...previo,
      lineas: previo.lineas.map((l) => (l.productoId === productoId ? { ...l, ...cambios } : l)),
    }));
    setErroresDelServidor((previos) => {
      if (previos.lineas[productoId] === undefined) return previos;
      const { [productoId]: _quitado, ...resto } = previos.lineas;
      return { ...previos, lineas: resto };
    });
  }
  function agregarProducto(producto: ProductoDeIngreso) {
    setBorrador((previo) =>
      previo.lineas.some((l) => l.productoId === producto.productoId)
        ? previo
        : {
            ...previo,
            lineas: [
              ...previo.lineas,
              {
                productoId: producto.productoId,
                nombre: producto.nombre,
                detalle: producto.detalle,
                cantidad: '',
                costoTotal: '',
              },
            ],
          },
    );
    // El foco pasa a la cantidad de la línea nueva: es lo que se escribe a continuación.
    window.setTimeout(() => {
      document.getElementById(`ingreso-cantidad-${producto.productoId}`)?.focus();
    }, 0);
  }
  function quitarProducto(productoId: string) {
    setBorrador((previo) => ({
      ...previo,
      lineas: previo.lineas.filter((l) => l.productoId !== productoId),
    }));
  }

  /** Cierra la hoja y, si la API marcó algo, lleva la pantalla hasta ahí. */
  function seguirRevisando() {
    setAbierta(false);
    const primero = Object.keys(erroresDelServidor.lineas)[0];
    if (!primero) return;
    window.setTimeout(() => {
      document.getElementById(`ingreso-linea-${primero}`)?.scrollIntoView?.({ block: 'center' });
    }, 0);
  }

  async function buscarElDocumento(entrada: Omit<IngresoEntrada, 'id'>) {
    setRepetido({ estado: 'buscando' });
    try {
      const encontrado = await buscarIngresoDelDocumento({
        proveedorId: entrada.proveedorId,
        tipo: entrada.documento.tipo,
        numero: entrada.documento.numero ?? '',
        desde: entrada.fechaDocumento,
      });
      setRepetido(
        encontrado
          ? {
              estado: 'encontrado',
              id: encontrado.id,
              resumen: `Es el ingreso del ${formatearFecha(encontrado.fechaDocumento)} por ${totalEnSoles(encontrado.total)}.`,
            }
          : { estado: 'no-encontrado' },
      );
    } catch {
      // Sin red o sin permiso para listar: el aviso sale igual, sin enlace.
      setRepetido({ estado: 'no-encontrado' });
    }
  }

  async function registrar() {
    const entradaSinId = revision.entrada;
    if (guardando || !entradaSinId) return;
    setFallo(null);
    setRepetido(null);
    setErroresDelServidor({ lineas: {} });
    // El `id` y la clave se conservan mientras no cambie lo que se manda: repetir el toque no duplica el ingreso.
    const firma = JSON.stringify(entradaSinId);
    if (intento.current?.firma !== firma) {
      intento.current = {
        firma,
        id: nuevaClaveDeIdempotencia(),
        clave: nuevaClaveDeIdempotencia(),
      };
    }
    const { id, clave } = intento.current;
    const entrada: IngresoEntrada = { id, ...entradaSinId };
    setGuardando(true);
    try {
      const registrado = await enviar(
        (extra) => registrarIngreso(entrada, extra),
        undefined,
        undefined,
        clave,
      );
      clientes.setQueryData(CLAVES_COMPRAS.ingreso(registrado.id), registrado);
      void clientes.invalidateQueries({ queryKey: CLAVES_TIEMPO_REAL.inventario });
      navegar(rutas.ingreso(registrado.id), { replace: true, state: { registrado: true } });
    } catch (error) {
      setGuardando(false);
      const deCampos = erroresPorCampo(error);
      const deLineas = erroresPorLinea(error);
      const porProducto: Record<string, string> = {};
      for (const [indice, mensaje] of Object.entries(deLineas)) {
        const enviada = entrada.lineas[Number(indice)];
        if (enviada) porProducto[enviada.productoId] = textoDeLineaRechazada(error, mensaje);
      }
      setErroresDelServidor({
        ...(deCampos.fechaDocumento
          ? {
              fecha:
                'La fecha del documento no es válida: no puede ser futura ni de hace más de un año.',
            }
          : {}),
        ...(deCampos.proveedorId
          ? { proveedor: 'Este proveedor ya no está activo. Elige otro.' }
          : {}),
        lineas: porProducto,
      });
      if (esDocumentoRepetido(error)) {
        setFallo('documento-repetido');
        void buscarElDocumento(entradaSinId);
      } else {
        setFallo(falloDeIngreso(error));
        void clientes.invalidateQueries({
          queryKey: CLAVES_COMPRAS.productosDeIngreso(sucursalId, veElStock),
        });
      }
    }
  }

  const sinProductos = productos.data?.length === 0;
  const resumenDelPie = resumenDeLoQueFalta(
    borrador,
    revision.errores,
    faltantes.length,
    lineasConProblema.length,
    total,
  );

  const pie = (
    <div className="operacion__pie">
      <p
        className={
          puedeRevisar ? 'operacion__resumen' : 'operacion__resumen operacion__resumen--falta'
        }
        role="status"
      >
        {resumenDelPie}
      </p>
      <Boton variante="principal" bloque disabled={!puedeRevisar} onClick={() => setAbierta(true)}>
        Revisar ingreso
      </Boton>
    </div>
  );

  let contenido;
  if (sucursalId === '') {
    contenido = (
      <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
        La mercadería se recibe en una sucursal. Elígela arriba, junto a tu nombre.
      </Aviso>
    );
  } else {
    contenido = (
      <>
        <section className="ingreso__seccion" aria-labelledby="ingreso-proveedor">
          <h2 className="ingreso__titulo" id="ingreso-proveedor">
            Proveedor
          </h2>
          <SelectorDeProveedor
            elegido={borrador.proveedor}
            onElegir={(p) => {
              cambiar({ proveedor: p });
              setErroresDelServidor((previos) => ({ ...previos, proveedor: undefined }));
              setRepetido(null);
            }}
            {...(erroresDelServidor.proveedor ? { error: erroresDelServidor.proveedor } : {})}
          />
        </section>

        <section className="ingreso__seccion" aria-labelledby="ingreso-documento">
          <h2 className="ingreso__titulo" id="ingreso-documento">
            Documento
          </h2>
          <CampoSeleccion
            etiqueta="Tipo de documento"
            value={borrador.tipo}
            onChange={(e) => {
              const tipo = e.target.value as BorradorDeIngreso['tipo'];
              cambiar({ tipo, ...(tipo === 'SIN_DOCUMENTO' ? { numero: '' } : {}) });
            }}
          >
            {TIPOS_DE_DOCUMENTO.map((tipo) => (
              <option key={tipo} value={tipo}>
                {ETIQUETA_DE_DOCUMENTO[tipo]}
              </option>
            ))}
          </CampoSeleccion>
          {borrador.tipo !== 'SIN_DOCUMENTO' ? (
            <CampoTexto
              etiqueta="Número del documento"
              value={borrador.numero}
              maxLength={30}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="next"
              placeholder="F001-00123"
              ayuda="Letras, dígitos y guiones, como está impreso."
              onChange={(e) => cambiar({ numero: limpiarNumeroDeDocumento(e.target.value) })}
            />
          ) : (
            <p className="texto-ayuda">
              Sin número: el ingreso queda registrado solo con el proveedor y la fecha.
            </p>
          )}
          <CampoTexto
            etiqueta="Fecha del documento"
            type="date"
            value={borrador.fecha}
            max={hoy}
            onChange={(e) => {
              cambiar({ fecha: e.target.value });
              setErroresDelServidor((previos) => ({ ...previos, fecha: undefined }));
            }}
            {...(erroresDelServidor.fecha || revision.errores.fecha
              ? { error: erroresDelServidor.fecha ?? revision.errores.fecha }
              : {})}
          />
        </section>

        <section className="ingreso__seccion" aria-labelledby="ingreso-productos">
          <h2 className="ingreso__titulo" id="ingreso-productos">
            Productos que llegaron
          </h2>
          <p className="texto-ayuda">
            Escribe cuántas unidades llegaron y cuánto pagaste en total por ese producto. El costo
            de cada unidad se calcula solo.
          </p>
          <BuscadorDeProductos
            productos={productos.data}
            cargando={productos.isPending}
            error={productos.isError && productos.data === undefined ? productos.error : null}
            onReintentar={() => void productos.refetch()}
            reintentando={productos.isFetching}
            yaAgregados={new Set(borrador.lineas.map((l) => l.productoId))}
            onAgregar={agregarProducto}
            sinProductos={sinProductos}
          />
          {borrador.lineas.length > 0 ? (
            <ul className="ingreso__lineas" aria-label="Productos del ingreso">
              {borrador.lineas.map((linea) => (
                <li key={linea.productoId}>
                  <LineaDeIngresoCampos
                    linea={linea}
                    errorDelServidor={erroresDelServidor.lineas[linea.productoId] ?? null}
                    onCambiar={(cambios) => cambiarLinea(linea.productoId, cambios)}
                    onQuitar={() => quitarProducto(linea.productoId)}
                  />
                </li>
              ))}
            </ul>
          ) : null}
          {revision.errores.lineas && borrador.lineas.length > 0 ? (
            <Aviso tipo="alerta">{revision.errores.lineas}</Aviso>
          ) : null}
        </section>

        <section className="ingreso__seccion" aria-labelledby="ingreso-observacion">
          <h2 className="ingreso__titulo" id="ingreso-observacion">
            Observación
          </h2>
          <CampoTexto
            etiqueta="Observación"
            opcional
            value={borrador.observacion}
            maxLength={300}
            autoComplete="off"
            enterKeyHint="done"
            placeholder="Por ejemplo, llegó con una caja abierta"
            onChange={(e) => cambiar({ observacion: e.target.value })}
            {...(revision.errores.observacion ? { error: revision.errores.observacion } : {})}
          />
        </section>
      </>
    );
  }

  return (
    <Pagina
      titulo="Registrar ingreso"
      atras={rutas.atrasDeIngreso}
      {...(sucursalId !== '' ? { pie } : {})}
    >
      {contenido}

      <Hoja
        abierta={abierta}
        onCerrar={() => {
          if (!guardando) setAbierta(false);
        }}
        titulo="Confirmar ingreso"
        className="hoja-operacion"
      >
        <div className="operacion__confirmacion">
          {fallo === 'documento-repetido' ? (
            <DocumentoYaRegistrado
              repetido={repetido}
              documento={textoDeDocumento({
                tipo: borrador.tipo,
                numero: borrador.tipo === 'SIN_DOCUMENTO' ? null : borrador.numero,
              })}
              proveedor={borrador.proveedor?.nombre ?? ''}
              rutaDelIngreso={rutas.ingreso}
            />
          ) : fallo ? (
            <Aviso tipo="error" titulo="No se registró">
              {fallo}
            </Aviso>
          ) : null}

          <dl className="ingreso__datos">
            <div>
              <dt>Proveedor</dt>
              <dd>{borrador.proveedor?.nombre}</dd>
            </div>
            <div>
              <dt>Documento</dt>
              <dd>
                {textoDeDocumento({
                  tipo: borrador.tipo,
                  numero: borrador.tipo === 'SIN_DOCUMENTO' ? null : borrador.numero,
                })}{' '}
                · {formatearFecha(borrador.fecha)}
              </dd>
            </div>
          </dl>

          <ul className="operacion__resumen-lineas" aria-label="Lo que se va a registrar">
            {borrador.lineas.map((l) => {
              const c = calcularLinea(l);
              const marcada = erroresDelServidor.lineas[l.productoId];
              return (
                <li
                  key={l.productoId}
                  className={marcada ? 'operacion__resumen-linea--problema' : undefined}
                >
                  <span className="operacion__resumen-nombre">{l.nombre}</span>
                  <span className="operacion__resumen-cifras">
                    {c.cantidad} × {costoEnSoles(c.costoUnitario)}
                    <b>{totalEnSoles(c.costoTotal)}</b>
                  </span>
                  {marcada ? (
                    <span className="operacion__resumen-problema">
                      <EtiquetaDeEstado tono="mal" icono={IconoAlerta}>
                        {marcada}
                      </EtiquetaDeEstado>
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className="ingreso__total-hoja">
            <span>Total del ingreso</span>
            <b>{totalEnSoles(total)}</b>
          </p>
          <p className="texto-ayuda">
            Un ingreso no se edita. Si algo queda mal, un supervisor lo anula y se registra de
            nuevo.
          </p>

          <Boton
            variante="principal"
            bloque
            cargando={guardando}
            textoCargando={pendiente ? 'Pendiente de envío' : 'Registrando…'}
            onClick={() => void registrar()}
            data-foco-inicial
          >
            Registrar ingreso
          </Boton>
          <Boton variante="texto" bloque disabled={guardando} onClick={seguirRevisando}>
            Seguir revisando
          </Boton>
        </div>
      </Hoja>
    </Pagina>
  );
}

/** Lo que falta o lo que va, en una línea, bajo el botón: el botón apagado nunca se queda sin explicación. */
function resumenDeLoQueFalta(
  borrador: BorradorDeIngreso,
  errores: ReturnType<typeof revisarBorrador>['errores'],
  incompletas: number,
  conProblema: number,
  total: string | null,
): string {
  if (!borrador.proveedor) return 'Falta elegir el proveedor.';
  if (errores.numero) return 'Falta el número del documento.';
  if (errores.fecha) return errores.fecha;
  if (borrador.lineas.length === 0) return 'Agrega al menos un producto.';
  if (conProblema > 0) {
    return `Revisa ${conProblema === 1 ? 'el producto marcado' : `los ${conProblema} productos marcados`}.`;
  }
  if (incompletas > 0) {
    return `Falta la cantidad o el costo de ${incompletas === 1 ? '1 producto' : `${incompletas} productos`}.`;
  }
  if (errores.lineas) return errores.lineas;
  if (errores.observacion) return errores.observacion;
  return `${textoDeProductos(borrador.lineas.length)} · Total ${totalEnSoles(total)}`;
}

/** El motivo de una línea que la API rechazó con 422 `REFERENCIA_INVALIDA`, o el suyo si es otro código. */
function textoDeLineaRechazada(error: unknown, mensaje: string): string {
  if (error instanceof ErrorApi && error.codigo === 'REFERENCIA_INVALIDA') {
    return 'Ya no se puede recibir: no es un producto por unidades.';
  }
  return mensaje;
}

/** Lo que falló al registrar, con la salida. */
function falloDeIngreso(error: unknown): string {
  return mensajeDeError(error, {
    REFERENCIA_INVALIDA:
      'Algo del ingreso ya no es válido: el proveedor está inactivo o un producto ya no se controla por unidades. Revisa lo marcado.',
    CANTIDAD_FUERA_DE_RANGO:
      'Con estas cantidades, el saldo de un producto pasaría del máximo que admite el stock. Revisa lo que escribiste.',
    DATOS_INVALIDOS: 'Revisa los datos marcados e inténtalo de nuevo.',
    PROHIBIDO: 'Tu usuario no puede registrar ingresos de mercadería.',
    MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
    SUCURSAL_NO_ELEGIDA: 'Elige primero tu sucursal.',
    CLAVE_IDEMPOTENCIA_REUTILIZADA:
      'Este ingreso ya se había enviado con otros datos. Revisa la lista de ingresos antes de repetirlo.',
  });
}

// --- El documento ya estaba registrado (criterio 91) -------------------------------------------------------------

function DocumentoYaRegistrado({
  repetido,
  documento,
  proveedor,
  rutaDelIngreso,
}: {
  repetido: DocumentoRepetido | null;
  documento: string;
  proveedor: string;
  rutaDelIngreso: (id: string) => string;
}) {
  return (
    <Aviso tipo="alerta" titulo="Este documento ya se registró">
      <span className="ingreso__repetido">
        {documento} de {proveedor} ya tiene un ingreso. No se registró otra vez.
        {repetido?.estado === 'buscando' ? <span> Buscando ese ingreso…</span> : null}
        {repetido?.estado === 'encontrado' ? (
          <>
            <span> {repetido.resumen}</span>
            <Link to={rutaDelIngreso(repetido.id)} className={claseBoton('secundario', true)}>
              Ver ese ingreso
            </Link>
          </>
        ) : null}
        {repetido?.estado === 'no-encontrado' ? (
          <span>
            {' '}
            No lo encontramos en esta sucursal: puede estar en otra. Revisa el número y el
            proveedor.
          </span>
        ) : null}
      </span>
    </Aviso>
  );
}

// --- Proveedor ------------------------------------------------------------------------------------------------

function SelectorDeProveedor({
  elegido,
  onElegir,
  error,
}: {
  elegido: ProveedorRespuesta | null;
  onElegir: (proveedor: ProveedorRespuesta | null) => void;
  error?: string;
}) {
  const [texto, setTexto] = useState('');
  const [creando, setCreando] = useState(false);
  const consulta = useQuery({
    queryKey: CLAVES_COMPRAS.proveedores(false),
    queryFn: ({ signal }) => consultarProveedores({}, signal),
    staleTime: 0,
  });

  if (elegido) {
    return (
      <div className="ingreso__elegido">
        <div className="ingreso__elegido-texto">
          <b>{elegido.nombre}</b>
          <span className="texto-ayuda">{datosDeProveedor(elegido) ?? 'Sin RUC ni teléfono'}</span>
        </div>
        <Boton onClick={() => onElegir(null)} aria-label={`Cambiar el proveedor ${elegido.nombre}`}>
          Cambiar
        </Boton>
      </div>
    );
  }

  const todos = consulta.data ?? [];
  const coincidencias = buscarProveedores(todos, texto).slice(0, OPCIONES_VISIBLES);
  const hayMas = buscarProveedores(todos, texto).length > OPCIONES_VISIBLES;
  const nombreParaCrear = texto.trim();
  return (
    <div className="ingreso__selector">
      {todos.length > 0 || texto !== '' ? (
        <CampoTexto
          etiqueta="Buscar proveedor"
          type="search"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="Nombre o RUC"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          {...(error ? { error } : {})}
        />
      ) : null}
      {consulta.isPending ? (
        <EsqueletoDeLista filas={2} conInicial={false} etiqueta="Cargando proveedores" />
      ) : consulta.isError && consulta.data === undefined ? (
        <ErrorDeCarga
          titulo="No pudimos cargar los proveedores"
          onReintentar={() => void consulta.refetch()}
          reintentando={consulta.isFetching}
        >
          {mensajeDeError(consulta.error, {})}
        </ErrorDeCarga>
      ) : (
        <ul className="ingreso__opciones" aria-label="Proveedores">
          {coincidencias.map((p) => (
            <li key={p.id}>
              <button type="button" className="ingreso__opcion" onClick={() => onElegir(p)}>
                <span className="ingreso__opcion-nombre">{p.nombre}</span>
                <span className="ingreso__opcion-detalle">
                  {datosDeProveedor(p) ?? 'Sin RUC ni teléfono'}
                </span>
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className="ingreso__opcion ingreso__opcion--crear"
              onClick={() => setCreando(true)}
            >
              <Icono icono={IconoMas} tamano={20} />
              <span className="ingreso__opcion-nombre">
                {nombreParaCrear !== ''
                  ? `Crear proveedor «${nombreParaCrear}»`
                  : 'Nuevo proveedor'}
              </span>
            </button>
          </li>
        </ul>
      )}
      {hayMas ? (
        <p className="texto-ayuda">Hay más proveedores: escribe más letras para afinar.</p>
      ) : null}
      {error && todos.length === 0 && texto === '' ? <Aviso tipo="error">{error}</Aviso> : null}
      <ProveedorHoja
        abierta={creando}
        onCerrar={() => setCreando(false)}
        nombreInicial={nombreParaCrear}
        onGuardado={(p) => {
          setTexto('');
          onElegir(p);
        }}
      />
    </div>
  );
}

// --- Productos --------------------------------------------------------------------------------------------------

function BuscadorDeProductos({
  productos,
  cargando,
  error,
  onReintentar,
  reintentando,
  yaAgregados,
  onAgregar,
  sinProductos,
}: {
  productos: readonly ProductoDeIngreso[] | undefined;
  cargando: boolean;
  error: unknown;
  onReintentar: () => void;
  reintentando: boolean;
  yaAgregados: ReadonlySet<string>;
  onAgregar: (producto: ProductoDeIngreso) => void;
  sinProductos: boolean;
}) {
  const [texto, setTexto] = useState('');
  if (cargando)
    return <EsqueletoDeLista filas={2} conInicial={false} etiqueta="Cargando productos" />;
  if (error) {
    return (
      <ErrorDeCarga
        titulo="No pudimos cargar los productos"
        onReintentar={onReintentar}
        reintentando={reintentando}
      >
        {mensajeDeError(error, {
          PROHIBIDO: 'Tu usuario no puede ver los productos.',
          MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
        })}
      </ErrorDeCarga>
    );
  }
  if (sinProductos) {
    return (
      <Aviso tipo="info" titulo="No hay productos por unidades">
        Solo se recibe mercadería de los productos que se controlan «Por unidades». Pide al
        administrador que lo elija en la carta.
      </Aviso>
    );
  }
  const todos = productos ?? [];
  const disponibles = todos.filter((p) => !yaAgregados.has(p.productoId));
  const pocos = todos.length <= OPCIONES_VISIBLES + 2;
  const mostrados =
    texto.trim() === '' && pocos
      ? disponibles
      : texto.trim() === ''
        ? []
        : buscarProductos(todos, texto, yaAgregados, OPCIONES_VISIBLES);
  return (
    <div className="ingreso__selector">
      <CampoTexto
        etiqueta="Agregar producto"
        type="search"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        placeholder="Escribe el nombre"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        {...(texto.trim() === '' && !pocos
          ? { ayuda: `Busca entre ${todos.length} productos por unidades.` }
          : {})}
      />
      {mostrados.length > 0 ? (
        <ul className="ingreso__opciones" aria-label="Productos que se pueden agregar">
          {mostrados.map((p) => (
            <li key={p.productoId}>
              <button
                type="button"
                className="ingreso__opcion"
                onClick={() => {
                  onAgregar(p);
                  setTexto('');
                }}
              >
                <span className="ingreso__opcion-nombre">{p.nombre}</span>
                {p.detalle ? <span className="ingreso__opcion-detalle">{p.detalle}</span> : null}
                <Icono icono={IconoMas} tamano={20} />
              </button>
            </li>
          ))}
        </ul>
      ) : texto.trim() !== '' ? (
        <p className="ingreso__sin-resultados">
          <Icono icono={IconoBuscar} tamano={16} /> Ningún producto por unidades se llama «
          {texto.trim()}».
        </p>
      ) : disponibles.length === 0 && todos.length > 0 ? (
        <p className="texto-ayuda">Ya agregaste todos los productos por unidades.</p>
      ) : null}
    </div>
  );
}

function LineaDeIngresoCampos({
  linea,
  errorDelServidor,
  onCambiar,
  onQuitar,
}: {
  linea: LineaDeBorrador;
  errorDelServidor: string | null;
  onCambiar: (cambios: Partial<LineaDeBorrador>) => void;
  onQuitar: () => void;
}) {
  const c = calcularLinea(linea);
  const problema = c.problema ?? errorDelServidor;
  const esRegalo = c.costoTotal !== null && /^0+(\.0+)?$/.test(c.costoTotal);
  return (
    <div
      className={problema ? 'ingreso__linea ingreso__linea--problema' : 'ingreso__linea'}
      id={`ingreso-linea-${linea.productoId}`}
      role="group"
      aria-label={linea.nombre}
    >
      <div className="ingreso__linea-cabecera">
        <div className="ingreso__linea-nombre">
          <b>{linea.nombre}</b>
          {linea.detalle ? <span className="texto-ayuda">{linea.detalle}</span> : null}
        </div>
        <button
          type="button"
          className="ingreso__quitar"
          onClick={onQuitar}
          aria-label={`Quitar ${linea.nombre}`}
        >
          <Icono icono={IconoBasura} tamano={20} />
        </button>
      </div>
      <div className="ingreso__linea-campos">
        <CampoTexto
          id={`ingreso-cantidad-${linea.productoId}`}
          etiqueta="Cantidad"
          value={linea.cantidad}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          enterKeyHint="next"
          placeholder="0"
          className="ingreso__cantidad"
          onChange={(e) => onCambiar({ cantidad: e.target.value.replace(/\D/g, '').slice(0, 5) })}
        />
        <CampoMonto
          etiqueta="Costo de la línea"
          value={linea.costoTotal}
          onValor={(costoTotal) => onCambiar({ costoTotal })}
          placeholder="0.00"
          enterKeyHint="done"
          className="ingreso__costo"
        />
      </div>
      <p className="ingreso__unitario" aria-live="polite">
        {problema ? (
          <EtiquetaDeEstado tono="mal" icono={IconoAlerta}>
            {problema}
          </EtiquetaDeEstado>
        ) : c.costoUnitario !== null ? (
          <>
            Cada unidad cuesta <b>{costoEnSoles(c.costoUnitario)}</b>
            {esRegalo ? <EtiquetaDeEstado tono="info">Sin costo</EtiquetaDeEstado> : null}
          </>
        ) : (
          <span className="texto-ayuda">
            Escribe la cantidad y lo que pagaste para ver el costo de cada unidad.
          </span>
        )}
      </p>
    </div>
  );
}
