'use client';

import Link from 'next/link';
import { nombresDeOpciones, type LineaPedido, type ProductoMesa } from '@/lib/pedido';
import { precioDeLinea } from '@/lib/reglas';
import { Hoja } from '../comun/Hoja';
import { Monto } from '../comun/Monto';
import { Icono } from '../Iconos';

interface Props {
  lineas: readonly LineaPedido[];
  productos: ReadonlyMap<string, ProductoMesa>;
  /** Por qué una línea no se puede continuar ("Se agotó"…), si hay (clave → texto). */
  problemas: ReadonlyMap<string, string>;
  subtotal: string;
  /** Lo que falta para el pedido mínimo de delivery; `"0.00"` si no aplica o ya se cumple (criterio 96). */
  faltaMinimo: string;
  /** `/<empresa>/<sucursal>/pedido`: la página de datos (T37); "Continuar" solo navega. */
  hrefContinuar: string;
  alEditar: (clave: string) => void;
  alQuitar: (clave: string) => void;
  alCerrar: () => void;
}

/**
 * Hoja del pedido web de la carta de la sucursal (8b, criterio 96; `DESIGN.md`, "Hoja del pedido web"): el mismo
 * patrón que "Tu pedido" del modo mesa (mismos `Hoja` y `Monto`, misma lista de líneas con "Editar" y "Quitar"),
 * con tres diferencias porque aquí no hay mozo que revise nada: sin nota, el aviso del pedido mínimo en vez de
 * "El mozo revisará tu pedido…", y el pie dice "Continuar" (navega a `/pedido`, no envía nada).
 */
export function HojaDePedidoWeb({
  lineas,
  productos,
  problemas,
  subtotal,
  faltaMinimo,
  hrefContinuar,
  alEditar,
  alQuitar,
  alCerrar,
}: Props) {
  const hayProblemas = problemas.size > 0;
  const faltaElMinimo = faltaMinimo !== '0.00';
  const motivoBloqueo =
    lineas.length === 0
      ? 'Agrega al menos un plato.'
      : hayProblemas
        ? [...problemas.values()].every((p) => p === 'Se agotó' || p === 'Ya no se vende')
          ? 'Quita lo que se agotó para poder continuar.'
          : 'Edita o quita lo que está marcado para poder continuar.'
        : null;
  const bloqueado = motivoBloqueo !== null || faltaElMinimo;

  return (
    <Hoja
      idTitulo="t-pedido-web"
      titulo="Tu pedido"
      alCerrar={alCerrar}
      pie={
        <>
          <p className="hoja__total">
            <span>Subtotal</span>
            <strong>
              <Monto valor={subtotal} />
            </strong>
          </p>
          {faltaElMinimo ? (
            <p className="hoja__ayuda hoja__ayuda--motivo" role="status">
              Te faltan <Monto valor={faltaMinimo} /> para el delivery
            </p>
          ) : null}
          {motivoBloqueo ? (
            <p className="hoja__ayuda hoja__ayuda--motivo" role="status">
              {motivoBloqueo}
            </p>
          ) : null}
          <Link
            href={hrefContinuar}
            className="boton-principal boton-principal--centro"
            aria-disabled={bloqueado}
            onClick={(evento) => {
              if (bloqueado) evento.preventDefault();
            }}
          >
            Continuar
          </Link>
        </>
      }
    >
      {lineas.length === 0 ? (
        <p>Todavía no agregaste nada. Toca un plato de la carta para empezar.</p>
      ) : (
        <ul className="lineas">
          {lineas.map((linea) => {
            const producto = productos.get(linea.productoId);
            const problema = problemas.get(linea.clave);
            const precio = producto
              ? precioDeLinea(producto, linea.modificadorIds, linea.cantidad)
              : null;
            const opciones = producto ? nombresDeOpciones(producto, linea.modificadorIds) : [];
            const nombre = producto?.nombre ?? 'Plato que ya no está en la carta';
            const editable = producto !== undefined && problema !== 'Se agotó';
            return (
              <li key={linea.clave} className={problema ? 'linea--agotada' : undefined}>
                <div className="linea__cabecera">
                  <h3 className="linea__nombre">
                    {linea.cantidad} × {nombre}
                  </h3>
                  {precio ? (
                    <p className="precio">
                      <Monto valor={precio.total} />
                    </p>
                  ) : null}
                </div>
                {opciones.length > 0 ? (
                  <p className="linea__detalle">{opciones.join(' · ')}</p>
                ) : null}
                {linea.observacion ? (
                  <p className="linea__detalle">Indicaciones: {linea.observacion}</p>
                ) : null}
                {problema ? (
                  <p className="linea__motivo">
                    <span className="etiqueta etiqueta--error">
                      <Icono nombre="alerta" />
                      {problema}
                    </span>
                  </p>
                ) : null}
                <div className="linea__acciones">
                  {editable ? (
                    <button
                      type="button"
                      className="boton-texto"
                      aria-label={`Editar ${nombre}`}
                      onClick={() => alEditar(linea.clave)}
                    >
                      <Icono nombre="lapiz" pequeno />
                      Editar
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="boton-texto boton-texto--peligro"
                    aria-label={`Quitar ${nombre}`}
                    onClick={() => alQuitar(linea.clave)}
                  >
                    <Icono nombre="basura" pequeno />
                    Quitar
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Hoja>
  );
}
