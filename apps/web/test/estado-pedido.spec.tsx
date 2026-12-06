import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EstadoDelPedido, INTERVALO_ESTADO_PEDIDO_MS } from '../componentes/pedido/EstadoDelPedido';
import { VolverALaCarta } from '../componentes/pedido/VolverALaCarta';
import PedidoNoEncontrado from '../app/[empresa]/[sucursal]/pedido/[id]/not-found';
import { obtenerEstadoPedido } from '../lib/api-servidor';
import {
  esEstadoFinal,
  minutosHastaVencer,
  type EstadoDelPedido as Estado,
  type EstadoPedido,
} from '../lib/estado-pedido';
import { guardarResumenWhatsapp, leerResumenWhatsapp } from '../lib/pedido-web';

// La página del estado del pedido web (historia 008, 8b, criterios 99 y 100): los cinco textos exactos, el botón de
// WhatsApp solo mientras espera, la consulta al montar, cada 15 segundos y al volver a la pestaña, y que deja de
// consultar cuando el estado ya es final. Monta `EstadoDelPedido` directo (la página del servidor solo le pasa el
// estado y la hora) y cambia `fetch` por uno de mentira.

let rutaActual = '/sabor-norteno/miraflores/pedido/00000000-0000-4000-8000-000000000404';
vi.mock('next/navigation', () => ({ usePathname: () => rutaActual }));

const EMPRESA = 'sabor-norteno';
const SUCURSAL = 'miraflores';
const ID = '00000000-0000-4000-8000-000000000001';
const AHORA = Date.UTC(2026, 11, 6, 15, 0, 0);
const CONSULTO = 'https://wa.me/51987111000?text=Hola%2C%20consulto%20por%20mi%20pedido%201';
const RESUMEN =
  'https://wa.me/51987111000?text=Hola%2C%20quiero%20hacer%20un%20pedido%3A%202%20x%20Combo';

const pedido = (cambios: Partial<EstadoPedido> = {}): EstadoPedido => ({
  id: ID,
  numero: 1,
  estado: 'PENDIENTE',
  venceEn: new Date(AHORA + 25 * 60_000).toISOString(),
  tiempoEstimadoMinutos: null,
  whatsappUrl: CONSULTO,
  ...cambios,
});

/** La respuesta del estado público tal como la manda la API. */
const deLaApi = (cambios: Partial<EstadoPedido> = {}) => {
  const { whatsappUrl, ...resto } = pedido(cambios);
  return new Response(
    JSON.stringify({ ...resto, tipo: 'ENVIO', total: '54.80', whatsapp: { url: whatsappUrl } }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
};

function montar(inicial: EstadoPedido = pedido()) {
  return render(
    <EstadoDelPedido
      empresaSlug={EMPRESA}
      sucursalSlug={SUCURSAL}
      inicial={inicial}
      ahoraDelServidor={AHORA}
      hrefCarta={`/${EMPRESA}/${SUCURSAL}`}
    />,
  );
}

const fetchMock = vi.fn();
const llamadas = () => fetchMock.mock.calls.length;

/** Deja correr las promesas pendientes (la consulta y el `setState` que sigue) sin mover el reloj. */
const asentar = () => act(async () => {});

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(deLaApi()));
  vi.stubGlobal('fetch', fetchMock);
  vi.useFakeTimers({
    toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'],
  });
  vi.setSystemTime(AHORA);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

const avanzar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function cambiarVisibilidad(estado: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: estado });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('los cinco estados, con sus textos (criterio 100)', () => {
  const casos: [Estado, Partial<EstadoPedido>, string][] = [
    ['PENDIENTE', {}, 'Esperando confirmación del local · vence en 25 min'],
    ['CONFIRMADO', { tiempoEstimadoMinutos: 40 }, '¡Confirmado! Estará listo en unos 40 minutos'],
    ['RECHAZADO', {}, 'El local no pudo aceptar tu pedido. Escríbele por WhatsApp'],
    ['VENCIDO', {}, 'El local no confirmó a tiempo. Escríbele por WhatsApp o vuelve a pedir'],
    ['ANULADO', {}, 'Tu pedido fue anulado'],
  ];

  it.each(casos)('%s', async (estado, cambios, texto) => {
    fetchMock.mockImplementation(() => Promise.resolve(deLaApi({ estado, ...cambios })));
    montar(pedido({ estado, ...cambios }));
    await asentar();
    expect(screen.getByRole('status')).toHaveTextContent(new RegExp(`^${texto}$`));
  });

  it('confirmado sin tiempo estimado no inventa uno', () => {
    montar(pedido({ estado: 'CONFIRMADO', tiempoEstimadoMinutos: null }));
    expect(screen.getByText('¡Confirmado! Ya lo estamos preparando')).toBeInTheDocument();
  });

  it('confirmado con un solo minuto dice "1 minuto"', () => {
    montar(pedido({ estado: 'CONFIRMADO', tiempoEstimadoMinutos: 1 }));
    expect(screen.getByText('¡Confirmado! Estará listo en 1 minuto')).toBeInTheDocument();
  });

  it('los minutos que faltan salen de `venceEn` y se redondean hacia arriba', () => {
    montar(pedido({ venceEn: new Date(AHORA + 4 * 60_000 + 1_000).toISOString() }));
    expect(
      screen.getByText('Esperando confirmación del local · vence en 5 min'),
    ).toBeInTheDocument();
  });

  it('con el plazo ya cumplido espera sin decir un tiempo', () => {
    montar(pedido({ venceEn: new Date(AHORA - 5_000).toISOString() }));
    expect(screen.getByText('Esperando confirmación del local')).toBeInTheDocument();
  });

  it('el estado se anuncia a quien usa un lector de pantalla y trae un icono, nunca solo color', () => {
    montar();
    const aviso = screen.getByRole('status');
    expect(aviso.querySelector('svg')).not.toBeNull();
    expect(aviso).toHaveClass('aviso--info');
  });

  it('ninguno dice "mozo" ni muestra un código', () => {
    for (const [estado, cambios] of casos) {
      const { container, unmount } = montar(pedido({ estado, ...cambios }));
      expect(container.textContent).not.toMatch(/mozo|PENDIENTE|RECHAZADO|VENCIDO|ANULADO/);
      unmount();
    }
  });
});

describe('WhatsApp (criterio 99)', () => {
  it('pendiente: la explicación y el botón "Enviar por WhatsApp" abren el enlace con un toque, en otra pestaña', () => {
    montar();
    expect(
      screen.getByText('Para confirmarlo, envíanos el resumen por WhatsApp'),
    ).toBeInTheDocument();
    const boton = screen.getByRole('link', { name: 'Enviar por WhatsApp' });
    expect(boton).toHaveAttribute('href', CONSULTO);
    expect(boton).toHaveAttribute('target', '_blank');
    expect(boton).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('el resumen de lo que el cliente acaba de enviar sustituye al enlace del estado en el botón principal', async () => {
    guardarResumenWhatsapp(EMPRESA, SUCURSAL, ID, RESUMEN);
    montar();
    await asentar();
    expect(screen.getByRole('link', { name: 'Enviar por WhatsApp' })).toHaveAttribute(
      'href',
      RESUMEN,
    );
    // "Escribir al local" sigue con el enlace del estado.
    expect(screen.getByRole('link', { name: 'Escribir al local' })).toHaveAttribute(
      'href',
      CONSULTO,
    );
  });

  it('el resumen guardado de otro pedido no se usa', async () => {
    guardarResumenWhatsapp(EMPRESA, SUCURSAL, '00000000-0000-4000-8000-000000000002', RESUMEN);
    montar();
    await asentar();
    expect(screen.getByRole('link', { name: 'Enviar por WhatsApp' })).toHaveAttribute(
      'href',
      CONSULTO,
    );
  });

  it('un enlace guardado que no es de wa.me no se toma por bueno', () => {
    sessionStorage.setItem(
      `pedido-whatsapp:${EMPRESA}/${SUCURSAL}`,
      JSON.stringify({ id: ID, url: 'javascript:alert(1)' }),
    );
    expect(leerResumenWhatsapp(EMPRESA, SUCURSAL, ID)).toBeNull();
    guardarResumenWhatsapp(EMPRESA, SUCURSAL, ID, 'https://otro.sitio/wa.me/51987111000?text=x');
    expect(leerResumenWhatsapp(EMPRESA, SUCURSAL, ID)).toBeNull();
  });

  it('nunca se abre solo: no hay ninguna apertura al cargar', async () => {
    const abrir = vi.fn();
    vi.stubGlobal('open', abrir);
    montar();
    await avanzar(INTERVALO_ESTADO_PEDIDO_MS * 2);
    expect(abrir).not.toHaveBeenCalled();
  });

  it.each(['CONFIRMADO', 'RECHAZADO', 'VENCIDO', 'ANULADO'] as const)(
    '%s: ya no hay botón principal ni explicación, pero "Escribir al local" sigue',
    (estado) => {
      montar(pedido({ estado }));
      expect(screen.queryByRole('link', { name: 'Enviar por WhatsApp' })).not.toBeInTheDocument();
      expect(screen.queryByText(/envíanos el resumen/)).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Escribir al local' })).toHaveAttribute(
        'href',
        CONSULTO,
      );
    },
  );

  it('"Escribir al local" siempre está, también esperando', () => {
    montar();
    expect(screen.getByRole('link', { name: 'Escribir al local' })).toHaveAttribute(
      'href',
      CONSULTO,
    );
  });

  it('un local sin WhatsApp no muestra botones que no llevan a ningún lado', () => {
    montar(pedido({ whatsappUrl: '' }));
    expect(
      screen.queryByRole('link', { name: /WhatsApp|Escribir al local/ }),
    ).not.toBeInTheDocument();
  });

  it('vencido ofrece volver a pedir, hacia la carta', () => {
    montar(pedido({ estado: 'VENCIDO' }));
    expect(screen.getByRole('link', { name: 'Volver a pedir' })).toHaveAttribute(
      'href',
      '/sabor-norteno/miraflores',
    );
  });

  it('los demás estados no ofrecen volver a pedir', () => {
    montar(pedido({ estado: 'RECHAZADO' }));
    expect(screen.queryByRole('link', { name: 'Volver a pedir' })).not.toBeInTheDocument();
  });
});

describe('la consulta del estado (criterio 100)', () => {
  it('pregunta al montar, a la dirección del pedido y sin guardar nada', async () => {
    montar();
    await asentar();
    expect(llamadas()).toBe(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`http://api.publica/publico/cartas/${EMPRESA}/${SUCURSAL}/pedidos/${ID}`);
    expect(init.cache).toBe('no-store');
    expect(init.credentials).toBe('omit');
  });

  it('mientras siga pendiente pregunta cada 15 segundos y recalcula los minutos', async () => {
    montar();
    await asentar();
    expect(screen.getByText(/vence en 25 min/)).toBeInTheDocument();

    await avanzar(INTERVALO_ESTADO_PEDIDO_MS);
    expect(llamadas()).toBe(2);
    await avanzar(INTERVALO_ESTADO_PEDIDO_MS);
    expect(llamadas()).toBe(3);
    // 30 segundos después: 24 min 30 s, redondeado hacia arriba.
    expect(screen.getByText(/vence en 25 min/)).toBeInTheDocument();
    await avanzar(30_000);
    expect(screen.getByText(/vence en 24 min/)).toBeInTheDocument();
  });

  it('al pasar a confirmado lo dice y deja de preguntar', async () => {
    montar();
    await asentar();
    fetchMock.mockImplementation(() =>
      Promise.resolve(deLaApi({ estado: 'CONFIRMADO', tiempoEstimadoMinutos: 40 })),
    );
    await avanzar(INTERVALO_ESTADO_PEDIDO_MS);
    expect(screen.getByRole('status')).toHaveTextContent(
      '¡Confirmado! Estará listo en unos 40 minutos',
    );
    expect(screen.queryByRole('link', { name: 'Enviar por WhatsApp' })).not.toBeInTheDocument();

    const hasta = llamadas();
    await avanzar(INTERVALO_ESTADO_PEDIDO_MS * 4);
    expect(llamadas()).toBe(hasta);
  });

  it.each(['RECHAZADO', 'VENCIDO', 'ANULADO'] as const)(
    'si ya llega %s del servidor no pregunta nunca más, ni al volver a la pestaña',
    async (estado) => {
      montar(pedido({ estado }));
      await avanzar(INTERVALO_ESTADO_PEDIDO_MS * 3);
      cambiarVisibilidad('hidden');
      cambiarVisibilidad('visible');
      await asentar();
      expect(llamadas()).toBe(0);
    },
  );

  it('confirmado no repite cada 15 segundos', async () => {
    montar(pedido({ estado: 'CONFIRMADO', tiempoEstimadoMinutos: 40 }));
    await avanzar(INTERVALO_ESTADO_PEDIDO_MS * 4);
    expect(llamadas()).toBe(0);
  });

  it('al volver a la pestaña pregunta de inmediato, y escondida no pregunta', async () => {
    montar();
    await asentar();
    expect(llamadas()).toBe(1);

    cambiarVisibilidad('hidden');
    await avanzar(INTERVALO_ESTADO_PEDIDO_MS * 3);
    expect(llamadas()).toBe(1);

    cambiarVisibilidad('visible');
    await asentar();
    expect(llamadas()).toBe(2);
  });

  it('un pedido confirmado que se anuló se entera al volver a la pestaña', async () => {
    montar(pedido({ estado: 'CONFIRMADO', tiempoEstimadoMinutos: 40 }));
    fetchMock.mockImplementation(() => Promise.resolve(deLaApi({ estado: 'ANULADO' })));
    cambiarVisibilidad('hidden');
    cambiarVisibilidad('visible');
    await asentar();
    expect(screen.getByRole('status')).toHaveTextContent('Tu pedido fue anulado');
  });

  it('sin red conserva lo último, lo dice con palabras y vuelve a intentar', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    montar();
    await asentar();
    expect(
      screen.getByText('Esperando confirmación del local · vence en 25 min'),
    ).toBeInTheDocument();
    expect(screen.getByText('Sin conexión. Seguimos intentando.')).toBeInTheDocument();

    fetchMock.mockImplementation(() => Promise.resolve(deLaApi()));
    await avanzar(INTERVALO_ESTADO_PEDIDO_MS);
    expect(screen.queryByText('Sin conexión. Seguimos intentando.')).not.toBeInTheDocument();
  });

  it('un 404 no es una falla de red: lo dice distinto y deja de reintentar', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ codigo: 'NO_ENCONTRADO' }), { status: 404 })),
    );
    montar();
    await asentar();
    expect(
      screen.getByText('No encontramos tu pedido. Escríbele al local por WhatsApp.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Sin conexión. Seguimos intentando.')).not.toBeInTheDocument();

    const llamadasTrasEl404 = llamadas();
    await avanzar(INTERVALO_ESTADO_PEDIDO_MS * 4);
    expect(llamadas()).toBe(llamadasTrasEl404);
  });

  it('una respuesta ilegible no cambia lo que se ve', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ estado: 'OTRA_COSA' }), { status: 200 })),
    );
    montar();
    await asentar();
    expect(screen.getByText(/Esperando confirmación del local/)).toBeInTheDocument();
  });

  it('al salir de la página se cancela lo que queda', async () => {
    const { unmount } = montar();
    await asentar();
    unmount();
    const hasta = llamadas();
    await avanzar(INTERVALO_ESTADO_PEDIDO_MS * 3);
    cambiarVisibilidad('hidden');
    cambiarVisibilidad('visible');
    expect(llamadas()).toBe(hasta);
  });
});

describe('ayudas de lib/estado-pedido', () => {
  it('solo pendiente no es final', () => {
    expect(esEstadoFinal('PENDIENTE')).toBe(false);
    for (const estado of ['CONFIRMADO', 'RECHAZADO', 'VENCIDO', 'ANULADO'] as const) {
      expect(esEstadoFinal(estado)).toBe(true);
    }
  });

  it('los minutos hasta vencer nunca son negativos ni NaN', () => {
    expect(minutosHastaVencer(new Date(AHORA + 60_001).toISOString(), AHORA)).toBe(2);
    expect(minutosHastaVencer(new Date(AHORA - 1).toISOString(), AHORA)).toBe(0);
    expect(minutosHastaVencer('no es una fecha', AHORA)).toBe(0);
  });
});

describe('un pedido que no existe (criterio 100)', () => {
  it('lo dice en palabras, sin un código, y vuelve a la carta de esta sucursal', () => {
    rutaActual = `/${EMPRESA}/${SUCURSAL}/pedido/00000000-0000-4000-8000-000000000404`;
    render(<PedidoNoEncontrado />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'No encontramos ese pedido.' }),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/404|NO_ENCONTRADO/);
    expect(screen.getByRole('link', { name: 'Ver la carta' })).toHaveAttribute(
      'href',
      `/${EMPRESA}/${SUCURSAL}`,
    );
  });

  it('sin forma de dirección de carta, el enlace va al inicio', () => {
    rutaActual = '/';
    render(<VolverALaCarta />);
    expect(screen.getByRole('link', { name: 'Ver la carta' })).toHaveAttribute('href', '/');
  });
});

describe('obtenerEstadoPedido (el servidor)', () => {
  beforeEach(() => vi.useRealTimers());

  it('lee el estado sin guardarlo y valida la forma con el contrato', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(deLaApi({ estado: 'CONFIRMADO', tiempoEstimadoMinutos: 40 })),
    );
    const estado = await obtenerEstadoPedido(EMPRESA, SUCURSAL, ID);
    expect(estado?.estado).toBe('CONFIRMADO');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`http://api.interna/publico/cartas/${EMPRESA}/${SUCURSAL}/pedidos/${ID}`);
    expect(init.cache).toBe('no-store');
  });

  it('un 404 de la API (no existe, o es de otra sucursal) es null', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ codigo: 'NO_ENCONTRADO' }), { status: 404 })),
    );
    await expect(obtenerEstadoPedido(EMPRESA, SUCURSAL, ID)).resolves.toBeNull();
  });

  it('un id con forma imposible no llega a la API', async () => {
    await expect(obtenerEstadoPedido(EMPRESA, SUCURSAL, '../etc')).resolves.toBeNull();
    await expect(obtenerEstadoPedido(EMPRESA, SUCURSAL, 'abc')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rechaza una respuesta con datos de más (esquema estricto)', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            id: ID,
            numero: 1,
            tipo: 'ENVIO',
            estado: 'PENDIENTE',
            venceEn: new Date(AHORA).toISOString(),
            total: '54.80',
            tiempoEstimadoMinutos: null,
            whatsapp: { url: CONSULTO },
            motivoDelRechazo: 'Se agotó',
          }),
        ),
      ),
    );
    await expect(obtenerEstadoPedido(EMPRESA, SUCURSAL, ID)).rejects.toThrow();
  });
});
