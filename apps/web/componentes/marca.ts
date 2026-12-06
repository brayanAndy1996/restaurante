import type { CSSProperties } from 'react';
import { colorDeMarcaAccesible, colorDeMarcaSobreBlanco } from '@restaurante/dominio';

/**
 * El color de la marca como variables de CSS: el fondo, el texto encima y el indicador sobre blanco. Vive aparte de
 * `CartaWeb` para que una página que solo necesita el color (`/pedido`, 8b) no arrastre las islas de la carta
 * (disponibilidad, familia en pantalla) a su paquete de JavaScript.
 */
export function variablesDeMarca(colorPrincipal: string): CSSProperties {
  const { fondo, texto } = colorDeMarcaAccesible(colorPrincipal);
  return {
    '--marca': fondo,
    '--sobre-marca': texto,
    '--indicador': colorDeMarcaSobreBlanco(colorPrincipal),
  } as CSSProperties;
}
