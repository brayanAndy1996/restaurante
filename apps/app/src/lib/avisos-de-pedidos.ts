import type { PedidoResumen } from '@restaurante/contratos';
import { useSyncExternalStore } from 'react';
import { instalarDesbloqueoDeSonido } from './avisos-de-llamados';
import { motorDeSonido } from '../modulos/cocina/sonido';
import { alRecibirEvento } from './tiempo-real';

/**
 * Aviso global de pedidos web (008, criterio 87): al recibir `pedido.nuevo`, cualquier pantalla de quien
 * gestiona pedidos muestra el banner, suena y vibra; el sonido se repite cada 30 segundos mientras queden
 * pedidos por confirmar y se detiene cuando no queda ninguno. "Silenciar 5 minutos" vale para este equipo.
 *
 * El conteo de "por confirmar" no lo decide este módulo: `AvisosDePedidos` lo alimenta con lo que ya lee de
 * `GET /pedidos` (`actualizarPorConfirmar`), así que no hay una segunda fuente de verdad sobre qué está
 * pendiente. El sonido reutiliza el `AudioContext` de los llamados (005): una vez desbloqueado con el primer
 * toque, sirve para cualquier aviso de la app.
 */

const PERIODO_DE_AVISO_MS = 30_000;
const MINUTOS_DE_SILENCIO = 5;

let porConfirmar: readonly PedidoResumen[] = [];
const oyentes = new Set<() => void>();

function ponerPorConfirmar(nuevos: readonly PedidoResumen[]): void {
  porConfirmar = nuevos;
  oyentes.forEach((oyente) => oyente());
}

function suscribir(oyente: () => void): () => void {
  oyentes.add(oyente);
  return () => oyentes.delete(oyente);
}

/** Los pedidos por confirmar, tal como los dejó la última lectura de la bandeja. */
export function usePorConfirmarDePedidos(): readonly PedidoResumen[] {
  return useSyncExternalStore(
    suscribir,
    () => porConfirmar,
    () => porConfirmar,
  );
}

/** `AvisosDePedidos` y la bandeja llaman esto con lo que acaban de leer de `GET /pedidos`. */
export function actualizarPorConfirmarDePedidos(lista: readonly PedidoResumen[]): void {
  if (
    lista.length === porConfirmar.length &&
    lista.every((p, i) => p.ordenId === porConfirmar[i]?.ordenId)
  ) {
    return;
  }
  ponerPorConfirmar(lista);
}

// --- Silenciar 5 minutos ----------------------------------------------------------------------------

const CLAVE_SILENCIO = 'restaurante.pedidos.silenciar-hasta';
const oyentesDeSilencio = new Set<() => void>();

const local = (): Storage | undefined =>
  typeof localStorage === 'undefined' ? undefined : localStorage;

/** `true` mientras el equipo esté en "Silenciar 5 minutos". */
export function silencioDePedidosActivo(ahoraMs = Date.now()): boolean {
  try {
    const hasta = Number(local()?.getItem(CLAVE_SILENCIO) ?? '0');
    return Number.isFinite(hasta) && ahoraMs < hasta;
  } catch {
    return false;
  }
}

export function silenciarPedidos(minutos = MINUTOS_DE_SILENCIO): void {
  try {
    local()?.setItem(CLAVE_SILENCIO, String(Date.now() + minutos * 60_000));
  } catch {
    // Sin almacenamiento, el silencio vale solo mientras la pantalla esté abierta (se pierde al recargar).
  }
  oyentesDeSilencio.forEach((oyente) => oyente());
}

export function useSilencioDePedidos(): boolean {
  return useSyncExternalStore(
    (oyente) => {
      oyentesDeSilencio.add(oyente);
      const alAlmacenar = (e: StorageEvent) => {
        if (e.key === null || e.key === CLAVE_SILENCIO) oyente();
      };
      window.addEventListener('storage', alAlmacenar);
      return () => {
        oyentesDeSilencio.delete(oyente);
        window.removeEventListener('storage', alAlmacenar);
      };
    },
    () => silencioDePedidosActivo(),
    () => false,
  );
}

function vibrar(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function')
      navigator.vibrate([250, 100, 250]);
  } catch {
    // El navegador no deja vibrar (iPhone, o sin gesto previo): el aviso se ve igual.
  }
}

function avisar(): void {
  if (porConfirmar.length === 0 || silencioDePedidosActivo()) return;
  motorDeSonido().avisar();
  vibrar();
}

/**
 * Instala el aviso sonoro repetido mientras haya pedidos por confirmar: suena al llegar `pedido.nuevo` y
 * cada 30 segundos mientras `porConfirmar` no esté vacío; se detiene en cuanto queda vacío. Devuelve cómo
 * desinstalarlo.
 */
export function instalarAvisosDePedidos(): () => void {
  const quitarDesbloqueo = instalarDesbloqueoDeSonido();
  let temporizador: ReturnType<typeof setInterval> | null = null;

  function reprogramar(): void {
    if (temporizador !== null) {
      clearInterval(temporizador);
      temporizador = null;
    }
    if (porConfirmar.length > 0) temporizador = setInterval(avisar, PERIODO_DE_AVISO_MS);
  }

  const dejarDeOirCambios = suscribir(reprogramar);
  const dejarDeOirEventos = alRecibirEvento((nombre) => {
    if (nombre === 'pedido.nuevo') avisar();
  });
  reprogramar();

  return () => {
    dejarDeOirCambios();
    dejarDeOirEventos();
    quitarDesbloqueo();
    if (temporizador !== null) clearInterval(temporizador);
  };
}
