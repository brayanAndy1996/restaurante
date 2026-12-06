import { Segmentos, type OpcionDeSegmento } from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useIntervaloDeSondeo } from '../../lib/tiempo-real';
import { useSesionActiva } from '../acceso/sesion';
import { CLAVES_COMPRAS, consultarAlertas } from './compras';

export type SeccionDeInventario = 'stock' | 'mercaderia' | 'alertas' | 'proveedores';

const RUTAS: Record<SeccionDeInventario, string> = {
  stock: '/inventario',
  mercaderia: '/inventario/mercaderia',
  alertas: '/inventario/alertas',
  proveedores: '/inventario/proveedores',
};

/**
 * Las secciones de Inventario (007, criterio 92): Stock, Mercadería (los ingresos), Alertas y Proveedores. Es el mismo
 * cambio de sección que usan Caja y Ajustes: baldosas de 48 px con la elegida marcada. Alertas lleva el número de
 * productos bajo su mínimo, que se vuelve a pedir con cada aviso `inventario.alerta`.
 */
export function SeccionesDeInventario({ actual }: { actual: SeccionDeInventario }) {
  const navegar = useNavigate();
  const sucursalId = useSesionActiva().sucursal?.id ?? '';
  const sondeo = useIntervaloDeSondeo();
  const alertas = useQuery({
    queryKey: CLAVES_COMPRAS.alertas(sucursalId),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => consultarAlertas(signal),
    staleTime: 0,
    refetchInterval: sondeo,
  });
  const cuantas = alertas.data?.alertas.length ?? 0;
  const opciones: readonly OpcionDeSegmento<SeccionDeInventario>[] = [
    { valor: 'stock', etiqueta: 'Stock' },
    { valor: 'mercaderia', etiqueta: 'Mercadería' },
    { valor: 'alertas', etiqueta: cuantas > 0 ? `Alertas (${cuantas})` : 'Alertas' },
    { valor: 'proveedores', etiqueta: 'Proveedores' },
  ];
  return (
    <div className="inventario__secciones">
      <Segmentos<SeccionDeInventario>
        etiqueta="Secciones de inventario"
        opciones={opciones}
        valor={actual}
        onCambio={(seccion) => navegar(RUTAS[seccion])}
      />
    </div>
  );
}
