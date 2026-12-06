import type { MovimientoKardex } from '@restaurante/contratos';
import { bajoMinimo } from '@restaurante/dominio/inventario';
import {
  Aviso,
  Boton,
  ContenidoDeFila,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  IconoAlerta,
  IconoHistorial,
  IconoReloj,
  TablaResponsiva,
  claseFila,
  clases,
} from '@restaurante/ui';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { useSesionActiva } from '../acceso/sesion';
import { costoEnSoles, textoDeDocumento, totalEnSoles } from './compras';
import { MinimoHoja } from './MinimoHoja';
import { rutaDeIngresoEnInventario } from './rutas';
import {
  CLAVES_INVENTARIO,
  ETIQUETA_DE_TIPO,
  cantidadConSigno,
  consultarKardex,
  consultarStock,
  detalleDeMovimiento,
  fechaDeMovimiento,
  textoDeAutor,
} from './inventario';
import './inventario.css';

const ETIQUETA_DE_CONTROL = {
  UNIDADES: 'Unidades',
  PORCIONES: 'Porciones del día',
  SIN_CONTROL: 'Sin control',
} as const;

/**
 * `/inventario/:productoId`: el kardex de un producto en la sucursal activa (007, criterio 52): fecha, tipo, cantidad,
 * saldo y autor de cada movimiento, del más nuevo al más viejo. El cierre del día que todavía no se registró aparece
 * arriba, marcado como pendiente: es lo que va a pasar al empezar el día y ya está contado en el saldo.
 */
export function KardexPagina() {
  const { productoId = '' } = useParams();
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';

  const consulta = useInfiniteQuery({
    queryKey: CLAVES_INVENTARIO.kardex(sucursalId, productoId),
    enabled: sucursalId !== '' && productoId !== '',
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) => consultarKardex(productoId, { antesDe: pageParam }, signal),
    getNextPageParam: (ultima) => ultima.siguiente,
    staleTime: 0,
  });

  // El mínimo no viene en el kardex: sale de la lista de stock, que ya está en caché si se llegó desde ella.
  const stock = useQuery({
    queryKey: CLAVES_INVENTARIO.stock(sucursalId, 'todos', ''),
    enabled: sucursalId !== '' && productoId !== '',
    queryFn: ({ signal }) => consultarStock({ control: 'todos', buscar: '' }, signal),
    staleTime: 0,
  });
  const [fijandoMinimo, setFijandoMinimo] = useState(false);

  const paginas = consulta.data?.pages;
  const primera = paginas?.[0];
  const delStock = stock.data?.productos.find((p) => p.productoId === productoId);
  const movimientos = paginas?.flatMap((p) => p.movimientos) ?? [];

  let contenido;
  if (consulta.isPending) {
    contenido = <EsqueletoDeLista filas={6} conInicial={false} etiqueta="Cargando el kardex" />;
  } else if (!primera) {
    const noExiste =
      consulta.error instanceof ErrorApi && consulta.error.codigo === 'NO_ENCONTRADO';
    contenido = (
      <ErrorDeCarga
        titulo={noExiste ? 'No encontramos este producto' : 'No pudimos cargar el kardex'}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      >
        {noExiste
          ? 'Ya no existe o no es de tu empresa. Vuelve a la lista de inventario.'
          : mensajeDeError(consulta.error, {
              MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
              PROHIBIDO: 'Tu usuario no puede ver el kardex.',
            })}
      </ErrorDeCarga>
    );
  } else {
    contenido = (
      <>
        {consulta.isError ? (
          <Aviso tipo="alerta" titulo="No pudimos actualizar el kardex">
            Lo que ves puede estar desactualizado. Seguimos intentando.
          </Aviso>
        ) : null}
        <section className="kardex__cabecera" aria-label="Saldo actual">
          <span className="kardex__saldo-etiqueta">Saldo ahora</span>
          <span
            className={
              primera.saldo < 0
                ? 'kardex__saldo kardex__saldo--debe'
                : primera.saldo === 0
                  ? 'kardex__saldo kardex__saldo--cero'
                  : 'kardex__saldo'
            }
          >
            {primera.saldo < 0 ? `−${Math.abs(primera.saldo)}` : primera.saldo}
          </span>
          <span className="kardex__control">
            {ETIQUETA_DE_CONTROL[primera.producto.tipoControlStock]}
            {primera.saldo < 0 ? ' · Se vendió de más' : primera.saldo === 0 ? ' · Sin stock' : ''}
          </span>
          <dl className="kardex__valores">
            <div>
              <dt>Costo promedio</dt>
              <dd>{costoEnSoles(primera.costoPromedio)}</dd>
            </div>
            <div>
              <dt>Valorizado</dt>
              <dd>{totalEnSoles(primera.valorizado)}</dd>
            </div>
            {delStock ? (
              <div>
                <dt>Mínimo</dt>
                <dd>{delStock.stockMinimo ?? 'Sin mínimo'}</dd>
              </div>
            ) : null}
          </dl>
          {delStock && delStock.tipoControlStock !== 'SIN_CONTROL' ? (
            <div className="kardex__minimo">
              {bajoMinimo(primera.saldo, delStock.stockMinimo) ? (
                <EtiquetaDeEstado tono="alerta" icono={IconoAlerta}>
                  Bajo su mínimo
                </EtiquetaDeEstado>
              ) : null}
              <Boton onClick={() => setFijandoMinimo(true)}>
                {delStock.stockMinimo === null ? 'Fijar mínimo' : 'Cambiar mínimo'}
              </Boton>
            </div>
          ) : null}
        </section>

        {movimientos.length === 0 ? (
          <EstadoVacio icono={IconoHistorial} titulo="Sin movimientos todavía">
            Aquí aparecerán las cargas, ventas, ajustes y mermas de este producto.
          </EstadoVacio>
        ) : (
          <TablaResponsiva
            etiqueta={`Movimientos de ${primera.producto.nombre}`}
            filas={movimientos}
            clave={claveDeMovimiento}
            filaEnLista={(m) => <FilaDeMovimiento movimiento={m} />}
            columnas={[
              {
                id: 'fecha',
                encabezado: 'Fecha',
                sinSaltos: true,
                celda: (m) => (m.pendiente ? '—' : fechaDeMovimiento(m.fecha)),
              },
              {
                id: 'tipo',
                encabezado: 'Tipo',
                celda: (m) => (
                  <span className="kardex__tipo">
                    <b>{ETIQUETA_DE_TIPO[m.tipo]}</b>
                    {m.pendiente ? <Pendiente /> : null}
                    {detalleDeMovimiento(m) ? (
                      <span className="texto-ayuda">{detalleDeMovimiento(m)}</span>
                    ) : null}
                    <span className="texto-ayuda">{textoDeAutor(m.autor)}</span>
                    <EnlaceAlIngreso movimiento={m} />
                  </span>
                ),
              },
              {
                id: 'cantidad',
                encabezado: 'Cantidad',
                alinear: 'derecha',
                sinSaltos: true,
                celda: (m) => <Cantidad cantidad={m.cantidad} />,
              },
              {
                id: 'saldo',
                encabezado: 'Saldo',
                alinear: 'derecha',
                sinSaltos: true,
                celda: (m) => <span className="kardex__cifra">{m.saldo}</span>,
              },
              {
                id: 'costo',
                encabezado: 'Costo unitario',
                alinear: 'derecha',
                sinSaltos: true,
                celda: (m) => (
                  <span className="kardex__costo-celda">
                    {costoEnSoles(m.costoUnitario)}
                    {m.costoTotal !== null ? (
                      <span className="texto-ayuda">total {totalEnSoles(m.costoTotal)}</span>
                    ) : null}
                  </span>
                ),
              },
              {
                id: 'promedio',
                encabezado: 'Promedio después',
                alinear: 'derecha',
                celda: (m) => costoEnSoles(m.costoPromedio),
              },
            ]}
          />
        )}

        {consulta.hasNextPage ? (
          <Boton
            bloque
            onClick={() => void consulta.fetchNextPage()}
            cargando={consulta.isFetchingNextPage}
            textoCargando="Cargando…"
          >
            Ver movimientos anteriores
          </Boton>
        ) : null}
      </>
    );
  }

  return (
    <Pagina
      titulo={primera?.producto.nombre ?? 'Kardex'}
      atras={{ a: '/inventario', etiqueta: 'Inventario' }}
      ancho="ancho"
    >
      {contenido}
      {fijandoMinimo && delStock ? (
        <MinimoHoja abierta onCerrar={() => setFijandoMinimo(false)} producto={delStock} />
      ) : null}
    </Pagina>
  );
}

/**
 * De dónde viene un ingreso y a dónde lleva (007, criterio 84): el proveedor y el documento de un `INGRESO`, y el
 * enlace al ingreso de un `INGRESO` y de su `ANULACION_INGRESO`.
 */
function EnlaceAlIngreso({ movimiento: m }: { movimiento: MovimientoKardex }) {
  if ((m.tipo !== 'INGRESO' && m.tipo !== 'ANULACION_INGRESO') || m.origen.id === null) return null;
  const detalle = m.origen.detalle;
  return (
    <Link to={rutaDeIngresoEnInventario(m.origen.id)} className="enlace-texto kardex__ingreso">
      {detalle
        ? `${detalle.proveedor.nombre} · ${textoDeDocumento(detalle.documento)}`
        : 'Ver el ingreso'}
    </Link>
  );
}

/** El costo de un movimiento en celular: lo que valió cada unidad, el total y cómo quedó el promedio. */
function CostoDeMovimiento({ movimiento: m }: { movimiento: MovimientoKardex }) {
  const conCosto = m.costoUnitario !== null;
  const enlace = m.tipo === 'INGRESO' || m.tipo === 'ANULACION_INGRESO';
  if (!conCosto && !enlace) return null;
  return (
    <span className="kardex__costos">
      {conCosto ? (
        <span>
          Costo {costoEnSoles(m.costoUnitario)} c/u · {totalEnSoles(m.costoTotal)} · Promedio{' '}
          {costoEnSoles(m.costoPromedio)}
        </span>
      ) : null}
      <EnlaceAlIngreso movimiento={m} />
    </span>
  );
}

/** El cierre pendiente no tiene número: se identifica por lo que es. */
const claveDeMovimiento = (m: MovimientoKardex): string =>
  m.numero === null ? `pendiente-${m.origen.tipo}` : `m-${m.numero}`;

/** "Cierre pendiente": lo que va a pasar al empezar el día, dicho con palabras y con reloj. */
function Pendiente() {
  return (
    <EtiquetaDeEstado tono="alerta" icono={IconoReloj}>
      Cierre pendiente
    </EtiquetaDeEstado>
  );
}

/** La cantidad con su signo: el color la refuerza, el signo la dice. */
function Cantidad({ cantidad }: { cantidad: number }) {
  return (
    <span className={cantidad < 0 ? 'kardex__cantidad kardex__cantidad--sale' : 'kardex__cantidad'}>
      {cantidadConSigno(cantidad)}
    </span>
  );
}

/** Un movimiento en celular: tipo y detalle a la izquierda, cantidad con el saldo a la derecha, y debajo fecha y autor. */
function FilaDeMovimiento({ movimiento: m }: { movimiento: MovimientoKardex }) {
  const detalle = detalleDeMovimiento(m);
  return (
    <div className={clases(claseFila(), 'kardex__fila', m.pendiente && 'kardex__fila--pendiente')}>
      <ContenidoDeFila
        titulo={
          <span className="kardex__tipo">
            <b>{ETIQUETA_DE_TIPO[m.tipo]}</b>
            {m.pendiente ? <Pendiente /> : null}
          </span>
        }
        ayuda={[
          detalle,
          m.pendiente
            ? 'Se registra al empezar el día'
            : `${fechaDeMovimiento(m.fecha)} · ${textoDeAutor(m.autor)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        derecha={
          <span className="kardex__derecha">
            <Cantidad cantidad={m.cantidad} />
            <span className="kardex__saldo-chico">Saldo {m.saldo}</span>
          </span>
        }
        extra={<CostoDeMovimiento movimiento={m} />}
      />
    </div>
  );
}
