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
  baldosaDelCombo,
  crearEscenarioDeInventario,
  escribirCantidad,
  filaDeProducto,
  vigilarEscriturasDeInventario,
  type EscenarioDeInventario,
} from './ayudas-inventario';
import { abrirElComandero, baldosaDeMesa, destino, esperarLaCuenta } from './ayudas-salon';

/**
 * Inventario en la operación (historia 007, entrega 7a, criterio 99) en celulares de 360 px, contra la API real y
 * PostgreSQL, con el tiempo real encendido y sin ningún mock. Cuatro personas de la misma empresa:
 *
 * - Cocina/Barra carga 2 porciones de «Hamburguesa clásica» (Disponibilidad › Porciones del día);
 * - el Mozo ve «Quedan 2» en el combo, lo agrega 2 veces y no puede con un tercero; envía y ve «Sin stock»;
 * - el Supervisor anula 1 combo con «Vuelve al stock» y el comandero del Mozo, sin recargar, vuelve a decir «Quedan 1»;
 * - el Supervisor cuenta y merma la cerveza (por unidades) y lee el kardex; el Administrador ve su regla en Ajustes y el
 *   destino de los sobrantes en el producto.
 *
 * Los pasos corren en serie y cada uno depende del anterior. Toda escritura de inventario y del salón lleva su clave de
 * idempotencia: cada paso lo comprueba con lo que la PWA mandó de verdad.
 */
test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 15_000 });

const TABLETA: BrowserContextOptions = {
  ...CELULAR,
  viewport: { width: 768, height: 1024 },
  isMobile: false,
};

let e: EscenarioDeInventario;
const abiertos: BrowserContext[] = [];

interface Persona {
  page: Page;
  escrituras: Escritura[];
}
let cocina: Persona;
let mozo: Persona;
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
  sucursal?: string,
  opciones: BrowserContextOptions = CELULAR,
): Promise<Persona> {
  const { contexto, page } = await entrarEnCelular(browser, persona, sucursal, opciones);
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

async function marcarSinRecarga(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __sinRecarga: boolean }).__sinRecarga = true;
  });
}
async function afirmarSinRecarga(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => (window as unknown as { __sinRecarga?: boolean }).__sinRecarga),
    'la pestaña no se recargó: el cambio llegó en vivo',
  ).toBe(true);
}

// ---------------------------------------------------------------------------------------------------------

test('Cocina/Barra carga 2 porciones de Hamburguesa clásica y la lista muestra el saldo nuevo', async ({
  browser,
}) => {
  cocina = await entrar(browser, e.cocina);
  const { page } = cocina;

  await test.step('«Porciones del día» está en Disponibilidad; nunca cargada, dice «Sin stock»', async () => {
    await destino(page, 'Disponibilidad').click();
    await page
      .getByRole('group', { name: 'Secciones de disponibilidad' })
      .getByRole('button', { name: 'Porciones del día' })
      .click();
    const fila = filaDeProducto(page, INVENTARIO.hamburguesa);
    await expect(fila).toBeVisible();
    await expect(fila).toContainText('Sin stock');
    await expect(fila).toContainText('Se mermea al cierre');
    await page.screenshot({ path: 'e2e/resultados/inventario-1-porciones-sin-stock.png' });
  });

  await test.step('el teclado numérico carga 2 y la lista deja de decir «Sin stock»', async () => {
    await page.getByRole('button', { name: `Cargar ${INVENTARIO.hamburguesa}` }).click();
    const hoja = page.getByRole('dialog', { name: `Cargar «${INVENTARIO.hamburguesa}»` });
    await expect(hoja).toBeVisible();
    await page.waitForTimeout(400); // la hoja termina de subir
    await escribirCantidad(hoja, '2');
    await expect(hoja).toContainText('Quedarán 2');
    await page.screenshot({ path: 'e2e/resultados/inventario-2-teclado-de-carga.png' });
    await hoja.getByRole('button', { name: 'Agregar a la carga' }).click();
    await expect(hoja).toBeHidden();

    const guardado = esperarEscritura(page, /^\/inventario\/cargas$/);
    await page.getByRole('button', { name: 'Confirmar carga' }).click();
    expect((await guardado).status(), 'la carga se guardó').toBe(201);

    await expect(page.getByText('Carga guardada')).toBeVisible();
    const fila = filaDeProducto(page, INVENTARIO.hamburguesa);
    await expect(fila.locator('.porciones__cifra')).toHaveText('2');
    await expect(fila).not.toContainText('Sin stock');
    await expect(fila).toContainText('Cargadas hoy 2');
    await page.screenshot({ path: 'e2e/resultados/inventario-3-porciones-cargadas.png' });
  });

  afirmarClaves(cocina.escrituras, [['POST', /^\/inventario\/cargas$/]]);
});

test('el Mozo ve «Quedan 2», agrega 2 combos y no puede con un tercero; al enviar, ve «Sin stock»', async ({
  browser,
}) => {
  mozo = await entrar(browser, e.mozo);
  const { page } = mozo;

  await test.step('abre la mesa 1 y entra al comandero', async () => {
    await baldosaDeMesa(page, '1').click();
    const hojaDeMesa = page.getByRole('dialog', { name: 'Abrir mesa 1' });
    await expect(hojaDeMesa).toBeVisible();
    await page.waitForTimeout(400);
    await hojaDeMesa.getByRole('button', { name: 'Abrir mesa', exact: true }).click();
    await esperarLaCuenta(page, 'Mesa 1');
    await abrirElComandero(page, 'Mesa 1');
  });

  await test.step('el combo dice «Quedan 2»: es lo que alcanza de su hamburguesa', async () => {
    await expect(baldosaDelCombo(page, 'Quedan 2')).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/inventario-4-comandero-quedan-2.png' });
  });

  await test.step('en la hoja, la cantidad llega a 2 y no pasa: el tercero no se puede agregar', async () => {
    await baldosaDelCombo(page, 'Quedan 2').click();
    const hoja = page.getByRole('dialog', { name: INVENTARIO.combo });
    await expect(hoja).toBeVisible();
    await expect(hoja).toContainText(`Quedan 2 de ${INVENTARIO.hamburguesa}`);
    const mas = hoja.getByRole('button', { name: `Agregar una unidad de ${INVENTARIO.combo}` });
    await mas.click();
    await expect(
      hoja.getByRole('group', { name: `Cantidad de ${INVENTARIO.combo}` }),
    ).toContainText('2');
    await expect(mas).toHaveAttribute('aria-disabled', 'true');
    await mas.click({ force: true });
    await expect(
      hoja.getByRole('group', { name: `Cantidad de ${INVENTARIO.combo}` }),
    ).toContainText('2');
    await expect(hoja).toContainText('No hay más para agregar');
    await page.waitForTimeout(400);
    await page.screenshot({ path: 'e2e/resultados/inventario-5-hoja-tope.png' });
    await hoja.getByRole('button', { name: `Agregar · ${INVENTARIO.comboDosPrecio}` }).click();
    await expect(hoja).toBeHidden();
  });

  await test.step('con los 2 en el borrador, el combo ya no se puede agregar: «Sin stock»', async () => {
    const sinStock = baldosaDelCombo(page, 'Sin stock');
    await expect(sinStock).toBeVisible();
    await expect(sinStock).toHaveAttribute('aria-disabled', 'true');
    await sinStock.click({ force: true });
    await expect(page.getByRole('dialog', { name: INVENTARIO.combo })).toHaveCount(0);
  });

  await test.step('envía y la cuenta queda con los 2 combos; el comandero sigue diciendo «Sin stock»', async () => {
    const enviado = esperarEscritura(page, /^\/ordenes\/[^/]+\/envios$/);
    await page.getByRole('button', { name: 'Enviar', exact: true }).click();
    expect((await enviado).status(), 'la comanda se envió').toBe(201);
    await esperarLaCuenta(page, 'Mesa 1');
    await abrirElComandero(page, 'Mesa 1');
    const sinStock = baldosaDelCombo(page, 'Sin stock');
    await expect(sinStock).toBeVisible();
    await expect(sinStock).toHaveAttribute('aria-disabled', 'true');
    await sinStock.click({ force: true });
    await expect(page.getByRole('dialog', { name: INVENTARIO.combo })).toHaveCount(0);
    await page.screenshot({ path: 'e2e/resultados/inventario-6-comandero-sin-stock.png' });
  });

  afirmarClaves(mozo.escrituras, [
    ['POST', /^\/ordenes$/],
    ['POST', /^\/ordenes\/[^/]+\/envios$/],
  ]);
});

test('el Supervisor anula 1 combo con «Vuelve al stock» y el comandero del Mozo vuelve a mostrar «Quedan 1»', async ({
  browser,
}) => {
  supervisor = await entrar(browser, e.supervisor);
  const { page } = supervisor;
  await marcarSinRecarga(mozo.page);

  await test.step('anula 1 de 2: motivo y «Vuelve al stock»', async () => {
    await baldosaDeMesa(page, '1').click();
    await esperarLaCuenta(page, 'Mesa 1');
    await page.getByRole('button', { name: `Anular ${INVENTARIO.combo}` }).click();
    const hoja = page.getByRole('dialog', { name: 'Anular ítem' });
    await expect(hoja).toBeVisible();
    await hoja.getByRole('button', { name: `Quitar una unidad de ${INVENTARIO.combo}` }).click();
    await hoja.getByRole('button', { name: 'Error al comandar' }).click();
    await hoja.getByRole('radio', { name: /Vuelve al stock/ }).check();
    await page.waitForTimeout(400);
    await hoja.getByRole('button', { name: 'Anular ítem', exact: true }).click();
    // El Supervisor no pide clave, pero confirma lo que va a pasar.
    const confirmacion = page.getByRole('dialog', { name: `¿Anular 1 × ${INVENTARIO.combo}?` });
    await expect(confirmacion).toBeVisible();
    await page.waitForTimeout(400);
    const anulada = esperarEscritura(page, /\/items\/[^/]+\/anulaciones$/);
    await confirmacion.getByRole('button', { name: 'Sí, anular ítem' }).click();
    expect((await anulada).status(), 'la anulación se guardó').toBeLessThan(300);
    await expect(page.getByText(`Anulaste 1 × ${INVENTARIO.combo}.`)).toBeVisible();
  });

  await test.step('el comandero del Mozo, sin recargar, dice «Quedan 1» y deja agregar uno', async () => {
    await expect(baldosaDelCombo(mozo.page, 'Quedan 1')).toBeVisible();
    await afirmarSinRecarga(mozo.page);
    await mozo.page.screenshot({ path: 'e2e/resultados/inventario-7-comandero-quedan-1.png' });
  });

  afirmarClaves(supervisor.escrituras, [['POST', /\/items\/[^/]+\/anulaciones$/]]);
});

test('el Supervisor ve el stock, cuenta y merma la cerveza, y lee el kardex', async ({
  request,
}) => {
  void request;
  const { page } = supervisor;

  await test.step('«Inventario» está en su barra y lista el stock con lo que quedó', async () => {
    await destino(page, 'Inventario').click();
    await expect(page.getByRole('heading', { name: 'Inventario', level: 1 })).toBeVisible();
    const hamburguesa = filaDeProducto(page, INVENTARIO.hamburguesa);
    await expect(hamburguesa).toContainText('1');
    await expect(filaDeProducto(page, INVENTARIO.cerveza)).toContainText('Sin stock');
    await page.screenshot({ path: 'e2e/resultados/inventario-8-stock.png' });
    await afirmarPantallaDeCelular(page, 'Inventario');
  });

  await test.step('el kardex de la hamburguesa: carga, venta y devolución con su saldo y su autor', async () => {
    await page.getByRole('link', { name: new RegExp(`^${INVENTARIO.hamburguesa}`) }).click();
    const movimientos = page.getByRole('list', {
      name: `Movimientos de ${INVENTARIO.hamburguesa}`,
    });
    await expect(movimientos).toBeVisible();
    await expect(movimientos.locator('li')).toHaveCount(3);
    // Del más nuevo al más viejo.
    await expect(movimientos.locator('li').nth(0)).toContainText('Devolución');
    await expect(movimientos.locator('li').nth(0)).toContainText('+1');
    await expect(movimientos.locator('li').nth(1)).toContainText('Venta');
    await expect(movimientos.locator('li').nth(1)).toContainText('−2');
    await expect(movimientos.locator('li').nth(2)).toContainText('Carga');
    await expect(movimientos.locator('li').nth(2)).toContainText(e.cocina.nombre);
    await page.screenshot({ path: 'e2e/resultados/inventario-9-kardex.png' });
    await afirmarPantallaDeCelular(page, 'Kardex');
    await page.getByRole('link', { name: 'Volver a Inventario' }).click();
  });

  await test.step('«Contar»: escribe lo contado, ve la diferencia antes de confirmar y guarda con un atajo de motivo', async () => {
    await page.getByRole('link', { name: 'Contar', exact: true }).click();
    await expect(page.getByText('Cuenta con el salón en pausa')).toBeVisible();
    await page.getByRole('textbox', { name: `Contado: ${INVENTARIO.cerveza}` }).fill('24');
    await expect(filaDeProducto(page, INVENTARIO.cerveza)).toContainText('Sobran 24');
    await page.screenshot({ path: 'e2e/resultados/inventario-10-contar.png' });
    await afirmarPantallaDeCelular(page, 'Contar');
    await page.getByRole('button', { name: 'Revisar conteo' }).click();
    const hoja = page.getByRole('dialog', { name: 'Confirmar conteo' });
    await expect(hoja).toContainText(INVENTARIO.cerveza);
    await expect(hoja).toContainText('0 → 24');
    await page.waitForTimeout(400);
    await hoja.getByRole('button', { name: 'Conteo', exact: true }).click();
    await page.screenshot({ path: 'e2e/resultados/inventario-11-confirmar-conteo.png' });
    const guardado = esperarEscritura(page, /^\/inventario\/ajustes$/);
    await hoja.getByRole('button', { name: 'Guardar conteo' }).click();
    expect((await guardado).status(), 'el conteo se guardó').toBe(201);
    await expect(page.getByText('Conteo guardado: 1 producto')).toBeVisible();
    await expect(filaDeProducto(page, INVENTARIO.cerveza).locator('.inventario__cifra')).toHaveText(
      '24',
    );
  });

  await test.step('«Merma»: sale 2 con el atajo «Se cayó»', async () => {
    await page.getByRole('link', { name: 'Merma', exact: true }).click();
    await page.getByRole('textbox', { name: `Sale: ${INVENTARIO.cerveza}` }).fill('30');
    await expect(filaDeProducto(page, INVENTARIO.cerveza)).toContainText('Solo hay 24');
    await expect(page.getByRole('button', { name: 'Revisar merma' })).toBeDisabled();
    await page.getByRole('textbox', { name: `Sale: ${INVENTARIO.cerveza}` }).fill('2');
    await expect(filaDeProducto(page, INVENTARIO.cerveza)).toContainText('Quedarán 22');
    await afirmarPantallaDeCelular(page, 'Merma');
    await page.getByRole('button', { name: 'Revisar merma' }).click();
    const hoja = page.getByRole('dialog', { name: 'Confirmar merma' });
    await page.waitForTimeout(400);
    await hoja.getByRole('button', { name: 'Se cayó', exact: true }).click();
    const guardado = esperarEscritura(page, /^\/inventario\/mermas$/);
    await hoja.getByRole('button', { name: 'Registrar merma' }).click();
    expect((await guardado).status(), 'la merma se guardó').toBe(201);
    await expect(page.getByText('Merma registrada: 1 producto')).toBeVisible();
    await expect(filaDeProducto(page, INVENTARIO.cerveza).locator('.inventario__cifra')).toHaveText(
      '22',
    );
  });

  await test.step('el kardex de la cerveza muestra el ajuste y la merma con su motivo', async () => {
    await page.getByRole('link', { name: new RegExp(`^${INVENTARIO.cerveza}`) }).click();
    const movimientos = page.getByRole('list', { name: `Movimientos de ${INVENTARIO.cerveza}` });
    await expect(movimientos.locator('li').nth(0)).toContainText('Merma');
    await expect(movimientos.locator('li').nth(0)).toContainText('Se cayó');
    await expect(movimientos.locator('li').nth(1)).toContainText('Ajuste');
    await expect(movimientos.locator('li').nth(1)).toContainText('+24');
  });

  afirmarClaves(supervisor.escrituras, [
    ['POST', /^\/inventario\/ajustes$/],
    ['POST', /^\/inventario\/mermas$/],
  ]);
});

test('el Administrador ve la regla de la sucursal en Ajustes y el destino de los sobrantes en el producto', async ({
  browser,
}) => {
  const admin = await entrar(browser, e.administrador, e.s1.nombre);
  const { page } = admin;

  await test.step('Ajustes › Inventario: el interruptor cambia la regla y explica cada opción', async () => {
    await destino(page, 'Ajustes').click();
    await page
      .getByRole('group', { name: 'Secciones de Ajustes' })
      .getByRole('button', { name: 'Inventario' })
      .click();
    const regla = page.getByRole('switch', {
      name: 'Bloquear la venta de productos por unidades sin stock',
    });
    await expect(regla).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText('Desactivado: se avisa y se vende igual')).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/inventario-12-ajustes.png' });
    await afirmarPantallaDeCelular(page, 'Ajustes › Inventario');
    const guardado = esperarEscritura(page, /^\/sucursales\/[^/]+\/inventario$/, 'PATCH');
    await regla.click();
    expect((await guardado).status(), 'la regla se guardó').toBe(200);
    await expect(regla).toHaveAttribute('aria-checked', 'true');
    // Se deja como estaba para no afectar a nadie más.
    const devuelto = esperarEscritura(page, /^\/sucursales\/[^/]+\/inventario$/, 'PATCH');
    await regla.click();
    expect((await devuelto).status()).toBe(200);
    await expect(regla).toHaveAttribute('aria-checked', 'false');
  });

  await test.step('en el producto, «Al cierre del día…» solo aparece con el control por porciones', async () => {
    await page.goto(`/carta/productos/${e.hamburguesaId}`);
    const sobrantes = page.getByRole('group', {
      name: 'Al cierre del día, las porciones que sobran',
    });
    await expect(sobrantes).toBeVisible();
    await expect(sobrantes.getByRole('radio', { name: /Se mermean/ })).toBeChecked();
    await sobrantes.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'e2e/resultados/inventario-13-producto-sobrantes.png' });
    await page.getByRole('radio', { name: /Por unidades/ }).check();
    await expect(sobrantes).toBeHidden();
    await page.getByRole('radio', { name: /Por porciones/ }).check();
    await expect(sobrantes).toBeVisible();
  });

  afirmarClaves(admin.escrituras, [['PATCH', /^\/sucursales\/[^/]+\/inventario$/]]);
});

test('en una tableta, el stock y el kardex pasan a tabla y las porciones aprovechan el ancho', async ({
  browser,
}) => {
  const { page } = await entrar(browser, e.supervisor, undefined, TABLETA);
  await destino(page, 'Inventario').click();
  const tabla = page.getByRole('table', { name: 'Stock de la sucursal' });
  await expect(tabla).toBeVisible();
  await expect(tabla.getByRole('columnheader', { name: 'Saldo' })).toBeVisible();
  await page.screenshot({ path: 'e2e/resultados/inventario-14-stock-tableta.png' });
  await tabla.getByRole('link', { name: INVENTARIO.hamburguesa }).click();
  await expect(
    page.getByRole('table', { name: `Movimientos de ${INVENTARIO.hamburguesa}` }),
  ).toBeVisible();
  await page.screenshot({ path: 'e2e/resultados/inventario-15-kardex-tableta.png' });

  // Al Supervisor «Disponibilidad» ya no le cabe en la barra (009, criterio 46): la abre desde Cocina.
  await expect(destino(page, 'Disponibilidad')).toHaveCount(0);
  await destino(page, 'Cocina').click();
  await page.getByRole('link', { name: /Disponibilidad/ }).click();
  await page
    .getByRole('group', { name: 'Secciones de disponibilidad' })
    .getByRole('button', { name: 'Porciones del día' })
    .click();
  await expect(page.getByRole('table', { name: 'Porciones del día' })).toBeVisible();
  await page.screenshot({ path: 'e2e/resultados/inventario-16-porciones-tableta.png' });
});
