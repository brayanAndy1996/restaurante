import type { ReactNode, Ref } from 'react';

interface Props {
  barraRef: Ref<HTMLDivElement>;
  /** Cantidad de líneas distintas del carrito (no de platos: así lo pide el `DESIGN.md` de esta barra). */
  lineas: number;
  total: ReactNode;
  alAbrir: () => void;
}

/**
 * Barra fija "Tu pedido" de la carta de la sucursal (8b, criterio 95; `DESIGN.md`, "Barra fija"): un solo botón,
 * "Tu pedido · N · S/ X" (56 px, la cantidad de líneas distintas y el total, sin "platos": el `DESIGN.md` lo
 * escribe literalmente como un número solo), sin "Llamar al mozo" ni "Pedir la cuenta" porque aquí no hay mesa.
 * Solo se monta cuando hay al menos una línea: antes de eso no ocupa espacio.
 */
export function BarraDePedido({ barraRef, lineas, total, alAbrir }: Props) {
  return (
    <div className="barra" role="region" aria-label="Tu pedido" ref={barraRef}>
      <div className="barra__contenido">
        <button type="button" className="boton-principal" onClick={alAbrir}>
          <span>Tu pedido · {lineas}</span>
          <span>{total}</span>
        </button>
      </div>
    </div>
  );
}
