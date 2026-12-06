import Image from 'next/image';
import type { ProductoPublico } from '@restaurante/contratos';
import { precioEnSoles, precioEsCero, precioLeido } from '@restaurante/dominio';
import { esImagenOptimizable } from '@/lib/imagenes';
import { Icono } from './Iconos';

/** Una opción de un combo o del menú del día, con su extra si cuesta algo. */
function textoDeOpcion(nombre: string, precioExtra: string): string {
  return precioEsCero(precioExtra) ? nombre : `${nombre} (+ ${precioEnSoles(precioExtra)})`;
}

/** Lo que incluye un combo y las opciones del menú del día: "Entrada: causa limeña o ensalada". */
function Incluye({ producto }: { producto: ProductoPublico }) {
  const componentes = producto.componentes.map((c) =>
    c.cantidad > 1 ? `${c.cantidad} × ${c.nombre}` : c.nombre,
  );
  if (componentes.length === 0 && producto.grupos.length === 0) return null;
  return (
    <ul className="producto__incluye">
      {componentes.length > 0 ? (
        <li>
          <strong>Incluye:</strong> {componentes.join(', ')}.
        </li>
      ) : null}
      {producto.grupos.map((grupo) => (
        <li key={grupo.id}>
          <strong>{grupo.nombre}:</strong>{' '}
          <span className="opciones">
            {grupo.modificadores.map((m) => (
              <span key={m.id} data-modificador-id={m.id}>
                {textoDeOpcion(m.nombre, m.precioExtra)}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Oculto hasta que una isla lo active: `oculto` es `true` tanto sin JavaScript como mientras no se sabe si hace
 *  falta (carta de la sucursal, 8b, antes de que `PedidoEnCarta` sepa si el local recibe pedidos). */
function MasSobreLaFoto({ oculto }: { oculto?: boolean }) {
  return (
    <span className="foto__mas" aria-hidden="true" hidden={oculto}>
      <Icono nombre="mas" />
    </span>
  );
}

interface Props {
  producto: ProductoPublico;
  /** Posición del producto en toda la carta: las cuatro primeras fotos se cargan de una vez y las demás, al llegar. */
  indice: number;
  /**
   * Modo mesa: toda la fila es un botón que abre la hoja del producto (sin controles anidados), con el "+" sobre la
   * foto y el lugar de "N en tu pedido". La isla `Mesa` escucha el toque y rellena la etiqueta.
   */
  modoMesa?: boolean;
  /**
   * Carta de la sucursal (8b, criterio 95): el mismo botón "Agregar" del modo mesa, pero el HTML lo manda oculto
   * (`hidden`) porque el servidor no sabe si el local recibe pedidos ahora; la isla `PedidoEnCarta` lo revela recién
   * si `condiciones-pedido` dice `recibePedidos`. A diferencia del modo mesa, nunca se muestra si no recibe pedidos.
   */
  modoPedido?: boolean;
}

/**
 * Una fila de la carta (criterio 81): nombre, descripción de hasta dos líneas, lo que incluye si es combo o menú
 * del día, precio y foto de 96 px (solo si el producto tiene). Los atributos `data-*` son los ganchos de la isla
 * de disponibilidad (oculta lo que se agotó) y de la hoja de producto del modo mesa (tarea T24) o de la carta de la
 * sucursal (`PedidoEnCarta`, 8b).
 */
export function Producto({ producto, indice, modoMesa = false, modoPedido = false }: Props) {
  const idNombre = `p-${producto.id}`;
  const conFoto = esImagenOptimizable(producto.fotoUrl);
  const conBoton = modoMesa || modoPedido;
  return (
    <li className="fila" data-producto-id={producto.id}>
      <article
        className={conFoto || !conBoton ? 'producto' : 'producto producto--sin-foto'}
        aria-labelledby={idNombre}
      >
        <div>
          <h3 className="producto__nombre" id={idNombre}>
            {producto.nombre}
          </h3>
          {producto.descripcion ? <p className="producto__desc">{producto.descripcion}</p> : null}
          <Incluye producto={producto} />
          <div className="producto__pie">
            <p className="precio">
              <span aria-hidden="true">{precioEnSoles(producto.precio)}</span>
              <span className="sr">{precioLeido(producto.precio)}</span>
            </p>
            {conBoton ? (
              <span className="etiqueta" data-en-pedido hidden>
                <Icono nombre="check" />
                <span data-cuenta />
              </span>
            ) : null}
          </div>
        </div>
        {conFoto ? (
          <div className="foto">
            <Image
              src={producto.fotoUrl as string}
              alt={producto.nombre}
              width={96}
              height={96}
              loading={indice < 4 ? 'eager' : 'lazy'}
            />
            {conBoton ? <MasSobreLaFoto oculto={modoPedido} /> : null}
          </div>
        ) : conBoton ? (
          <MasSobreLaFoto oculto={modoPedido} />
        ) : null}
        {conBoton ? (
          <button
            type="button"
            className="producto__boton"
            data-abrir
            hidden={modoPedido ? true : undefined}
            aria-label={`${producto.nombre}, ${precioLeido(producto.precio)}. Agregar al pedido`}
          />
        ) : null}
      </article>
    </li>
  );
}
