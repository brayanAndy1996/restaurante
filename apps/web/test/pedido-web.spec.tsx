import type { CartaPublica, TramoHorario } from '@restaurante/contratos';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CartaWeb } from '../componentes/CartaWeb';
import { Pedido } from '../componentes/pedido/Pedido';
import { guardarCarrito } from '../lib/carrito';
import { EVENTO_DISPONIBILIDAD } from '../lib/disponibilidad';
import type { ProductoMesa } from '../lib/pedido';

// El carrito de la carta de la sucursal (historia 008, 8b, criterios 95 y 96): el aviso cuando no recibe pedidos,
// "Agregar" en cada fila cuando sí, la barra "Tu pedido", el mínimo faltante del delivery, una línea agotada que
// bloquea "Continuar" y el carrito que sobrevive a un remontaje (recarga). Monta `Pedido` directo (sin
// `CargadorPedido`, que solo decide *cuándo* cargarlo) junto a `CartaWeb`, como lo hace la página real.

/** "S/ 36.00": el espacio del precio es un NBSP (U+00A0), así que se compara como espacio en blanco. */
const soles = (monto: string) => new RegExp(`S/\\s${monto.replace('.', '\\.')}`);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const LOMO = id(10);
const GASEOSA = id(11);

// Todos los días de 12:00 a 23:00, como S1 en `spec.md`.
const HORARIO: TramoHorario[] = Array.from({ length: 7 }, (_, i) => ({
  dia: i + 1,
  desde: '12:00',
  hasta: '23:00',
}));

const carta: CartaPublica = {
  empresa: { nombre: 'Sabor Norteño', logoUrl: null, colorPrincipal: '#CB4D29' },
  sucursal: {
    nombre: 'Miraflores',
    slug: 'miraflores',
    direccion: 'Av. Larco 345',
    horario: HORARIO,
    abiertaAhora: null,
  },
  familias: [
    {
      id: id(1),
      nombre: 'Platos',
      productos: [
        {
          id: LOMO,
          tipo: 'SIMPLE',
          nombre: 'Lomo saltado',
          descripcion: null,
          fotoUrl: null,
          precio: '36.00',
          grupos: [],
          componentes: [],
        },
        {
          id: GASEOSA,
          tipo: 'SIMPLE',
          nombre: 'Gaseosa 1 L',
          descripcion: null,
          fotoUrl: null,
          precio: '9.00',
          grupos: [],
          componentes: [],
        },
      ],
    },
  ],
};

const productos: ProductoMesa[] = carta.familias.flatMap((f) =>
  f.productos.map(({ id: pid, nombre, descripcion, fotoUrl, precio, grupos }) => ({
    id: pid,
    nombre,
    descripcion,
    fotoUrl,
    precio,
    grupos,
  })),
);

interface Condiciones {
  recibePedidos: boolean;
  motivo: 'NO_RECIBE_PEDIDOS' | 'FUERA_DE_HORARIO' | null;
  recojo: boolean;
  envio: boolean;
  pedidoMinimo: string | null;
}

let condiciones: Condiciones;
let agotados: string[];
const fetchFalso = vi.fn<typeof fetch>();

const json = (cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  agotados = [];
  fetchFalso.mockReset();
  fetchFalso.mockImplementation(async (entrada) => {
    const url = String(entrada);
    if (url.endsWith('/condiciones-pedido')) return json(condiciones);
    if (url.endsWith('/disponibilidad')) {
      return json({
        vendibles: productos
          .filter((p) => !agotados.includes(p.id))
          .map((p) => ({ id: p.id, modificadoresNoDisponibles: [] })),
      });
    }
    throw new Error(`fetch no esperado: ${url}`);
  });
  vi.stubGlobal('fetch', fetchFalso);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function montar() {
  return render(
    <>
      <CartaWeb carta={carta} empresaSlug="sabor-norteno" sucursalSlug="miraflores" />
      <Pedido
        empresaSlug="sabor-norteno"
        sucursalSlug="miraflores"
        productos={productos}
        horario={HORARIO}
      />
    </>,
  );
}

async function abrirProducto(usuario: ReturnType<typeof userEvent.setup>, nombre: RegExp) {
  await usuario.click(await screen.findByRole('button', { name: nombre }));
  return screen.findByRole('dialog');
}

async function agregarLomo(usuario: ReturnType<typeof userEvent.setup>) {
  const hoja = await abrirProducto(usuario, /^Lomo saltado, 36 soles/);
  await usuario.click(within(hoja).getByRole('button', { name: /Agregar al pedido/ }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

describe('PedidoEnCarta: cuando el local no recibe pedidos (criterio 95)', () => {
  it('fuera de horario, dice "Cerrado ahora · abre a las 12:00" y no agrega "Agregar" ni barra', async () => {
    vi.useFakeTimers();
    // Lima (UTC−5) 06:00: antes de abrir hoy a las 12:00, así que "abre a las 12:00" sin "mañana".
    vi.setSystemTime(new Date('2026-12-07T11:00:00Z'));
    condiciones = {
      recibePedidos: false,
      motivo: 'FUERA_DE_HORARIO',
      recojo: true,
      envio: false,
      pedidoMinimo: null,
    };
    montar();
    // Deja pasar la consulta de condiciones (termina en microtareas) sin depender del `setTimeout` real que usan
    // `findBy*`/`waitFor` (aquí los temporizadores están controlados).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    // La cabecera (criterio 81, historia 005) ya dice lo mismo: se busca dentro del aviso del pedido, no en toda
    // la página, para no ambiguar con ese otro texto.
    const aviso = document.getElementById('pedido-aviso');
    if (!aviso) throw new Error('se esperaba el ancla #pedido-aviso');
    expect(within(aviso).getByText('Cerrado ahora · abre a las 12:00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agregar al pedido/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Tu pedido/ })).toBeNull();
  });

  it('sin el módulo o apagado, dice que no recibe pedidos por la web', async () => {
    condiciones = {
      recibePedidos: false,
      motivo: 'NO_RECIBE_PEDIDOS',
      recojo: true,
      envio: false,
      pedidoMinimo: null,
    };
    montar();
    expect(
      await screen.findByText('Este local no está recibiendo pedidos por la web'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agregar al pedido/ })).toBeNull();
  });
});

describe('PedidoEnCarta: cuando el local recibe pedidos (criterios 95 y 96)', () => {
  beforeEach(() => {
    // Lima (UTC−5) 15:00, dentro del horario de 12:00 a 23:00: la cabecera de la carta calcula "Cerrado ahora" con el reloj, así que sin
    // fijarlo estos casos fallarían entre las 23:00 y las 12:00. Solo se congela `Date`: los temporizadores reales siguen sirviendo a
    // `findBy*`, `waitFor` y `userEvent` (`afterEach` de arriba restaura el reloj).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T20:00:00Z'));
    condiciones = {
      recibePedidos: true,
      motivo: null,
      recojo: true,
      envio: true,
      pedidoMinimo: '30.00',
    };
  });

  it('cada producto gana "Agregar" y no hay ningún aviso', async () => {
    montar();
    expect(
      await screen.findByRole('button', { name: /^Lomo saltado, 36 soles/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Gaseosa 1 L, 9 soles/ })).toBeInTheDocument();
    expect(screen.queryByText(/Cerrado ahora/)).toBeNull();
  });

  it('agregar un plato muestra la barra "Tu pedido" con la cantidad de líneas y el subtotal', async () => {
    const usuario = userEvent.setup();
    montar();
    expect(screen.queryByRole('button', { name: /Tu pedido/ })).toBeNull();
    await agregarLomo(usuario);
    const barra = await screen.findByRole('button', { name: /Tu pedido/ });
    expect(barra).toHaveTextContent('Tu pedido · 1');
    expect(barra).toHaveTextContent(soles('36.00'));
  });

  it('la hoja del pedido muestra el subtotal y "Continuar" lleva a /pedido', async () => {
    const usuario = userEvent.setup();
    montar();
    await agregarLomo(usuario);
    await usuario.click(await screen.findByRole('button', { name: /Tu pedido/ }));
    const hoja = await screen.findByRole('dialog', { name: 'Tu pedido' });
    expect(within(hoja).getByText('1 × Lomo saltado')).toBeInTheDocument();
    const continuar = within(hoja).getByRole('link', { name: 'Continuar' });
    expect(continuar).toHaveAttribute('href', '/sabor-norteno/miraflores/pedido');
    expect(continuar).toHaveAttribute('aria-disabled', 'false');
  });

  it('con solo delivery disponible, bajo el mínimo avisa "Te faltan…" y apaga "Continuar"', async () => {
    condiciones = {
      recibePedidos: true,
      motivo: null,
      recojo: false,
      envio: true,
      pedidoMinimo: '30.00',
    };
    const usuario = userEvent.setup();
    montar();
    // Gaseosa sola: "9.00", bajo el mínimo de "30.00".
    await usuario.click(await screen.findByRole('button', { name: /^Gaseosa 1 L/ }));
    const hoja1 = await screen.findByRole('dialog');
    await usuario.click(within(hoja1).getByRole('button', { name: /Agregar al pedido/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await usuario.click(await screen.findByRole('button', { name: /Tu pedido/ }));
    const hoja = await screen.findByRole('dialog', { name: 'Tu pedido' });
    expect(within(hoja).getByText(/Te faltan/)).toBeInTheDocument();
    expect(within(hoja).getByText(soles('21.00'))).toBeInTheDocument();
    expect(within(hoja).getByRole('link', { name: 'Continuar' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('con recojo y delivery disponibles, el pedido mínimo no bloquea el carrito (se decide en /pedido)', async () => {
    // beforeEach de este describe: recojo y envio en true, mínimo "30.00". Todavía no se sabe qué modalidad va a
    // elegir (RF-45: el mínimo solo se exige en delivery), así que el carrito no lo avisa ni bloquea; lo vuelve a
    // evaluar `/pedido` (T37) ya con la modalidad elegida, y la API lo exige de todos modos al enviar.
    const usuario = userEvent.setup();
    montar();
    await usuario.click(await screen.findByRole('button', { name: /^Gaseosa 1 L/ }));
    const hoja1 = await screen.findByRole('dialog');
    await usuario.click(within(hoja1).getByRole('button', { name: /Agregar al pedido/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await usuario.click(await screen.findByRole('button', { name: /Tu pedido/ }));
    const hoja = await screen.findByRole('dialog', { name: 'Tu pedido' });
    expect(within(hoja).queryByText(/Te faltan/)).toBeNull();
    expect(within(hoja).getByRole('link', { name: 'Continuar' })).toHaveAttribute(
      'aria-disabled',
      'false',
    );
  });

  it('con solo recojo disponible, el pedido mínimo no aplica', async () => {
    condiciones = {
      recibePedidos: true,
      motivo: null,
      recojo: true,
      envio: false,
      pedidoMinimo: '30.00',
    };
    const usuario = userEvent.setup();
    montar();
    await usuario.click(await screen.findByRole('button', { name: /^Gaseosa 1 L/ }));
    const hoja1 = await screen.findByRole('dialog');
    await usuario.click(within(hoja1).getByRole('button', { name: /Agregar al pedido/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await usuario.click(await screen.findByRole('button', { name: /Tu pedido/ }));
    const hoja = await screen.findByRole('dialog', { name: 'Tu pedido' });
    expect(within(hoja).queryByText(/Te faltan/)).toBeNull();
    expect(within(hoja).getByRole('link', { name: 'Continuar' })).toHaveAttribute(
      'aria-disabled',
      'false',
    );
  });

  it('una línea que se agotó queda marcada "Se agotó" y bloquea "Continuar" hasta quitarla', async () => {
    const usuario = userEvent.setup();
    montar();
    await agregarLomo(usuario);
    await usuario.click(await screen.findByRole('button', { name: /Tu pedido/ }));
    const hoja = await screen.findByRole('dialog', { name: 'Tu pedido' });
    expect(within(hoja).getByRole('link', { name: 'Continuar' })).toHaveAttribute(
      'aria-disabled',
      'false',
    );
    await usuario.click(within(hoja).getByRole('button', { name: 'Cerrar' }));

    // La isla de disponibilidad avisa (cada 15 s con la página visible, al volver a la pestaña); se simula el
    // aviso directamente, como ya hace `mesa.spec.tsx`, en vez de esperar el intervalo real.
    await act(async () => {
      document.dispatchEvent(
        new CustomEvent(EVENTO_DISPONIBILIDAD, {
          detail: { vendibles: [{ id: GASEOSA, modificadoresNoDisponibles: [] }] },
        }),
      );
    });

    await usuario.click(await screen.findByRole('button', { name: /Tu pedido/ }));
    const otraVez = await screen.findByRole('dialog', { name: 'Tu pedido' });
    expect(within(otraVez).getByText('Se agotó')).toBeInTheDocument();
    expect(within(otraVez).getByRole('link', { name: 'Continuar' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(otraVez).queryByRole('button', { name: /Editar Lomo saltado/ })).toBeNull();
  });
});

describe('PedidoEnCarta: el carrito sobrevive a una recarga (criterio 96)', () => {
  it('un carrito guardado antes de montar aparece de una vez en la barra', async () => {
    condiciones = {
      recibePedidos: true,
      motivo: null,
      recojo: true,
      envio: true,
      pedidoMinimo: null,
    };
    guardarCarrito('sabor-norteno', 'miraflores', {
      lineas: [{ clave: 'a', productoId: LOMO, modificadorIds: [], cantidad: 2, observacion: '' }],
    });
    montar();
    const barra = await screen.findByRole('button', { name: /Tu pedido/ });
    expect(barra).toHaveTextContent('Tu pedido · 1');
    expect(barra).toHaveTextContent(soles('72.00'));
  });

  it('montar sin tocar nada no renueva las 24 horas de vigencia (decisión 19 de 008)', async () => {
    condiciones = {
      recibePedidos: true,
      motivo: null,
      recojo: true,
      envio: true,
      pedidoMinimo: null,
    };
    const hace12Horas = Date.now() - 12 * 60 * 60 * 1000;
    guardarCarrito(
      'sabor-norteno',
      'miraflores',
      {
        lineas: [
          { clave: 'a', productoId: LOMO, modificadorIds: [], cantidad: 1, observacion: '' },
        ],
      },
      hace12Horas,
    );
    montar();
    await screen.findByRole('button', { name: /Tu pedido/ });
    const guardado: unknown = JSON.parse(
      localStorage.getItem('pedido:sabor-norteno/miraflores') ?? 'null',
    );
    expect((guardado as { actualizadoEn: number }).actualizadoEn).toBe(hace12Horas);
  });
});
