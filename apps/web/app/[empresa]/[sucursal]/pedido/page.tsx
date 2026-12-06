import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LARGO_NOTA_PEDIDO, TEXTO_CONSENTIMIENTO } from '@restaurante/dominio/delivery';
import { Cabecera } from '@/componentes/Cabecera';
import { variablesDeMarca } from '@/componentes/marca';
import { AvisoBanner, type AvisoDeCarta } from '@/componentes/pedido/AvisoBanner';
import { FormularioPedido, type ProductoDeFormulario } from '@/componentes/pedido/FormularioPedido';
import { obtenerCarta, obtenerCondiciones } from '@/lib/api-servidor';
import { textoDeCerrado } from '@/lib/horario';

// `/pedido` se arma en cada petición (criterio 101): decide si el local recibe pedidos ahora y lleva las
// condiciones del momento. Sus cabeceras (`private, no-store`, `noindex`, `Referrer-Policy: no-referrer`) las fija
// `next.config.ts`.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Tus datos',
  description: 'Deja tus datos para enviar tu pedido al local.',
  robots: { index: false, follow: false },
};

type Props = { params: Promise<{ empresa: string; sucursal: string }> };

/**
 * `POLITICA_PRIVACIDAD_URL` (criterio 97): el enlace de "política de privacidad" del consentimiento. Se lee aquí, en el
 * servidor y en cada petición (no es `NEXT_PUBLIC_`, así la imagen de Docker no la lleva incrustada). Solo se acepta
 * una dirección `http(s)`: cualquier otra cosa se deja sin enlace en vez de poner un `javascript:` en la página.
 */
function politicaDePrivacidad(): string | null {
  const url = process.env.POLITICA_PRIVACIDAD_URL?.trim();
  if (!url) return null;
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * `/<empresa>/<sucursal>/pedido` (008, 8b, criterio 97): los datos del cliente para enviar su pedido. El servidor trae
 * la marca, las condiciones del local y los platos (solo lo que el precio necesita); la isla `FormularioPedido` lee el
 * carrito del navegador y hace el resto. Si el local no recibe pedidos, no hay formulario: se dice en palabras.
 */
export default async function PaginaDePedido({ params }: Props) {
  const { empresa, sucursal } = await params;
  const empresaSlug = empresa.toLowerCase();
  const sucursalSlug = sucursal.toLowerCase();
  const [carta, condiciones] = await Promise.all([
    obtenerCarta(empresaSlug, sucursalSlug),
    obtenerCondiciones(empresaSlug, sucursalSlug),
  ]);
  if (!carta || !condiciones) notFound();

  const hrefCarta = `/${empresaSlug}/${sucursalSlug}`;
  const aviso: AvisoDeCarta | null = condiciones.recibePedidos
    ? null
    : condiciones.motivo === 'FUERA_DE_HORARIO'
      ? {
          tono: 'info',
          icono: 'reloj',
          titulo: textoDeCerrado(carta.sucursal.horario),
        }
      : {
          tono: 'info',
          icono: 'campana-apagada',
          titulo: 'Este local no está recibiendo pedidos por la web',
        };

  // Los platos con lo justo para el precio y para decir qué se pidió: nada de fotos ni descripciones.
  const productos: ProductoDeFormulario[] = condiciones.recibePedidos
    ? carta.familias.flatMap((familia) =>
        familia.productos.map(({ id, nombre, precio, grupos }) => ({ id, nombre, precio, grupos })),
      )
    : [];

  return (
    <div
      className="carta"
      data-modo="pedido"
      style={variablesDeMarca(carta.empresa.colorPrincipal)}
    >
      <Cabecera
        nombre={carta.empresa.nombre}
        logoUrl={carta.empresa.logoUrl}
        sucursal={carta.sucursal.nombre}
      />
      <main id="pedido">
        <div className="columna">
          {aviso ? (
            <div className="formulario">
              <AvisoBanner aviso={aviso} />
              <a className="boton-principal boton-principal--centro" href={hrefCarta}>
                Ver la carta
              </a>
            </div>
          ) : (
            <>
              <noscript>
                <p className="formulario__estado">
                  Necesitas activar JavaScript para enviar tu pedido.
                </p>
              </noscript>
              <FormularioPedido
                empresaSlug={empresaSlug}
                sucursalSlug={sucursalSlug}
                textoConsentimiento={TEXTO_CONSENTIMIENTO.replace(
                  '{restaurante}',
                  carta.empresa.nombre,
                )}
                largoNota={LARGO_NOTA_PEDIDO}
                condiciones={condiciones}
                productos={productos}
                politicaUrl={politicaDePrivacidad()}
              />
            </>
          )}
        </div>
      </main>
    </div>
  );
}
