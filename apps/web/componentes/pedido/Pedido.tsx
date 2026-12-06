'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DisponibilidadPublica, TramoHorario } from '@restaurante/contratos';
import { MAXIMO_LINEAS_PEDIDO_WEB } from '@restaurante/dominio/delivery';
import { faltaParaMinimo } from '@restaurante/dominio/delivery/montos';
import { EVENTO_DISPONIBILIDAD } from '@/lib/disponibilidad';
import { textoDeCerrado } from '@/lib/horario';
import { consultarCondicionesPedido, type CondicionesPedido } from '@/lib/condiciones';
import {
  agregarLineaCarrito,
  guardarCarrito,
  leerCarrito,
  quitarLineaCarrito,
  reemplazarLineaCarrito,
  CARRITO_VACIO,
  type CarritoGuardado,
} from '@/lib/carrito';
import { indiceDeDisponibilidad, type ProductoMesa } from '@/lib/pedido';
import { problemaDeLinea, totalDelPedido } from '@/lib/reglas';
import { HojaDeProducto } from '../comun/HojaDeProducto';
import { Monto } from '../comun/Monto';
import { AvisoBanner, type AvisoDeCarta } from './AvisoBanner';
import { BarraDePedido } from './BarraDePedido';
import { HojaDePedidoWeb } from './HojaDePedidoWeb';

type HojaAbierta =
  | null
  | { tipo: 'producto'; productoId: string; clave: string | null; desdePedido: boolean }
  | { tipo: 'pedido' };

interface Props {
  empresaSlug: string;
  sucursalSlug: string;
  /** La carta del servidor: lo que la hoja de producto necesita de cada producto (igual que el modo mesa). */
  productos: ProductoMesa[];
  /** El horario de la sucursal, para decir "Cerrado ahora · abre a las 12:00" (criterio 95) con la hora de Lima. */
  horario: readonly TramoHorario[];
}

const SIN_NO_DISPONIBLES: ReadonlySet<string> = new Set();

/** El aviso de la carta cuando `condiciones-pedido` dice que el local no recibe pedidos (criterio 95). */
function avisoDeCondiciones(
  condiciones: CondicionesPedido,
  horario: readonly TramoHorario[],
): AvisoDeCarta {
  if (condiciones.motivo === 'FUERA_DE_HORARIO') {
    return {
      tono: 'info',
      icono: 'reloj',
      titulo: textoDeCerrado(horario),
    };
  }
  return {
    tono: 'info',
    icono: 'campana-apagada',
    titulo: 'Este local no está recibiendo pedidos por la web',
  };
}

/**
 * La isla del pedido web de la carta de la sucursal (8b, criterios 95 y 96), cargada con `import()` después de la
 * primera vista (ver `CargadorPedido`). A diferencia del modo mesa (`Mesa.tsx`), no envía nada a la API: solo
 * arma el carrito y, al pulsar "Continuar", navega a `/pedido` (T37). Reusa `HojaDeProducto`, `Hoja` y `Monto` del
 * modo mesa (movidos a `componentes/comun/`) y las reglas de `lib/reglas.ts`, sin tocar su comportamiento allí.
 */
export function Pedido({ empresaSlug, sucursalSlug, productos, horario }: Props) {
  const mapa = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);

  const [carrito, setCarrito] = useState<CarritoGuardado>(CARRITO_VACIO);
  const [cargado, setCargado] = useState(false);
  const [condiciones, setCondiciones] = useState<CondicionesPedido | null>(null);
  const [hoja, setHoja] = useState<HojaAbierta>(null);
  const barra = useRef<HTMLDivElement>(null);
  const [anclaAviso, setAnclaAviso] = useState<HTMLElement | null>(null);

  // --- El carrito del navegador (criterio 96): se lee después de montar y sobrevive a una recarga. Solo se guarda
  //     de nuevo cuando de verdad cambia (agregar, editar, quitar): abrir la carta sin tocar nada no debe renovar
  //     las 24 horas de vigencia (criterio 96, decisión 19 de 008 — "24 horas después de su último cambio"). ---
  const leidoAlMontar = useRef<CarritoGuardado | null>(null);
  useEffect(() => {
    const leido = leerCarrito(empresaSlug, sucursalSlug);
    leidoAlMontar.current = leido;
    setCarrito(leido);
    setCargado(true);
  }, [empresaSlug, sucursalSlug]);
  useEffect(() => {
    if (!cargado || carrito === leidoAlMontar.current) return;
    guardarCarrito(empresaSlug, sucursalSlug, carrito);
  }, [empresaSlug, sucursalSlug, carrito, cargado]);

  // --- Dónde va el aviso de "no recibe pedidos" (criterio 95): la ancla que pintó `CartaWeb` ---
  useEffect(() => {
    setAnclaAviso(document.getElementById('pedido-aviso'));
  }, []);

  // --- Condiciones del pedido (criterio 15): se consultan una vez al montar ---
  useEffect(() => {
    let activo = true;
    const control = new AbortController();
    consultarCondicionesPedido(empresaSlug, sucursalSlug, control.signal)
      .then((c) => {
        if (activo) setCondiciones(c);
      })
      .catch(() => {
        // Sin red o una respuesta rota: no hay nada más seguro que decir, así que la carta se queda de solo
        // lectura (sin aviso ni "Agregar"), como si todavía no supiéramos.
      });
    return () => {
      activo = false;
      control.abort();
    };
  }, [empresaSlug, sucursalSlug]);

  // --- Disponibilidad en vivo (criterio 82): lo que ya escucha la isla `Disponibilidad` de la carta ---
  const [disponibilidad, setDisponibilidad] = useState<DisponibilidadPublica | null>(null);
  useEffect(() => {
    const alLlegar = (evento: Event) =>
      setDisponibilidad((evento as CustomEvent<DisponibilidadPublica>).detail);
    document.addEventListener(EVENTO_DISPONIBILIDAD, alLlegar);
    return () => document.removeEventListener(EVENTO_DISPONIBILIDAD, alLlegar);
  }, []);
  const disponibles = useMemo(() => indiceDeDisponibilidad(disponibilidad), [disponibilidad]);

  const recibePedidos = condiciones?.recibePedidos === true;

  // --- Revela los botones "Agregar" que la carta mandó ocultos, solo si el local recibe pedidos ---
  useEffect(() => {
    if (!recibePedidos) return;
    document
      .querySelectorAll<HTMLElement>('.producto__boton[hidden], .foto__mas[hidden]')
      .forEach((el) => {
        el.hidden = false;
      });
  }, [recibePedidos]);

  // --- Tocar un producto de la carta abre su hoja (igual que el modo mesa) ---
  useEffect(() => {
    if (!recibePedidos) return;
    function alTocar(evento: MouseEvent) {
      const origen =
        evento.target instanceof Element ? evento.target.closest('[data-abrir]') : null;
      const id = origen?.closest<HTMLElement>('[data-producto-id]')?.dataset.productoId;
      if (!id) return;
      setHoja({ tipo: 'producto', productoId: id, clave: null, desdePedido: false });
    }
    document.addEventListener('click', alTocar);
    return () => document.removeEventListener('click', alTocar);
  }, [recibePedidos]);

  // --- "N en tu pedido" en cada fila de la carta ---
  useEffect(() => {
    const cuenta = new Map<string, number>();
    for (const l of carrito.lineas) cuenta.set(l.productoId, (cuenta.get(l.productoId) ?? 0) + l.cantidad);
    for (const fila of document.querySelectorAll<HTMLElement>('[data-producto-id]')) {
      const etiqueta = fila.querySelector<HTMLElement>('[data-en-pedido]');
      if (!etiqueta) continue;
      const n = cuenta.get(fila.dataset.productoId ?? '') ?? 0;
      etiqueta.hidden = n === 0;
      const texto = etiqueta.querySelector('[data-cuenta]');
      if (texto && n > 0) texto.textContent = `${n} en tu pedido`;
    }
  }, [carrito.lineas]);

  // --- La barra fija mide su alto para que la carta no quede tapada ---
  const barraVisible = recibePedidos && carrito.lineas.length > 0;
  useEffect(() => {
    const elemento = barra.current;
    const carta = elemento?.closest<HTMLElement>('.carta');
    if (!elemento || !carta || typeof ResizeObserver === 'undefined') return;
    const medir = () => carta.style.setProperty('--altura-barra', `${elemento.offsetHeight}px`);
    const observador = new ResizeObserver(medir);
    observador.observe(elemento);
    medir();
    return () => observador.disconnect();
  }, [barraVisible]);

  // --- Problemas de cada línea ("Se agotó"…) y el subtotal con `totalOrden` ---
  const problemas = useMemo(() => {
    const salida = new Map<string, string>();
    for (const linea of carrito.lineas) {
      const texto = problemaDeLinea(linea, mapa.get(linea.productoId), disponibles, undefined);
      if (texto) salida.set(linea.clave, texto);
    }
    return salida;
  }, [carrito.lineas, mapa, disponibles]);
  const subtotal = useMemo(
    () => totalDelPedido(carrito.lineas, mapa, (l) => problemas.has(l.clave)),
    [carrito.lineas, mapa, problemas],
  );

  // --- Pedido mínimo (criterio 96, 11; RF-45: "solo se exige en delivery"): en el carrito todavía no se sabe qué
  //     modalidad va a elegir el cliente (eso se decide en `/pedido`, T37), así que solo se avisa y se bloquea aquí
  //     cuando el delivery es la única modalidad de la sucursal (ya se sabe, sin preguntar nada). Con ambas
  //     modalidades disponibles, no se bloquea "Continuar" por esto: `/pedido` lo vuelve a evaluar ya con la
  //     modalidad elegida, y la API lo exige de todos modos al enviar (respaldo, criterio 11). ---
  const faltaMinimo =
    condiciones?.pedidoMinimo && condiciones.envio && !condiciones.recojo
      ? faltaParaMinimo({ tipo: 'ENVIO', subtotal, minimo: condiciones.pedidoMinimo })
      : '0.00';

  const aviso = condiciones && !recibePedidos ? avisoDeCondiciones(condiciones, horario) : null;

  const producto = hoja?.tipo === 'producto' ? mapa.get(hoja.productoId) : undefined;
  const lineaEnEdicion =
    hoja?.tipo === 'producto' && hoja.clave
      ? carrito.lineas.find((l) => l.clave === hoja.clave)
      : undefined;

  const alGuardarLinea = useCallback(
    (claveEnEdicion: string | null, linea: Omit<CarritoGuardado['lineas'][number], 'clave'>) => {
      setCarrito((c) => {
        if (claveEnEdicion) return reemplazarLineaCarrito(c, claveEnEdicion, linea);
        const resultado = agregarLineaCarrito(c, linea);
        return 'carrito' in resultado ? resultado.carrito : c;
      });
    },
    [],
  );

  // Cerrar la hoja de producto vuelve a "Tu pedido" solo si se abrió desde ahí (editar); si se abrió desde una fila
  // de la carta ("Agregar"), cerrar o guardar deja la carta a la vista, igual que el modo mesa.
  const volverAl = (desdePedido: boolean): HojaAbierta => (desdePedido ? { tipo: 'pedido' } : null);

  return (
    <>
      {anclaAviso && aviso ? createPortal(<AvisoBanner aviso={aviso} />, anclaAviso) : null}

      {barraVisible ? (
        <BarraDePedido
          barraRef={barra}
          lineas={carrito.lineas.length}
          total={<Monto valor={subtotal} />}
          alAbrir={() => setHoja({ tipo: 'pedido' })}
        />
      ) : null}

      {hoja?.tipo === 'producto' && producto ? (
        <HojaDeProducto
          key={hoja.clave ?? hoja.productoId}
          producto={producto}
          noDisponibles={disponibles?.get(producto.id) ?? SIN_NO_DISPONIBLES}
          linea={lineaEnEdicion}
          lleno={carrito.lineas.length >= MAXIMO_LINEAS_PEDIDO_WEB}
          alGuardar={(linea) => {
            alGuardarLinea(hoja.clave, linea);
            setHoja(volverAl(hoja.desdePedido));
          }}
          alCerrar={() => setHoja(volverAl(hoja.desdePedido))}
        />
      ) : null}

      {hoja?.tipo === 'pedido' ? (
        <HojaDePedidoWeb
          lineas={carrito.lineas}
          productos={mapa}
          problemas={problemas}
          subtotal={subtotal}
          faltaMinimo={faltaMinimo}
          hrefContinuar={`/${empresaSlug}/${sucursalSlug}/pedido`}
          alEditar={(clave) => {
            const linea = carrito.lineas.find((l) => l.clave === clave);
            if (linea) {
              setHoja({
                tipo: 'producto',
                productoId: linea.productoId,
                clave,
                desdePedido: true,
              });
            }
          }}
          alQuitar={(clave) => setCarrito((c) => quitarLineaCarrito(c, clave))}
          alCerrar={() => setHoja(null)}
        />
      ) : null}
    </>
  );
}
