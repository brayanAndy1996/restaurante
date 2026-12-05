/**
 * Punto de entrada del bloque que se descarga aparte de la carta (criterio 102, plan.md "Carta web (8b)"): toda la
 * isla del pedido web (condiciones, barra, hojas y las reglas de `@restaurante/dominio/delivery/montos`, con
 * `decimal.js`). `CargadorPedido` lo carga con un `import()` propio después de la primera vista
 * (`requestIdleCallback` o el primer toque en un producto), nunca antes: nada de este archivo entra en el paquete
 * inicial de la carta. `scripts/presupuesto.mjs` (`ORIGEN_PEDIDO`) busca este archivo para medir ese bloque con su
 * propio límite (`LIMITE_DIFERIDO_PEDIDO_KB`), aparte del del modo mesa.
 */
export { Pedido as default } from './Pedido';
