import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { CELULAR } from './ayudas';
import { afirmarPantallaDeCelular, entrarEnCelular, type Escritura } from './ayudas-carta';
import {
  INVENTARIO,
  crearEscenarioDeInventario,
  vigilarEscriturasDeInventario,
  type EscenarioDeInventario,
} from './ayudas-inventario';
import { destino } from './ayudas-salon';

/**
 * Compras y alertas de stock (historia 007, entrega 7b, criterio 100) en celulares de 360 px y una tableta, contra la
 * API real y PostgreSQL, con el tiempo real encendido y sin ningún mock. Dos personas de la misma empresa:
 *
 * - la Cajera, desde «Mercadería» de Caja, crea al proveedor y registra 24 «Cerveza Pilsen» con una factura (S/ 60.00 la
 *   línea, S/ 2.50 cada una); al repetir la misma factura, la pantalla lo dice y lleva al ingreso que ya existe;
 * - el Supervisor ve el stock con su costo promedio y su valorizado, el kardex con el ingreso (proveedor, documento y
 *   costo), fija un mínimo de 30 y ve el aviso en su inicio y la lista de Alertas. La Cajera no ve ninguna alerta.
 *
 * Los pasos corren en serie y cada uno depende del anterior. Toda escritura lleva su clave de idempotencia: cada paso lo
 * comprueba con lo que la PWA mandó de verdad.
 */
test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 15_000 });

const TABLETA: BrowserContextOptions = {
  ...CELULAR,
  viewport: { width: 768, height: 1024 },
  isMobile: false,
};

const PROVEEDOR = 'Distribuidora Andina E2E';
const DOCUMENTO = 'F001-4521';

let e: EscenarioDeInventario;
const abiertos: BrowserContext[] = [];

interface Persona {
  page: Page;
  escrituras: Escritura[];
}
let cajera: Persona;
let supervisor: Persona;

test.beforeAll(async ({ request }) => {
  e = await crearEscenarioDeInventario(request);
});
test.afterAll(async () => {
  for (const contexto of abiertos) await contexto.close().catch(() => undefined);
});

async function entrar(
  browser: Browser,
  persona: Parameters<typeof entrarEnCelular>[1],
  opciones: BrowserContextOptions = CELULAR,
): Promise<Persona> {
  const { contexto, page } = await entrarEnCelular(browser, persona, undefined, opciones);
  abiertos.push(contexto);
  return { page, escrituras: vigilarEscriturasDeInventario(page) };
}

/** Toda escritura vista lleva su clave de idempotencia, y se vieron las que se esperaban. */
function afirmarClaves(escrituras: readonly Escritura[], esperadas: [string, RegExp][]): void {
  expect(
    escrituras.filter((w) => !w.clave).map((w) => `${w.metodo} ${w.ruta}`),
    'escrituras sin Idempotency-Key',
  ).toEqual([]);
  for (const [metodo, ruta] of esperadas) {
    expect(
      escrituras.some((w) => w.metodo === metodo && ruta.test(w.ruta)),
      `se esperaba al menos un ${metodo} ${ruta}`,
    ).toBe(true);
  }
}

const esperarEscritura = (page: Page, ruta: RegExp, metodo = 'POST') =>
  page.waitForResponse(
    (r) => r.request().method() === metodo && ruta.test(new URL(r.url()).pathname),
  );

/** Llena el formulario de un ingreso con la factura de la prueba y 24 cervezas a S/ 60.00. */
async function llenarIngreso(page: Page): Promise<void> {
  await page.getByLabel('Número del documento').fill(DOCUMENTO.toLowerCase());
  // Lo que se escribe queda en mayúsculas: lo que la persona ve es lo que viaja.
  await expect(page.getByLabel('Número del documento')).toHaveValue(DOCUMENTO);
  await page.getByLabel('Agregar producto').fill('cerv');
  await page
    .getByRole('list', { name: 'Productos que se pueden agregar' })
    .getByRole('button', { name: new RegExp(INVENTARIO.cerveza) })
    .click();
  const linea = page.getByRole('group', { name: INVENTARIO.cerveza });
  await linea.getByLabel('Cantidad').fill('24');
  await linea.getByLabel('Costo de la línea').fill('60');
  await expect(linea).toContainText('S/ 2.50');
}

/** La tabla cabe en la tableta: no hay que desplazarla de lado para ver ninguna columna. */
async function afirmarTablaSinDesplazamiento(page: Page, donde: string): Promise<void> {
  const medida = await page
    .locator('.ui-tabla-envoltorio')
    .first()
    .evaluate((el) => ({ scroll: el.scrollWidth, ancho: el.clientWidth }));
  expect(medida.scroll, `${donde}: la tabla se desplaza de lado`).toBeLessThanOrEqual(medida.ancho);
}

// ---------------------------------------------------------------------------------------------------------

test('la Cajera crea al proveedor y registra 24 cervezas con su factura desde Mercadería de Caja', async ({
  browser,
}) => {
  cajera = await entrar(browser, e.cajero);
  const { page } = cajera;

  await test.step('«Mercadería» está en Caja y la lista aún está vacía', async () => {
    await page.goto('/caja');
    await page.getByRole('link', { name: 'Mercadería' }).click();
    await expect(page.getByRole('heading', { name: 'Mercadería', level: 1 })).toBeVisible();
    await expect(page.getByText('Aún no hay ingresos de mercadería')).toBeVisible();
    // La Cajera no tiene la sección de Inventario: ni stock ni alertas.
    await expect(page.getByRole('group', { name: 'Secciones de inventario' })).toHaveCount(0);
    await page.screenshot({ path: 'e2e/resultados/compras-1-mercaderia-vacia.png' });
    await afirmarPantallaDeCelular(page, 'Mercadería vacía');
  });

  await test.step('«Registrar ingreso»: crea al proveedor sin salir del formulario', async () => {
    await page.getByRole('link', { name: 'Registrar ingreso' }).first().click();
    await expect(page.getByRole('heading', { name: 'Registrar ingreso', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Nuevo proveedor' }).click();
    const hoja = page.getByRole('dialog', { name: 'Nuevo proveedor' });
    await hoja.getByLabel('Nombre').fill(PROVEEDOR);
    await page.screenshot({ path: 'e2e/resultados/compras-2-proveedor-nuevo.png' });
    const guardado = esperarEscritura(page, /^\/inventario\/proveedores$/);
    await hoja.getByRole('button', { name: 'Guardar proveedor' }).click();
    expect((await guardado).status()).toBe(201);
    await expect(page.getByText(PROVEEDOR)).toBeVisible();
    await expect(
      page.getByRole('button', { name: `Cambiar el proveedor ${PROVEEDOR}` }),
    ).toBeVisible();
  });

  await test.step('lo que falta se dice debajo del botón; con todo completo se revisa y se registra', async () => {
    await expect(page.getByRole('button', { name: 'Revisar ingreso' })).toBeDisabled();
    await expect(
      page.getByRole('status').filter({ hasText: /Falta|Agrega|Escribe/ }),
    ).toBeVisible();
    await llenarIngreso(page);
    await expect(page.getByRole('status').filter({ hasText: 'S/ 60.00' })).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/compras-3-formulario.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Registrar ingreso');
    await page.getByRole('button', { name: 'Revisar ingreso' }).click();
    const hoja = page.getByRole('dialog', { name: 'Confirmar ingreso' });
    await expect(hoja).toContainText(PROVEEDOR);
    await expect(hoja).toContainText(`Factura ${DOCUMENTO}`);
    await expect(hoja).toContainText('24 × S/ 2.50');
    await page.screenshot({ path: 'e2e/resultados/compras-4-confirmar.png' });
    const registrado = esperarEscritura(page, /^\/inventario\/ingresos$/);
    await hoja.getByRole('button', { name: 'Registrar ingreso' }).click();
    expect((await registrado).status()).toBe(201);
  });

  await test.step('el detalle dice que quedó registrado, con el costo y el saldo de la línea', async () => {
    await expect(page.getByText('Ingreso registrado')).toBeVisible();
    await expect(page.getByText(`Factura ${DOCUMENTO}`).first()).toBeVisible();
    await expect(page.getByText(INVENTARIO.cerveza).first()).toBeVisible();
    await expect(page.getByText('S/ 60.00').first()).toBeVisible();
    // La Cajera no anula: eso es del Supervisor y del Administrador.
    await expect(page.getByRole('button', { name: 'Anular ingreso' })).toHaveCount(0);
    await page.screenshot({ path: 'e2e/resultados/compras-5-detalle.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Detalle del ingreso');
  });

  await test.step('la misma factura otra vez: la pantalla lo dice y lleva al ingreso que ya existe', async () => {
    await page.goto('/caja/mercaderia/nueva');
    await page.getByLabel('Buscar proveedor').fill('andina');
    await page
      .getByRole('list', { name: 'Proveedores' })
      .getByRole('button', { name: new RegExp(PROVEEDOR) })
      .click();
    await llenarIngreso(page);
    await page.getByRole('button', { name: 'Revisar ingreso' }).click();
    const hoja = page.getByRole('dialog', { name: 'Confirmar ingreso' });
    const respuesta = esperarEscritura(page, /^\/inventario\/ingresos$/);
    await hoja.getByRole('button', { name: 'Registrar ingreso' }).click();
    expect((await respuesta).status()).toBe(409);
    await expect(hoja.getByText('Este documento ya se registró')).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/compras-6-documento-repetido.png' });
    await hoja.getByRole('link', { name: /Ver ese ingreso/ }).click();
    await expect(page.getByText(`Factura ${DOCUMENTO}`).first()).toBeVisible();
    await expect(page.getByText('Ingreso registrado')).toHaveCount(0);
  });

  await test.step('la lista muestra un solo ingreso', async () => {
    await page.goto('/caja/mercaderia');
    const ingresos = page.getByRole('link', { name: /Ver ingreso/ });
    await expect(ingresos).toHaveCount(1);
    await expect(ingresos).toContainText(PROVEEDOR);
    await expect(ingresos).toContainText(`Factura ${DOCUMENTO}`);
    await page.screenshot({ path: 'e2e/resultados/compras-6b-lista.png' });
    await afirmarPantallaDeCelular(page, 'Mercadería con un ingreso');
  });

  afirmarClaves(cajera.escrituras, [
    ['POST', /^\/inventario\/proveedores$/],
    ['POST', /^\/inventario\/ingresos$/],
  ]);
});

test('el Supervisor ve el costo en el stock y el kardex, fija un mínimo de 30 y ve la alerta', async ({
  browser,
}) => {
  supervisor = await entrar(browser, e.supervisor);
  const { page } = supervisor;

  await test.step('el stock dice 24, con su costo promedio y su valorizado', async () => {
    await destino(page, 'Inventario').click();
    await expect(page.getByRole('heading', { name: 'Inventario', level: 1 })).toBeVisible();
    const fila = page.locator('.ui-fila').filter({ hasText: INVENTARIO.cerveza });
    await expect(fila).toContainText('24');
    await expect(fila).toContainText('S/ 2.50');
    await expect(fila).toContainText('S/ 60.00');
    await page.screenshot({ path: 'e2e/resultados/compras-7-stock.png' });
    await afirmarPantallaDeCelular(page, 'Inventario con costos');
  });

  await test.step('el kardex muestra el ingreso con su proveedor, su documento y su costo', async () => {
    await page.getByRole('link', { name: new RegExp(`^${INVENTARIO.cerveza}`) }).click();
    const movimientos = page.getByRole('list', { name: `Movimientos de ${INVENTARIO.cerveza}` });
    await expect(movimientos.locator('li')).toHaveCount(1);
    const ingreso = movimientos.locator('li').first();
    await expect(ingreso).toContainText('Ingreso');
    await expect(ingreso).toContainText('+24');
    await expect(ingreso).toContainText('Costo S/ 2.50 c/u');
    await expect(ingreso).toContainText(`${PROVEEDOR} · Factura ${DOCUMENTO}`);
    await page.screenshot({ path: 'e2e/resultados/compras-8-kardex.png' });
    await afirmarPantallaDeCelular(page, 'Kardex con costos');
  });

  await test.step('«Fijar mínimo» 30: con 24 en el stock, queda bajo su mínimo', async () => {
    await page.getByRole('button', { name: /Fijar mínimo/ }).click();
    const hoja = page.getByRole('dialog', { name: `Mínimo de ${INVENTARIO.cerveza}` });
    await hoja.getByLabel('Avisar cuando queden menos de').fill('30');
    await expect(hoja.getByText('Ya estaría bajo su mínimo')).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/compras-9-minimo.png' });
    const guardado = esperarEscritura(page, /^\/inventario\/productos\/[^/]+\/minimo$/, 'PUT');
    await hoja.getByRole('button', { name: 'Guardar mínimo' }).click();
    expect((await guardado).status()).toBe(200);
    await expect(page.getByText('Bajo su mínimo').first()).toBeVisible();
    // El aviso corto llega en vivo, sin recargar, y dice qué producto, cuánto queda y cuál es el mínimo.
    await expect(
      page.getByText(`${INVENTARIO.cerveza} bajó de su mínimo: quedan 24, mínimo 30`),
    ).toBeVisible();
  });

  await test.step('en su inicio ve cuántos productos están bajo su mínimo y llega a la lista', async () => {
    await destino(page, 'Salón').click();
    // Con el aviso corto de recién bajado, o con el conteo de después: los dos llevan a la lista.
    const aviso = page.getByRole('link', { name: 'Ver las alertas de stock' });
    await expect(aviso).toBeVisible();
    await expect(
      page.getByText(
        new RegExp(
          `${INVENTARIO.cerveza} bajó de su mínimo: quedan 24, mínimo 30|1 producto bajo su mínimo`,
        ),
      ),
    ).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/compras-10-aviso.png' });
    await afirmarPantallaDeCelular(page, 'Salón con aviso de stock');
    await aviso.click();
    await expect(page).toHaveURL(/\/inventario\/alertas$/);
    const alertas = page.locator('.ui-fila').filter({ hasText: INVENTARIO.cerveza });
    await expect(alertas).toContainText('Mínimo 30');
    await expect(alertas).toContainText('24');
    await page.screenshot({ path: 'e2e/resultados/compras-11-alertas.png' });
    await afirmarPantallaDeCelular(page, 'Alertas');
  });

  await test.step('la Cajera no ve ninguna alerta ni la sección de Inventario', async () => {
    await cajera.page.goto('/caja');
    await expect(cajera.page.getByRole('link', { name: 'Mercadería' })).toBeVisible();
    await expect(cajera.page.getByText(/bajo su mínimo|bajó de su mínimo/)).toHaveCount(0);
    await cajera.page.goto('/inventario/alertas');
    await expect(cajera.page).not.toHaveURL(/\/inventario/);
  });

  afirmarClaves(supervisor.escrituras, [['PUT', /\/minimo$/]]);
});

test('en una tableta, el stock, el kardex, la mercadería y las alertas pasan a tabla', async ({
  browser,
}) => {
  const { page } = await entrar(browser, e.supervisor, TABLETA);
  await destino(page, 'Inventario').click();
  const stock = page.getByRole('table', { name: 'Stock de la sucursal' });
  await expect(stock).toBeVisible();
  for (const columna of ['Costo promedio', 'Valorizado', 'Mínimo']) {
    await expect(stock.getByRole('columnheader', { name: columna })).toBeVisible();
  }
  await afirmarTablaSinDesplazamiento(page, 'Stock');
  await page.screenshot({ path: 'e2e/resultados/compras-12-stock-tableta.png' });

  await stock.getByRole('link', { name: INVENTARIO.cerveza }).click();
  const kardex = page.getByRole('table', { name: `Movimientos de ${INVENTARIO.cerveza}` });
  await expect(kardex.getByRole('columnheader', { name: 'Costo unitario' })).toBeVisible();
  await expect(kardex.getByRole('columnheader', { name: 'Promedio después' })).toBeVisible();
  await afirmarTablaSinDesplazamiento(page, 'Kardex');
  await page.screenshot({ path: 'e2e/resultados/compras-13-kardex-tableta.png' });

  await page.goto('/inventario/mercaderia');
  const ingresos = page.getByRole('table', { name: 'Ingresos de mercadería' });
  await expect(ingresos).toContainText(PROVEEDOR);
  await expect(ingresos).toContainText(`Factura ${DOCUMENTO}`);
  await afirmarTablaSinDesplazamiento(page, 'Ingresos');
  await page.screenshot({ path: 'e2e/resultados/compras-14-ingresos-tableta.png' });

  await page.goto('/inventario/alertas');
  await expect(page.getByRole('table').filter({ hasText: INVENTARIO.cerveza })).toBeVisible();
  await afirmarTablaSinDesplazamiento(page, 'Alertas');
  await page.screenshot({ path: 'e2e/resultados/compras-15-alertas-tableta.png' });
});
