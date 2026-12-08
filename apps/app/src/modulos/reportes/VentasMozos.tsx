import { EsqueletoDeLista, EstadoVacio, IconoReportes, TablaResponsiva } from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { soles } from '../caja/turno';
import {
  AvisoDeDatosViejos,
  AvisoDeSucursalesSinModulo,
  ErrorDeReporte,
  FilaDeLibro,
  Libro,
  PieDeDatos,
} from './piezas';
import { CLAVES_REPORTES, consultarMozos, plural, type FiltrosDeReporte } from './reportes';

/**
 * Reportes › Ventas › Mozos (criterio 49): lo vendido por cada mozo, con "Sin mozo" al final para el mostrador, el pedido
 * para llevar y el delivery, que no tienen mozo. Suma el mismo total que el resumen.
 */
export function VentasMozos({ alcance, filtros }: { alcance: string; filtros: FiltrosDeReporte }) {
  const consulta = useQuery({
    queryKey: CLAVES_REPORTES.mozos(alcance, filtros),
    queryFn: ({ signal }) => consultarMozos(filtros, signal),
  });
  const r = consulta.data;

  if (consulta.isPending)
    return (
      <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando las ventas por mozo" />
    );
  if (!r)
    return (
      <ErrorDeReporte
        error={consulta.error}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      />
    );

  return (
    <>
      {consulta.isError ? <AvisoDeDatosViejos /> : null}
      <PieDeDatos
        generadoEn={r.generadoEn}
        actualizando={consulta.isFetching}
        onActualizar={() => void consulta.refetch()}
      />
      <AvisoDeSucursalesSinModulo sucursales={r.sucursalesSinModulo} />

      {r.filas.length === 0 ? (
        <EstadoVacio icono={IconoReportes} titulo="No hay ventas en este periodo">
          Prueba con otro periodo. Las ventas de cada mozo aparecen aquí apenas se cobran.
        </EstadoVacio>
      ) : (
        <>
          <TablaResponsiva
            etiqueta="Ventas por mozo"
            filas={r.filas}
            clave={(f) => f.mozo?.id ?? 'sin-mozo'}
            filaEnLista={(f) => (
              <div className="reportes__producto">
                <span className="reportes__producto-texto">
                  <b>{f.mozo?.nombre ?? 'Sin mozo'}</b>
                  <span className="texto-ayuda">
                    {f.mozo
                      ? `${plural(f.ordenes, 'orden', 'órdenes')} · ${plural(f.comprobantes, 'comprobante', 'comprobantes')}`
                      : `Mostrador, para llevar y delivery · ${plural(f.comprobantes, 'comprobante', 'comprobantes')}`}
                  </span>
                </span>
                <b className="reportes__producto-importe">{soles(f.total)}</b>
              </div>
            )}
            columnas={[
              {
                id: 'mozo',
                encabezado: 'Mozo',
                celda: (f) =>
                  f.mozo ? (
                    <b>{f.mozo.nombre}</b>
                  ) : (
                    <span className="reportes__celda-doble">
                      <b>Sin mozo</b>
                      <span className="texto-ayuda">Mostrador, para llevar y delivery</span>
                    </span>
                  ),
              },
              { id: 'ordenes', encabezado: 'Órdenes', alinear: 'derecha', celda: (f) => f.ordenes },
              {
                id: 'comprobantes',
                encabezado: 'Comprobantes',
                alinear: 'derecha',
                celda: (f) => f.comprobantes,
              },
              {
                id: 'total',
                encabezado: 'Total',
                alinear: 'derecha',
                sinSaltos: true,
                celda: (f) => <b>{soles(f.total)}</b>,
              },
            ]}
          />
          <Libro etiqueta="Total de las ventas">
            <FilaDeLibro etiqueta="Total vendido" valor={soles(r.total)} fuerte />
          </Libro>
        </>
      )}
    </>
  );
}
