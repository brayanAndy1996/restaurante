import { EsqueletoDeLista, Segmentos, type OpcionDeSegmento } from '@restaurante/ui';
import { lazy, Suspense, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { useSesion } from '../acceso/sesion';
import {
  seccionDeDisponibilidadPedida,
  seccionesDeDisponibilidad,
  type SeccionDeDisponibilidad,
} from './disponibilidad';
import { AgotadosSeccion } from './AgotadosSeccion';
import { MenuDelDiaSeccion } from './MenuDelDiaSeccion';

// «Porciones del día» (007) solo se baja al abrir esa sección: Cocina sin Inventario no la carga.
const PorcionesSeccion = lazy(() =>
  import('./PorcionesSeccion').then((m) => ({ default: m.PorcionesSeccion })),
);

/**
 * Marco del destino "Disponibilidad": título, el cambio de sección arriba y, abajo, la acción fija de la sección (guardar el menú, deshacer un agotado).
 */
export function MarcoDeDisponibilidad({
  actual,
  pie,
  children,
}: {
  actual: SeccionDeDisponibilidad;
  pie?: ReactNode;
  children: ReactNode;
}) {
  const navegar = useNavigate();
  const { sesion } = useSesion();
  const opciones: OpcionDeSegmento<SeccionDeDisponibilidad>[] = seccionesDeDisponibilidad(
    sesion?.modulos.includes('INVENTARIO') ?? false,
  ).map((s) => ({ valor: s.valor, etiqueta: s.etiqueta }));
  return (
    <Pagina titulo="Disponibilidad" ancho="ancho" {...(pie ? { pie } : {})}>
      <div className="carta__secciones">
        <Segmentos
          etiqueta="Secciones de disponibilidad"
          opciones={opciones}
          valor={actual}
          onCambio={(valor) => navegar(`/disponibilidad?ver=${valor}`, { replace: true })}
        />
      </div>
      {children}
    </Pagina>
  );
}

/** `/disponibilidad`: la sección sale de `?ver=` (agotados, la primera, menu o, con Inventario, porciones). */
export function DisponibilidadPagina() {
  const [parametros] = useSearchParams();
  const { sesion } = useSesion();
  const seccion = seccionDeDisponibilidadPedida(
    parametros.get('ver'),
    sesion?.modulos.includes('INVENTARIO') ?? false,
  );
  if (seccion === 'agotados')
    return <AgotadosSeccion marco={MarcoDeDisponibilidad} actual={seccion} />;
  if (seccion === 'porciones')
    return (
      <Suspense
        fallback={
          <MarcoDeDisponibilidad actual={seccion}>
            <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando las porciones" />
          </MarcoDeDisponibilidad>
        }
      >
        <PorcionesSeccion marco={MarcoDeDisponibilidad} actual={seccion} />
      </Suspense>
    );
  return <MenuDelDiaSeccion marco={MarcoDeDisponibilidad} actual={seccion} />;
}
