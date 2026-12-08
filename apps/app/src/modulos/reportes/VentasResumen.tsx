import { EstadoVacio, IconoReportes, Aviso, EsqueletoDeLista } from '@restaurante/ui';
import { MEDIOS_PAGO } from '@restaurante/dominio';
import { useQuery } from '@tanstack/react-query';
import { NOMBRE_DE_MEDIO, soles } from '../caja/turno';
import { formatearFecha } from '../../lib/formato';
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
  AYUDA_DE_NOTAS_DE_CREDITO,
  CLAVES_REPORTES,
  NOMBRE_DE_CANAL,
  NOMBRE_DE_TIPO_COMPROBANTE,
  NOMBRE_DE_TIPO_ORDEN,
  consultarResumen,
  etiquetaDeDia,
  largosDeBarras,
  plural,
  sumaDeMontos,
  textoDePorcentaje,
  type FiltrosDeReporte,
} from './reportes';
import { montoEsCero } from '../../lib/monto';

/**
 * Reportes › Ventas › Resumen (HU-35, criterio 48). Todas las cifras llegan sumadas por la API y cuadran entre sí
 * (los medios más los redondeos son el total); aquí solo se muestran, con su porcentaje y barras hechas con CSS.
 */
export function VentasResumen({
  alcance,
  filtros,
}: {
  alcance: string;
  filtros: FiltrosDeReporte;
}) {
  const consulta = useQuery({
    queryKey: CLAVES_REPORTES.resumen(alcance, filtros),
    queryFn: ({ signal }) => consultarResumen(filtros, signal),
  });
  const r = consulta.data;

  if (consulta.isPending)
    return (
      <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando el resumen de ventas" />
    );
  if (!r)
    return (
      <ErrorDeReporte
        error={consulta.error}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      />
    );

  const { ventas } = r;
  const vacio = ventas.cantidad === 0 && r.notasCredito.cantidad === 0;
  const sumaDeMedios = sumaDeMontos(ventas.porMedio.map((m) => m.monto));
  const barrasDeDias = largosDeBarras(r.porDia.map((d) => d.total));
  const barrasDeSucursales = largosDeBarras(r.porSucursal.map((s) => s.total));
  const barrasDeTipoOrden = largosDeBarras(r.porTipoOrden.map((t) => t.total));
  const barrasDeCanal = largosDeBarras(r.porCanal.map((c) => c.total));
  const barrasDeMedios = largosDeBarras(ventas.porMedio.map((m) => m.monto));

  return (
    <>
      {consulta.isError ? <AvisoDeDatosViejos /> : null}
      <PieDeDatos
        generadoEn={r.generadoEn}
        actualizando={consulta.isFetching}
        onActualizar={() => void consulta.refetch()}
      />
      <AvisoDeSucursalesSinModulo sucursales={r.sucursalesSinModulo} />

      {vacio ? (
        <EstadoVacio icono={IconoReportes} titulo="No hay ventas en este periodo">
          Prueba con otro periodo
          {r.sucursales.length > 0 ? ' o con otra sucursal' : ''}. Las ventas aparecen aquí apenas
          se cobran.
        </EstadoVacio>
      ) : (
        <>
          <BloqueDeReporte titulo="Ventas del periodo">
            <Libro etiqueta="Ventas del periodo">
              <FilaDeLibro
                etiqueta="Total vendido"
                ayuda={plural(ventas.cantidad, 'comprobante', 'comprobantes')}
                valor={soles(ventas.total)}
                grande
              />
              <FilaDeLibro
                etiqueta="Notas de crédito"
                ayuda={
                  r.notasCredito.cantidad === 0
                    ? 'Ninguna'
                    : `${plural(r.notasCredito.cantidad, 'nota', 'notas')} · devuelto ${soles(r.notasCredito.devuelto)}`
                }
                valor={soles(r.notasCredito.total)}
                apagada={r.notasCredito.cantidad === 0}
              />
              <FilaDeLibro etiqueta="Ventas netas" valor={soles(r.ventasNetas)} fuerte />
            </Libro>
            <p className="texto-ayuda reportes__ayuda">{AYUDA_DE_NOTAS_DE_CREDITO}</p>
          </BloqueDeReporte>

          {r.simulados.cantidad > 0 ? (
            <Aviso
              tipo="info"
              titulo={`Incluye ${plural(r.simulados.cantidad, 'comprobante simulado', 'comprobantes simulados')}`}
            >
              Se emitieron con el envío a SUNAT en modo simulado y ya suman en el total (
              {soles(r.simulados.total)}).
            </Aviso>
          ) : null}

          <div className="reportes__rejilla">
            <BloqueDeReporte titulo="Por medio de pago">
              <Libro etiqueta="Por medio de pago">
                {MEDIOS_PAGO.map((medio) => {
                  const indice = ventas.porMedio.findIndex((m) => m.medio === medio);
                  const fila = ventas.porMedio[indice];
                  const monto = fila?.monto ?? '0.00';
                  return (
                    <FilaDeLibro
                      key={medio}
                      etiqueta={NOMBRE_DE_MEDIO[medio]}
                      ayuda={`${plural(fila?.cantidad ?? 0, 'pago', 'pagos')} · ${textoDePorcentaje(monto, sumaDeMedios)}`}
                      valor={soles(monto)}
                      apagada={montoEsCero(monto)}
                      barra={barrasDeMedios[indice] ?? 0}
                    />
                  );
                })}
                <FilaDeLibro
                  etiqueta="Redondeos"
                  valor={soles(ventas.redondeos)}
                  apagada={montoEsCero(ventas.redondeos)}
                />
                <FilaDeLibro
                  etiqueta="Vueltos"
                  valor={soles(ventas.vueltos)}
                  apagada={montoEsCero(ventas.vueltos)}
                />
              </Libro>
            </BloqueDeReporte>

            <BloqueDeReporte titulo="Detalle de las ventas">
              <Libro etiqueta="Detalle de las ventas">
                {ventas.porTipo.map((t) => (
                  <FilaDeLibro
                    key={t.tipo}
                    etiqueta={NOMBRE_DE_TIPO_COMPROBANTE[t.tipo] ?? t.tipo}
                    ayuda={plural(t.cantidad, 'comprobante', 'comprobantes')}
                    valor={soles(t.total)}
                  />
                ))}
                <FilaDeLibro
                  etiqueta="Descuentos"
                  valor={soles(ventas.descuentos)}
                  apagada={montoEsCero(ventas.descuentos)}
                />
                <FilaDeLibro
                  etiqueta="Cortesías"
                  valor={soles(ventas.cortesias)}
                  apagada={montoEsCero(ventas.cortesias)}
                />
                <FilaDeLibro etiqueta="IGV" valor={soles(ventas.igv)} />
                <FilaDeLibro
                  etiqueta="ICBPER"
                  valor={soles(ventas.icbper)}
                  apagada={montoEsCero(ventas.icbper)}
                />
              </Libro>
            </BloqueDeReporte>

            {r.porSucursal.length > 1 ? (
              <BloqueDeReporte titulo="Por sucursal">
                <Libro etiqueta="Por sucursal">
                  {r.porSucursal.map((s, i) => (
                    <FilaDeLibro
                      key={s.sucursalId}
                      etiqueta={s.nombre}
                      ayuda={`${plural(s.cantidad, 'comprobante', 'comprobantes')}${montoEsCero(s.notasCredito) ? '' : ` · notas de crédito ${soles(s.notasCredito)}`}`}
                      valor={soles(s.total)}
                      apagada={s.cantidad === 0}
                      barra={barrasDeSucursales[i] ?? 0}
                    />
                  ))}
                </Libro>
              </BloqueDeReporte>
            ) : null}

            <BloqueDeReporte titulo="Por tipo de orden">
              <Libro etiqueta="Por tipo de orden">
                {r.porTipoOrden.map((t, i) => (
                  <FilaDeLibro
                    key={t.tipo}
                    etiqueta={NOMBRE_DE_TIPO_ORDEN[t.tipo]}
                    ayuda={plural(t.cantidad, 'comprobante', 'comprobantes')}
                    valor={soles(t.total)}
                    apagada={t.cantidad === 0}
                    barra={barrasDeTipoOrden[i] ?? 0}
                  />
                ))}
              </Libro>
            </BloqueDeReporte>

            <BloqueDeReporte titulo="Por canal">
              <Libro etiqueta="Por canal">
                {r.porCanal.map((c, i) => (
                  <FilaDeLibro
                    key={c.canal}
                    etiqueta={NOMBRE_DE_CANAL[c.canal]}
                    ayuda={plural(c.cantidad, 'comprobante', 'comprobantes')}
                    valor={soles(c.total)}
                    apagada={c.cantidad === 0}
                    barra={barrasDeCanal[i] ?? 0}
                  />
                ))}
              </Libro>
            </BloqueDeReporte>
          </div>

          <BloqueDeReporte
            titulo="Por día"
            ayuda="Cada venta cuenta en el día operativo de su sucursal, no en el día del calendario."
          >
            <Libro etiqueta="Por día">
              {r.porDia.map((d, i) => (
                <FilaDeLibro
                  key={d.dia}
                  etiqueta={etiquetaDeDia(d.dia)}
                  ayuda={
                    d.cantidad === 0
                      ? 'Sin ventas'
                      : plural(d.cantidad, 'comprobante', 'comprobantes')
                  }
                  valor={soles(d.total)}
                  apagada={d.cantidad === 0}
                  barra={barrasDeDias[i] ?? 0}
                />
              ))}
            </Libro>
          </BloqueDeReporte>

          <p className="texto-ayuda">
            Del {formatearFecha(r.desde)} al {formatearFecha(r.hasta)} ·{' '}
            {r.sucursales.map((s) => s.nombre).join(', ')}
          </p>
        </>
      )}
    </>
  );
}
