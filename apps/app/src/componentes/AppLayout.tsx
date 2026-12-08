import {
  Cenefa,
  ContenidoDeDestino,
  IconoAjustes,
  IconoCarta,
  IconoCocina,
  IconoDisponibilidad,
  IconoInicio,
  IconoInventario,
  IconoPago,
  IconoReportes,
  IconoSalon,
  Navegacion,
  type LucideIcon,
} from '@restaurante/ui';
import { lazy, Suspense } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { VigilanteDeInactividad } from '../modulos/acceso/inactividad';
import {
  cartaVaEnAjustes,
  destinosDeNavegacion,
  veElSalon,
  veLasAlertasDeStock,
  veLosPedidos,
  type IdDeDestino,
} from '../modulos/acceso/navegacion';
import { useSesion } from '../modulos/acceso/sesion';
import { AvisosDeListoDeSesion, BannerDeAvisosDeListo } from './AvisosDeListo';
import { AvisosDeFacturacionDeSesion } from './AvisosDeFacturacionDeSesion';
import { BannerDeImpresion } from './BannerDeImpresion';
import {
  BannerDeConexion,
  BannerDeSoporte,
  BannerDeSuscripcion,
  useEstadoDeCenefa,
} from './AvisosGlobales';
import { TiempoRealDeSesion } from './TiempoRealDeSesion';

// Los avisos de llamados (sonido, vibración y banner) se bajan aparte, ya con la sesión abierta: no cuentan en
// el paquete inicial (005, criterio 69).
const AvisosDeLlamados = lazy(() =>
  import('./AvisosDeLlamados').then((m) => ({ default: m.AvisosDeLlamados })),
);
// El aviso global de pedidos web (008, criterio 87) se baja aparte, igual que el de los llamados.
const AvisosDePedidos = lazy(() =>
  import('./AvisosDePedidos').then((m) => ({ default: m.AvisosDePedidos })),
);

// Las alertas de stock bajo mínimo (007, 7b) se bajan aparte y solo para el Supervisor y el Administrador.
const AvisoDeAlertasStock = lazy(() =>
  import('./AvisoDeAlertasStock').then((m) => ({ default: m.AvisoDeAlertasStock })),
);

const ICONO_DE_DESTINO: Record<IdDeDestino, LucideIcon> = {
  inicio: IconoInicio,
  salon: IconoSalon,
  caja: IconoPago,
  cocina: IconoCocina,
  carta: IconoCarta,
  disponibilidad: IconoDisponibilidad,
  inventario: IconoInventario,
  reportes: IconoReportes,
  ajustes: IconoAjustes,
};

/**
 * Marco de la app de empresa: cenefa y banners de estado arriba (siempre en el mismo lugar), el
 * contenido que se desplaza, y la navegación abajo en celular o en un riel desde 768 px. Los destinos
 * salen del rol y del plan de la sucursal (criterio 87 de 004). También mantiene abierta la conexión de
 * tiempo real de la sesión.
 */
export function AppLayout() {
  const { sesion } = useSesion();
  const estado = useEstadoDeCenefa();
  const destinos = destinosDeNavegacion(sesion);
  const { pathname } = useLocation();
  // La Carta del Administrador vive en Ajustes (009): mientras la edita, "Ajustes" sigue marcado en la barra.
  const enLaCartaDeAjustes = cartaVaEnAjustes(sesion) && /^\/carta(\/|$)/.test(pathname);
  // "Disponibilidad" no cabe en el riel de 72 px: con ese destino el riel mide 96. "Inventario" tampoco, con su icono.
  const rielAncho = destinos.some((d) => d.id === 'disponibilidad' || d.id === 'inventario');
  return (
    <div className={rielAncho ? 'app app--riel-ancho' : 'app'}>
      <TiempoRealDeSesion />
      <AvisosDeListoDeSesion />
      <a className="saltar" href="#contenido">
        Saltar al contenido
      </a>
      <Cenefa estado={estado} />
      <div className="app__avisos">
        <BannerDeConexion />
        <BannerDeSoporte />
        <BannerDeSuscripcion />
        <BannerDeImpresion />
        <AvisosDeFacturacionDeSesion />
        <BannerDeAvisosDeListo />
        {veElSalon(sesion) ? (
          <Suspense fallback={null}>
            <AvisosDeLlamados />
          </Suspense>
        ) : null}
        {veLosPedidos(sesion) ? (
          <Suspense fallback={null}>
            <AvisosDePedidos />
          </Suspense>
        ) : null}
        {veLasAlertasDeStock(sesion) ? (
          <Suspense fallback={null}>
            <AvisoDeAlertasStock />
          </Suspense>
        ) : null}
        <VigilanteDeInactividad />
      </div>
      <div className="app__marco">
        <main className="app__principal" id="contenido" tabIndex={-1}>
          <Outlet />
        </main>
        {destinos.length > 1 ? (
          <Navegacion etiqueta="Principal">
            {destinos.map((d) =>
              d.id === 'ajustes' && enLaCartaDeAjustes ? (
                <Link key={d.id} to={d.a} className="ui-nav__destino" aria-current="page">
                  <ContenidoDeDestino icono={ICONO_DE_DESTINO[d.id]} etiqueta={d.etiqueta} />
                </Link>
              ) : (
                <NavLink key={d.id} to={d.a} end={d.fin} className="ui-nav__destino">
                  <ContenidoDeDestino icono={ICONO_DE_DESTINO[d.id]} etiqueta={d.etiqueta} />
                </NavLink>
              ),
            )}
          </Navegacion>
        ) : null}
      </div>
    </div>
  );
}
