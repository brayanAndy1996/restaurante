import {
  EsqueletoDeLista,
  EstadoVacio,
  IconoReportes,
  Segmentos,
  TablaResponsiva,
} from '@restaurante/ui';
import type { OpcionDeSegmento } from '@restaurante/ui';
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
import {
  CLAVES_REPORTES,
  consultarProductos,
  plural,
  type AgruparProductos,
  type FiltrosDeReporte,
} from './reportes';

const AGRUPACIONES: readonly OpcionDeSegmento<AgruparProductos>[] = [
  { valor: 'PRODUCTO', etiqueta: 'Producto' },
  { valor: 'FAMILIA', etiqueta: 'Familia' },
];

const textoDeCantidad = (cantidad: number, cortesia: number) =>
  cortesia > 0 ? `${cantidad} · ${plural(cortesia, 'cortesía', 'cortesías')}` : String(cantidad);

/**
 * Reportes › Ventas › Productos (criterio 49): cantidad, cortesías e importe de cada producto o familia, y al final lo que
 * no se puede repartir (las cuentas pagadas en partes iguales) y el ICBPER, para que todo sume el total del resumen.
 */
export function VentasProductos({
  alcance,
  filtros,
  agrupar,
  onAgrupar,
}: {
  alcance: string;
  filtros: FiltrosDeReporte;
  agrupar: AgruparProductos;
  onAgrupar: (agrupar: AgruparProductos) => void;
}) {
  const consulta = useQuery({
    queryKey: CLAVES_REPORTES.productos(alcance, filtros, agrupar),
    queryFn: ({ signal }) => consultarProductos(filtros, agrupar, signal),
  });
  const r = consulta.data;

  const selector = (
    <div className="reportes__agrupar">
      <Segmentos
        etiqueta="Agrupar ventas por"
        opciones={AGRUPACIONES}
        valor={agrupar}
        onCambio={onAgrupar}
      />
    </div>
  );

  if (consulta.isPending)
    return (
      <>
        {selector}
        <EsqueletoDeLista
          filas={6}
          conInicial={false}
          etiqueta="Cargando las ventas por producto"
        />
      </>
    );
  if (!r)
    return (
      <>
        {selector}
        <ErrorDeReporte
          error={consulta.error}
          onReintentar={() => void consulta.refetch()}
          reintentando={consulta.isFetching}
        />
      </>
    );

  const vacio = r.filas.length === 0 && r.sinDesglose.comprobantes === 0;
  const etiquetaDeColumna = r.agrupar === 'FAMILIA' ? 'Familia' : 'Producto';

  return (
    <>
      {selector}
      {consulta.isError ? <AvisoDeDatosViejos /> : null}
      <PieDeDatos
        generadoEn={r.generadoEn}
        actualizando={consulta.isFetching}
        onActualizar={() => void consulta.refetch()}
      />
      <AvisoDeSucursalesSinModulo sucursales={r.sucursalesSinModulo} />

      {vacio ? (
        <EstadoVacio icono={IconoReportes} titulo="No hay ventas en este periodo">
          Prueba con otro periodo. Los productos vendidos aparecen aquí apenas se cobran.
        </EstadoVacio>
      ) : (
        <>
          <TablaResponsiva
            etiqueta={`Ventas por ${r.agrupar === 'FAMILIA' ? 'familia' : 'producto'}`}
            filas={r.filas}
            clave={(f) => f.id}
            filaEnLista={(f) => (
              <div className="reportes__producto">
                <span className="reportes__producto-texto">
                  <b>{f.nombre}</b>
                  <span className="texto-ayuda">
                    {[
                      f.familia?.nombre,
                      `${textoDeCantidad(f.cantidad, f.cantidadCortesia)} vendidos`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <b className="reportes__producto-importe">{soles(f.importe)}</b>
              </div>
            )}
            columnas={[
              {
                id: 'nombre',
                encabezado: etiquetaDeColumna,
                celda: (f) => (
                  <span className="reportes__celda-doble">
                    <b>{f.nombre}</b>
                    {f.familia ? <span className="texto-ayuda">{f.familia.nombre}</span> : null}
                  </span>
                ),
              },
              {
                id: 'cantidad',
                encabezado: 'Cantidad',
                alinear: 'derecha',
                celda: (f) => f.cantidad,
              },
              {
                id: 'cortesias',
                encabezado: 'Cortesías',
                alinear: 'derecha',
                celda: (f) => (f.cantidadCortesia === 0 ? '—' : f.cantidadCortesia),
              },
              {
                id: 'importe',
                encabezado: 'Importe',
                alinear: 'derecha',
                sinSaltos: true,
                celda: (f) => <b>{soles(f.importe)}</b>,
              },
            ]}
          />

          <Libro etiqueta="Lo que no se reparte por producto">
            <FilaDeLibro
              etiqueta="Sin desglose (partes iguales)"
              ayuda={
                r.sinDesglose.comprobantes === 0
                  ? 'Ninguna cuenta'
                  : `${plural(r.sinDesglose.comprobantes, 'comprobante', 'comprobantes')} de cuentas pagadas en partes iguales`
              }
              valor={soles(r.sinDesglose.importe)}
              apagada={r.sinDesglose.comprobantes === 0}
            />
            <FilaDeLibro etiqueta="ICBPER (bolsas)" valor={soles(r.icbper)} />
            <FilaDeLibro etiqueta="Total vendido" valor={soles(r.total)} fuerte />
          </Libro>
        </>
      )}
    </>
  );
}
