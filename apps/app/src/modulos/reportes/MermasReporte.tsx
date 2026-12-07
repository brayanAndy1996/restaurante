import type { MermaDeReporte, OrigenMerma } from '@restaurante/contratos';
import { ORIGENES_MERMA } from '@restaurante/contratos';
import {
  Boton,
  ContenidoDeFila,
  EsqueletoDeLista,
  EstadoVacio,
  IconoMerma,
  Segmentos,
  TablaResponsiva,
  claseFila,
  type OpcionDeSegmento,
} from '@restaurante/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { fechaHoraDeLima } from '../../lib/formato';
import { soles } from '../caja/turno';
import { textoDeAutor } from '../inventario/inventario';
import { Pendiente } from '../inventario/PiezasDeKardex';
import {
  AvisoDeDatosViejos,
  AvisoDeSucursalesSinModulo,
  BloqueDeReporte,
  ErrorDeReporte,
  FilaDeLibro,
  Libro,
  PieDeDatos,
} from './piezas';
import {
  CLAVES_REPORTES,
  ETIQUETA_DE_ORIGEN_DE_MERMA,
  consultarMermas,
  plural,
  textoDeUnidades,
  totalesDeMermas,
  type FiltrosDeReporte,
} from './reportes';
import { ERRORES_DE_INVENTARIO } from './StockReporte';

const ORIGENES: readonly OpcionDeSegmento<OrigenMerma | 'TODOS'>[] = [
  { valor: 'TODOS', etiqueta: 'Todas' },
  ...ORIGENES_MERMA.map((o) => ({ valor: o, etiqueta: ETIQUETA_DE_ORIGEN_DE_MERMA[o] })),
];

/** "Sin costo" para una porción o un movimiento sin promedio; el costo guardado en el movimiento en los demás. */
const textoDeCosto = (m: Pick<MermaDeReporte, 'costoTotal'>) =>
  m.costoTotal === null ? 'Sin costo' : soles(m.costoTotal);

/** La fecha de una merma: la del movimiento, o el día que se cerrará si el cierre todavía no se registró. */
const textoDeFecha = (m: MermaDeReporte) =>
  m.pendiente ? 'Al empezar el día' : fechaHoraDeLima(m.fecha);

interface Props {
  alcance: string;
  filtros: FiltrosDeReporte;
  origen: OrigenMerma | null;
  onOrigen: (origen: OrigenMerma | null) => void;
  /** A dónde lleva tocar un producto: su kardex en esa sucursal. */
  direccionDeKardex: (productoId: string, sucursalId: string) => string;
}

/**
 * Reportes › Inventario › Mermas (criterio 74): lo que se perdió en el periodo, con los totales por origen (merma
 * manual, ítem anulado y cierre del día) y la lista de cada movimiento, del más nuevo al más antiguo, de a 50. El costo
 * es el que guardó cada movimiento: lo que no tiene costo (las porciones) se dice, no se suma como cero.
 */
export function MermasReporte({ alcance, filtros, origen, onOrigen, direccionDeKardex }: Props) {
  const consulta = useInfiniteQuery({
    queryKey: CLAVES_REPORTES.mermas(alcance, filtros, origen),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => consultarMermas(filtros, origen, pageParam, signal),
    getNextPageParam: (ultima) => ultima.siguiente,
  });
  const paginas = consulta.data?.pages;

  if (consulta.isPending)
    return <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando las mermas" />;
  if (!paginas || !paginas[0])
    return (
      <ErrorDeReporte
        error={consulta.error}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
        porCodigo={ERRORES_DE_INVENTARIO}
      />
    );

  const primera = paginas[0];
  const mermas = paginas.flatMap((p) => p.mermas);
  // Dos mermas idénticas darían la misma clave: el lugar en la lista las distingue.
  const claves = new Map(mermas.map((m, i) => [m, `${claveDeMerma(m)}|${i}`]));
  const conSucursal = primera.sucursales.length > 1;
  const totales = totalesDeMermas(primera.totales, origen);
  const hayCostoPendiente = totales.some((t) => t.sinCosto > 0);
  const sinMermas = mermas.length === 0 && totales.every((t) => t.movimientos === 0);

  return (
    <>
      {consulta.isError && !consulta.isFetchNextPageError ? <AvisoDeDatosViejos /> : null}
      <PieDeDatos
        generadoEn={primera.generadoEn}
        actualizando={consulta.isRefetching}
        onActualizar={() => void consulta.refetch()}
      />
      <AvisoDeSucursalesSinModulo sucursales={primera.sucursalesSinModulo} modulo="Inventario" />

      <Segmentos<OrigenMerma | 'TODOS'>
        etiqueta="Origen de la merma"
        opciones={ORIGENES}
        valor={origen ?? 'TODOS'}
        onCambio={(valor) => onOrigen(valor === 'TODOS' ? null : valor)}
      />

      {sinMermas ? (
        <EstadoVacio icono={IconoMerma} titulo="No hay mermas en este periodo">
          {origen === null
            ? 'Prueba con otro periodo. Lo que se pierde, se anula o se cierra aparece aquí apenas se registra.'
            : 'Prueba con otro periodo o con «Todas» las mermas.'}
        </EstadoVacio>
      ) : (
        <>
          <BloqueDeReporte
            titulo="Por origen"
            {...(hayCostoPendiente
              ? { ayuda: 'El costo no suma lo que no tiene costo, como las porciones.' }
              : {})}
          >
            <Libro etiqueta="Mermas por origen">
              {totales.map((t) => (
                <FilaDeLibro
                  key={t.origen}
                  etiqueta={ETIQUETA_DE_ORIGEN_DE_MERMA[t.origen]}
                  ayuda={[
                    plural(t.movimientos, 'movimiento', 'movimientos'),
                    textoDeUnidades(t.cantidad),
                    t.sinCosto > 0 ? `${t.sinCosto} sin costo` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  valor={soles(t.costo)}
                  apagada={t.movimientos === 0}
                />
              ))}
            </Libro>
          </BloqueDeReporte>

          <TablaResponsiva
            etiqueta="Mermas"
            filas={mermas}
            clave={(m) => claves.get(m) ?? claveDeMerma(m)}
            filaEnLista={(m) => (
              <Link
                to={direccionDeKardex(m.producto.id, m.sucursal.id)}
                className={claseFila()}
                aria-label={`${m.producto.nombre}, ${ETIQUETA_DE_ORIGEN_DE_MERMA[m.origen]}, ${m.cantidad}. Ver movimientos`}
              >
                <ContenidoDeFila
                  titulo={m.producto.nombre}
                  ayuda={[ETIQUETA_DE_ORIGEN_DE_MERMA[m.origen], m.motivo]
                    .filter(Boolean)
                    .join(' · ')}
                  derecha={
                    <span className="reportes__merma-cifras">
                      <b>{m.cantidad}</b>
                      <span className="texto-ayuda">{textoDeCosto(m)}</span>
                    </span>
                  }
                  extra={
                    <span className="reportes__merma-detalle">
                      {m.pendiente ? <Pendiente /> : null}
                      <span className="texto-ayuda">
                        {[
                          textoDeFecha(m),
                          textoDeAutor(m.autor),
                          conSucursal ? m.sucursal.nombre : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  }
                />
              </Link>
            )}
            columnas={[
              {
                id: 'fecha',
                encabezado: 'Fecha',
                sinSaltos: true,
                celda: (m) => (
                  <span className="reportes__celda-doble">
                    <span>{textoDeFecha(m)}</span>
                    {m.pendiente ? <Pendiente /> : null}
                  </span>
                ),
              },
              {
                id: 'producto',
                encabezado: 'Producto',
                celda: (m) => (
                  <span className="reportes__celda-doble">
                    <Link
                      to={direccionDeKardex(m.producto.id, m.sucursal.id)}
                      className="enlace-texto"
                    >
                      <b>{m.producto.nombre}</b>
                    </Link>
                    <span className="texto-ayuda">
                      {[m.producto.familia.nombre, conSucursal ? m.sucursal.nombre : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                ),
              },
              {
                id: 'origen',
                encabezado: 'Origen',
                celda: (m) => (
                  <span className="reportes__celda-doble">
                    <span>{ETIQUETA_DE_ORIGEN_DE_MERMA[m.origen]}</span>
                    {m.motivo ? <span className="texto-ayuda">{m.motivo}</span> : null}
                  </span>
                ),
              },
              {
                id: 'cantidad',
                encabezado: 'Cantidad',
                alinear: 'derecha',
                sinSaltos: true,
                celda: (m) => <b>{m.cantidad}</b>,
              },
              {
                id: 'costo',
                encabezado: 'Costo',
                alinear: 'derecha',
                sinSaltos: true,
                celda: (m) => textoDeCosto(m),
              },
              {
                id: 'autor',
                encabezado: 'Registró',
                celda: (m) => textoDeAutor(m.autor),
              },
            ]}
          />
          {consulta.hasNextPage ? (
            <Boton
              bloque
              onClick={() => void consulta.fetchNextPage()}
              cargando={consulta.isFetchingNextPage}
              textoCargando="Cargando…"
            >
              Cargar más mermas
            </Boton>
          ) : null}
          {consulta.isFetchNextPageError ? (
            <p className="texto-ayuda" role="alert">
              No pudimos cargar más mermas. Toca «Cargar más mermas» para intentarlo de nuevo.
            </p>
          ) : null}
        </>
      )}
    </>
  );
}

/** El cierre pendiente no tiene número ni id: se identifica por su sucursal, producto y día. */
const claveDeMerma = (m: MermaDeReporte): string =>
  `${m.sucursal.id}|${m.producto.id}|${m.origen}|${m.diaOperativo}|${m.fecha}|${m.pendiente ? 'p' : 'r'}|${m.motivo ?? ''}|${m.cantidad}`;
