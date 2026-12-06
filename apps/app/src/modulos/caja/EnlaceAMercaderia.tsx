import { Icono, IconoDelivery, claseBoton } from '@restaurante/ui';
import { Link } from 'react-router-dom';
import { veLaMercaderiaEnCaja } from '../acceso/navegacion';
import { useSesion } from '../acceso/sesion';
import { rutasDeMercaderia } from '../inventario/rutas';

/**
 * «Mercadería» dentro de Caja (007, 7b, criterio 91): el Cajero registra los ingresos de mercadería y mira los de la
 * sucursal desde su pantalla de Caja, tenga o no el turno abierto. El Supervisor y el Administrador entran desde
 * Inventario; sin el módulo de Inventario en el plan no aparece.
 */
export function EnlaceAMercaderia() {
  const { sesion } = useSesion();
  if (!veLaMercaderiaEnCaja(sesion)) return null;
  return (
    <Link to={rutasDeMercaderia('caja').lista} className={claseBoton('secundario', true)}>
      <Icono icono={IconoDelivery} tamano={20} />
      Mercadería
    </Link>
  );
}
