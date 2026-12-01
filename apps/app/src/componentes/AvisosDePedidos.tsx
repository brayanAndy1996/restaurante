import { BannerDeEstado, Boton, IconoDelivery } from '@restaurante/ui';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  actualizarPorConfirmarDePedidos,
  instalarAvisosDePedidos,
  silenciarPedidos,
  usePorConfirmarDePedidos,
  useSilencioDePedidos,
} from '../lib/avisos-de-pedidos';
import { RUTA_DE_BANDEJA, textoDeAvisoDePedido } from '../modulos/delivery/delivery';
import { useBandeja } from '../modulos/delivery/useDelivery';
import { useSesion } from '../modulos/acceso/sesion';
import '../modulos/delivery/delivery.css';

/**
 * Aviso global de pedidos web (008, criterio 87): en cualquier pantalla, para quien gestiona pedidos. Se
 * carga bajo demanda (`AppLayout` lo importa con `lazy`): no cuenta en el paquete inicial.
 */
export function AvisosDePedidos() {
  const { sesion } = useSesion();
  const sucursalId = sesion?.sucursal?.id;
  useEffect(() => instalarAvisosDePedidos(), []);
  if (!sucursalId) return null;
  return <SincronizadorYBanner sucursalId={sucursalId} />;
}

function SincronizadorYBanner({ sucursalId }: { sucursalId: string }) {
  const bandeja = useBandeja(sucursalId);
  const porConfirmarDeLaApi = bandeja.data?.respuesta.porConfirmar;
  useEffect(() => {
    actualizarPorConfirmarDePedidos(porConfirmarDeLaApi ?? []);
  }, [porConfirmarDeLaApi]);

  const porConfirmar = usePorConfirmarDePedidos();
  const silenciado = useSilencioDePedidos();
  const { pathname } = useLocation();
  // En la bandeja los pendientes ya están a la vista: el banner sobra.
  if (pathname === RUTA_DE_BANDEJA) return null;
  const ultimo = porConfirmar[0];
  if (!ultimo) return null;
  const otros = porConfirmar.length - 1;

  return (
    <BannerDeEstado
      tono="aji"
      compacto
      icono={IconoDelivery}
      titulo={textoDeAvisoDePedido(ultimo)}
      accion={
        <div className="avisos-pedidos__acciones">
          {silenciado ? null : (
            <Boton variante="texto" onClick={() => silenciarPedidos()}>
              Silenciar 5 min
            </Boton>
          )}
          <Link to={RUTA_DE_BANDEJA} className="ui-boton ui-boton--secundario">
            Ver
          </Link>
        </div>
      }
    >
      {otros > 0 ? `Y ${otros} ${otros === 1 ? 'pedido más' : 'pedidos más'}.` : null}
    </BannerDeEstado>
  );
}
