import type { Metadata } from 'next';
import { VolverALaCarta } from '@/componentes/pedido/VolverALaCarta';

export const metadata: Metadata = {
  title: 'No encontramos ese pedido',
  robots: { index: false, follow: false },
};

/**
 * Un pedido que no existe, que es de otra empresa o sucursal o cuyo enlace está mal escrito (criterio 100): se dice
 * en palabras, sin un código, y con la salida a la carta. La página sale con estado HTTP 404.
 */
export default function PedidoNoEncontrado() {
  return (
    <main className="pagina">
      <h1>No encontramos ese pedido.</h1>
      <p>Revisa el enlace, o escríbele al local por WhatsApp si no lo encuentras.</p>
      <VolverALaCarta />
    </main>
  );
}
