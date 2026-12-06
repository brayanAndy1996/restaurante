import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CartaWeb } from '@/componentes/CartaWeb';
import { CargadorPedido } from '@/componentes/pedido/CargadorPedido';
import { obtenerCarta } from '@/lib/api-servidor';
import { esImagenOptimizable } from '@/lib/imagenes';
import { resumenDeHorario } from '@/lib/horario';
import type { ProductoMesa } from '@/lib/pedido';

// La carta se arma en el servidor con los datos de la API guardados hasta 30 segundos (criterio 80). El
// `Cache-Control` de la respuesta lo fija `next.config.ts`.
export const revalidate = 30;

// Sin esta función Next trata la ruta como dinámica y, en un error del servidor (la API caída), dejaría pasar el
// `Cache-Control` público de `next.config.ts`: un 500 guardado 30 s en el CDN. Con ella la carta es una página de
// regeneración incremental (ISR): no se genera nada al construir (`[]`) y cada carta se arma en su primera visita.
// Next conserva la cabecera de la configuración en el 200 y el 404, y manda `no-store` en cualquier 5xx.
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ empresa: string; sucursal: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { empresa, sucursal } = await params;
  const carta = await obtenerCarta(empresa, sucursal);
  if (!carta) return { title: 'Esta carta no está disponible', robots: { index: false } };
  const titulo = `${carta.empresa.nombre} · ${carta.sucursal.nombre}`;
  const descripcion = [carta.sucursal.direccion, resumenDeHorario(carta.sucursal.horario)]
    .filter(Boolean)
    .join(' · ');
  const url = `/${empresa.toLowerCase()}/${sucursal.toLowerCase()}`;
  return {
    title: titulo,
    description: descripcion,
    alternates: { canonical: url },
    openGraph: {
      type: 'website',
      locale: 'es_PE',
      siteName: carta.empresa.nombre,
      title: titulo,
      description: descripcion,
      url,
    },
    twitter: { card: 'summary_large_image', title: titulo, description: descripcion },
  };
}

export default async function Carta({ params }: Props) {
  const { empresa, sucursal } = await params;
  const carta = await obtenerCarta(empresa, sucursal);
  if (!carta) notFound();
  const empresaSlug = empresa.toLowerCase();
  const sucursalSlug = sucursal.toLowerCase();
  // Para el carrito de la carta de la sucursal (8b, criterio 95): a la hoja de producto solo le llega lo que
  // necesita, igual que al modo mesa (`/m/[codigo]`).
  const productos: ProductoMesa[] = carta.familias.flatMap((familia) =>
    familia.productos.map(({ id, nombre, descripcion, fotoUrl, precio, grupos }) => ({
      id,
      nombre,
      descripcion,
      fotoUrl: esImagenOptimizable(fotoUrl) ? fotoUrl : null,
      precio,
      grupos,
    })),
  );
  return (
    <>
      <CartaWeb carta={carta} empresaSlug={empresaSlug} sucursalSlug={sucursalSlug} />
      <CargadorPedido
        empresaSlug={empresaSlug}
        sucursalSlug={sucursalSlug}
        productos={productos}
        horario={carta.sucursal.horario}
      />
    </>
  );
}
