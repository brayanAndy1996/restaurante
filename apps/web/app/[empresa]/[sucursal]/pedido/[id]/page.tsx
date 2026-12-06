import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { variablesDeMarca } from '@/componentes/marca';
import { EstadoDelPedido } from '@/componentes/pedido/EstadoDelPedido';
import { obtenerCarta, obtenerEstadoPedido } from '@/lib/api-servidor';

// `/pedido/<id>` se arma en cada petición (criterio 101): el estado del pedido cambia solo y no se guarda en ningún lado.
// Sus cabeceras (`private, no-store`, `X-Robots-Tag: noindex` y `Referrer-Policy: no-referrer`) las fija
// `next.config.ts`; aquí queda además el `noindex` en los metadatos.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Tu pedido',
  description: 'El estado de tu pedido.',
  robots: { index: false, follow: false },
};

type Props = { params: Promise<{ empresa: string; sucursal: string; id: string }> };

/**
 * `/<empresa>/<sucursal>/pedido/<id>` (008, 8b, criterios 99 y 100): "Recibimos tu pedido N", el estado en palabras y el
 * botón de WhatsApp. Una sola pantalla y sin la cabecera de marca a todo color: esta página no tiene que convencer de
 * nada, el cliente ya pidió y solo necesita la respuesta (`DESIGN.md`). El servidor trae el estado y la marca; la isla
 * `EstadoDelPedido` lo sigue consultando. Un pedido que no existe, o que es de otra empresa o sucursal, cae en
 * `not-found.tsx` de esta carpeta.
 */
export default async function PaginaDelPedido({ params }: Props) {
  const { empresa, sucursal, id } = await params;
  const empresaSlug = empresa.toLowerCase();
  const sucursalSlug = sucursal.toLowerCase();
  const [carta, estado] = await Promise.all([
    obtenerCarta(empresaSlug, sucursalSlug),
    obtenerEstadoPedido(empresaSlug, sucursalSlug, id),
  ]);
  if (!carta || !estado) notFound();

  return (
    <div
      className="carta"
      data-modo="estado-pedido"
      style={variablesDeMarca(carta.empresa.colorPrincipal)}
    >
      <header className="pedido-cabecera">
        <div className="columna">
          <p>
            {carta.empresa.nombre} · {carta.sucursal.nombre}
          </p>
        </div>
      </header>
      <main id="pedido">
        <div className="columna">
          <div className="formulario">
            <h1 className="estado-pedido__titulo">Recibimos tu pedido {estado.numero}</h1>
            <EstadoDelPedido
              empresaSlug={empresaSlug}
              sucursalSlug={sucursalSlug}
              inicial={{
                id: estado.id,
                numero: estado.numero,
                estado: estado.estado,
                venceEn: estado.venceEn,
                tiempoEstimadoMinutos: estado.tiempoEstimadoMinutos,
                whatsappUrl: estado.whatsapp.url,
              }}
              ahoraDelServidor={Date.now()}
              hrefCarta={`/${empresaSlug}/${sucursalSlug}`}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
