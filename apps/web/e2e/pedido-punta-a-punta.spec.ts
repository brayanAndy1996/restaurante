import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { CELULAR, llamarApi, type Persona } from '../../app/e2e/ayudas';
import { abrirCajaConFondo, tokenPorApi } from '../../app/e2e/ayudas-caja';
import { entrarEnCelular } from '../../app/e2e/ayudas-carta';
import { crearEscenarioDePedidos, type EscenarioDePedidos } from '../../app/e2e/ayudas-pedidos';
import { destino, tarjetaDeCocina } from '../../app/e2e/ayudas-salon';
import {
  KB,
  esperarDescargas,
  revisarAccesibilidad,
  sinDesbordeHorizontal,
  sumaCuerpos,
  vigilarDescargas,
} from './ayudas-web';

/**
 * Pedir para llevar o delivery desde la carta web, de punta a punta (historia 008, entrega 8b, tarea T38, criterio 105),
 * contra la API real y PostgreSQL, con la PWA del personal y la carta web servidas de verdad y sin ningún mock. Dos
 * personas a la vez, cada una en su propio navegador de 360 × 740: el **cliente** en `apps/web` y el **Cajero** en
 * `apps/app` (su bandeja de pedidos, 8a); además Cocina/Barra, que recibe la comanda.
 *
 * Los pasos, en este orden (cada uno depende del anterior, así que corren en serie):
 *
 * 1. fuera de horario la carta de la sucursal muestra el aviso en vez del carrito;
 * 2. dentro de horario, el cliente arma el pedido en la carta, ve que falta para el mínimo del delivery, completa el
 *    pedido y sigue a `/pedido`;
 * 3. llena sus datos, acepta el uso de sus datos y envía: ve «Recibimos tu pedido 1» y el enlace de WhatsApp con el
 *    resumen del pedido (el texto del criterio 13);
 * 4. el Cajero ve el pedido en su bandeja y lo confirma: la página del cliente pasa sola a «¡Confirmado!» y Cocina
 *    recibe «Delivery 1»;
 * 5. el presupuesto de `/pedido/<id>` (criterio 102) y la revisión de accesibilidad (axe) de lo que ve el cliente.
 *
 * Cada corrida usa una empresa nueva: se puede repetir sobre la misma base. Necesita `E2E_API_URL`, la base preparada
 * con la semilla y `ORIGENES_PERMITIDOS` con la PWA de esta corrida (puerto 5174), como `punta-a-punta.spec.ts`.
 */
test.describe.configure({ mode: 'serial' });
// Un control que no está falla en segundos, no a los tres minutos del tiempo de la prueba.
test.use({ actionTimeout: 15_000 });

test.skip(!process.env.E2E_API_URL, 'Necesita la API real y PostgreSQL (E2E_API_URL)');

const WEB = process.env.E2E_WEB_URL ?? 'http://localhost:3001';

/** El celular del cliente: el suyo propio, con la carta web (no la PWA del personal). */
const CELULAR_DEL_CLIENTE: BrowserContextOptions = { ...CELULAR, baseURL: WEB };

let e: EscenarioDePedidos;
let carta = '';
let token = '';
const abiertos: BrowserContext[] = [];
let cliente: { contexto: BrowserContext; page: Page };
let cajero: { contexto: BrowserContext; page: Page };
let pedidoId = '';

const captura = (page: Page, nombre: string) =>
  page.screenshot({ path: `e2e/resultados/pedido-punta-a-punta-${nombre}.png` });

/** El horario de S1 (la persona lo deja en el Administrador; aquí se cambia por la API, no es lo que se prueba). */
async function fijarHorario(
  request: Parameters<typeof llamarApi>[0],
  horario: { dia: number; desde: string; hasta: string }[],
) {
  const respuesta = await llamarApi(request, `/sucursales/${e.s1.id}`, {
    metodo: 'PATCH',
    token,
    cuerpo: { horario },
  });
  expect(respuesta.estado, 'PATCH /sucursales/:id (horario)').toBe(200);
}

function hoyEnLima(): number {
  const corto = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Lima',
    weekday: 'short',
  }).format(new Date());
  return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(corto) + 1;
}

async function entrar(browser: Browser, persona: Persona, sucursal?: string) {
  const { contexto, page } = await entrarEnCelular(browser, persona, sucursal);
  abiertos.push(contexto);
  return { contexto, page };
}

test.beforeAll(async ({ request }) => {
  e = await crearEscenarioDePedidos(request);
  carta = `/${e.empresaSlug}/${e.sucursalSlug}`;
  token = await tokenPorApi(request, e.administrador);
  const elegida = await llamarApi(request, '/sesion/sucursal', {
    metodo: 'PUT',
    token,
    cuerpo: { sucursalId: e.s1.id },
  });
  expect(elegida.estado, 'elegir S1 como sucursal activa').toBe(200);

  // El Administrador deja listo el delivery de S1 (la configuración en sí la prueba el E2E de 8a): solo delivery, con
  // un envío fijo de S/ 5.00, un pedido mínimo de S/ 30.00 y un tiempo estimado de 40 minutos.
  const delivery = await llamarApi(request, `/sucursales/${e.s1.id}/delivery`, {
    metodo: 'PUT',
    token,
    cuerpo: {
      recibePedidosWeb: true,
      recojo: false,
      envio: true,
      costoEnvio: { modo: 'FIJO', fijo: '5.00', distritos: [] },
      pedidoMinimo: '30.00',
      formasPago: ['EFECTIVO', 'YAPE'],
      productoEnvioId: e.productoDeliveryId,
      tiempoEstimadoMinutos: 40,
    },
  });
  expect(delivery.estado, 'PUT /sucursales/:id/delivery').toBe(200);
});
test.afterAll(async ({ request }) => {
  for (const contexto of abiertos) await contexto.close().catch(() => undefined);
  if (token) await llamarApi(request, '/sesion', { metodo: 'DELETE', token });
});

test('fuera de horario la carta muestra el aviso en vez del carrito', async ({
  browser,
  request,
}) => {
  // Mañana de 12:00 a 13:00: hoy no hay ningún tramo.
  await fijarHorario(request, [{ dia: (hoyEnLima() % 7) + 1, desde: '12:00', hasta: '13:00' }]);
  const contexto = await browser.newContext(CELULAR_DEL_CLIENTE);
  abiertos.push(contexto);
  const page = await contexto.newPage();
  await page.goto(carta);
  const aviso = page
    .getByRole('status')
    .filter({ hasText: /^Cerrado ahora · abre (mañana |el \p{L}+ )?a las 12:00$/u });
  await expect(aviso).toBeVisible();
  await expect(page.getByRole('region', { name: 'Tu pedido' })).toBeHidden();
  await expect(page.getByRole('button', { name: /Agregar al pedido/ })).toHaveCount(0);
  await sinDesbordeHorizontal(page, 'carta cerrada');
  await captura(page, '01-fuera-de-horario');
  await revisarAccesibilidad(page, 'carta fuera de horario');
  await contexto.close();

  // Vuelve a abrir todo el día de hoy para el resto del recorrido.
  await fijarHorario(request, [{ dia: hoyEnLima(), desde: '00:00', hasta: '23:59' }]);
});

test('el cliente arma su pedido en la carta, ve que falta para el mínimo y sigue a sus datos', async ({
  browser,
}) => {
  const contexto = await browser.newContext(CELULAR_DEL_CLIENTE);
  abiertos.push(contexto);
  const page = await contexto.newPage();
  cliente = { contexto, page };
  await page.goto(carta);

  const agregarCombo = async () => {
    await page.getByRole('button', { name: /^Combo hamburguesa, .*Agregar al pedido/ }).click();
    const hoja = page.getByRole('dialog', { name: 'Combo hamburguesa' });
    await expect(hoja).toBeVisible();
    await hoja.getByRole('button', { name: /Agregar al pedido/ }).click();
    await expect(hoja).toBeHidden();
  };

  await test.step('un combo de S/ 22.90 no llega al mínimo de S/ 30.00: la hoja lo dice y «Continuar» queda apagado', async () => {
    await agregarCombo();
    const barra = page.getByRole('region', { name: 'Tu pedido' });
    await expect(barra).toContainText('Tu pedido · 1');
    await barra.getByRole('button').click();
    const hoja = page.getByRole('dialog', { name: 'Tu pedido' });
    await expect(hoja.getByRole('status').filter({ hasText: /Te faltan/ })).toContainText(
      /S\/\s7\.10.*para el delivery/,
    );
    await expect(hoja.getByRole('link', { name: 'Continuar' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await page.waitForTimeout(400); // la hoja termina de subir
    await captura(page, '02-falta-para-el-minimo');
    await revisarAccesibilidad(page, 'hoja del pedido con el mínimo sin alcanzar');
    await hoja.getByRole('button', { name: 'Cerrar' }).click();
  });

  await test.step('con un segundo combo llega al mínimo y continúa', async () => {
    await agregarCombo();
    const barra = page.getByRole('region', { name: 'Tu pedido' });
    // El mismo plato se suma a su línea o abre una nueva: lo que importa es que el subtotal ya es de 45.80.
    await barra.getByRole('button').click();
    const hoja = page.getByRole('dialog', { name: 'Tu pedido' });
    await expect(hoja.getByText(/Te faltan/)).toBeHidden();
    await expect(hoja).toContainText(/S\/\s45\.80/);
    await page.waitForTimeout(400);
    await hoja.getByRole('link', { name: 'Continuar' }).click();
    await expect(page).toHaveURL(new RegExp(`${carta}/pedido$`));
  });
});

test('llena sus datos, acepta y envía: ve «Recibimos tu pedido 1» y el enlace de WhatsApp con el resumen', async ({
  request,
}) => {
  const { page } = cliente;

  await test.step('llena los datos del delivery', async () => {
    await expect(page.getByRole('heading', { name: 'Tus datos para el delivery' })).toBeVisible();
    await page.getByLabel('Tu nombre').fill('Rosa Quispe');
    await page.getByLabel('Tu celular').fill('987111222');
    await page.getByLabel('Dirección').fill('Av. Larco 345, dpto. 502');
    await page.getByLabel('Referencia').fill('Frente al parque');
    await page.getByRole('radio', { name: 'Efectivo' }).check();
    await page.getByLabel(/¿Con cuánto pagas?/).fill('100');
    // 2 combos (45.80) + envío de 5.00 = 50.80; con 100 soles, el vuelto es de 49.20.
    await expect(page.getByText(/^S\/\s50\.80$/).first()).toBeVisible();
    await expect(page.getByText(/^S\/\s49\.20$/).first()).toBeVisible();
    await sinDesbordeHorizontal(page, '/pedido');
    await captura(page, '03-datos');
  });

  await test.step('sin aceptar el uso de sus datos no se puede enviar; al aceptar, envía', async () => {
    await expect(page.getByRole('button', { name: 'Enviar pedido' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await revisarAccesibilidad(page, '/pedido con los datos llenos');
    await page.getByRole('checkbox', { name: /Acepto que/ }).check();
    const envio = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        /\/publico\/cartas\/[^/]+\/[^/]+\/pedidos$/.test(new URL(r.url()).pathname),
    );
    await page.getByRole('button', { name: 'Enviar pedido' }).click();
    const respuesta = await envio;
    expect(respuesta.status(), 'el pedido se recibió').toBe(201);
    pedidoId = ((await respuesta.json()) as { id: string }).id;
  });

  await test.step('«Recibimos tu pedido 1», pendiente, con el botón de WhatsApp', async () => {
    await expect(page).toHaveURL(new RegExp(`${carta}/pedido/${pedidoId}$`));
    await expect(
      page.getByRole('heading', { level: 1, name: 'Recibimos tu pedido 1' }),
    ).toBeVisible();
    await expect(
      page.getByText(/^Esperando confirmación del local · vence en \d+ min$/),
    ).toBeVisible();
    await expect(
      page.getByText('Para confirmarlo, envíanos el resumen por WhatsApp'),
    ).toBeVisible();

    const enviar = page.getByRole('link', { name: 'Enviar por WhatsApp' });
    await expect(enviar).toHaveAttribute('target', '_blank');
    await expect(enviar).toHaveAttribute('href', /^https:\/\/wa\.me\/51987111000\?text=/);
    // El texto del criterio 13: el resumen que arma la API con el pedido.
    const href = (await enviar.getAttribute('href'))!;
    const texto = decodeURIComponent(new URL(href).searchParams.get('text') ?? '');
    expect(texto).toContain('Pedido 1 · Delivery');
    expect(texto).toMatch(/2 × Combo hamburguesa · S\/ 45\.80/);
    expect(texto).toContain('Total: S/ 50.80');
    expect(texto).toContain('Nombre: Rosa Quispe');
    expect(texto).toContain('Dirección: Av. Larco 345, dpto. 502');
    expect(texto).toContain('Referencia: Frente al parque');
    expect(texto.length).toBeLessThanOrEqual(1500);
    // «Escribir al local» abre el chat, con el pedido por el que consulta.
    await expect(page.getByRole('link', { name: 'Escribir al local' })).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\/51987111000\?text=Hola%2C%20consulto%20por%20mi%20pedido%201$/,
    );
    await captura(page, '04-recibimos-tu-pedido');
    await revisarAccesibilidad(page, 'página del pedido · pendiente');
  });

  await test.step('la página no se guarda, no se indexa y no deja su dirección en el Referer (criterio 101)', async () => {
    for (const ruta of [`${carta}/pedido`, `${carta}/pedido/${pedidoId}`]) {
      const respuesta = await request.get(`${WEB}${ruta}`);
      expect(respuesta.headers()['cache-control'], ruta).toBe('private, no-store');
      expect(respuesta.headers()['x-robots-tag'], ruta).toBe('noindex');
      expect(respuesta.headers()['referrer-policy'], ruta).toBe('no-referrer');
    }
    const robots = await (await request.get(`${WEB}/robots.txt`)).text();
    expect(robots).toContain('Disallow: /*/*/pedido');
    // Un pedido que no existe: en palabras y con 404.
    const otra = await request.get(`${WEB}${carta}/pedido/00000000-0000-4000-8000-000000000404`);
    expect(otra.status()).toBe(404);
  });
});

test('el Cajero ve el pedido en su bandeja y lo confirma; la página del cliente pasa a «¡Confirmado!» y Cocina recibe «Delivery 1»', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  cajero = await entrar(browser, e.cajero);
  const cocina = await entrar(browser, e.cocina);

  await test.step('el Cajero abre su caja y entra a la bandeja: el pedido está por confirmar', async () => {
    const { page } = cajero;
    await abrirCajaConFondo(page, e.cajaNombre, '100.00');
    // El aviso del pedido web llega a cualquier pantalla, con «Ver» hacia la bandeja.
    await expect(page.getByText(/Pedido web 1 · Delivery/)).toBeVisible();
    await page.getByRole('link', { name: 'Ver', exact: true }).click();
    await expect(page).toHaveURL(/\/caja\/pedidos$/);
    await expect(page.getByRole('button', { name: /^Por confirmar \(1\)$/ })).toBeVisible();
  });

  await test.step('mientras tanto, el cliente sigue viendo que espera', async () => {
    await expect(cliente.page.getByText(/^Esperando confirmación del local/)).toBeVisible();
  });

  await test.step('el Cajero abre el pedido y lo confirma', async () => {
    const { page } = cajero;
    await page.getByText('Pedido 1 · Delivery').click();
    await expect(page.getByRole('heading', { name: 'Pedido 1 · Delivery' })).toBeVisible();
    const confirmacion = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/pedidos\/[^/]+\/confirmacion$/.test(r.url()),
    );
    await page.getByRole('button', { name: 'Confirmar y enviar a cocina' }).click();
    expect((await confirmacion).status(), 'la confirmación se aceptó').toBe(200);
  });

  await test.step('la página del cliente pasa sola a «¡Confirmado!», con el tiempo estimado', async () => {
    const { page } = cliente;
    // Consulta cada 15 s: un tiempo de espera de sobra para el turno siguiente.
    await expect(page.getByText('¡Confirmado! Estará listo en unos 40 minutos')).toBeVisible({
      timeout: 40_000,
    });
    await expect(page.getByRole('link', { name: 'Enviar por WhatsApp' })).toBeHidden();
    await expect(page.getByRole('link', { name: 'Escribir al local' })).toBeVisible();
    await captura(page, '05-confirmado');
    await revisarAccesibilidad(page, 'página del pedido · confirmado');
  });

  await test.step('Cocina recibe «Delivery 1»', async () => {
    const { page } = cocina;
    await destino(page, 'Cocina').click();
    const tarjeta = tarjetaDeCocina(page, 'Comanda', 'Delivery 1', 'Cocina');
    await expect(tarjeta).toBeVisible();
    await expect(tarjeta).toContainText('Cliente: Rosa Quispe');
    await expect(tarjeta).toContainText('Combo hamburguesa');
    await captura(page, '06-cocina-delivery-1');
  });
});

test('la página del pedido pesa 150 kB de JavaScript o menos en la primera carga y axe no encuentra fallas graves', async ({
  browser,
}) => {
  // Un celular nuevo, sin nada en la caché: lo que baja quien abre el enlace de su pedido por primera vez.
  const contexto = await browser.newContext(CELULAR_DEL_CLIENTE);
  abiertos.push(contexto);
  const page = await contexto.newPage();
  const descargas = vigilarDescargas(page);
  const respuesta = await page.goto(`${carta}/pedido/${pedidoId}`);
  expect(respuesta?.status()).toBe(200);
  await esperarDescargas(page);
  await expect(page.getByText(/^¡Confirmado!/)).toBeVisible();

  const js = sumaCuerpos(descargas, (d) => d.tipo === 'script');
  test.info().annotations.push({
    type: 'peso',
    description: `/pedido/<id>: JS ${(js / KB).toFixed(1)} kB · ${descargas.length} peticiones`,
  });
  expect(js, 'JavaScript de la primera carga de /pedido/<id>: 150 kB o menos').toBeLessThanOrEqual(
    150 * KB,
  );
  expect(descargas.filter((d) => d.tipo === 'font')).toEqual([]);
  await sinDesbordeHorizontal(page, '/pedido/<id>');
  await revisarAccesibilidad(page, 'página del pedido · primera carga');
});

test('un pedido de otra sucursal o de otra empresa no se ve desde esta dirección', async ({
  browser,
  request,
}) => {
  const contexto = await browser.newContext(CELULAR_DEL_CLIENTE);
  abiertos.push(contexto);
  const page = await contexto.newPage();
  const respuesta = await page.goto(`/otra-empresa-que-no-existe/miraflores/pedido/${pedidoId}`);
  expect(respuesta?.status()).toBe(404);
  await expect(page.locator('body')).not.toContainText(/Rosa Quispe|Combo hamburguesa/);
  // La API tampoco lo da con otra dirección de la misma carta.
  const api = await llamarApi(
    request,
    `/publico/cartas/${e.empresaSlug}/otra-sucursal/pedidos/${pedidoId}`,
  );
  expect(api.estado).toBe(404);
});
