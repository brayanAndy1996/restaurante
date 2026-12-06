import type { NombreDeIcono } from '../Iconos';
import { Icono } from '../Iconos';

/**
 * Lo que se le dice al cliente sobre la carta de la sucursal cuando no recibe pedidos (8b, criterio 95): el mismo
 * vocabulario visual que los avisos del modo mesa (baldosa, icono, título; nunca solo color), pero aparte de
 * `lib/llamados.ts` (que es del modo mesa) para no arrastrar su código a este bloque, que tiene su propio
 * presupuesto (criterio 102).
 */
export interface AvisoDeCarta {
  tono: 'info';
  icono: NombreDeIcono;
  titulo: string;
}

export function AvisoBanner({ aviso }: { aviso: AvisoDeCarta }) {
  return (
    <div className={`aviso aviso--${aviso.tono}`} role="status">
      <Icono nombre={aviso.icono} />
      <div className="aviso__cuerpo">
        <p className="aviso__titulo">{aviso.titulo}</p>
      </div>
    </div>
  );
}
