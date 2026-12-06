/**
 * El icono de WhatsApp del botón principal de `/pedido/<id>` (criterio 99): un globo de diálogo con un teléfono,
 * del mismo trazo de contorno que `Iconos.tsx`. Vive aparte para que no viaje en la carta, que comparte ese archivo.
 */
export function IconoWhatsapp() {
  return (
    <svg className="icono" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22l5.9-2Z" />
      <path
        transform="translate(6.5 6.3) scale(0.46)"
        vectorEffect="non-scaling-stroke"
        d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"
      />
    </svg>
  );
}
