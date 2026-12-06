import type { CondicionesPedido } from '@restaurante/contratos';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FormularioPedido,
  type ProductoDeFormulario,
} from '../componentes/pedido/FormularioPedido';
import { guardarCarrito, leerCarrito } from '../lib/carrito';
import {
  guardarCliente,
  leerCliente,
  leerEnvioPendiente,
  leerResumenWhatsapp,
  leerUltimoPedido,
} from '../lib/pedido-web';

// La página de datos del pedido web (historia 008, 8b, criterios 97, 98 y 104): la modalidad, los campos y su
// validación, el resumen y el pedido mínimo con la modalidad elegida, el consentimiento, "Recordar mis datos", el
// envío con el mismo `id` hasta una respuesta final y las palabras de cada código de rechazo. Monta `FormularioPedido`
// directo (la página del servidor solo le pasa las condiciones y los platos) y cambia `fetch` por uno de mentira.

const empujar = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: empujar }) }));

const EMPRESA = 'sabor-norteno';
const SUCURSAL = 'miraflores';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const COMBO = id(10);
const GASEOSA = id(11);
const LOMO = id(12);

const PRODUCTOS: ProductoDeFormulario[] = [
  { id: COMBO, nombre: 'Combo hamburguesa', precio: '22.90', grupos: [] },
  { id: GASEOSA, nombre: 'Gaseosa 1 L', precio: '9.00', grupos: [] },
  { id: LOMO, nombre: 'Lomo saltado', precio: '28.00', grupos: [] },
];

const CONDICIONES: CondicionesPedido = {
  recibePedidos: true,
  motivo: null,
  recojo: true,
  envio: true,
  costoEnvio: {
    modo: 'POR_DISTRITO',
    fijo: null,
    distritos: [
      { nombre: 'Miraflores', costo: '5.00' },
      { nombre: 'San Isidro', costo: '7.00' },
      { nombre: 'Surquillo', costo: '6.00' },
    ],
  },
  pedidoMinimo: '30.00',
  formasPago: ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'],
  tiempoEstimadoMinutos: 40,
};

const TEXTO =
  'Acepto que Sabor Norteño use mis datos para atender este pedido y recordarlos en mis próximos pedidos, según su política de privacidad.';

/** El pedido W1 de `spec.md`: Combo hamburguesa × 2 (`"45.80"`) y Gaseosa 1 L × 1 (`"9.00"`): subtotal `"54.80"`. */
const LINEAS_W1 = [
  { clave: 'a', productoId: COMBO, modificadorIds: [], cantidad: 2, observacion: '' },
  { clave: 'b', productoId: GASEOSA, modificadorIds: [], cantidad: 1, observacion: '' },
];

const soles = (monto: string) => new RegExp(`S/\\s${monto.replace('.', '\\.')}`);

function montar(
  opciones: {
    condiciones?: Partial<CondicionesPedido>;
    lineas?: typeof LINEAS_W1;
    politicaUrl?: string | null;
  } = {},
) {
  guardarCarrito(EMPRESA, SUCURSAL, { lineas: opciones.lineas ?? LINEAS_W1 });
  return render(
    <FormularioPedido
      empresaSlug={EMPRESA}
      sucursalSlug={SUCURSAL}
      textoConsentimiento={TEXTO}
      largoNota={140}
      condiciones={{ ...CONDICIONES, ...opciones.condiciones }}
      productos={PRODUCTOS}
      politicaUrl={
        opciones.politicaUrl === undefined ? 'https://sabor.pe/privacidad' : opciones.politicaUrl
      }
    />,
  );
}

/** Espera a que se descarguen los cálculos con `decimal.js` (el resumen deja de decir "Calculando"). */
const esperarCalculos = () => screen.findByText('Subtotal');

async function llenarW1(user: UserEvent, { consentir = true } = {}) {
  await esperarCalculos();
  await user.click(screen.getByRole('radio', { name: /Delivery/ }));
  await user.type(screen.getByLabelText('Tu nombre'), 'Rosa Quispe');
  await user.type(screen.getByLabelText('Tu celular'), '987111222');
  await user.type(screen.getByLabelText('Dirección'), 'Av. Larco 345, dpto. 502');
  await user.type(screen.getByLabelText('Referencia'), 'Frente al parque');
  await user.click(screen.getByRole('radio', { name: /Miraflores/ }));
  await user.click(screen.getByRole('radio', { name: 'Efectivo' }));
  await user.type(screen.getByLabelText(/¿Con cuánto pagas?/), '100');
  if (consentir) await user.click(screen.getByRole('checkbox', { name: /Acepto que/ }));
}

const botonEnviar = () =>
  screen.getByRole('button', { name: /Enviar pedido|Enviando|Pedido enviado/ });

function respuesta(estado: number, cuerpo: unknown) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'content-type': 'application/json' },
  });
}
const WHATSAPP_RESUMEN = 'https://wa.me/51987111000?text=Hola%2C%20quiero%20hacer%20un%20pedido';
const CREADO = (idPedido = id(900)) =>
  respuesta(201, {
    id: idPedido,
    numero: 1,
    estado: 'PENDIENTE',
    whatsapp: { url: WHATSAPP_RESUMEN },
  });
const ERROR = (estado: number, codigo: string, extra: Record<string, unknown> = {}) =>
  respuesta(estado, { codigo, mensaje: `API: ${codigo}`, ...extra });

const cuerposEnviados = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map(
    ([, init]) => JSON.parse((init as RequestInit).body as string) as Record<string, unknown>,
  );

describe('FormularioPedido', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    empujar.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('lo que se ve', () => {
    it('sin nada en el carrito no hay formulario: dice que está vacío y vuelve a la carta', async () => {
      montar({ lineas: [] });
      expect(await screen.findByText('Tu pedido está vacío')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ver la carta' })).toHaveAttribute(
        'href',
        `/${EMPRESA}/${SUCURSAL}`,
      );
      expect(screen.queryByRole('button', { name: 'Enviar pedido' })).not.toBeInTheDocument();
    });

    it('con las dos modalidades hay que elegir: nadie queda elegido de antemano', async () => {
      montar();
      await esperarCalculos();
      const recoger = screen.getByRole('radio', { name: 'Para recoger' });
      const delivery = screen.getByRole('radio', { name: 'Delivery' });
      expect(recoger).not.toBeChecked();
      expect(delivery).not.toBeChecked();
      // Sin delivery elegido, no se piden la dirección ni el distrito.
      expect(screen.queryByLabelText('Dirección')).not.toBeInTheDocument();
      await userEvent.click(delivery);
      expect(screen.getByLabelText('Dirección')).toBeInTheDocument();
      expect(screen.getByLabelText('Referencia')).toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'Distrito' })).toBeInTheDocument();
      await userEvent.click(recoger);
      expect(screen.queryByLabelText('Dirección')).not.toBeInTheDocument();
    });

    it('con una sola modalidad el paso se omite y el formulario arranca ya decidido', async () => {
      montar({ condiciones: { envio: false } });
      await esperarCalculos();
      expect(screen.queryByRole('radio', { name: 'Para recoger' })).not.toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: 'Delivery' })).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Tus datos para recoger' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Dirección')).not.toBeInTheDocument();
    });

    it('solo delivery: arranca con la dirección a la vista y sin elegir', async () => {
      montar({ condiciones: { recojo: false } });
      await esperarCalculos();
      expect(
        screen.getByRole('heading', { name: 'Tus datos para el delivery' }),
      ).toBeInTheDocument();
      expect(screen.getByLabelText('Dirección')).toBeInTheDocument();
    });

    it('las formas de pago son las de la sucursal, y "¿Con cuánto pagas?" solo aparece con efectivo', async () => {
      montar({ condiciones: { formasPago: ['EFECTIVO', 'YAPE'] } });
      await esperarCalculos();
      const pago = screen.getByRole('group', { name: 'Forma de pago' });
      expect(
        within(pago)
          .getAllByRole('radio')
          .map((r) => r.closest('label')?.textContent),
      ).toEqual(['Efectivo', 'Yape']);
      expect(screen.queryByLabelText(/¿Con cuánto pagas?/)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('radio', { name: 'Efectivo' }));
      expect(screen.getByLabelText(/¿Con cuánto pagas?/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('radio', { name: 'Yape' }));
      expect(screen.queryByLabelText(/¿Con cuánto pagas?/)).not.toBeInTheDocument();
    });

    it('"¿Necesitas factura?" revela el RUC', async () => {
      montar();
      await esperarCalculos();
      expect(screen.queryByLabelText('RUC')).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('checkbox', { name: '¿Necesitas factura?' }));
      expect(screen.getByLabelText('RUC')).toHaveAttribute('inputmode', 'numeric');
    });

    it('con más de ocho distritos la lista es un menú desplegable, no sesenta opciones', async () => {
      const muchos = Array.from({ length: 12 }, (_, i) => ({
        nombre: `Distrito ${i + 1}`,
        costo: '5.00',
      }));
      montar({
        condiciones: {
          recojo: false,
          costoEnvio: { modo: 'POR_DISTRITO', fijo: null, distritos: muchos },
        },
      });
      await esperarCalculos();
      const menu = screen.getByLabelText('Distrito');
      expect(menu.tagName).toBe('SELECT');
      expect(within(menu).getAllByRole('option')).toHaveLength(13);
    });

    it('con el envío fijo o a coordinar no se pregunta el distrito', async () => {
      montar({
        condiciones: { recojo: false, costoEnvio: { modo: 'FIJO', fijo: '4.00', distritos: [] } },
      });
      await esperarCalculos();
      expect(screen.queryByRole('group', { name: 'Distrito' })).not.toBeInTheDocument();
    });
  });

  describe('el resumen', () => {
    it('subtotal, envío por distrito, total y vuelto salen de packages/dominio (W1: 54.80 + 5.00 = 59.80, vuelto 40.20)', async () => {
      montar();
      const user = userEvent.setup();
      await llenarW1(user);
      const resumen = screen.getByRole('heading', { name: 'Tu pedido' }).closest('section')!;
      const filas = Object.fromEntries(
        within(resumen)
          .getAllByRole('term')
          .map((dt) => [dt.textContent, dt.nextElementSibling?.textContent ?? '']),
      );
      expect(filas['Subtotal']).toMatch(soles('54.80'));
      expect(filas['Envío']).toMatch(soles('5.00'));
      expect(filas['Total']).toMatch(soles('59.80'));
      expect(filas['Vuelto']).toMatch(soles('40.20'));
    });

    it('el envío dice "a coordinar" en letra cuando todavía no tiene monto, y entonces no promete vuelto', async () => {
      montar({
        condiciones: {
          recojo: false,
          costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
        },
      });
      const user = userEvent.setup();
      await esperarCalculos();
      await user.click(screen.getByRole('radio', { name: 'Efectivo' }));
      await user.type(screen.getByLabelText(/¿Con cuánto pagas?/), '100');
      const resumen = screen.getByRole('heading', { name: 'Tu pedido' }).closest('section')!;
      expect(within(resumen).getByText('Envío').nextElementSibling).toHaveTextContent(
        'a coordinar',
      );
      expect(within(resumen).queryByText('Vuelto')).not.toBeInTheDocument();
      expect(within(resumen).getByText('Total').nextElementSibling?.textContent).toMatch(
        soles('54.80'),
      );
    });

    it('con POR_DISTRITO y sin distrito elegido dice "elige tu distrito", no un monto', async () => {
      montar();
      const user = userEvent.setup();
      await esperarCalculos();
      await user.click(screen.getByRole('radio', { name: 'Delivery' }));
      const resumen = screen.getByRole('heading', { name: 'Tu pedido' }).closest('section')!;
      expect(within(resumen).getByText('Envío').nextElementSibling).toHaveTextContent(
        'elige tu distrito',
      );
    });

    it('un recojo no tiene fila de envío', async () => {
      montar();
      const user = userEvent.setup();
      await esperarCalculos();
      await user.click(screen.getByRole('radio', { name: 'Para recoger' }));
      const resumen = screen.getByRole('heading', { name: 'Tu pedido' }).closest('section')!;
      expect(within(resumen).queryByText('Envío')).not.toBeInTheDocument();
    });
  });

  describe('el pedido mínimo con la modalidad elegida', () => {
    const SOLO_GASEOSAS = [
      { clave: 'g', productoId: GASEOSA, modificadorIds: [], cantidad: 2, observacion: '' },
    ];

    it('en delivery falta: lo dice con lo que falta y no deja enviar', async () => {
      montar({ lineas: SOLO_GASEOSAS });
      const user = userEvent.setup();
      await llenarW1(user);
      const aviso = screen.getByText(/pedido mínimo para delivery es/).closest('p')!;
      expect(aviso).toHaveTextContent(soles('30.00'));
      expect(aviso).toHaveTextContent(soles('12.00'));
      expect(botonEnviar()).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByText(/pedido mínimo del delivery/)).toBeInTheDocument();
    });

    it('en recojo el mismo carrito sí se puede enviar: el mínimo solo se exige en delivery', async () => {
      montar({ lineas: SOLO_GASEOSAS });
      const user = userEvent.setup();
      await esperarCalculos();
      await user.click(screen.getByRole('radio', { name: 'Delivery' }));
      expect(screen.getByText(/pedido mínimo para delivery es/)).toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: 'Para recoger' }));
      expect(screen.queryByText(/pedido mínimo para delivery es/)).not.toBeInTheDocument();
      await user.type(screen.getByLabelText('Tu nombre'), 'Juan Pérez');
      await user.type(screen.getByLabelText('Tu celular'), '912345678');
      await user.click(screen.getByRole('radio', { name: 'Yape' }));
      await user.click(screen.getByRole('checkbox', { name: /Acepto que/ }));
      expect(botonEnviar()).toHaveAttribute('aria-disabled', 'false');
    });
  });

  describe('qué falta y cuándo se avisa', () => {
    it('el botón apagado siempre dice por qué', async () => {
      montar();
      const user = userEvent.setup();
      await esperarCalculos();
      expect(botonEnviar()).toHaveAttribute('aria-disabled', 'true');
      expect(
        screen.getByText('Revisa cómo quieres tu pedido, tu nombre, tu celular y cómo pagas.'),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: 'Para recoger' }));
      await user.type(screen.getByLabelText('Tu nombre'), 'Juan');
      expect(screen.getByText('Revisa tu celular y cómo pagas.')).toBeInTheDocument();
    });

    it('el consentimiento sin marcar es el único motivo cuando todo lo demás está completo', async () => {
      montar();
      const user = userEvent.setup();
      await llenarW1(user, { consentir: false });
      expect(botonEnviar()).toHaveAttribute('aria-disabled', 'true');
      expect(
        screen.getByText('Acepta el uso de tus datos para enviar tu pedido.'),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('checkbox', { name: /Acepto que/ }));
      expect(botonEnviar()).toHaveAttribute('aria-disabled', 'false');
    });

    it('el error de un campo sale junto a él, enlazado con aria-describedby, cuando el cliente pasa de largo', async () => {
      montar();
      const user = userEvent.setup();
      await esperarCalculos();
      const celular = screen.getByLabelText('Tu celular');
      expect(screen.queryByText('Escribe un celular de 9 dígitos')).not.toBeInTheDocument();
      await user.type(celular, '98711');
      await user.tab();
      const error = await screen.findByText('Escribe un celular de 9 dígitos');
      expect(error.closest('p')).toHaveAttribute('aria-live', 'polite');
      expect(celular).toHaveAttribute('aria-invalid', 'true');
      expect(celular.getAttribute('aria-describedby')).toContain(error.closest('p')!.id);
    });

    it('al pulsar "Enviar pedido" con algo pendiente muestra todos los errores y lleva el foco al primero', async () => {
      montar();
      const user = userEvent.setup();
      await esperarCalculos();
      await user.click(botonEnviar());
      expect(fetchMock).not.toHaveBeenCalled();
      expect(screen.getByText('Elige cómo quieres tu pedido')).toBeInTheDocument();
      expect(screen.getByText('Escribe tu nombre')).toBeInTheDocument();
      expect(screen.getByText('Elige cómo vas a pagar')).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Para recoger' })).toHaveFocus();
    });

    it('"con cuánto pagas" que no alcanza se dice junto al campo, con el total ya calculado', async () => {
      montar();
      const user = userEvent.setup();
      await llenarW1(user);
      const campo = screen.getByLabelText(/¿Con cuánto pagas?/);
      await user.clear(campo);
      await user.type(campo, '50');
      await user.tab();
      expect(
        await screen.findByText('Lo que escribiste no alcanza para pagar el pedido.'),
      ).toBeInTheDocument();
      expect(botonEnviar()).toHaveAttribute('aria-disabled', 'true');
    });

    it('el RUC se valida con packages/dominio', async () => {
      montar();
      const user = userEvent.setup();
      await esperarCalculos();
      await user.click(screen.getByRole('checkbox', { name: '¿Necesitas factura?' }));
      await user.type(screen.getByLabelText('RUC'), '20123456789');
      await user.tab();
      expect(await screen.findByText('Escribe un RUC válido de 11 dígitos')).toBeInTheDocument();
    });
  });

  describe('accesibilidad (criterio 104)', () => {
    it('cada campo tiene su etiqueta visible, su autocomplete y su teclado', async () => {
      montar();
      const user = userEvent.setup();
      await esperarCalculos();
      await user.click(screen.getByRole('radio', { name: 'Delivery' }));
      expect(screen.getByLabelText('Tu nombre')).toHaveAttribute('autocomplete', 'name');
      const celular = screen.getByLabelText('Tu celular');
      expect(celular).toHaveAttribute('autocomplete', 'tel');
      expect(celular).toHaveAttribute('inputmode', 'numeric');
      expect(screen.getByLabelText('Dirección')).toHaveAttribute('autocomplete', 'street-address');
      await user.click(screen.getByRole('radio', { name: 'Efectivo' }));
      expect(screen.getByLabelText(/¿Con cuánto pagas?/)).toHaveAttribute('inputmode', 'numeric');
    });

    it('el celular se ve con su máscara y no se pega nada raro', async () => {
      montar();
      const user = userEvent.setup();
      await esperarCalculos();
      const celular = screen.getByLabelText('Tu celular');
      await user.type(celular, '987111222');
      expect(celular).toHaveValue('987 111 222');
      await user.clear(celular);
      await user.click(celular);
      await user.paste('+51 912-345-678');
      expect(celular).toHaveValue('912 345 678');
    });

    it('el consentimiento es una casilla sin marcar con el texto completo como etiqueta y el enlace a la política dentro', async () => {
      montar();
      await esperarCalculos();
      const casilla = screen.getByRole('checkbox', {
        name: /Acepto que Sabor Norteño use mis datos/,
      });
      expect(casilla).not.toBeChecked();
      expect(casilla.closest('label')).toHaveTextContent(TEXTO);
      const enlace = within(casilla.closest('label')!).getByRole('link', {
        name: 'política de privacidad',
      });
      expect(enlace).toHaveAttribute('href', 'https://sabor.pe/privacidad');
      expect(enlace).toHaveAttribute('rel', expect.stringContaining('noopener'));
    });

    it('sin la dirección de la política, la frase sale entera pero sin enlace', async () => {
      montar({ politicaUrl: null });
      await esperarCalculos();
      const casilla = screen.getByRole('checkbox', { name: /Acepto que/ });
      expect(casilla.closest('label')).toHaveTextContent(TEXTO);
      expect(within(casilla.closest('label')!).queryByRole('link')).not.toBeInTheDocument();
    });

    it('tocar el enlace de la política no marca la casilla', async () => {
      montar();
      await esperarCalculos();
      const casilla = screen.getByRole('checkbox', { name: /Acepto que/ });
      const enlace = within(casilla.closest('label')!).getByRole('link');
      enlace.addEventListener('click', (e) => e.preventDefault());
      await userEvent.click(enlace);
      expect(casilla).not.toBeChecked();
    });
  });

  describe('"Recordar mis datos en este celular"', () => {
    it('es una casilla aparte, sin marcar, y no marca el consentimiento', async () => {
      montar();
      await esperarCalculos();
      expect(
        screen.getByRole('checkbox', { name: 'Recordar mis datos en este celular' }),
      ).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: /Acepto que/ })).not.toBeChecked();
    });

    it('al enviar con ella marcada guarda nombre, celular y dirección (y nada más) en el navegador', async () => {
      fetchMock.mockResolvedValue(CREADO());
      montar();
      const user = userEvent.setup();
      await llenarW1(user);
      await user.click(
        screen.getByRole('checkbox', { name: 'Recordar mis datos en este celular' }),
      );
      await user.click(botonEnviar());
      await waitFor(() => expect(empujar).toHaveBeenCalled());
      expect(leerCliente(EMPRESA, SUCURSAL)).toEqual({
        nombre: 'Rosa Quispe',
        celular: '987111222',
        direccion: 'Av. Larco 345, dpto. 502',
      });
      expect(JSON.stringify(localStorage)).not.toContain('Frente al parque');
    });

    it('sin marcarla no se guarda nada', async () => {
      fetchMock.mockResolvedValue(CREADO());
      montar();
      const user = userEvent.setup();
      await llenarW1(user);
      await user.click(botonEnviar());
      await waitFor(() => expect(empujar).toHaveBeenCalled());
      expect(leerCliente(EMPRESA, SUCURSAL)).toBeNull();
    });

    it('lo guardado vuelve al abrir la página, con la casilla marcada y el consentimiento sin marcar', async () => {
      guardarCliente(EMPRESA, SUCURSAL, {
        nombre: 'Rosa Quispe',
        celular: '987111222',
        direccion: 'Av. Larco 345',
      });
      montar();
      await esperarCalculos();
      expect(screen.getByLabelText('Tu nombre')).toHaveValue('Rosa Quispe');
      expect(screen.getByLabelText('Tu celular')).toHaveValue('987 111 222');
      expect(
        screen.getByRole('checkbox', { name: 'Recordar mis datos en este celular' }),
      ).toBeChecked();
      expect(screen.getByRole('checkbox', { name: /Acepto que/ })).not.toBeChecked();
      await userEvent.click(screen.getByRole('radio', { name: 'Delivery' }));
      expect(screen.getByLabelText('Dirección')).toHaveValue('Av. Larco 345');
    });

    it('desmarcarla olvida lo guardado de inmediato', async () => {
      guardarCliente(EMPRESA, SUCURSAL, { nombre: 'Rosa', celular: '987111222', direccion: '' });
      montar();
      await esperarCalculos();
      await userEvent.click(
        screen.getByRole('checkbox', { name: 'Recordar mis datos en este celular' }),
      );
      expect(leerCliente(EMPRESA, SUCURSAL)).toBeNull();
    });
  });

  describe('el envío (criterio 98)', () => {
    it('manda el pedido con la forma de la API, vacía el carrito y pasa a la página del pedido', async () => {
      fetchMock.mockResolvedValue(CREADO(id(901)));
      montar();
      const user = userEvent.setup();
      await llenarW1(user);
      await user.type(screen.getByLabelText(/Nota para el pedido/), 'Sin ají');
      await user.click(botonEnviar());

      await waitFor(() =>
        expect(empujar).toHaveBeenCalledWith(`/${EMPRESA}/${SUCURSAL}/pedido/${id(901)}`),
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`http://api.publica/publico/cartas/${EMPRESA}/${SUCURSAL}/pedidos`);
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('omit');
      const cuerpo = cuerposEnviados(fetchMock)[0]!;
      expect(cuerpo).toMatchObject({
        tipo: 'ENVIO',
        lineas: [
          { productoId: COMBO, modificadorIds: [], cantidad: 2 },
          { productoId: GASEOSA, modificadorIds: [], cantidad: 1 },
        ],
        cliente: { nombre: 'Rosa Quispe', telefono: '987111222' },
        entrega: {
          direccion: 'Av. Larco 345, dpto. 502',
          referencia: 'Frente al parque',
          distrito: 'Miraflores',
        },
        pago: { forma: 'EFECTIVO', pagaCon: '100.00' },
        nota: 'Sin ají',
        consentimiento: true,
      });
      expect(cuerpo.id).toMatch(/^[0-9a-f-]{36}$/);
      // 201: el carrito se vacía y se anota el pedido para poder decir "míralo aquí".
      expect(leerCarrito(EMPRESA, SUCURSAL).lineas).toEqual([]);
      expect(leerUltimoPedido(EMPRESA, SUCURSAL)).toBe(id(901));
      // El resumen de WhatsApp (solo viene en el 201) queda anotado para la página del pedido, solo en esta pestaña.
      expect(leerResumenWhatsapp(EMPRESA, SUCURSAL, id(901))).toBe(WHATSAPP_RESUMEN);
      expect(localStorage.getItem(`pedido-whatsapp:${EMPRESA}/${SUCURSAL}`)).toBeNull();
      expect(leerEnvioPendiente(EMPRESA, SUCURSAL)).toBeNull();
    });

    it('un recojo no manda entrega', async () => {
      fetchMock.mockResolvedValue(CREADO());
      montar();
      const user = userEvent.setup();
      await esperarCalculos();
      await user.click(screen.getByRole('radio', { name: 'Para recoger' }));
      await user.type(screen.getByLabelText('Tu nombre'), 'Juan Pérez');
      await user.type(screen.getByLabelText('Tu celular'), '912345678');
      await user.click(screen.getByRole('radio', { name: 'Yape' }));
      await user.click(screen.getByRole('checkbox', { name: /Acepto que/ }));
      await user.click(botonEnviar());
      await waitFor(() => expect(empujar).toHaveBeenCalled());
      const cuerpo = cuerposEnviados(fetchMock)[0]!;
      expect(cuerpo.tipo).toBe('RECOJO');
      expect(cuerpo).not.toHaveProperty('entrega');
      expect(cuerpo.pago).toEqual({ forma: 'YAPE' });
    });

    it('mientras envía, el botón dice "Enviando…" y un segundo toque no manda otro pedido', async () => {
      let resolver: (r: Response) => void = () => undefined;
      fetchMock.mockReturnValue(new Promise<Response>((r) => (resolver = r)));
      montar();
      const user = userEvent.setup();
      await llenarW1(user);
      await user.click(botonEnviar());
      expect(await screen.findByRole('button', { name: 'Enviando…' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await user.click(screen.getByRole('button', { name: 'Enviando…' }));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await act(async () => resolver(CREADO()));
      await waitFor(() => expect(empujar).toHaveBeenCalled());
    });

    describe('sin red, con un 409 CONFLICTO o con un 5xx se reintenta con el mismo `id`', () => {
      beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
      });

      const usuario = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

      it('sin red: lo dice, reintenta solo con el mismo `id` y entra cuando vuelve', async () => {
        fetchMock
          .mockRejectedValueOnce(new TypeError('Failed to fetch'))
          .mockRejectedValueOnce(new TypeError('Failed to fetch'))
          .mockResolvedValue(CREADO(id(902)));
        montar();
        const user = usuario();
        await llenarW1(user);
        await user.click(botonEnviar());

        expect(
          await screen.findByText('Sin conexión. Lo enviaremos cuando vuelva.'),
        ).toBeInTheDocument();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1_000);
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2_000);
        });
        await waitFor(() =>
          expect(empujar).toHaveBeenCalledWith(`/${EMPRESA}/${SUCURSAL}/pedido/${id(902)}`),
        );
        expect(fetchMock).toHaveBeenCalledTimes(3);
        const ids = cuerposEnviados(fetchMock).map((c) => c.id);
        expect(new Set(ids).size).toBe(1);
        expect(
          screen.queryByText('Sin conexión. Lo enviaremos cuando vuelva.'),
        ).not.toBeInTheDocument();
      });

      it('un 409 CONFLICTO se reintenta en silencio (1, 2 y 5 s) y no se le dice al cliente', async () => {
        fetchMock
          .mockResolvedValueOnce(ERROR(409, 'CONFLICTO'))
          .mockResolvedValueOnce(ERROR(409, 'CONFLICTO'))
          .mockResolvedValue(CREADO());
        montar();
        const user = usuario();
        await llenarW1(user);
        await user.click(botonEnviar());
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1_000);
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2_000);
        });
        await waitFor(() => expect(empujar).toHaveBeenCalled());
        expect(new Set(cuerposEnviados(fetchMock).map((c) => c.id)).size).toBe(1);
      });

      it('un 5xx que no se arregla se dice en palabras y, al pulsar otra vez, sale con el mismo `id`', async () => {
        fetchMock.mockResolvedValue(ERROR(503, 'ERROR_INTERNO'));
        montar();
        const user = usuario();
        await llenarW1(user);
        await user.click(botonEnviar());
        // Un intento y tres reintentos (1, 2 y 5 s).
        for (const espera of [1_000, 2_000, 5_000]) {
          await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0));
          await act(async () => {
            await vi.advanceTimersByTimeAsync(espera);
          });
        }
        const aviso = await screen.findByRole('alert');
        expect(aviso).toHaveTextContent(
          'Inténtalo otra vez en un momento. Si sigue igual, escríbele por WhatsApp al local.',
        );
        expect(fetchMock).toHaveBeenCalledTimes(4);
        expect(botonEnviar()).toHaveAttribute('aria-disabled', 'false');

        fetchMock.mockResolvedValue(CREADO(id(903)));
        await user.click(botonEnviar());
        await waitFor(() =>
          expect(empujar).toHaveBeenCalledWith(`/${EMPRESA}/${SUCURSAL}/pedido/${id(903)}`),
        );
        expect(new Set(cuerposEnviados(fetchMock).map((c) => c.id)).size).toBe(1);
      });
    });

    it('si cambia el pedido tras un envío que no terminó, el `id` es otro', async () => {
      fetchMock.mockResolvedValueOnce(ERROR(409, 'PEDIDO_PENDIENTE')).mockResolvedValue(CREADO());
      montar();
      const user = userEvent.setup();
      await llenarW1(user);
      await user.click(botonEnviar());
      await screen.findByRole('alert');
      // 409 PEDIDO_PENDIENTE es final: el `id` se descarta, y un pedido corregido es otro envío.
      expect(leerEnvioPendiente(EMPRESA, SUCURSAL)).toBeNull();
      await user.type(screen.getByLabelText(/Nota para el pedido/), 'Sin ají');
      await user.click(botonEnviar());
      await waitFor(() => expect(empujar).toHaveBeenCalled());
      const [a, b] = cuerposEnviados(fetchMock);
      expect(a!.id).not.toBe(b!.id);
    });

    it('un envío que quedó a medias conserva su `id` aunque se cierre la página, si el pedido es el mismo', async () => {
      // El primer envío no llega a tener respuesta final (la página se cierra a medias): el `id` queda guardado.
      fetchMock.mockReturnValueOnce(new Promise<Response>(() => undefined));
      const primera = montar();
      const user = userEvent.setup();
      await llenarW1(user);
      await user.click(botonEnviar());
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const guardado = leerEnvioPendiente(EMPRESA, SUCURSAL);
      expect(guardado?.id).toBe(cuerposEnviados(fetchMock)[0]!.id);
      primera.unmount();

      // Vuelve, llena lo mismo y envía: sale con el mismo `id`, así que el local no recibe dos pedidos.
      fetchMock.mockResolvedValue(CREADO());
      guardarCarrito(EMPRESA, SUCURSAL, { lineas: LINEAS_W1 });
      montar();
      const otro = userEvent.setup();
      await llenarW1(otro);
      await otro.click(botonEnviar());
      await waitFor(() => expect(empujar).toHaveBeenCalled());
      expect(cuerposEnviados(fetchMock)[1]!.id).toBe(guardado!.id);
    });
  });

  describe('cada código de rechazo, en palabras (criterio 98; DESIGN.md)', () => {
    async function enviarYRechazar(respuestaDeLaApi: Response) {
      fetchMock.mockResolvedValue(respuestaDeLaApi);
      montar();
      const user = userEvent.setup();
      await llenarW1(user);
      await user.click(botonEnviar());
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      return user;
    }

    it.each([
      ['FUERA_DE_HORARIO', 409, 'El local acaba de cerrar. Vuelve a pedir en su horario.'],
      [
        'PEDIDOS_NO_DISPONIBLES',
        409,
        'El local dejó de recibir pedidos por la web. Escríbele por WhatsApp.',
      ],
    ])(
      '%s: un aviso arriba del formulario, con role="alert" y sin el código',
      async (codigo, estado, texto) => {
        await enviarYRechazar(ERROR(estado, codigo));
        const aviso = await screen.findByRole('alert');
        expect(aviso).toHaveTextContent(texto);
        expect(document.body).not.toHaveTextContent(codigo);
        expect(botonEnviar()).toHaveAttribute('aria-disabled', 'false');
      },
    );

    it('PEDIDO_PENDIENTE: lo dice y, si hay un pedido guardado, enlaza a su página', async () => {
      localStorage.setItem(
        `pedido-enviado:${EMPRESA}/${SUCURSAL}`,
        JSON.stringify({ id: id(777) }),
      );
      await enviarYRechazar(ERROR(409, 'PEDIDO_PENDIENTE'));
      const aviso = await screen.findByRole('alert');
      expect(aviso).toHaveTextContent(
        'Ya tienes un pedido esperando confirmación con este celular. Escríbenos por WhatsApp si quieres cambiarlo.',
      );
      expect(within(aviso).getByRole('link', { name: 'Ver mi pedido' })).toHaveAttribute(
        'href',
        `/${EMPRESA}/${SUCURSAL}/pedido/${id(777)}`,
      );
    });

    it('PEDIDO_PENDIENTE sin pedido guardado: solo la frase, sin un enlace que no lleva a ningún lado', async () => {
      await enviarYRechazar(ERROR(409, 'PEDIDO_PENDIENTE'));
      const aviso = await screen.findByRole('alert');
      expect(within(aviso).queryByRole('link')).not.toBeInTheDocument();
    });

    it('DEMASIADOS_PEDIDOS: la espera en minutos, redondeada como en 005', async () => {
      await enviarYRechazar(ERROR(429, 'DEMASIADOS_PEDIDOS', { reintentarEnSegundos: 127 }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Enviaste varios pedidos seguidos. Espera 3 minutos y vuelve a intentarlo.',
      );
    });

    it('CONSENTIMIENTO_REQUERIDO: no es un aviso, es la casilla (subrayada en rojo, con el foco y su frase)', async () => {
      await enviarYRechazar(ERROR(422, 'CONSENTIMIENTO_REQUERIDO'));
      const casilla = screen.getByRole('checkbox', { name: /Acepto que/ });
      await waitFor(() => expect(casilla).toHaveFocus());
      expect(casilla).toHaveAttribute('aria-invalid', 'true');
      expect(casilla.closest('label')).toHaveClass('casilla--error');
      const frase = screen.getByText('Acepta el uso de tus datos para enviar tu pedido');
      expect(casilla.getAttribute('aria-describedby')).toBe(frase.closest('p')!.id);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('MODALIDAD_NO_DISPONIBLE: junto a los botones de modalidad', async () => {
      await enviarYRechazar(ERROR(422, 'MODALIDAD_NO_DISPONIBLE'));
      const frase = await screen.findByText(
        'Ese local ya no ofrece esa opción. Elige «Para recoger» o «Delivery».',
      );
      expect(frase.closest('fieldset')).toContainElement(
        screen.getByRole('radio', { name: 'Delivery' }),
      );
    });

    it('DISTRITO_SIN_COBERTURA: junto al campo "Distrito"', async () => {
      await enviarYRechazar(ERROR(422, 'DISTRITO_SIN_COBERTURA'));
      const frase = await screen.findByText(
        'No llegamos a ese distrito. Elige otro o escríbele por WhatsApp.',
      );
      expect(frase.closest('fieldset')).toBe(screen.getByRole('group', { name: 'Distrito' }));
    });

    it('PAGA_CON_INSUFICIENTE: junto a "¿Con cuánto pagas?", enlazado al campo', async () => {
      await enviarYRechazar(ERROR(422, 'PAGA_CON_INSUFICIENTE'));
      const frase = await screen.findByText('Lo que escribiste no alcanza para pagar el pedido.');
      const campo = screen.getByLabelText(/¿Con cuánto pagas?/);
      expect(campo.getAttribute('aria-describedby')).toContain(frase.closest('p')!.id);
    });

    it('PEDIDO_MINIMO: la frase de la API junto al resumen, "Enviar pedido" sigue disponible para corregir y reenviar', async () => {
      await enviarYRechazar(
        ERROR(422, 'PEDIDO_MINIMO', {
          mensaje: 'El pedido mínimo para delivery es S/ 40.00. Te faltan S/ 12.00',
        }),
      );
      const frase = await screen.findByText(
        'El pedido mínimo para delivery es S/ 40.00. Te faltan S/ 12.00',
      );
      const resumen = screen.getByRole('heading', { name: 'Tu pedido' }).closest('section')!;
      expect(resumen).toContainElement(frase);
    });

    it('una línea rechazada queda marcada con su motivo, manda a la carta y apaga "Enviar pedido"', async () => {
      await enviarYRechazar(
        ERROR(422, 'PRODUCTO_NO_VENDIBLE', { campos: [{ campo: 'lineas.1', mensaje: 'AGOTADO' }] }),
      );
      const aviso = await screen.findByRole('alert');
      expect(aviso).toHaveTextContent(
        'Hay platos que ya no se pueden pedir. Vuelve a la carta y revisa tu pedido.',
      );
      expect(within(aviso).getByRole('link', { name: 'Volver a la carta' })).toHaveAttribute(
        'href',
        `/${EMPRESA}/${SUCURSAL}`,
      );
      const gaseosa = screen.getByRole('heading', { name: /Gaseosa 1 L/ }).closest('li')!;
      expect(within(gaseosa).getByText('Se agotó')).toBeInTheDocument();
      expect(botonEnviar()).toHaveAttribute('aria-disabled', 'true');
      expect(
        screen.getByText('Vuelve a la carta y quita lo que ya no está disponible.'),
      ).toBeInTheDocument();
    });

    it('un 400 de un campo que el formulario ya validó se dice junto a ese campo', async () => {
      await enviarYRechazar(
        ERROR(400, 'DATOS_INVALIDOS', {
          campos: [{ campo: 'cliente.telefono', mensaje: 'Escribe un celular de 9 dígitos' }],
        }),
      );
      expect(await screen.findByText('Escribe un celular de 9 dígitos')).toBeInTheDocument();
    });

    it('un 4xx final descarta el `id` y vuelve a dejar enviar', async () => {
      await enviarYRechazar(ERROR(422, 'PEDIDO_MINIMO'));
      await screen.findByRole('button', { name: 'Enviar pedido' });
      expect(leerEnvioPendiente(EMPRESA, SUCURSAL)).toBeNull();
      expect(empujar).not.toHaveBeenCalled();
    });

    it('lo que no se conoce no enseña un código: dice qué hacer', async () => {
      await enviarYRechazar(ERROR(418, 'CODIGO_RARO'));
      const aviso = await screen.findByRole('alert');
      expect(aviso).toHaveTextContent(
        'No pudimos enviar tu pedido. Escríbele por WhatsApp al local.',
      );
      expect(document.body).not.toHaveTextContent('CODIGO_RARO');
    });

    it('corregir el campo que la API señaló quita su error', async () => {
      const user = await enviarYRechazar(ERROR(422, 'PAGA_CON_INSUFICIENTE'));
      await screen.findByText('Lo que escribiste no alcanza para pagar el pedido.');
      const campo = screen.getByLabelText(/¿Con cuánto pagas?/);
      await user.clear(campo);
      await user.type(campo, '200');
      expect(
        screen.queryByText('Lo que escribiste no alcanza para pagar el pedido.'),
      ).not.toBeInTheDocument();
    });
  });
});
