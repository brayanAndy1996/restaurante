'use client';

import { usePathname } from 'next/navigation';

/**
 * El enlace de vuelta a la carta de la sucursal desde `not-found.tsx` de `/pedido/<id>`, que no recibe los
 * parámetros de la ruta: la carta es lo que va hasta el segundo tramo de la dirección (`/<empresa>/<sucursal>`).
 */
export function VolverALaCarta() {
  const [, empresa, sucursal] = usePathname().split('/');
  const href = empresa && sucursal ? `/${empresa}/${sucursal}` : '/';
  return (
    <a className="boton-secundario boton-secundario--ancho" href={href}>
      Ver la carta
    </a>
  );
}
