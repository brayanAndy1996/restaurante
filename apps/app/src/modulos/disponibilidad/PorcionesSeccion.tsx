import type { PorcionProducto } from '@restaurante/contratos';
import {
  Aviso,
  Boton,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  Hoja,
  IconoAlerta,
  IconoCargar,
  IconoInventario,
  IconoMenos,
  TablaResponsiva,
  TecladoNumerico,
  claseBoton,
} from '@restaurante/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { nuevaClaveDeIdempotencia } from '../../lib/api';
import { useEnvioPendiente } from '../../lib/envios';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';
import { useSesionActiva } from '../acceso/sesion';
import {
  MAXIMO_DE_LINEAS,
  erroresPorProducto,
  falloDeDatosDeOperacion,
  textoDeExcesoDeLineas,
} from '../inventario/inventario';
import '../inventario/inventario.css';
import type { SeccionDeDisponibilidad } from './disponibilidad';
import {
  cargarPorciones,
  clavePorciones,
  consultarPorciones,
  conDigito,
  sinUltimoDigito,
  textoDeDestino,
} from './porciones';

interface PropsMarco {
  actual: SeccionDeDisponibilidad;
  pie?: ReactNode;
  children: ReactNode;
}

/**
 * "Porciones del día" de Disponibilidad (007, criterio 52): lo que hay de cada producto por porciones, en grande, con lo
 * cargado y lo vendido hoy y qué pasa con lo que sobra al cierre. "Cargar" abre un teclado numérico por producto; las
 * cargas se juntan y se confirman todas a la vez abajo. Al guardar, la lista muestra el saldo nuevo y quita el
 * "Sin stock". Lo usa Cocina de pie, con las manos ocupadas: cifras grandes y teclas de 52 px.
 */
export function PorcionesSeccion({
  marco: Marco,
  actual,
}: {
  marco: ComponentType<PropsMarco>;
  actual: SeccionDeDisponibilidad;
}) {
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';
  const clientes = useQueryClient();
  const { enviar, pendiente } = useEnvioPendiente();

  const [cargas, setCargas] = useState<Readonly<Record<string, number>>>({});
  const [editando, setEditando] = useState<PorcionProducto | null>(null);
  const [digitos, setDigitos] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  // Lo que la API no aceptó de cada producto (`lineas.<i>.…`): se marca en su fila hasta que se vuelve a tocar.
  const [erroresDelServidor, setErroresDelServidor] = useState<Readonly<Record<string, string>>>(
    {},
  );
  const [hecho, setHecho] = useState<string | null>(null);
  // El `id` de la carga se conserva mientras no cambie lo que se manda: tocar otra vez no carga dos veces.
  const operacion = useRef<{ firma: string; id: string } | null>(null);

  const consulta = useQuery({
    queryKey: clavePorciones(sucursalId),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => consultarPorciones(signal),
    staleTime: 0,
  });
  const lista = consulta.data?.productos;
  const porId = new Map((lista ?? []).map((p) => [p.productoId, p] as const));
  // Una carga pendiente de un producto que ya no está en la lista (se dio de baja) no se manda.
  const lineas = Object.entries(cargas).flatMap(([productoId, cantidad]) =>
    porId.has(productoId) && cantidad > 0 ? [{ productoId, cantidad }] : [],
  );
  const totalPorciones = lineas.reduce((suma, l) => suma + l.cantidad, 0);
  // El mismo máximo que la API (50 por carga): se avisa al llegar y no se deja pasar.
  const maximo = MAXIMO_DE_LINEAS.carga;
  const llena = lineas.length >= maximo;
  const exceso = textoDeExcesoDeLineas(lineas.length, maximo);

  function quitarMarca(productoId: string) {
    setErroresDelServidor((previos) => {
      if (previos[productoId] === undefined) return previos;
      const { [productoId]: _quitado, ...resto } = previos;
      return resto;
    });
  }

  function abrirTeclado(producto: PorcionProducto) {
    setHecho(null);
    setFallo(null);
    quitarMarca(producto.productoId);
    setDigitos(cargas[producto.productoId] ? String(cargas[producto.productoId]) : '');
    setEditando(producto);
  }

  function aceptarCantidad() {
    if (!editando) return;
    const cantidad = Number(digitos);
    quitarMarca(editando.productoId);
    setCargas((previas) => {
      const { [editando.productoId]: _antes, ...resto } = previas;
      return cantidad > 0 ? { ...resto, [editando.productoId]: cantidad } : resto;
    });
    setEditando(null);
  }

  function quitarCarga(productoId: string) {
    quitarMarca(productoId);
    setCargas((previas) => {
      const { [productoId]: _quitada, ...resto } = previas;
      return resto;
    });
  }

  async function confirmar() {
    if (guardando || lineas.length === 0 || exceso !== null) return;
    setFallo(null);
    setHecho(null);
    setErroresDelServidor({});
    const firma = JSON.stringify(lineas);
    if (operacion.current?.firma !== firma) {
      operacion.current = { firma, id: nuevaClaveDeIdempotencia() };
    }
    const id = operacion.current.id;
    setGuardando(true);
    try {
      const respuesta = await enviar((extra) => cargarPorciones({ id, lineas }, extra));
      // Lo confirmado se ve al instante: el saldo nuevo y el producto ya no queda "sin stock".
      clientes.setQueryData(clavePorciones(sucursalId), (previa: typeof consulta.data) =>
        previa
          ? {
              ...previa,
              productos: previa.productos.map((p) => {
                const linea = respuesta.lineas.find((l) => l.productoId === p.productoId);
                return linea
                  ? {
                      ...p,
                      disponible: linea.saldoDespues,
                      cargadasHoy: p.cargadasHoy + linea.cantidad,
                    }
                  : p;
              }),
            }
          : previa,
      );
      void clientes.invalidateQueries({ queryKey: CLAVES_TIEMPO_REAL.inventario });
      // Un producto agotado por falta de stock vuelve a la carta con la carga: la vista de la carta lo vuelve a pedir.
      void clientes.invalidateQueries({ queryKey: CLAVES_TIEMPO_REAL.disponibilidad });
      const nombres = respuesta.lineas.map((l) => `${l.nombre} +${l.cantidad}`).join(', ');
      setHecho(
        `${plural(respuesta.lineas.length, 'producto cargado', 'productos cargados')}: ${nombres}.`,
      );
      setCargas({});
      operacion.current = null;
    } catch (error) {
      setErroresDelServidor(erroresPorProducto(error, lineas));
      setFallo(falloDeCarga(error));
      void clientes.invalidateQueries({ queryKey: clavePorciones(sucursalId) });
    } finally {
      setGuardando(false);
    }
  }

  const pie =
    lineas.length > 0 ? (
      <div className="operacion__pie">
        <p
          className={
            exceso !== null || llena
              ? 'operacion__resumen operacion__resumen--alerta'
              : 'operacion__resumen'
          }
          role="status"
        >
          {exceso ??
            (llena
              ? `${lineas.length} de ${maximo} productos: es el máximo por carga. Confirma estos y carga el resto después.`
              : `${plural(lineas.length, 'producto', 'productos')} · ${totalPorciones} ${totalPorciones === 1 ? 'porción' : 'porciones'} por cargar`)}
        </p>
        <Boton
          variante="principal"
          bloque
          disabled={exceso !== null}
          cargando={guardando}
          textoCargando={pendiente ? 'Pendiente de envío' : 'Cargando…'}
          onClick={() => void confirmar()}
        >
          Confirmar carga
        </Boton>
      </div>
    ) : undefined;

  let contenido: ReactNode;
  if (sucursalId === '') {
    contenido = (
      <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
        Las porciones son de una sucursal.{' '}
        <Link to="/sucursal" className="enlace-texto">
          Elegir sucursal
        </Link>
      </Aviso>
    );
  } else if (consulta.isPending) {
    contenido = <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando las porciones" />;
  } else if (!lista) {
    contenido = (
      <ErrorDeCarga
        titulo={
          consulta.error instanceof ErrorApi && consulta.error.sinConexion
            ? 'Sin conexión'
            : 'No pudimos cargar las porciones'
        }
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      >
        {mensajeDeError(consulta.error, {
          SUCURSAL_NO_ELEGIDA: 'Elige primero tu sucursal.',
          MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
        })}
      </ErrorDeCarga>
    );
  } else if (lista.length === 0) {
    contenido = (
      <EstadoVacio
        icono={IconoInventario}
        titulo="No hay productos por porciones"
        accion={
          sesion.permisos?.EDITAR_CARTA === 'permitido' ? (
            <Link to="/carta" className={claseBoton('secundario')}>
              Ir a la carta
            </Link>
          ) : undefined
        }
      >
        Los platos que se preparan en tandas (el menú del día, la sopa) se controlan «por porciones
        del día» en la carta. Pide al Administrador que los configure.
      </EstadoVacio>
    );
  } else {
    const sinStock = lista.filter((p) => p.disponible <= 0).length;
    contenido = (
      <>
        {consulta.isError ? (
          <Aviso tipo="alerta" titulo="No pudimos actualizar la lista" icono={IconoAlerta}>
            Lo que ves puede estar desactualizado. Seguimos intentando.
          </Aviso>
        ) : null}
        {hecho ? (
          <Aviso tipo="ok" titulo="Carga guardada">
            {hecho}
          </Aviso>
        ) : null}
        {fallo ? (
          <Aviso tipo="error" titulo="No se cargó nada">
            {fallo} Lo que escribiste sigue aquí.
          </Aviso>
        ) : null}
        {llena && !fallo ? (
          <Aviso tipo="info" titulo={`Esta carga ya lleva ${maximo} productos`}>
            Es el máximo por carga. Confirma estos y, después, carga el resto.
          </Aviso>
        ) : null}

        <div className="porciones__resumen">
          <p className="texto-ayuda" role="status">
            {plural(lista.length, 'producto', 'productos')} ·{' '}
            {sinStock === 0 ? 'ninguno sin stock' : `${sinStock} sin stock`}
          </p>
          <p className="texto-ayuda">Día operativo: {consulta.data?.diaOperativo}</p>
        </div>

        <div className="porciones__tabla">
          <TablaResponsiva
            etiqueta="Porciones del día"
            filas={lista}
            clave={(p) => p.productoId}
            filaEnLista={(p) => (
              <FilaDePorcion
                producto={p}
                carga={cargas[p.productoId]}
                problema={erroresDelServidor[p.productoId]}
                sinLugar={llena && cargas[p.productoId] === undefined}
                onCargar={() => abrirTeclado(p)}
                onQuitar={() => quitarCarga(p.productoId)}
              />
            )}
            columnas={[
              {
                id: 'nombre',
                encabezado: 'Producto',
                celda: (p) => (
                  <span className="porciones__texto">
                    <span className="porciones__nombre">{p.nombre}</span>
                    <span className="porciones__ayuda">{p.familia.nombre}</span>
                  </span>
                ),
              },
              {
                id: 'disponible',
                encabezado: 'Disponible',
                alinear: 'derecha',
                sinSaltos: true,
                celda: (p) => <Disponible porcion={p} />,
              },
              {
                id: 'hoy',
                encabezado: 'Hoy',
                sinSaltos: true,
                celda: (p) => `Cargadas ${p.cargadasHoy} · vendidas ${p.vendidasHoy}`,
              },
              {
                id: 'cierre',
                encabezado: 'Al cierre',
                celda: (p) => textoDeDestino(p.destinoSobrantes),
              },
              {
                id: 'cargar',
                encabezado: 'Cargar',
                alinear: 'derecha',
                sinSaltos: true,
                celda: (p) => (
                  <AccionDeCarga
                    producto={p}
                    carga={cargas[p.productoId]}
                    problema={erroresDelServidor[p.productoId]}
                    sinLugar={llena && cargas[p.productoId] === undefined}
                    onCargar={() => abrirTeclado(p)}
                    onQuitar={() => quitarCarga(p.productoId)}
                  />
                ),
              },
            ]}
          />
        </div>

        <HojaDeCarga
          producto={editando}
          digitos={digitos}
          onDigito={(d) => setDigitos((actualDigitos) => conDigito(actualDigitos, d))}
          onBorrar={() => setDigitos(sinUltimoDigito)}
          onAceptar={aceptarCantidad}
          onCerrar={() => setEditando(null)}
        />
      </>
    );
  }

  return (
    <Marco actual={actual} {...(pie ? { pie } : {})}>
      {contenido}
    </Marco>
  );
}

const plural = (cantidad: number, uno: string, varios: string) =>
  cantidad === 1 ? `${cantidad} ${uno}` : `${cantidad} ${varios}`;

/** Lo que falló al cargar, con la salida. */
function falloDeCarga(error: unknown): string {
  const deDatos = falloDeDatosDeOperacion(error);
  if (deDatos) return deDatos;
  return mensajeDeError(error, {
    REFERENCIA_INVALIDA: 'Algún producto ya no se controla por porciones. Revisa la lista.',
    CANTIDAD_FUERA_DE_RANGO: 'La cantidad pasa del máximo que admite el stock.',
    PROHIBIDO: 'No tienes permiso para cargar porciones en esta sucursal.',
    SUCURSAL_NO_ELEGIDA: 'Elige primero tu sucursal.',
    MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
    CLAVE_IDEMPOTENCIA_REUTILIZADA:
      'Esta carga ya se había enviado con otros datos. Revisa la lista antes de repetirla.',
  });
}

/** El disponible en grande y, si no hay, dicho con palabras. */
function Disponible({ porcion }: { porcion: PorcionProducto }) {
  const { disponible } = porcion;
  return (
    <span className="porciones__disponible">
      <span
        className={disponible <= 0 ? 'porciones__cifra porciones__cifra--cero' : 'porciones__cifra'}
      >
        {disponible}
      </span>
      <span className="porciones__unidad">{disponible === 1 ? 'porción' : 'porciones'}</span>
    </span>
  );
}

/** El botón "Cargar" de un producto; con una carga lista, dice cuánto y deja cambiarla o quitarla. */
function AccionDeCarga({
  producto,
  carga,
  problema,
  sinLugar,
  onCargar,
  onQuitar,
}: {
  producto: PorcionProducto;
  carga: number | undefined;
  /** Lo que la API no aceptó de esta carga; `undefined` si nada. */
  problema: string | undefined;
  /** La carga ya está llena (50 productos) y este producto no está en ella: no se puede sumar. */
  sinLugar: boolean;
  onCargar: () => void;
  onQuitar: () => void;
}) {
  return (
    <span className="porciones__accion">
      {carga ? (
        <>
          <Boton onClick={onCargar} aria-label={`Cambiar la carga de ${producto.nombre}: ${carga}`}>
            <span className="porciones__carga">+{carga}</span> Cambiar
          </Boton>
          <Boton
            variante="texto"
            icono={IconoMenos}
            onClick={onQuitar}
            aria-label={`Quitar la carga de ${producto.nombre}`}
          >
            Quitar
          </Boton>
        </>
      ) : (
        <Boton
          icono={IconoCargar}
          disabled={sinLugar}
          onClick={onCargar}
          aria-label={`Cargar ${producto.nombre}`}
        >
          Cargar
        </Boton>
      )}
      {problema ? (
        <span className="porciones__problema">
          <EtiquetaDeEstado tono="mal" icono={IconoAlerta}>
            {problema}
          </EtiquetaDeEstado>
        </span>
      ) : null}
    </span>
  );
}

/** Un producto en celular: nombre, qué se cargó y vendió hoy, el disponible en grande y la acción de cargar. */
function FilaDePorcion({
  producto: p,
  carga,
  problema,
  sinLugar,
  onCargar,
  onQuitar,
}: {
  producto: PorcionProducto;
  carga: number | undefined;
  problema: string | undefined;
  sinLugar: boolean;
  onCargar: () => void;
  onQuitar: () => void;
}) {
  return (
    <div
      className={
        p.disponible <= 0 || problema
          ? 'porciones__fila porciones__fila--sin-stock'
          : 'porciones__fila'
      }
    >
      <span className="porciones__texto">
        <span className="porciones__nombre">{p.nombre}</span>
        <span className="porciones__ayuda">
          Cargadas hoy {p.cargadasHoy} · vendidas hoy {p.vendidasHoy}
        </span>
        <span className="porciones__etiquetas">
          {p.disponible <= 0 ? (
            <EtiquetaDeEstado tono="mal" icono={IconoAlerta}>
              Sin stock
            </EtiquetaDeEstado>
          ) : p.agotado ? (
            <EtiquetaDeEstado tono="alerta">Agotado</EtiquetaDeEstado>
          ) : null}
          <EtiquetaDeEstado tono={p.destinoSobrantes === 'MERMA' ? 'neutro' : 'info'}>
            {textoDeDestino(p.destinoSobrantes)}
          </EtiquetaDeEstado>
          {carga ? <EtiquetaPendienteDeCarga cantidad={carga} /> : null}
        </span>
      </span>
      <Disponible porcion={p} />
      <AccionDeCarga
        producto={p}
        carga={carga}
        problema={problema}
        sinLugar={sinLugar}
        onCargar={onCargar}
        onQuitar={onQuitar}
      />
    </div>
  );
}

function EtiquetaPendienteDeCarga({ cantidad }: { cantidad: number }) {
  return <EtiquetaDeEstado tono="ok">+{cantidad} por confirmar</EtiquetaDeEstado>;
}

/** La hoja del teclado numérico: la cantidad en grande, lo que quedaría y las teclas de 52 px. */
function HojaDeCarga({
  producto,
  digitos,
  onDigito,
  onBorrar,
  onAceptar,
  onCerrar,
}: {
  producto: PorcionProducto | null;
  digitos: string;
  onDigito: (digito: string) => void;
  onBorrar: () => void;
  onAceptar: () => void;
  onCerrar: () => void;
}) {
  const cantidad = Number(digitos);
  return (
    <Hoja
      abierta={producto !== null}
      onCerrar={onCerrar}
      titulo={`Cargar «${producto?.nombre ?? ''}»`}
    >
      {producto ? (
        <div className="operacion__confirmacion">
          <div className="carga__cifras">
            <span
              className={
                digitos === '' ? 'carga__cantidad carga__cantidad--vacia' : 'carga__cantidad'
              }
              role="status"
              aria-label={digitos === '' ? 'Sin cantidad' : `${cantidad} porciones`}
            >
              {digitos === '' ? '0' : cantidad}
            </span>
            <span className="carga__quedaran">
              Hay ahora {producto.disponible}
              <b>Quedarán {producto.disponible + cantidad}</b>
            </span>
          </div>
          <TecladoNumerico compacto onDigito={onDigito} onBorrar={onBorrar} />
          <Boton variante="principal" bloque disabled={cantidad < 1} onClick={onAceptar}>
            Agregar a la carga
          </Boton>
          <Boton variante="texto" bloque onClick={onCerrar}>
            Cancelar
          </Boton>
        </div>
      ) : null}
    </Hoja>
  );
}
