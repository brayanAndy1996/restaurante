import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

export const metadata: Metadata = {
  title: 'Política de privacidad (ejemplo)',
  robots: { index: false, follow: false },
};

/**
 * Página de ejemplo de la política de privacidad (historia 008, criterio 106): el enlace que trae por defecto
 * `POLITICA_PRIVACIDAD_URL` en `apps/web/.env.example` (`http://localhost:3001/privacidad`), para que el
 * consentimiento de `/<empresa>/<sucursal>/pedido` tenga algo que mostrar en desarrollo y en las pruebas E2E sin
 * depender de la política real de ningún restaurante. Solo existe en `development` y `test`: en producción, cada
 * empresa define su propia `POLITICA_PRIVACIDAD_URL` con su política real, así que esta ruta no debe responder nada.
 */
export default function Privacidad() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <main className="pagina">
      <h1>Política de privacidad (ejemplo)</h1>
      <p>
        Esta es una página de ejemplo, solo para desarrollo y pruebas. No es la política de
        privacidad de ningún restaurante real: cada empresa debe definir la suya en{' '}
        <code>POLITICA_PRIVACIDAD_URL</code>.
      </p>
    </main>
  );
}
