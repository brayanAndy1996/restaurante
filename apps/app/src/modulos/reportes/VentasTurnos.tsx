import type { TurnoDeReporte } from '@restaurante/contratos';
import {
  Boton,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  IconoOk,
  IconoReportes,
  TablaResponsiva,
} from '@restaurante/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatearFecha } from '../../lib/formato';
import { montoEsCero } from '../../lib/monto';
import { NOMBRE_DE_MEDIO, horaDelTurno, soles, textoDeDiferencia } from '../caja/turno';
import {
  AvisoDeDatosViejos,
  AvisoDeSucursalesSinModulo,
  ErrorDeReporte,
  PieDeDatos,
} from './piezas';
import {
  CLAVES_REPORTES,
  consultarTurnos,
  mediosConPagos,
  plural,
  turnoConDiferencias,
  type FiltrosDeReporte,
} from './reportes';

/** Cuándo se abrió y cerró un turno, en palabras: "Abierto 08:00" o "08:00 a 23:10". */
function textoDeHoras(t: TurnoDeReporte): string {
  const desde = horaDelTurno(t.abiertoEn);
  return t.cerradoEn ? `${desde} a ${horaDelTurno(t.cerradoEn)}` : `Abierto desde las ${desde}`;
}

/** Las diferencias de arqueo de un turno cerrado, dichas con palabras (una etiqueta por medio que no cuadra). */
function Diferencias({ turno }: { turno: TurnoDeReporte }) {
  if (turno.diferencias === null) return <span className="texto-ayuda">Se cuenta al cerrar</span>;
  if (!turnoConDiferencias(turno))
    return (
      <EtiquetaDeEstado tono="ok" icono={IconoOk}>
        Cuadra
      </EtiquetaDeEstado>
    );
  return (
    <span className="reportes__diferencias">
      {turno.diferencias
        .filter((d) => !montoEsCero(d.diferencia))
        .map((d) => (
          <EtiquetaDeEstado key={d.medio} tono="alerta">
            {`${NOMBRE_DE_MEDIO[d.medio]}: ${textoDeDiferencia(d.diferencia)}`}
          </EtiquetaDeEstado>
        ))}
    </span>
  );
}

/**
 * El enlace al reporte X (turno abierto) o Z (cerrado) en Caja. Solo se puede abrir uno de la sucursal activa; los de otra
 * sucursal dicen dónde mirarlos (el Administrador cambia de sucursal arriba, junto a su nombre).
 */
function EnlaceAlReporte({
  turno,
  sucursalActivaId,
  volverA,
}: {
  turno: TurnoDeReporte;
  sucursalActivaId: string;
  volverA: string;
}) {
  const nombre = turno.estado === 'ABIERTO' ? 'reporte X' : 'reporte Z';
  if (turno.sucursal.id !== sucursalActivaId)
    return (
      <span className="texto-ayuda reportes__texto-que-parte">{`Ver el ${nombre} en ${turno.sucursal.nombre}`}</span>
    );
  return (
    <Link
      to={`/caja/turnos/${turno.id}`}
      state={{ volverA }}
      className="enlace-texto reportes__enlace"
      aria-label={`Ver el ${nombre} de ${turno.caja.nombre}, turno de ${turno.responsable.nombre}`}
    >
      {`Ver el ${nombre}`}
    </Link>
  );
}

/**
 * Reportes › Ventas › Turnos (criterio 49): cada turno con sus ventas, su reporte X o Z y las diferencias de arqueo.
 * Las cifras de cada turno son las de `GET /turnos/:id/reporte`; la lista se pide de a 50 con "Cargar más".
 */
export function VentasTurnos({
  alcance,
  filtros,
  sucursalActivaId,
  volverA,
}: {
  alcance: string;
  filtros: FiltrosDeReporte;
  sucursalActivaId: string;
  /** La dirección de este reporte, para volver a él desde el reporte del turno. */
  volverA: string;
}) {
  const consulta = useInfiniteQuery({
    queryKey: CLAVES_REPORTES.turnos(alcance, filtros),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => consultarTurnos(filtros, pageParam, signal),
    getNextPageParam: (ultima) => ultima.siguiente,
  });
  const paginas = consulta.data?.pages;

  if (consulta.isPending)
    return <EsqueletoDeLista filas={4} conInicial={false} etiqueta="Cargando los turnos" />;
  if (!paginas || !paginas[0])
    return (
      <ErrorDeReporte
        error={consulta.error}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      />
    );

  const primera = paginas[0];
  const turnos = paginas.flatMap((p) => p.turnos);
  const conSucursal = primera.sucursales.length > 1;

  return (
    <>
      {consulta.isError && !consulta.isFetchNextPageError ? <AvisoDeDatosViejos /> : null}
      <PieDeDatos
        generadoEn={primera.generadoEn}
        actualizando={consulta.isRefetching}
        onActualizar={() => void consulta.refetch()}
      />
      <AvisoDeSucursalesSinModulo sucursales={primera.sucursalesSinModulo} />

      {turnos.length === 0 ? (
        <EstadoVacio icono={IconoReportes} titulo="No hay turnos en este periodo">
          Los turnos aparecen aquí en el día en que se abren. Prueba con otro periodo.
        </EstadoVacio>
      ) : (
        <>
          <TablaResponsiva
            etiqueta="Turnos de caja"
            filas={turnos}
            clave={(t) => t.id}
            filaEnLista={(t) => (
              <article
                className="reportes__turno"
                aria-label={`${t.caja.nombre}, ${t.responsable.nombre}`}
              >
                <div className="reportes__turno-cabecera">
                  <span className="reportes__turno-titulo">
                    {t.caja.nombre}
                    <span className="texto-ayuda">
                      {[conSucursal ? t.sucursal.nombre : null, t.responsable.nombre]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <EtiquetaDeEstado tono={t.estado === 'ABIERTO' ? 'info' : 'neutro'}>
                    {t.estado === 'ABIERTO' ? 'Abierto' : 'Cerrado'}
                  </EtiquetaDeEstado>
                </div>
                <p className="texto-ayuda">
                  {formatearFecha(t.diaOperativo)} · {textoDeHoras(t)}
                  {t.cerradoPor ? ` · cerró ${t.cerradoPor.nombre}` : ''}
                </p>
                <p className="reportes__turno-total">
                  <b>{soles(t.ventas.total)}</b>
                  <span className="texto-ayuda">
                    {plural(t.ventas.cantidad, 'comprobante', 'comprobantes')}
                  </span>
                </p>
                <p className="texto-ayuda">{detalleDeVentas(t)}</p>
                <div className="reportes__turno-pie">
                  <Diferencias turno={t} />
                  <EnlaceAlReporte
                    turno={t}
                    sucursalActivaId={sucursalActivaId}
                    volverA={volverA}
                  />
                </div>
              </article>
            )}
            columnas={[
              {
                id: 'caja',
                encabezado: 'Caja',
                celda: (t) => (
                  <span className="reportes__celda-doble">
                    <b>{t.caja.nombre}</b>
                    <span className="texto-ayuda">
                      {[conSucursal ? t.sucursal.nombre : null, t.responsable.nombre]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                ),
              },
              {
                id: 'turno',
                encabezado: 'Turno',
                celda: (t) => (
                  <span className="reportes__celda-doble">
                    <span>
                      {formatearFecha(t.diaOperativo)} · {textoDeHoras(t)}
                    </span>
                    <span>
                      <EtiquetaDeEstado tono={t.estado === 'ABIERTO' ? 'info' : 'neutro'}>
                        {t.estado === 'ABIERTO' ? 'Abierto' : 'Cerrado'}
                      </EtiquetaDeEstado>
                    </span>
                  </span>
                ),
              },
              {
                id: 'ventas',
                encabezado: 'Ventas',
                alinear: 'derecha',
                celda: (t) => (
                  <span className="reportes__celda-doble reportes__celda-doble--derecha">
                    <b>{soles(t.ventas.total)}</b>
                    <span className="texto-ayuda">
                      {plural(t.ventas.cantidad, 'comprobante', 'comprobantes')}
                    </span>
                    {t.notasCredito.cantidad > 0 ? (
                      <span className="texto-ayuda">
                        notas de crédito {soles(t.notasCredito.total)}
                      </span>
                    ) : null}
                  </span>
                ),
              },
              {
                id: 'diferencias',
                encabezado: 'Arqueo',
                celda: (t) => <Diferencias turno={t} />,
              },
              {
                id: 'reporte',
                encabezado: 'Reporte',
                encabezadoOculto: true,
                sinSaltos: true,
                celda: (t) => (
                  <EnlaceAlReporte
                    turno={t}
                    sucursalActivaId={sucursalActivaId}
                    volverA={volverA}
                  />
                ),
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
              Cargar más turnos
            </Boton>
          ) : null}
          {consulta.isFetchNextPageError ? (
            <p className="texto-ayuda" role="alert">
              No pudimos cargar más turnos. Toca «Cargar más turnos» para intentarlo de nuevo.
            </p>
          ) : null}
          <p className="texto-ayuda">Cada turno aparece en el día en que se abrió.</p>
        </>
      )}
    </>
  );
}

/** Lo que entró por cada medio en el turno, en una línea ("Efectivo S/ 102.50 · Yape S/ 29.20"). */
function detalleDeVentas(t: TurnoDeReporte): string {
  const medios = mediosConPagos(t.ventas.porMedio).map(
    (m) => `${NOMBRE_DE_MEDIO[m.medio]} ${soles(m.monto)}`,
  );
  const partes = medios.length > 0 ? medios : ['Sin cobros'];
  if (t.notasCredito.cantidad > 0)
    partes.push(
      `notas de crédito ${soles(t.notasCredito.total)} (devuelto ${soles(t.notasCredito.devuelto)})`,
    );
  return partes.join(' · ');
}
