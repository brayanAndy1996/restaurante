import type { ProductoDeVenta } from '@restaurante/contratos';
import { CANTIDAD_MAXIMA_LINEA } from '@restaurante/dominio';
import {
  Boton,
  Casilla,
  CampoTexto,
  Hoja,
  Icono,
  IconoAlerta,
  OpcionesConAyuda,
  Segmentos,
  SelectorDeCantidad,
  type OpcionConAyuda,
} from '@restaurante/ui';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { nuevaClaveDeIdempotencia } from '../../lib/api';
import { montoEnSoles } from '../../lib/monto';
import type { LineaBorrador } from './borrador';
import {
  LARGO_OBSERVACION,
  calcularDeProducto,
  elegidosEnOrden,
  erroresPorGrupo,
  fraseDeError,
  incluyeDelProducto,
  recargoDeOpcion,
  reglaDelGrupo,
  type GrupoDeProducto,
  type SeleccionPorGrupo,
} from './comandero';
import {
  bloquea,
  disponibleDeProducto,
  partesQueSePasan,
  quedaDe,
  textoDeQuedan,
  type StockDelComandero,
} from './stock';
import './comandero.css';

const SIN_CONSUMO: ReadonlyMap<string, number> = new Map();

/** Valor de la opción "Ninguna" de un grupo de una sola opción y opcional. */
const NINGUNA = '__ninguna__';

interface Props {
  /** El producto que se está armando; `null` con la hoja cerrada. */
  producto: ProductoDeVenta | null;
  /** La línea del borrador que se edita; `null` si se agrega una nueva. */
  linea: LineaBorrador | null;
  onGuardar: (linea: LineaBorrador) => void;
  onCerrar: () => void;
  /** El stock de la sucursal (007); `null` si no se controla: la hoja se arma como antes. */
  stock?: StockDelComandero | null;
  /** Lo que ya consume el resto del borrador (sin la línea que se edita). */
  consumido?: ReadonlyMap<string, number>;
  /**
   * "Para llevar" marcado por defecto en una línea nueva (008, criterio 90: el comandero en modo pedido).
   * Una línea que se edita conserva su propio valor; esto solo afecta a las que se agregan.
   */
  paraLlevarPorDefecto?: boolean;
}

/**
 * Hoja de un producto (criterio 91 de 004): sus grupos de modificadores con la regla en palabras (mínimo,
 * máximo, obligatorio) y la validación de `validarSeleccion`, la cantidad, la observación (hasta 140), el
 * tiempo de servicio 1 o 2 y "Para llevar". El precio de la línea sale de `calcularLinea` de
 * `packages/dominio`; aquí no se suma ningún monto. Sirve para agregar y para editar una línea del borrador.
 *
 * Con el control de stock activo (007, criterio 50) dice cuánto queda: lo que bloquea (porciones, y unidades si la
 * sucursal lo pide) no deja subir la cantidad más allá de lo que alcanza, y lo que solo avisa dice "Quedan 2. Se
 * enviará igual.". Cada opción ligada a un producto con control dice cuánto queda de él.
 */
export function HojaDeProducto({
  producto,
  linea,
  onGuardar,
  onCerrar,
  stock = null,
  consumido = SIN_CONSUMO,
  paraLlevarPorDefecto = false,
}: Props) {
  return (
    <Hoja
      abierta={producto !== null}
      onCerrar={onCerrar}
      titulo={producto?.nombre ?? 'Producto'}
      className="hoja-producto"
    >
      {producto ? (
        <FormularioDeProducto
          key={linea?.clave ?? producto.id}
          producto={producto}
          linea={linea}
          onGuardar={onGuardar}
          stock={stock}
          consumido={consumido}
          paraLlevarPorDefecto={paraLlevarPorDefecto}
        />
      ) : null}
    </Hoja>
  );
}

/** La selección con que se abre la hoja: la de la línea que se edita, sin las opciones que ya no se pueden elegir. */
function seleccionInicial(
  producto: ProductoDeVenta,
  linea: LineaBorrador | null,
): SeleccionPorGrupo {
  if (!linea) return {};
  const elegidos = new Set(linea.modificadores.map((m) => m.id));
  const seleccion: SeleccionPorGrupo = {};
  for (const grupo of producto.grupos) {
    const ids = grupo.modificadores
      .filter((m) => elegidos.has(m.id) && m.disponible)
      .map((m) => m.id);
    if (ids.length > 0) seleccion[grupo.id] = ids;
  }
  return seleccion;
}

function FormularioDeProducto({
  producto,
  linea,
  onGuardar,
  stock,
  consumido,
  paraLlevarPorDefecto,
}: {
  producto: ProductoDeVenta;
  linea: LineaBorrador | null;
  onGuardar: (linea: LineaBorrador) => void;
  stock: StockDelComandero | null;
  consumido: ReadonlyMap<string, number>;
  paraLlevarPorDefecto: boolean;
}) {
  const idBase = useId();
  const [seleccion, setSeleccion] = useState<SeleccionPorGrupo>(() =>
    seleccionInicial(producto, linea),
  );
  const [cantidad, setCantidad] = useState(linea?.cantidad ?? 1);
  const [observacion, setObservacion] = useState(linea?.observacion ?? '');
  const [tiempo, setTiempo] = useState<1 | 2>(linea?.tiempo ?? 1);
  const [paraLlevar, setParaLlevar] = useState(linea?.paraLlevar ?? paraLlevarPorDefecto);
  const [intentado, setIntentado] = useState(false);
  const formulario = useRef<HTMLFormElement>(null);

  const resultado = useMemo(
    () => calcularDeProducto(producto, seleccion, cantidad),
    [producto, seleccion, cantidad],
  );
  const errores = intentado ? erroresPorGrupo(producto, resultado) : {};
  const hayErrores = Object.keys(errores).length > 0;

  // El stock: cuánto alcanza con lo elegido. Sin tope, la cantidad llega hasta el máximo de una línea.
  const disponible = useMemo(
    () =>
      stock
        ? disponibleDeProducto(producto, elegidosEnOrden(producto, seleccion), stock, consumido)
        : null,
    [stock, producto, seleccion, consumido],
  );
  const tope = disponible?.tope ?? null;
  const sinLugar = tope !== null && tope < 1;
  const maximo =
    tope === null ? CANTIDAD_MAXIMA_LINEA : Math.max(1, Math.min(CANTIDAD_MAXIMA_LINEA, tope));
  // Si al cambiar de opción alcanza menos, la cantidad baja a lo que alcanza (la hoja lo dice debajo).
  useEffect(() => {
    if (cantidad > maximo) setCantidad(maximo);
  }, [cantidad, maximo]);
  const sePasan =
    stock && !sinLugar
      ? partesQueSePasan(producto, elegidosEnOrden(producto, seleccion), cantidad, stock, consumido)
      : [];

  // Al intentar agregar con una regla sin cumplir, la hoja lleva al primer grupo marcado.
  useEffect(() => {
    if (!hayErrores) return;
    formulario.current
      ?.querySelector<HTMLElement>('[data-grupo-error="true"]')
      ?.scrollIntoView?.({ block: 'center' });
  }, [hayErrores, intentado]);

  /** Cuánto queda de un producto ligado a una opción, sin lo que consume esta línea; `null` si no tiene control. */
  const queda = (modificador: GrupoDeProducto['modificadores'][number]): OpcionConStock | null => {
    if (!stock || modificador.productoId === null) return null;
    const ligado = stock.productos.get(modificador.productoId);
    if (!ligado || ligado.tipoControlStock === 'SIN_CONTROL') return null;
    const resto = quedaDe(ligado.id, stock, consumido);
    if (resto === null) return null;
    return {
      quedan: resto,
      agotada: resto <= 0 && bloquea(ligado.tipoControlStock, stock),
    };
  };

  function elegir(grupo: GrupoDeProducto, ids: string[]) {
    setSeleccion((previa) => ({ ...previa, [grupo.id]: ids }));
  }

  function guardar(evento: FormEvent) {
    evento.preventDefault();
    if (!resultado.valido) {
      setIntentado(true);
      return;
    }
    const nombres = new Map(
      producto.grupos.flatMap((g) => g.modificadores.map((m) => [m.id, m.nombre] as const)),
    );
    onGuardar({
      clave: linea?.clave ?? nuevaClaveDeIdempotencia(),
      productoId: producto.id,
      nombre: producto.nombre,
      modificadores: resultado.modificadores.map((m) => ({
        id: m.id,
        nombre: nombres.get(m.id) ?? 'Opción',
        precioExtra: m.precioExtra,
      })),
      cantidad,
      observacion: observacion.trim(),
      tiempo,
      paraLlevar,
      precioUnitario: resultado.precioUnitario,
    });
  }

  const incluye = incluyeDelProducto(producto);
  const sinPrecio =
    !resultado.valido && resultado.errores.some((e) => e.codigo === 'PRODUCTO_SIN_PRECIO');
  const faltas =
    intentado && !resultado.valido
      ? resultado.errores
          .map((e) => fraseDeError(e, producto))
          .filter((f): f is string => f !== null)
      : [];

  return (
    <form className="hoja-producto__formulario" onSubmit={guardar} noValidate ref={formulario}>
      {producto.descripcion || incluye ? (
        <p className="hoja-producto__detalle">
          {producto.descripcion}
          {producto.descripcion && incluye ? ' ' : null}
          {incluye}
        </p>
      ) : null}

      {producto.grupos.map((grupo) =>
        grupo.maximo === 1 ? (
          <GrupoDeUnaOpcion
            key={grupo.id}
            grupo={grupo}
            quedaDe={queda}
            elegido={seleccion[grupo.id]?.[0] ?? null}
            error={errores[grupo.id]}
            onElegir={(id) => elegir(grupo, id === null ? [] : [id])}
          />
        ) : (
          <GrupoDeVariasOpciones
            key={grupo.id}
            grupo={grupo}
            quedaDe={queda}
            elegidos={seleccion[grupo.id] ?? []}
            error={errores[grupo.id]}
            onCambio={(ids) => elegir(grupo, ids)}
          />
        ),
      )}

      <div className="hoja-producto__fila">
        <span className="ui-campo__etiqueta">Cantidad</span>
        <SelectorDeCantidad
          nombre={producto.nombre}
          valor={cantidad}
          maximo={maximo}
          onCambio={setCantidad}
        />
      </div>
      {disponible && disponible.quedan !== null ? (
        <p
          className={
            sinLugar
              ? 'hoja-producto__stock hoja-producto__stock--agotado'
              : sePasan.length > 0
                ? 'hoja-producto__stock hoja-producto__stock--falta'
                : 'hoja-producto__stock'
          }
          role="status"
        >
          <b>{textoDeQuedan(disponible.quedan)}</b>
          {disponible.limitante && disponible.limitante.productoId !== producto.id
            ? ` de ${disponible.limitante.nombre}`
            : ''}
          {sinLugar ? '. No se puede agregar.' : null}
          {!sinLugar && sePasan.length > 0 ? '. Se enviará igual.' : null}
          {!sinLugar && tope !== null && tope === cantidad && sePasan.length === 0
            ? `. No hay más para agregar.`
            : null}
        </p>
      ) : null}

      <section className="hoja-producto__bloque" aria-labelledby={`${idBase}-tiempo`}>
        <h3 className="ui-campo__etiqueta" id={`${idBase}-tiempo`}>
          Tiempo de servicio
        </h3>
        <Segmentos
          etiqueta="Tiempo de servicio"
          opciones={[
            { valor: '1', etiqueta: 'Tiempo 1' },
            { valor: '2', etiqueta: 'Tiempo 2' },
          ]}
          valor={String(tiempo)}
          onCambio={(v) => setTiempo(v === '2' ? 2 : 1)}
        />
        <p className="ui-campo__ayuda">
          {tiempo === 2
            ? 'Cocina lo recibe como «Esperar» hasta que marches.'
            : 'Cocina lo prepara apenas lo recibe.'}
        </p>
      </section>

      <Casilla
        etiqueta="Para llevar"
        ayuda="Sale empacado"
        marcada={paraLlevar}
        onCambio={setParaLlevar}
      />

      <CampoTexto
        etiqueta="Observación"
        opcional
        value={observacion}
        maxLength={LARGO_OBSERVACION}
        autoComplete="off"
        enterKeyHint="done"
        ayuda={`Por ejemplo: sin cebolla. ${observacion.length} de ${LARGO_OBSERVACION}.`}
        onChange={(e) => setObservacion(e.target.value)}
      />

      <div className="hoja-producto__pie">
        {faltas.length > 0 ? (
          <p className="hoja-producto__faltas" role="alert">
            <Icono icono={IconoAlerta} tamano={16} />
            {faltas.join('. ')}
          </p>
        ) : null}
        {sinPrecio ? (
          <p className="hoja-producto__faltas" role="alert">
            <Icono icono={IconoAlerta} tamano={16} />
            Este producto no se vende solo.
          </p>
        ) : null}
        <Boton type="submit" variante="principal" bloque disabled={sinPrecio || sinLugar}>
          {linea ? 'Guardar cambios' : 'Agregar'}
          {resultado.valido ? ` · ${montoEnSoles(resultado.total)}` : ''}
        </Boton>
      </div>
    </form>
  );
}

/** Cuánto queda del producto ligado a una opción, y si ya no se puede elegir (bloquea y no queda nada). */
interface OpcionConStock {
  quedan: number;
  agotada: boolean;
}

type CuantoQueda = (modificador: GrupoDeProducto['modificadores'][number]) => OpcionConStock | null;

/** "Sin recargo · Quedan 8", "Sin stock": la ayuda de una opción, con el stock de su producto ligado si lo tiene. */
function ayudaDeOpcion(
  m: GrupoDeProducto['modificadores'][number],
  stock: OpcionConStock | null,
): string {
  if (!m.disponible) return 'No disponible';
  const recargo = recargoDeOpcion(m.precioExtra);
  return stock ? `${recargo} · ${textoDeQuedan(stock.quedan)}` : recargo;
}

/** Grupo en el que se elige una sola opción (botones de radio con aspecto de baldosa). */
function GrupoDeUnaOpcion({
  grupo,
  elegido,
  error,
  onElegir,
  quedaDe,
}: {
  grupo: GrupoDeProducto;
  elegido: string | null;
  error: string | undefined;
  onElegir: (id: string | null) => void;
  quedaDe: CuantoQueda;
}) {
  const opciones: OpcionConAyuda<string>[] = [
    ...(grupo.minimo === 0
      ? [{ valor: NINGUNA, titulo: 'Ninguna', ayuda: 'No elegir nada de este grupo' }]
      : []),
    ...grupo.modificadores.map((m) => {
      const stock = quedaDe(m);
      return {
        valor: m.id,
        titulo: m.nombre,
        ayuda: ayudaDeOpcion(m, stock),
        deshabilitada: !m.disponible || (stock?.agotada === true && m.id !== elegido),
      };
    }),
  ];
  return (
    <div data-grupo-error={error ? 'true' : undefined}>
      <OpcionesConAyuda
        etiqueta={grupo.nombre}
        ayuda={reglaDelGrupo(grupo)}
        opciones={opciones}
        valor={elegido ?? (grupo.minimo === 0 ? NINGUNA : '')}
        onCambio={(valor) => onElegir(valor === NINGUNA ? null : valor)}
        error={error}
      />
    </div>
  );
}

/** Grupo en el que se pueden elegir varias opciones: casillas, con el tope dicho en palabras. */
function GrupoDeVariasOpciones({
  grupo,
  elegidos,
  error,
  onCambio,
  quedaDe,
}: {
  grupo: GrupoDeProducto;
  elegidos: string[];
  error: string | undefined;
  onCambio: (ids: string[]) => void;
  quedaDe: CuantoQueda;
}) {
  const id = useId();
  const llenoElTope = elegidos.length >= grupo.maximo;
  return (
    <fieldset
      className="hoja-producto__grupo"
      data-grupo-error={error ? 'true' : undefined}
      aria-describedby={`${id}-regla`}
    >
      <legend className="ui-campo__etiqueta">{grupo.nombre}</legend>
      <div className="ui-campo__ayuda" id={`${id}-regla`}>
        {reglaDelGrupo(grupo)}
      </div>
      <div className="hoja-producto__casillas">
        {grupo.modificadores.map((m) => {
          const marcada = elegidos.includes(m.id);
          const sinLugar = llenoElTope && !marcada;
          const stock = quedaDe(m);
          return (
            <Casilla
              key={m.id}
              etiqueta={m.nombre}
              ayuda={sinLugar ? `Ya elegiste ${grupo.maximo}` : ayudaDeOpcion(m, stock)}
              marcada={marcada}
              bloqueada={!m.disponible || sinLugar || (stock?.agotada === true && !marcada)}
              onCambio={(valor) =>
                onCambio(valor ? [...elegidos, m.id] : elegidos.filter((e) => e !== m.id))
              }
            />
          );
        })}
      </div>
      {error ? (
        <div className="ui-campo__mensaje" role="alert">
          <Icono icono={IconoAlerta} tamano={16} />
          <span>{error}</span>
        </div>
      ) : null}
    </fieldset>
  );
}
