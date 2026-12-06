import { eventoInventarioAlertaDatosSchema } from '@restaurante/contratos';
import { BannerDeEstado, IconoAlerta, claseBoton } from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { alRecibirEvento, useIntervaloDeSondeo } from '../lib/tiempo-real';
import { useSesion } from '../modulos/acceso/sesion';
import {
  CLAVES_COMPRAS,
  consultarAlertas,
  textoDeAlerta,
  textoDeProductosBajoMinimo,
} from '../modulos/inventario/compras';

/** A dónde lleva el aviso: la lista de productos bajo su mínimo. */
export const RUTA_DE_ALERTAS = '/inventario/alertas';

/** Las pantallas donde el Supervisor y el Administrador empiezan: ahí se dice cuántos productos están bajo su mínimo. */
export function esPantallaDeInicio(ruta: string): boolean {
  const limpia = ruta.length > 1 ? ruta.replace(/\/+$/, '') : ruta;
  return limpia === '/' || limpia === '/salon' || limpia === '/caja' || limpia === '/cocina';
}

/** Cuánto dura el aviso corto de un producto que bajó de su mínimo. */
export const SEGUNDOS_DEL_AVISO = 10;

/** Cuánto se espera la lista renovada; pasado esto se deja de esperar y no sale aviso (el contador sigue la lista). */
const ESPERA_DE_LA_LISTA_MS = 15_000;

/**
 * Las alertas de stock en el marco de la app, para quien ajusta el stock (007, 7b, criterio 90): en su pantalla de inicio,
 * "3 productos bajo su mínimo" con un enlace a la lista; y, al llegar `inventario.alerta` con `bajoMinimo: true`, un
 * aviso corto ("Inca Kola 500 ml bajó de su mínimo: quedan 3, mínimo 12") que se retira solo a los
 * 10 segundos y ocupa su lugar en la franja de avisos, sin tapar lo que se está haciendo. La lista se vuelve a pedir al
 * entrar, con cada aviso (`inventario.alerta` invalida `['inventario']`) y al reconectar el tiempo real; si está caído,
 * cada 30 s. La lista (`GET /inventario/alertas`) es la fuente de verdad: el contador sale siempre de ella y el aviso
 * corto solo sale si el producto del evento figura en la lista recién pedida (el evento puede nombrar a un producto que
 * la lista no muestra, como uno inactivo o no disponible en la sucursal); si no figura, no se dice nada. Se carga bajo demanda y solo para quien las ve
 * (`AppLayout` lo importa con `lazy`): no cuenta en el paquete inicial.
 */
export function AvisoDeAlertasStock() {
  const { sesion } = useSesion();
  const sucursalId = sesion?.sucursal?.id;
  if (!sucursalId) return null;
  return <Alertas key={sucursalId} sucursalId={sucursalId} />;
}

function Alertas({ sucursalId }: { sucursalId: string }) {
  const { pathname } = useLocation();
  const sondeo = useIntervaloDeSondeo();
  const [aviso, setAviso] = useState<string | null>(null);
  const retirar = useRef<number | null>(null);

  const alertas = useQuery({
    queryKey: CLAVES_COMPRAS.alertas(sucursalId),
    queryFn: ({ signal }) => consultarAlertas(signal),
    staleTime: 0,
    refetchInterval: sondeo,
  });

  // El producto que acaba de bajar, y desde cuándo se espera la lista: el nombre, lo que queda y el mínimo salen de
  // la lista ya renovada (el evento trae solo ids). La renovación la pide el propio aviso de tiempo real; aquí solo se
  // espera a que llegue, sin pedir otra que cancelaría esa.
  const [esperando, setEsperando] = useState<{ productoId: string; desde: number } | null>(null);

  const mostrar = useCallback((texto: string) => {
    setAviso(texto);
    if (retirar.current !== null) window.clearTimeout(retirar.current);
    retirar.current = window.setTimeout(() => setAviso(null), SEGUNDOS_DEL_AVISO * 1000);
  }, []);

  useEffect(() => {
    const dejar = alRecibirEvento((nombre, datos) => {
      if (nombre !== 'inventario.alerta') return;
      const analizado = eventoInventarioAlertaDatosSchema.safeParse(datos);
      if (!analizado.success) return;
      const { sucursalId: deLaSucursal, productoId, bajoMinimo } = analizado.data;
      // Solo avisa lo que baja del mínimo; que vuelva a estar por encima se ve al renovarse la lista.
      if (deLaSucursal !== sucursalId || !bajoMinimo) return;
      setEsperando({ productoId, desde: Date.now() });
    });
    return () => {
      dejar();
      if (retirar.current !== null) window.clearTimeout(retirar.current);
      retirar.current = null;
    };
  }, [sucursalId]);

  useEffect(() => {
    if (esperando === null) return;
    // Solo cuenta una lista pedida después del evento (o su fallo): una anterior pudo no incluir al producto.
    if (alertas.dataUpdatedAt >= esperando.desde) {
      const alerta = alertas.data?.alertas.find((a) => a.productoId === esperando.productoId);
      setEsperando(null);
      // Si la lista no lo trae (inactivo, no disponible en la sucursal), no hay aviso ni texto a medias.
      if (alerta) mostrar(textoDeAlerta(alerta));
      return;
    }
    if (alertas.errorUpdatedAt >= esperando.desde) {
      setEsperando(null);
      return;
    }
    const limite = window.setTimeout(() => setEsperando(null), ESPERA_DE_LA_LISTA_MS);
    return () => window.clearTimeout(limite);
  }, [esperando, alertas.data, alertas.dataUpdatedAt, alertas.errorUpdatedAt, mostrar]);

  const enLaLista = pathname.startsWith(RUTA_DE_ALERTAS);
  const cuantas = alertas.data?.alertas.length ?? 0;

  if (aviso !== null && !enLaLista) {
    return (
      <BannerDeEstado
        tono="aji"
        compacto
        icono={IconoAlerta}
        titulo={aviso}
        accion={
          <Link
            to={RUTA_DE_ALERTAS}
            className={claseBoton('secundario')}
            aria-label="Ver las alertas de stock"
            onClick={() => setAviso(null)}
          >
            Ver
          </Link>
        }
      />
    );
  }
  if (cuantas > 0 && esPantallaDeInicio(pathname)) {
    return (
      <BannerDeEstado
        tono="aji"
        compacto
        icono={IconoAlerta}
        titulo={textoDeProductosBajoMinimo(cuantas)}
        accion={
          <Link
            to={RUTA_DE_ALERTAS}
            className={claseBoton('secundario')}
            aria-label="Ver las alertas de stock"
          >
            Ver
          </Link>
        }
      />
    );
  }
  return null;
}
