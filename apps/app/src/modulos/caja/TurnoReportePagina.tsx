import { Aviso, EsqueletoDeLista, ErrorDeCarga } from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { ErrorApi } from '../../lib/errores';
import { ReporteDeCaja } from './ReporteDeCaja';
import { claveReporte, leerReporte, mensajeDeCaja } from './turno';
import './caja.css';

interface EstadoDeLlegada {
  volverA?: string;
}

/** A dónde se vuelve: la dirección de Reportes que mandó aquí (si es una de Reportes), o Reportes › Turnos. */
function destinoDeVuelta(estado: EstadoDeLlegada | null): string {
  const volverA = estado?.volverA;
  return typeof volverA === 'string' && volverA.startsWith('/reportes')
    ? volverA
    : '/reportes?ver=turnos';
}

/**
 * `/caja/turnos/:id` (009, criterio 49): el reporte X de un turno abierto o el Z de uno cerrado, el mismo de
 * `GET /turnos/:id/reporte`. Se llega desde Reportes › Ventas › Turnos; el Supervisor y el Administrador pueden abrir
 * el de cualquier turno de la sucursal activa (el Cajero, solo el suyo: la API lo decide).
 */
export function TurnoReportePagina() {
  const { id = '' } = useParams();
  const ubicacion = useLocation();
  const atras = {
    a: destinoDeVuelta(ubicacion.state as EstadoDeLlegada | null),
    etiqueta: 'Reportes',
  };
  const consulta = useQuery({
    queryKey: claveReporte(id),
    queryFn: ({ signal }) => leerReporte(id, signal),
    enabled: id !== '',
    staleTime: 0,
  });

  if (id === '') return <Navigate to="/reportes?ver=turnos" replace />;
  const reporte = consulta.data;
  const titulo = reporte ? (reporte.cierre ? 'Reporte Z' : 'Reporte X') : 'Reporte del turno';

  return (
    <Pagina titulo={titulo} atras={atras} ancho="ancho">
      {consulta.isPending ? (
        <EsqueletoDeLista filas={4} conInicial={false} etiqueta="Cargando el reporte del turno" />
      ) : !reporte ? (
        <ErrorDeCarga
          titulo={
            consulta.error instanceof ErrorApi && consulta.error.sinConexion
              ? 'Sin conexión'
              : 'No pudimos cargar el reporte'
          }
          onReintentar={() => void consulta.refetch()}
          reintentando={consulta.isFetching}
        >
          {mensajeDeCaja(consulta.error)}
        </ErrorDeCarga>
      ) : (
        <>
          <Aviso
            tipo="info"
            titulo={`${reporte.turno.caja.nombre} · ${reporte.turno.responsable.nombre}`}
          >
            {reporte.cierre
              ? 'Este turno ya está cerrado: es su reporte Z.'
              : 'Este turno sigue abierto: es su reporte X, al momento de abrir esta pantalla.'}
          </Aviso>
          <ReporteDeCaja reporte={reporte} />
        </>
      )}
    </Pagina>
  );
}
