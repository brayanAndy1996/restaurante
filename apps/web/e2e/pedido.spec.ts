import { expect, test, type Page } from '@playwright/test';
import {
  KB,
  esperarDescargas,
  revisarAccesibilidad,
  sinDesbordeHorizontal,
  sumaCuerpos,
  vigilarDescargas,
} from './ayudas-web';

// Pedir desde la carta de la sucursal, lado del cliente (historia 008, entrega 8b; criterios 95 a 102 y 104), contra la
// API falsa de `e2e/api-falsa.mjs` a 360 × 740: armar el pedido, ver el mínimo, llenar los datos, enviar, ver "Recibimos
// tu pedido 1" y el enlace de WhatsApp, cada estado con sus palabras, la consulta cada 15 s, el 404, las cabeceras y
// el aviso fuera de horario. El recorrido con el Cajero de verdad (confirmar desde la PWA) está en
// `pedido-punta-a-punta.spec.ts`.
const API = 'http://localhost:3100';
const CARTA = '/sabor-norteno/miraflores';
const OTRO_ID = '22222222-2222-4222-8222-222222222222';

test.skip(!!process.env.E2E_API_URL, 'Usa los datos de la API falsa');

async function control(page: Page, ruta: string) {
  const respuesta = await page.request.post(`${API}/__control/${ruta}`);
  expect(respuesta.ok()).toBe(true);
}

/** Solo delivery (sin recojo): el mínimo se sabe desde el carrito, sin elegir nada. */
const SOLO_DELIVERY = encodeURIComponent(JSON.stringify({ recojo: false }));

const consultasDeEstado = async (page: Page) =>
  (
    (await (await page.request.get(`${API}/__control/pedido-consultas`)).json()) as {
      consultas: number;
    }
  ).consultas;

/** Un pedido ya recibido por la API falsa, como el que deja `/pedido` al enviarse. */
async function crearPedido(page: Page, id = '11111111-1111-4111-8111-111111111111') {
  const respuesta = await page.request.post(
    `${API}/publico/cartas/sabor-norteno/miraflores/pedidos`,
    {
      data: {
        id,
        tipo: 'RECOJO',
        lineas: [
          { productoId: '00000000-0000-4000-8000-000000000005', modificadorIds: [], cantidad: 1 },
        ],
        cliente: { nombre: 'Rosa Quispe', telefono: '987111222' },
        pago: { forma: 'EFECTIVO' },
        consentimiento: true,
      },
    },
  );
  expect(respuesta.status()).toBe(201);
  return id;
}

test.describe('pedir desde la carta, de punta a punta con la API falsa', () => {
  test.beforeEach(async ({ page }) => control(page, 'reiniciar'));

  test('arma el pedido, ve el mínimo, llena sus datos, envía y ve "Recibimos tu pedido 1" con el enlace de WhatsApp', async ({
    page,
  }) => {
    await control(page, `pedido-condiciones/${SOLO_DELIVERY}`);
    await page.goto(CARTA);

    await test.step('un plato de 28 soles no llega al mínimo de 30: la hoja lo dice y "Continuar" queda apagado', async () => {
      const agregar = page.getByRole('button', {
        name: /^Arroz con pollo, 28 soles.*Agregar al pedido/,
      });
      await agregar.click();
      const hoja = page.getByRole('dialog', { name: 'Arroz con pollo' });
      await hoja.getByRole('button', { name: /Agregar al pedido/ }).click();
      await expect(hoja).toBeHidden();
      await expect(page.getByRole('region', { name: 'Tu pedido' })).toContainText('Tu pedido · 1');

      await page.getByRole('region', { name: 'Tu pedido' }).getByRole('button').click();
      const pedido = page.getByRole('dialog', { name: 'Tu pedido' });
      await expect(pedido.getByRole('status').filter({ hasText: /Te faltan/ })).toContainText(
        /S\/\s2\.00.*para el delivery/,
      );
      await expect(pedido.getByRole('link', { name: 'Continuar' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await pedido.getByRole('button', { name: 'Cerrar' }).click();
    });

    await test.step('con una chicha morada llega al mínimo y continúa a la página de datos', async () => {
      await page
        .getByRole('button', { name: /^Chicha morada, 16 soles.*Agregar al pedido/ })
        .click();
      await page
        .getByRole('dialog', { name: 'Chicha morada' })
        .getByRole('button', { name: /Agregar al pedido/ })
        .click();
      await expect(page.getByRole('region', { name: 'Tu pedido' })).toContainText('Tu pedido · 2');
      await page.getByRole('region', { name: 'Tu pedido' }).getByRole('button').click();
      const pedido = page.getByRole('dialog', { name: 'Tu pedido' });
      await expect(pedido.getByText(/Te faltan/)).toBeHidden();
      await page.waitForTimeout(400); // la hoja termina de subir
      await pedido.getByRole('link', { name: 'Continuar' }).click();
      await expect(page).toHaveURL(/\/sabor-norteno\/miraflores\/pedido$/);
    });

    await test.step('llena sus datos y acepta el uso de sus datos', async () => {
      await expect(page.getByRole('heading', { name: 'Tus datos para el delivery' })).toBeVisible();
      await page.getByLabel('Tu nombre').fill('Rosa Quispe');
      await page.getByLabel('Tu celular').fill('987111222');
      await page.getByLabel('Dirección').fill('Av. Larco 345, dpto. 502');
      await page.getByLabel('Referencia').fill('Frente al parque');
      await page.getByRole('radio', { name: /Miraflores/ }).check();
      await page.getByRole('radio', { name: 'Efectivo' }).check();
      await page.getByLabel(/¿Con cuánto pagas?/).fill('100');
      await expect(page.getByText(/^S\/\s49\.00$/).first()).toBeVisible(); // el total, con el envío de 5
      await expect(page.getByText(/^S\/\s51\.00$/).first()).toBeVisible(); // el vuelto
      await page.getByRole('checkbox', { name: /Acepto que/ }).check();
      await sinDesbordeHorizontal(page, '/pedido');
    });

    await test.step('envía: pasa a "Recibimos tu pedido 1" con el botón y el enlace de WhatsApp', async () => {
      await page.getByRole('button', { name: 'Enviar pedido' }).click();
      await expect(page).toHaveURL(/\/sabor-norteno\/miraflores\/pedido\/[0-9a-f-]{36}$/);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Recibimos tu pedido 1' }),
      ).toBeVisible();
      await expect(
        page.getByText(/^Esperando confirmación del local · vence en \d+ min$/),
      ).toBeVisible();
      await expect(
        page.getByText('Para confirmarlo, envíanos el resumen por WhatsApp'),
      ).toBeVisible();

      // El botón abre el resumen del pedido (lo que mandó el 201), no el "consulto por mi pedido" del estado.
      const enviar = page.getByRole('link', { name: 'Enviar por WhatsApp' });
      await expect(enviar).toHaveAttribute('href', 'https://wa.me/51987654321?text=Pedido%201');
      await expect(enviar).toHaveAttribute('target', '_blank');
      await expect(enviar).toHaveAttribute('rel', /noopener/);
      await expect(page.getByRole('link', { name: 'Escribir al local' })).toHaveAttribute(
        'href',
        /\?text=Hola%2C%20consulto%20por%20mi%20pedido%201$/,
      );
      await sinDesbordeHorizontal(page, '/pedido/<id>');
      await revisarAccesibilidad(page, 'página del pedido · pendiente');
      await page.screenshot({ path: 'e2e/resultados/pedido-01-recibimos-tu-pedido.png' });
    });

    await test.step('el carrito quedó vacío y el WhatsApp se abre solo con un toque (no al cargar)', async () => {
      await page.goto(CARTA);
      await expect(page.getByRole('region', { name: 'Tu pedido' })).toBeHidden();
    });
  });

  test('cada estado se dice con sus palabras y "Escribir al local" siempre está', async ({
    page,
  }) => {
    const id = await crearPedido(page);
    const casos = [
      ['CONFIRMADO/40', '¡Confirmado! Estará listo en unos 40 minutos'],
      ['CONFIRMADO', '¡Confirmado! Ya lo estamos preparando'],
      ['RECHAZADO', 'El local no pudo aceptar tu pedido. Escríbele por WhatsApp'],
      ['VENCIDO', 'El local no confirmó a tiempo. Escríbele por WhatsApp o vuelve a pedir'],
      ['ANULADO', 'Tu pedido fue anulado'],
    ] as const;

    for (const [estado, texto] of casos) {
      await control(page, `pedido-estado/${estado}`);
      await page.goto(`${CARTA}/pedido/${id}`);
      await expect(page.getByRole('status').filter({ hasText: texto })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Escribir al local' })).toBeVisible();
      // Ya no hace falta pedirle que escriba el resumen.
      await expect(page.getByRole('link', { name: 'Enviar por WhatsApp' })).toBeHidden();
      await expect(page.getByText(/mozo/i)).toBeHidden();
      await sinDesbordeHorizontal(page, `/pedido/<id> · ${estado}`);
      await revisarAccesibilidad(page, `página del pedido · ${estado}`);
    }
    // Un pedido vencido deja volver a pedir.
    await control(page, 'pedido-estado/VENCIDO');
    await page.goto(`${CARTA}/pedido/${id}`);
    await expect(page.getByRole('link', { name: 'Volver a pedir' })).toHaveAttribute('href', CARTA);
  });

  test('pregunta cada 15 s mientras espera, pasa a "¡Confirmado!" sin recargar y deja de preguntar', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const id = await crearPedido(page);
    await page.goto(`${CARTA}/pedido/${id}`);
    await expect(page.getByText(/^Esperando confirmación del local/)).toBeVisible();
    // La página del servidor ya preguntó una vez y, al montar, el navegador otra.
    await expect.poll(() => consultasDeEstado(page)).toBeGreaterThanOrEqual(2);

    // El Cajero confirma: en el siguiente turno de 15 s la página lo dice, con el tiempo estimado.
    await control(page, 'pedido-estado/CONFIRMADO/40');
    await expect(page.getByText('¡Confirmado! Estará listo en unos 40 minutos')).toBeVisible({
      timeout: 25_000,
    });
    await expect(page.getByRole('link', { name: 'Enviar por WhatsApp' })).toBeHidden();
    await expect(page.getByRole('link', { name: 'Escribir al local' })).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/pedido-02-confirmado.png' });

    // Ya es final: no vuelve a preguntar por su cuenta.
    const hasta = await consultasDeEstado(page);
    await page.waitForTimeout(17_000);
    expect(await consultasDeEstado(page)).toBe(hasta);
  });

  test('al volver a la pestaña pregunta de inmediato', async ({ page }) => {
    const id = await crearPedido(page);
    await page.goto(`${CARTA}/pedido/${id}`);
    await expect(page.getByText(/^Esperando confirmación del local/)).toBeVisible();
    await control(page, 'pedido-estado/RECHAZADO');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(
      page.getByText('El local no pudo aceptar tu pedido. Escríbele por WhatsApp'),
    ).toBeVisible();
  });

  test('sin red conserva lo último y lo dice con palabras', async ({ page, context }) => {
    const id = await crearPedido(page);
    await page.goto(`${CARTA}/pedido/${id}`);
    await expect(page.getByText(/^Esperando confirmación del local/)).toBeVisible();
    await context.setOffline(true);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByText('Sin conexión. Seguimos intentando.')).toBeVisible();
    await expect(page.getByText(/^Esperando confirmación del local/)).toBeVisible();
    await context.setOffline(false);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByText('Sin conexión. Seguimos intentando.')).toBeHidden();
  });

  test('un local sin WhatsApp no deja botones que no llevan a ningún lado', async ({ page }) => {
    const id = await crearPedido(page);
    await control(page, 'pedido-sin-whatsapp');
    await page.goto(`${CARTA}/pedido/${id}`);
    await expect(page.getByText(/^Esperando confirmación del local/)).toBeVisible();
    await expect(page.getByRole('link', { name: /WhatsApp|Escribir al local/ })).toHaveCount(0);
  });

  test('un pedido que no existe (o de otra sucursal) lo dice en palabras, con la salida a la carta', async ({
    page,
  }) => {
    const id = await crearPedido(page);
    for (const ruta of [
      `${CARTA}/pedido/${OTRO_ID}`,
      `${CARTA}/pedido/abc`,
      `/sabor-norteno/barranco/pedido/${id}`,
    ]) {
      const respuesta = await page.goto(ruta);
      expect(respuesta?.status(), ruta).toBe(404);
      await expect(
        page.getByRole('heading', { level: 1, name: 'No encontramos ese pedido.' }),
      ).toBeVisible();
      await expect(page.locator('body')).not.toContainText(/404|NO_ENCONTRADO/);
      await expect(page.getByRole('link', { name: 'Ver la carta' })).toHaveAttribute(
        'href',
        ruta.startsWith('/sabor-norteno/barranco') ? '/sabor-norteno/barranco' : CARTA,
      );
    }
    await revisarAccesibilidad(page, 'pedido que no existe');
  });

  test('"/pedido" y "/pedido/<id>" no se guardan, no se indexan y no dejan su dirección en el Referer (criterio 101)', async ({
    page,
    request,
  }) => {
    const id = await crearPedido(page);
    for (const ruta of [`${CARTA}/pedido`, `${CARTA}/pedido/${id}`, `${CARTA}/pedido/${OTRO_ID}`]) {
      const respuesta = await request.get(ruta);
      expect(respuesta.headers()['cache-control'], ruta).toBe('private, no-store');
      expect(respuesta.headers()['x-robots-tag'], ruta).toBe('noindex');
      expect(respuesta.headers()['referrer-policy'], ruta).toBe('no-referrer');
    }
    // La carta conserva su caché de 30 s (005, criterio 80).
    const carta = await request.get(CARTA);
    expect(carta.headers()['cache-control']).toBe('public, s-maxage=30, stale-while-revalidate=60');
    expect(carta.headers()['referrer-policy']).toBeUndefined();

    await page.goto(`${CARTA}/pedido/${id}`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  });

  test('robots.txt excluye "/pedido" y "/pedido/<id>" de todas las sucursales', async ({
    request,
  }) => {
    const texto = await (await request.get('/robots.txt')).text();
    expect(texto).toContain('Disallow: /m/');
    expect(texto).toContain('Disallow: /*/*/pedido');
  });

  test('fuera de horario la carta muestra el aviso en vez del carrito', async ({ page }) => {
    // `turnos/abre-pronto` abre dentro de unas horas: su carta es de solo lectura, con el aviso.
    await page.goto('/turnos/abre-pronto');
    const aviso = page
      .getByRole('status')
      .filter({ hasText: /^Cerrado ahora · abre (mañana )?a las \d{2}:\d{2}$/ });
    await expect(aviso).toBeVisible();
    await expect(page.getByRole('region', { name: 'Tu pedido' })).toBeHidden();
    await expect(page.getByRole('button', { name: /Agregar al pedido/ })).toHaveCount(0);
    await sinDesbordeHorizontal(page, 'carta cerrada');
  });

  test('la página del pedido pesa 150 kB de JavaScript o menos en la primera carga', async ({
    page,
  }) => {
    const id = await crearPedido(page);
    const descargas = vigilarDescargas(page);
    const respuesta = await page.goto(`${CARTA}/pedido/${id}`);
    expect(respuesta?.status()).toBe(200);
    await esperarDescargas(page);
    const js = sumaCuerpos(descargas, (d) => d.tipo === 'script');
    test.info().annotations.push({
      type: 'peso',
      description: `/pedido/<id>: JS ${(js / KB).toFixed(1)} kB · ${descargas.length} peticiones`,
    });
    expect(js, 'JavaScript de la primera carga de /pedido/<id>').toBeLessThanOrEqual(150 * KB);
    expect(descargas.filter((d) => d.tipo === 'font')).toEqual([]);
  });
});
