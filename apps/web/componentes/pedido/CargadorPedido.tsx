'use client';

import { useEffect, useState, type ComponentType } from 'react';
import type { TramoHorario } from '@restaurante/contratos';
import type { ProductoMesa } from '@/lib/pedido';

interface Props {
  empresaSlug: string;
  sucursalSlug: string;
  productos: ProductoMesa[];
  horario: readonly TramoHorario[];
}

/**
 * Carga la isla del pedido web (criterio 95, 102, plan.md "Carta web (8b)") después de la primera vista: en el
 * primer respiro del navegador (`requestIdleCallback`, con `setTimeout` para Safari viejo, que no lo tiene) o al
 * primer toque en la carta, lo que ocurra antes. Hasta entonces no se descarga nada de `./perezoso` (ni React de
 * más ni `decimal.js`): el botón "Agregar" de cada fila sigue oculto.
 *
 * Usa un `import()` propio en vez de `next/dynamic`: con Turbopack este envoltorio no logra que
 * `scripts/presupuesto.mjs` mida el bloque del pedido aparte del de la mesa (cae igual en el límite conjunto), y
 * de paso `next/dynamic` agrega de más al paquete inicial de la carta, que no tiene margen.
 */
export function CargadorPedido(props: Props) {
  const [Pedido, setPedido] = useState<ComponentType<Props> | null>(null);
  useEffect(() => {
    if (Pedido) return;
    let cancelado = false;
    const activar = () => {
      import('./perezoso')
        .then((modulo) => {
          if (!cancelado) setPedido(() => modulo.default);
        })
        .catch(() => {
          /* sin red: el próximo toque lo vuelve a intentar. */
        });
    };
    // `typeof` en vez de leer la propiedad: el tipo de `Window` la declara siempre presente, pero en tiempo de
    // ejecución algunos navegadores (Safari viejo) no la traen.
    const tieneOcioso = typeof window.requestIdleCallback === 'function';
    const idOcioso = tieneOcioso
      ? window.requestIdleCallback(activar)
      : window.setTimeout(activar, 300);
    const opciones = { once: true, passive: true } as const;
    document.addEventListener('pointerdown', activar, opciones);
    document.addEventListener('keydown', activar, opciones);
    return () => {
      cancelado = true;
      document.removeEventListener('pointerdown', activar);
      document.removeEventListener('keydown', activar);
      if (tieneOcioso) {
        window.cancelIdleCallback?.(idOcioso);
      } else {
        window.clearTimeout(idOcioso);
      }
    };
  }, [Pedido]);
  return Pedido ? <Pedido {...props} /> : null;
}
