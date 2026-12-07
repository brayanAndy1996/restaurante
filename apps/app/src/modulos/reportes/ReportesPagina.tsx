import { diaOperativo } from '@restaurante/dominio';
import { TIPOS_EVENTO_CONTROL, type TipoEventoControl } from '@restaurante/dominio/reportes';
import { Aviso, EsqueletoDeLista, Segmentos, type OpcionDeSegmento } from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { ahoraDelServidor } from '../../lib/api';
import { diaDeLima } from '../../lib/formato';
import { useSesionActiva } from '../acceso/sesion';
import { CLAVES_DISPONIBILIDAD } from '../disponibilidad/disponibilidad';
import { ControlReporte } from './ControlReporte';
import { FiltrosDeReporte as FiltrosDeReporteVista } from './FiltrosDeReporte';
import { VentasMozos } from './VentasMozos';
import { VentasProductos } from './VentasProductos';
import { VentasResumen } from './VentasResumen';
import { VentasTurnos } from './VentasTurnos';
import {
  conCambios,
  consultarCorteDeSucursal,
  erroresDeRango,
  esSeccionDeVentas,
  filtrosDeLaDireccion,
  seccionPedida,
  type AgruparProductos,
  type FiltrosDeControl,
  type SeccionDeReporte,
  type SeccionDeVentas,
} from './reportes';
import './reportes.css';

type Grupo = 'ventas' | 'control';

const GRUPOS: readonly OpcionDeSegmento<Grupo>[] = [
  { valor: 'ventas', etiqueta: 'Ventas' },
  { valor: 'control', etiqueta: 'Control' },
];

const VISTAS_DE_VENTAS: readonly OpcionDeSegmento<SeccionDeVentas>[] = [
  { valor: 'resumen', etiqueta: 'Resumen' },
  { valor: 'turnos', etiqueta: 'Turnos' },
  { valor: 'productos', etiqueta: 'Productos' },
  { valor: 'mozos', etiqueta: 'Mozos' },
];

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Los filtros de Control que trae la dirección: `?usuario=` y `?tipo=` (uno por cada tipo elegido). */
function controlDeLaDireccion(parametros: URLSearchParams): FiltrosDeControl {
  const usuario = parametros.get('usuario');
  const tipos = parametros
    .getAll('tipo')
    .filter((t): t is TipoEventoControl => (TIPOS_EVENTO_CONTROL as readonly string[]).includes(t));
  return {
    usuarioId: usuario !== null && ES_UUID.test(usuario) ? usuario : null,
    tipos: [...new Set(tipos)],
  };
}

/**
 * `/reportes` (HU-35 y HU-36, criterios 46 a 51): Ventas (Resumen, Turnos, Productos y Mozos) y Control, con el periodo
 * y, para el Administrador, la sucursal. Todo el módulo se baja al abrir la pantalla y nada se guarda en el equipo: los
 * reportes necesitan conexión. La dirección guarda la sección y los filtros (`?ver&desde&hasta&sucursal…`).
 */
export function ReportesPagina() {
  const sesion = useSesionActiva();
  const ubicacion = useLocation();
  const [parametros, setParametros] = useSearchParams();
  const sucursalActivaId = sesion.sucursal?.id ?? '';

  // El día operativo de hoy depende de la hora de corte de la sucursal: el reporte espera a que llegue (una sola vez cada
  // 10 minutos) para no pedir un día y después otro. Es un dato de apoyo: si no llega, "hoy" es el día de Lima.
  const corte = useQuery({
    queryKey: CLAVES_DISPONIBILIDAD.corte(sucursalActivaId),
    queryFn: ({ signal }) => consultarCorteDeSucursal(sucursalActivaId, signal),
    enabled: sucursalActivaId !== '',
    staleTime: 10 * 60_000,
    select: (sucursal) => sucursal.horaCorte,
  });
  const horaDeCorte = corte.data ?? null;
  const hoy = useMemo(() => {
    const ahora = new Date(ahoraDelServidor());
    return horaDeCorte ? diaOperativo(ahora, horaDeCorte) : diaDeLima(ahora);
  }, [horaDeCorte]);

  // Solo el Administrador elige sucursal (el Supervisor mandaría un 400): las suyas son aquellas donde es Administrador.
  const elegibles = useMemo(
    () =>
      sesion.esAdministrador
        ? sesion.sucursales
            .filter((s) => s.rol === 'ADMINISTRADOR')
            .map((s) => ({ id: s.id, nombre: s.nombre }))
        : [],
    [sesion.esAdministrador, sesion.sucursales],
  );

  const seccion = seccionPedida(parametros.get('ver'));
  const grupo: Grupo = esSeccionDeVentas(seccion) ? 'ventas' : 'control';
  const filtros = filtrosDeLaDireccion(
    parametros,
    hoy,
    elegibles.map((s) => s.id),
  );
  const errores = erroresDeRango(filtros.desde, filtros.hasta);
  const rangoValido = errores.desde === undefined && errores.hasta === undefined;
  const control = controlDeLaDireccion(parametros);
  const agrupar: AgruparProductos =
    parametros.get('agrupar') === 'FAMILIA' ? 'FAMILIA' : 'PRODUCTO';

  const cambiar = (cambios: Parameters<typeof conCambios>[1]) =>
    setParametros((previos) => conCambios(previos, cambios), { replace: true });

  const irA = (nueva: SeccionDeReporte) =>
    cambiar({
      ver: nueva === 'resumen' ? null : nueva,
      // Lo que solo vale para una sección no viaja a las otras.
      agrupar: nueva === 'productos' ? parametros.get('agrupar') : null,
      usuario: nueva === 'control' ? parametros.get('usuario') : null,
      tipo: nueva === 'control' ? parametros.getAll('tipo') : null,
    });

  if (sucursalActivaId === '') {
    return (
      <Pagina titulo="Reportes" ancho="ancho">
        <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
          Los reportes se piden con una sucursal activa.{' '}
          <Link to="/sucursal" className="enlace-texto">
            Elegir sucursal
          </Link>
        </Aviso>
      </Pagina>
    );
  }

  if (corte.isPending) {
    return (
      <Pagina titulo="Reportes" ancho="ancho">
        <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Preparando los reportes" />
      </Pagina>
    );
  }

  let cuerpo;
  if (!rangoValido) {
    cuerpo = (
      <Aviso tipo="alerta" titulo="Corrige el periodo">
        {errores.desde ?? errores.hasta}. Elige fechas que existan, con «Desde» antes de «Hasta» y
        de a lo más 93 días.
      </Aviso>
    );
  } else if (seccion === 'resumen') {
    cuerpo = <VentasResumen alcance={sucursalActivaId} filtros={filtros} />;
  } else if (seccion === 'turnos') {
    cuerpo = (
      <VentasTurnos
        alcance={sucursalActivaId}
        filtros={filtros}
        sucursalActivaId={sucursalActivaId}
        volverA={`${ubicacion.pathname}${ubicacion.search}`}
      />
    );
  } else if (seccion === 'productos') {
    cuerpo = (
      <VentasProductos
        alcance={sucursalActivaId}
        filtros={filtros}
        agrupar={agrupar}
        onAgrupar={(valor) => cambiar({ agrupar: valor === 'PRODUCTO' ? null : valor })}
      />
    );
  } else if (seccion === 'mozos') {
    cuerpo = <VentasMozos alcance={sucursalActivaId} filtros={filtros} />;
  } else {
    cuerpo = (
      <ControlReporte
        alcance={sucursalActivaId}
        filtros={filtros}
        control={control}
        onControl={(cambios) =>
          cambiar({
            ...(cambios.usuario !== undefined ? { usuario: cambios.usuario } : {}),
            ...(cambios.tipo !== undefined ? { tipo: cambios.tipo } : {}),
          })
        }
      />
    );
  }

  return (
    <Pagina titulo="Reportes" ancho="ancho">
      <div className="reportes__secciones">
        <Segmentos<Grupo>
          etiqueta="Tipo de reporte"
          opciones={GRUPOS}
          valor={grupo}
          onCambio={(valor) => irA(valor === 'ventas' ? 'resumen' : 'control')}
        />
        {grupo === 'ventas' ? (
          <Segmentos<SeccionDeVentas>
            etiqueta="Reportes de ventas"
            opciones={VISTAS_DE_VENTAS}
            valor={seccion as SeccionDeVentas}
            onCambio={irA}
          />
        ) : null}
      </div>

      <FiltrosDeReporteVista
        filtros={filtros}
        hoy={hoy}
        sucursales={elegibles}
        nombreDeSucursal={sesion.sucursal?.nombre ?? ''}
        onCambio={(cambios) =>
          cambiar({
            ...(cambios.desde !== undefined ? { desde: cambios.desde } : {}),
            ...(cambios.hasta !== undefined ? { hasta: cambios.hasta } : {}),
            ...(cambios.sucursal !== undefined ? { sucursal: cambios.sucursal } : {}),
          })
        }
      />

      {cuerpo}
    </Pagina>
  );
}
