import type { StockProducto } from '@restaurante/contratos';
import { diferenciaDeConteo } from '@restaurante/dominio/inventario';
import {
  Aviso,
  Boton,
  CampoTexto,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  Hoja,
  IconoAlerta,
  IconoBuscar,
  IconoInventario,
  Segmentos,
} from '@restaurante/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { nuevaClaveDeIdempotencia } from '../../lib/api';
import { useEnvioPendiente } from '../../lib/envios';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';
import { useSesionActiva } from '../acceso/sesion';
import { fraseDeFaltantes } from '../salon/stock';
import {
  CLAVES_INVENTARIO,
  LARGO_DEL_MOTIVO,
  MOTIVOS_DE_CONTEO,
  MOTIVOS_DE_MERMA,
  cantidadConSigno,
  consultarStock,
  filtrarPorTexto,
  registrarAjuste,
  registrarMerma,
} from './inventario';
import './inventario.css';

type Modo = 'contar' | 'merma';

/** Los dos textos que cambian entre contar y mermar. */
const TEXTOS = {
  contar: {
    titulo: 'Contar',
    revisar: 'Revisar conteo',
    guardar: 'Guardar conteo',
    guardando: 'Guardando…',
    campo: 'Contado',
    hojaTitulo: 'Confirmar conteo',
    motivos: MOTIVOS_DE_CONTEO,
    motivoPorDefecto: 'Conteo',
    hecho: (n: number) => `Conteo guardado: ${n === 1 ? '1 producto' : `${n} productos`}`,
    vacio: 'Escribe lo que contaste en al menos un producto.',
  },
  merma: {
    titulo: 'Merma',
    revisar: 'Revisar merma',
    guardar: 'Registrar merma',
    guardando: 'Registrando…',
    campo: 'Sale',
    hojaTitulo: 'Confirmar merma',
    motivos: MOTIVOS_DE_MERMA,
    motivoPorDefecto: '',
    hecho: (n: number) => `Merma registrada: ${n === 1 ? '1 producto' : `${n} productos`}`,
    vacio: 'Escribe cuánto sale de al menos un producto.',
  },
} as const;

/** Una línea escrita: el producto, lo que se escribió y lo que eso significa. */
interface LineaEscrita {
  producto: StockProducto;
  /** Lo escrito como número (0 a 9 999 999). */
  valor: number;
  /** El conteo: la diferencia con el saldo del sistema. La merma: la cantidad que sale, con signo menos. */
  cambio: number;
  /** Por qué no se puede guardar, dicho con palabras; `null` si está bien. */
  problema: string | null;
}

function lineaEscrita(modo: Modo, producto: StockProducto, escrito: string): LineaEscrita | null {
  if (escrito === '') return null;
  const valor = Number(escrito);
  if (modo === 'contar') {
    return { producto, valor, cambio: diferenciaDeConteo(producto.saldo, valor), problema: null };
  }
  const problema =
    valor < 1
      ? 'Escribe al menos 1'
      : valor > producto.saldo
        ? `Solo hay ${Math.max(0, producto.saldo)}. Si el sistema está mal, primero cuenta.`
        : null;
  return { producto, valor, cambio: -valor, problema };
}

export const ContarPagina = () => <OperacionDeStockPagina modo="contar" />;
export const MermaPagina = () => <OperacionDeStockPagina modo="merma" />;

/**
 * `/inventario/contar` y `/inventario/merma` (007, criterio 52). En las dos se escribe, producto por producto, una
 * cantidad (lo contado, o lo que sale) y se confirma todo junto en una hoja que muestra la diferencia antes de guardar y
 * pide el motivo, con atajos de un toque. Lo que se escribe se queda en la pantalla aunque falle el envío; una escritura
 * que no llega queda "Pendiente de envío" y se reintenta con la misma clave sin duplicar el ajuste.
 */
function OperacionDeStockPagina({ modo }: { modo: Modo }) {
  const textos = TEXTOS[modo];
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';
  const clientes = useQueryClient();
  const navegar = useNavigate();
  const { enviar, pendiente } = useEnvioPendiente();

  const [escritos, setEscritos] = useState<Readonly<Record<string, string>>>({});
  const [texto, setTexto] = useState('');
  const [abierta, setAbierta] = useState(false);
  const [motivo, setMotivo] = useState<string>(textos.motivoPorDefecto);
  const [guardando, setGuardando] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  // El `id` de la operación se conserva mientras no cambie lo que se manda: repetir el toque no duplica.
  const operacion = useRef<{ firma: string; id: string } | null>(null);

  const consulta = useQuery({
    queryKey: CLAVES_INVENTARIO.stock(sucursalId, 'todos', ''),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => consultarStock({ control: 'todos', buscar: '' }, signal),
    staleTime: 0,
  });
  // La merma saca lo que hay: un producto sin saldo no se ofrece. El conteo sí ofrece todo.
  const todos = useMemo(
    () => (consulta.data?.productos ?? []).filter((p) => modo === 'contar' || p.saldo > 0),
    [consulta.data, modo],
  );
  const visibles = useMemo(() => filtrarPorTexto(todos, texto), [todos, texto]);

  const lineas = useMemo(
    () =>
      todos.flatMap((p) => {
        const linea = lineaEscrita(modo, p, escritos[p.productoId] ?? '');
        return linea ? [linea] : [];
      }),
    [todos, escritos, modo],
  );
  const conProblema = lineas.filter((l) => l.problema !== null);
  const conCambio = lineas.filter((l) => l.cambio !== 0);
  const puedeRevisar = lineas.length > 0 && conProblema.length === 0;
  const motivoLimpio = motivo.trim();

  function escribir(productoId: string, valor: string) {
    // Solo dígitos, hasta siete (el máximo de un saldo): nada de signos ni decimales.
    const limpio = valor
      .replace(/\D/g, '')
      .slice(0, 7)
      .replace(/^0+(?=\d)/, '');
    setEscritos((previos) => ({ ...previos, [productoId]: limpio }));
  }

  async function guardar() {
    if (guardando || motivoLimpio === '' || !puedeRevisar) return;
    setFallo(null);
    const entradaLineas =
      modo === 'contar'
        ? lineas.map((l) => ({ productoId: l.producto.productoId, cantidadContada: l.valor }))
        : lineas.map((l) => ({ productoId: l.producto.productoId, cantidad: l.valor }));
    const firma = JSON.stringify([motivoLimpio, entradaLineas]);
    if (operacion.current?.firma !== firma) {
      operacion.current = { firma, id: nuevaClaveDeIdempotencia() };
    }
    const id = operacion.current.id;
    setGuardando(true);
    try {
      if (modo === 'contar') {
        await enviar((extra) =>
          registrarAjuste(
            {
              id,
              motivo: motivoLimpio,
              lineas: lineas.map((l) => ({
                productoId: l.producto.productoId,
                cantidadContada: l.valor,
              })),
            },
            extra,
          ),
        );
      } else {
        await enviar((extra) =>
          registrarMerma(
            {
              id,
              motivo: motivoLimpio,
              lineas: lineas.map((l) => ({ productoId: l.producto.productoId, cantidad: l.valor })),
            },
            extra,
          ),
        );
      }
    } catch (error) {
      setGuardando(false);
      setFallo(falloDeOperacion(error));
      // Si el saldo cambió mientras tanto (alguien vendió), la lista muestra el de ahora.
      void clientes.invalidateQueries({ queryKey: CLAVES_INVENTARIO.stocks(sucursalId) });
      return;
    }
    void clientes.invalidateQueries({ queryKey: CLAVES_TIEMPO_REAL.inventario });
    navegar('/inventario', { replace: true, state: { hecho: textos.hecho(lineas.length) } });
  }

  let contenido;
  if (sucursalId === '') {
    contenido = (
      <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
        El inventario es de una sucursal.{' '}
        <Link to="/sucursal" className="enlace-texto">
          Elegir sucursal
        </Link>
      </Aviso>
    );
  } else if (consulta.isPending) {
    contenido = <EsqueletoDeLista filas={6} conInicial={false} etiqueta="Cargando el stock" />;
  } else if (!consulta.data) {
    contenido = (
      <ErrorDeCarga
        titulo="No pudimos cargar el stock"
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      >
        {mensajeDeError(consulta.error, {})}
      </ErrorDeCarga>
    );
  } else if (todos.length === 0) {
    contenido = (
      <EstadoVacio
        icono={IconoInventario}
        titulo={modo === 'merma' ? 'No hay nada que mermar' : 'No hay productos con control'}
      >
        {modo === 'merma'
          ? 'Ningún producto tiene stock. Si lo que hay en el local no coincide, primero cuéntalo.'
          : 'Elige cómo se controla el stock de un producto en la carta para poder contarlo.'}
      </EstadoVacio>
    );
  } else {
    contenido = (
      <>
        {modo === 'contar' ? (
          <Aviso tipo="info" titulo="Cuenta con el salón en pausa">
            Si se vende mientras cuentas, tu conteo pisa esas ventas.
          </Aviso>
        ) : (
          <Aviso tipo="info" titulo="La merma saca lo que hay">
            No puede dejar el saldo en negativo. Si lo que ves no coincide con el local, primero
            cuenta.
          </Aviso>
        )}
        {todos.length > 8 || texto !== '' ? (
          <CampoTexto
            className="inventario__busqueda"
            etiqueta="Buscar"
            type="search"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Nombre o familia"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        ) : null}
        {visibles.length === 0 ? (
          <EstadoVacio icono={IconoBuscar} titulo="No encontramos productos">
            Ninguno se llama «{texto.trim()}». Prueba con otra palabra.
          </EstadoVacio>
        ) : (
          <ul
            className="operacion__lista"
            aria-label={`Productos para ${textos.titulo.toLowerCase()}`}
          >
            {visibles.map((p) => (
              <li key={p.productoId}>
                <FilaDeOperacion
                  modo={modo}
                  producto={p}
                  campo={textos.campo}
                  escrito={escritos[p.productoId] ?? ''}
                  linea={lineaEscrita(modo, p, escritos[p.productoId] ?? '')}
                  onEscribir={(v) => escribir(p.productoId, v)}
                />
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  const pie = (
    <div className="operacion__pie">
      <p className="operacion__resumen" role="status">
        {lineas.length === 0
          ? textos.vacio
          : conProblema.length > 0
            ? `Revisa ${conProblema.length === 1 ? 'el producto marcado' : `los ${conProblema.length} productos marcados`}.`
            : modo === 'contar'
              ? `${plural(lineas.length, 'producto contado', 'productos contados')} · ${conCambio.length === 0 ? 'sin diferencias' : `${conCambio.length} con diferencia`}`
              : `${plural(lineas.length, 'producto', 'productos')} con merma`}
      </p>
      <Boton variante="principal" bloque disabled={!puedeRevisar} onClick={() => setAbierta(true)}>
        {textos.revisar}
      </Boton>
    </div>
  );

  return (
    <Pagina
      titulo={textos.titulo}
      atras={{ a: '/inventario', etiqueta: 'Inventario' }}
      ancho="ancho"
      {...(sucursalId !== '' && consulta.data && todos.length > 0 ? { pie } : {})}
    >
      {contenido}

      <Hoja
        abierta={abierta}
        onCerrar={() => {
          if (!guardando) setAbierta(false);
        }}
        titulo={textos.hojaTitulo}
        className="hoja-operacion"
      >
        <div className="operacion__confirmacion">
          {fallo ? (
            <Aviso tipo="error" titulo="No se guardó">
              {fallo}
            </Aviso>
          ) : null}

          <ul className="operacion__resumen-lineas" aria-label="Lo que se va a guardar">
            {lineas.map((l) => (
              <li key={l.producto.productoId}>
                <span className="operacion__resumen-nombre">{l.producto.nombre}</span>
                <span className="operacion__resumen-cifras">
                  {l.producto.saldo} → {l.producto.saldo + l.cambio}
                  <b className={l.cambio < 0 ? 'operacion__menos' : undefined}>
                    {cantidadConSigno(l.cambio)}
                  </b>
                </span>
              </li>
            ))}
          </ul>
          {modo === 'contar' && lineas.length > conCambio.length ? (
            <p className="texto-ayuda">
              {plural(
                lineas.length - conCambio.length,
                'producto coincide con el sistema y no cambia',
                'productos coinciden con el sistema y no cambian',
              )}
              .
            </p>
          ) : null}

          <div className="operacion__motivo">
            <Segmentos<string>
              etiqueta="Motivo, de un toque"
              opciones={textos.motivos.map((m) => ({ valor: m, etiqueta: m }))}
              valor={motivoLimpio}
              onCambio={setMotivo}
            />
            <CampoTexto
              etiqueta="Motivo"
              value={motivo}
              maxLength={LARGO_DEL_MOTIVO}
              autoComplete="off"
              enterKeyHint="done"
              placeholder={modo === 'merma' ? 'Por qué sale' : 'Por qué cambia'}
              ayuda="Queda en el kardex de cada producto."
              onChange={(e) => setMotivo(e.target.value)}
            />
          </div>

          <Boton
            variante="principal"
            bloque
            cargando={guardando}
            textoCargando={pendiente ? 'Pendiente de envío' : textos.guardando}
            disabled={motivoLimpio === ''}
            onClick={() => void guardar()}
            data-foco-inicial
          >
            {textos.guardar}
          </Boton>
          <Boton variante="texto" bloque disabled={guardando} onClick={() => setAbierta(false)}>
            Seguir revisando
          </Boton>
        </div>
      </Hoja>
    </Pagina>
  );
}

const plural = (cantidad: number, uno: string, varios: string) =>
  cantidad === 1 ? `${cantidad} ${uno}` : `${cantidad} ${varios}`;

/** Lo que falló al guardar, con la salida. */
function falloDeOperacion(error: unknown): string {
  if (error instanceof ErrorApi && error.codigo === 'STOCK_INSUFICIENTE' && error.faltantes) {
    return `No alcanza: ${fraseDeFaltantes(error.faltantes)}. Baja la cantidad, o cuenta primero si el sistema está mal.`;
  }
  return mensajeDeError(error, {
    REFERENCIA_INVALIDA:
      'Algún producto ya no tiene control de stock. Vuelve a la lista y revísalo.',
    CANTIDAD_FUERA_DE_RANGO: 'Una cantidad pasa del máximo que admite el stock.',
    PROHIBIDO: 'Tu usuario no puede ajustar el stock.',
    MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
    SUCURSAL_NO_ELEGIDA: 'Elige primero tu sucursal.',
    CLAVE_IDEMPOTENCIA_REUTILIZADA:
      'Esta operación ya se había enviado con otros datos. Revisa el kardex antes de repetirla.',
  });
}

/** Una fila: el producto, lo que dice el sistema, el campo para escribir y lo que significa lo escrito. */
function FilaDeOperacion({
  modo,
  producto,
  campo,
  escrito,
  linea,
  onEscribir,
}: {
  modo: Modo;
  producto: StockProducto;
  campo: string;
  escrito: string;
  linea: LineaEscrita | null;
  onEscribir: (valor: string) => void;
}) {
  const idCampo = `operacion-${producto.productoId}`;
  const idResultado = `${idCampo}-resultado`;
  return (
    <div
      className={linea?.problema ? 'operacion__fila operacion__fila--problema' : 'operacion__fila'}
    >
      <div className="operacion__producto">
        <span className="operacion__nombre">{producto.nombre}</span>
        <span className="operacion__sistema">
          En el sistema: <b>{producto.saldo}</b>
          {!producto.activo ? ' · Dado de baja' : ''}
        </span>
      </div>
      <div className="operacion__escribir">
        <label className="operacion__etiqueta" htmlFor={idCampo}>
          {campo}
        </label>
        <input
          id={idCampo}
          className="operacion__entrada"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          value={escrito}
          placeholder="—"
          aria-label={`${campo}: ${producto.nombre}`}
          aria-describedby={idResultado}
          aria-invalid={linea?.problema ? true : undefined}
          onChange={(e) => onEscribir(e.target.value)}
        />
        <span className="operacion__resultado" id={idResultado} aria-live="polite">
          {linea ? <ResultadoDeLinea modo={modo} linea={linea} /> : null}
        </span>
      </div>
    </div>
  );
}

function ResultadoDeLinea({ modo, linea }: { modo: Modo; linea: LineaEscrita }) {
  if (linea.problema) {
    return (
      <span className="operacion__problema">
        <EtiquetaDeEstado tono="mal" icono={IconoAlerta}>
          {linea.problema}
        </EtiquetaDeEstado>
      </span>
    );
  }
  if (modo === 'merma') {
    return (
      <span className="operacion__diferencia">
        Quedarán <b>{linea.producto.saldo - linea.valor}</b>
      </span>
    );
  }
  if (linea.cambio === 0) return <EtiquetaDeEstado tono="ok">Sin diferencia</EtiquetaDeEstado>;
  return (
    <span className="operacion__diferencia">
      <b>{cantidadConSigno(linea.cambio)}</b>{' '}
      <EtiquetaDeEstado tono={linea.cambio < 0 ? 'alerta' : 'info'}>
        {linea.cambio < 0 ? `Faltan ${-linea.cambio}` : `Sobran ${linea.cambio}`}
      </EtiquetaDeEstado>
    </span>
  );
}
