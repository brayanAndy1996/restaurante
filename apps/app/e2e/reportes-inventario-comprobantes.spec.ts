import { readFile } from 'node:fs/promises';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { CELULAR, llamarApi, tokenDeSesion } from './ayudas';
import {
  PLATOS,
  abrirCajaConFondo,
  abrirElCobroDeLaMesa,
  abrirMesaYComandar,
  cobrarYEsperar,
  irAlSalon,
  vigilarEscriturasDeCaja,
} from './ayudas-caja';
import { afirmarPantallaDeCelular, entrarEnCelular, medirPantalla } from './ayudas-carta';
import { filaDelPanel } from './ayudas-facturacion';
import {
  CERVEZA,
  STOCK_9B,
  abrirReportes,
  cambiarLaCuotaDelPlan,
  crearEscenarioDeReportes9b,
  filaDeReporte,
  irAGrupoDeReportes,
  irAVistaDeInventario,
  mesDeHoy,
  monto,
  vigilarEscriturasDeReportes,
  vigilarExportaciones,
  vigilarPeticionesDeReportes,
  type EscenarioDeReportes9b,
} from './ayudas-reportes';
import { abrirElComandero, baldosaDeMesa, esperarLaCuenta, itemDeCuenta } from './ayudas-salon';

/**
 * Reportes de la entrega 9b (historia 009, criterios 54 a 77) en celulares de 360 px y en una tableta, contra la API real
 * y PostgreSQL, sin ningún mock. La empresa, el stock de la cerveza (24 ingresadas a S/ 2.50, 2 mermadas) y las 10
 * porciones de hamburguesa salen de la API; los planes también (S1 con 500 comprobantes al mes, S2 sin `INVENTARIO`).
 * Lo demás lo hacen las personas desde la PWA:
 *
 * - el Mozo comanda 2 cervezas en la mesa 1 y un lomo en la mesa 2; el Supervisor anula una cerveza como merma; el Cajero
 *   cobra las dos mesas (dos boletas: S/ 9.00 y S/ 28.00);
 * - el Supervisor lee Reportes › Inventario (stock valorizado, kardex de la cerveza y mermas con su filtro) y
 *   Reportes › Comprobantes (el mes, la cuota del plan y el enlace al panel de 006); no ve «Exportar a Excel»;
 * - el Administrador exporta el mes a Excel (todas las sucursales y una sola), ve el excedente de la cuota y que S2 no
 *   suma al inventario; en S2 los reportes de inventario ni se ofrecen.
 *
 * Los pasos corren en serie y cada uno depende del anterior. Los reportes solo leen: la prueba comprueba que la PWA no
 * mandó ninguna escritura a `/reportes`.
 */
test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 15_000 });

const TABLETA: BrowserContextOptions = {
  ...CELULAR,
  viewport: { width: 768, height: 1024 },
  isMobile: false,
};

const MES = mesDeHoy();
/** Lo que valen las 20 cervezas que quedan al costo promedio de S/ 2.50 (las porciones no tienen costo). */
const VALORIZADO = '50.00';

let e: EscenarioDeReportes9b;
const abiertos: BrowserContext[] = [];

interface Persona {
  page: Page;
  escrituras: ReturnType<typeof vigilarEscriturasDeCaja>;
  escriturasDeReportes: string[];
  peticionesDeReportes: { ruta: string; estado: number }[];
  exportaciones: ReturnType<typeof vigilarExportaciones>;
}
let mozo: Persona;
let cajero: Persona;
let supervisor: Persona;

test.beforeAll(async ({ request }) => {
  e = await crearEscenarioDeReportes9b(request);
});
test.afterAll(async () => {
  for (const contexto of abiertos) await contexto.close().catch(() => undefined);
});

async function entrar(
  browser: Browser,
  persona: Parameters<typeof entrarEnCelular>[1],
  opciones: BrowserContextOptions = CELULAR,
  sucursal?: string,
): Promise<Persona> {
  const { contexto, page } = await entrarEnCelular(browser, persona, sucursal, opciones);
  abiertos.push(contexto);
  return {
    page,
    escrituras: vigilarEscriturasDeCaja(page),
    escriturasDeReportes: vigilarEscriturasDeReportes(page),
    peticionesDeReportes: vigilarPeticionesDeReportes(page),
    exportaciones: vigilarExportaciones(page),
  };
}

/** Todo lo que se pidió a `/reportes` salió bien, y nada se escribió. */
function afirmarReportesSoloLeen(persona: Persona, esperadas: RegExp[]): void {
  expect(persona.escriturasDeReportes, 'escrituras a /reportes').toEqual([]);
  expect(
    persona.peticionesDeReportes
      .filter((p) => p.estado !== 200)
      .map((p) => `${p.estado} ${p.ruta}`),
    'peticiones a /reportes que no dieron 200',
  ).toEqual([]);
  for (const ruta of esperadas) {
    expect(
      persona.peticionesDeReportes.some((p) => ruta.test(p.ruta)),
      `se esperaba una petición a ${ruta}`,
    ).toBe(true);
  }
}

/** El Mozo abre la mesa y comanda `cantidad` cervezas: con stock controlado, la baldosa dice cuántas quedan. */
async function abrirMesaYComandarCervezas(page: Page, mesa: string, cantidad: number) {
  await irAlSalon(page);
  await baldosaDeMesa(page, mesa).click();
  const hoja = page.getByRole('dialog', { name: `Abrir mesa ${mesa}` });
  await expect(hoja).toBeVisible();
  await page.waitForTimeout(400); // la hoja termina de subir
  await hoja.getByRole('button', { name: 'Abrir mesa', exact: true }).click();
  await esperarLaCuenta(page, `Mesa ${mesa}`);
  await abrirElComandero(page, `Mesa ${mesa}`);
  for (let i = 0; i < cantidad; i++) {
    await page
      .getByRole('group', { name: 'Familias de la carta' })
      .getByRole('button', { name: 'Bebidas' })
      .click();
    await page
      .getByRole('button', {
        name: new RegExp(`^${CERVEZA.nombre}, ${CERVEZA.precio.replace('.', '\\.')}`),
      })
      .click();
    const venta = page.getByRole('dialog', { name: CERVEZA.nombre });
    await expect(venta).toBeVisible();
    await venta.getByRole('button', { name: `Agregar · ${CERVEZA.precio}` }).click();
    await expect(venta).toBeHidden();
  }
  const respuesta = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      /^\/ordenes\/[^/]+\/envios$/.test(new URL(r.url()).pathname),
  );
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  expect((await respuesta).status(), 'la comanda se envió').toBe(201);
  await esperarLaCuenta(page, `Mesa ${mesa}`);
}

// ---------------------------------------------------------------------------------------------------------

test('el Mozo comanda 2 cervezas y un lomo, el Supervisor anula una cerveza como merma y el Cajero cobra las dos mesas', async ({
  browser,
}) => {
  mozo = await entrar(browser, e.mozo);
  cajero = await entrar(browser, e.cajero);
  supervisor = await entrar(browser, e.supervisor);

  await test.step('el Mozo comanda 2 cervezas en la mesa 1 y un lomo en la mesa 2', async () => {
    await abrirMesaYComandarCervezas(mozo.page, '1', 2);
    await expect(itemDeCuenta(mozo.page, CERVEZA.nombre)).toHaveCount(2);
    await abrirMesaYComandar(mozo.page, '2', [PLATOS.lomo]);
  });

  await test.step('el Supervisor anula 1 de las 2 cervezas como merma (la pérdida queda en Reportes › Inventario)', async () => {
    const { page } = supervisor;
    await baldosaDeMesa(page, '1').click();
    await esperarLaCuenta(page, 'Mesa 1');
    await page
      .getByRole('button', { name: `Anular ${CERVEZA.nombre}` })
      .first()
      .click();
    const hoja = page.getByRole('dialog', { name: 'Anular ítem' });
    await expect(hoja).toBeVisible();
    await hoja.getByRole('button', { name: 'Error al comandar' }).click();
    await hoja.getByRole('radio', { name: /Es merma/ }).check();
    await page.waitForTimeout(400);
    await hoja.getByRole('button', { name: 'Anular ítem', exact: true }).click();
    const confirmacion = page.getByRole('dialog', { name: `¿Anular 1 × ${CERVEZA.nombre}?` });
    await expect(confirmacion).toBeVisible();
    await page.waitForTimeout(400);
    const anulada = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        /\/items\/[^/]+\/anulaciones$/.test(new URL(r.url()).pathname),
    );
    await confirmacion.getByRole('button', { name: 'Sí, anular ítem' }).click();
    expect((await anulada).status(), 'la anulación se guardó').toBeLessThan(300);
    await expect(page.getByText(`Anulaste 1 × ${CERVEZA.nombre}.`)).toBeVisible();
  });

  await test.step('el Cajero abre Caja 1 y cobra la mesa 1 (S/ 9.00) y la mesa 2 (S/ 28.00) en efectivo', async () => {
    const { page } = cajero;
    await abrirCajaConFondo(page, 'Caja 1', '200');
    await abrirElCobroDeLaMesa(page, '1');
    const primero = await cobrarYEsperar(page);
    expect(primero.comprobante.numero).toBe('B001-00000001');
    await abrirElCobroDeLaMesa(page, '2');
    const segundo = await cobrarYEsperar(page);
    expect(segundo.comprobante.numero).toBe('B001-00000002');
  });
});

test('el Supervisor ve el stock valorizado, lo filtra y entra al kardex de la cerveza', async ({
  request,
}) => {
  const { page } = supervisor;
  await abrirReportes(page);

  await test.step('su barra tiene Inventario entre los grupos; Stock es lo primero que se ve', async () => {
    const grupos = page.getByRole('group', { name: 'Tipo de reporte' });
    await expect(grupos.getByRole('button')).toHaveText([
      'Ventas',
      'Control',
      'Inventario',
      'Comprobantes',
    ]);
    await irAGrupoDeReportes(page, 'Inventario');
    await expect(
      page
        .getByRole('group', { name: 'Reportes de inventario' })
        .getByRole('button', { name: 'Stock', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  await test.step(`el valorizado al costo promedio es S/ ${VALORIZADO} (20 cervezas a S/ 2.50) y es el que dice Inventario`, async () => {
    const valor = page.getByRole('list', { name: 'Valor del stock', exact: true });
    await expect(valor).toContainText('Valorizado al costo promedio');
    await expect(valor).toContainText(monto(VALORIZADO));
    // Criterio 55: las mismas cifras que la lista de Inventario, pedidas con la misma sesión.
    const delInventario = await llamarApi<{ totalValorizado: string }>(
      request,
      '/inventario/stock',
      {
        token: await tokenDeSesion(page),
      },
    );
    expect(delInventario.estado, 'GET /inventario/stock').toBe(200);
    expect(delInventario.cuerpo.totalValorizado).toBe(VALORIZADO);

    const productos = page.getByRole('list', { name: `Stock de ${e.s1.nombre}` });
    await expect(productos).toBeVisible();
    await expect(productos.getByRole('link')).toHaveCount(2);
    const cerveza = productos.getByRole('link', { name: new RegExp(`^${CERVEZA.nombre}, `) });
    await expect(cerveza).toContainText('20');
    await expect(cerveza).toContainText(monto('2.50'));
    await expect(cerveza).toContainText(monto(VALORIZADO));
    const hamburguesa = productos.getByRole('link', {
      name: new RegExp(`^${STOCK_9B.hamburguesa}, `),
    });
    await expect(hamburguesa).toContainText('10');
    await page.screenshot({ path: 'e2e/resultados/reportes-inv-1-stock.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Inventario › Stock');
  });

  await test.step('«Porciones» deja solo la hamburguesa; «Todos» devuelve la cerveza', async () => {
    const control = page.getByRole('group', { name: 'Tipo de control' });
    await control.getByRole('button', { name: 'Porciones', exact: true }).click();
    const productos = page.getByRole('list', { name: `Stock de ${e.s1.nombre}` });
    await expect(productos.getByRole('link')).toHaveCount(1);
    await expect(productos).toContainText(STOCK_9B.hamburguesa);
    await expect(productos).not.toContainText(CERVEZA.nombre);
    await control.getByRole('button', { name: 'Todos', exact: true }).click();
    await expect(productos.getByRole('link')).toHaveCount(2);
  });

  await test.step('tocar la cerveza abre su kardex: ingreso, merma manual, ventas y anulación', async () => {
    await page.getByRole('link', { name: new RegExp(`^${CERVEZA.nombre}, `) }).click();
    await expect(page).toHaveURL(/[?&]ver=kardex/);
    await expect(page.getByRole('heading', { name: CERVEZA.nombre, level: 2 })).toBeVisible();
    const saldo = page.getByRole('region', { name: 'Saldo actual' });
    await expect(saldo).toContainText('20');
    await expect(saldo).toContainText(monto('2.50'));
    await expect(saldo).toContainText(monto(VALORIZADO));
    const movimientos = page.getByRole('list', { name: `Movimientos de ${CERVEZA.nombre}` });
    await expect(movimientos).toContainText('Ingreso');
    await expect(movimientos).toContainText('Merma');
    await expect(movimientos).toContainText('Venta');
    await page.screenshot({ path: 'e2e/resultados/reportes-inv-2-kardex.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Inventario › Kardex');
  });

  await test.step('«Stock» vuelve a la lista con sus filtros', async () => {
    await page.getByRole('link', { name: 'Stock', exact: true }).click();
    await expect(page).not.toHaveURL(/[?&]ver=kardex/);
    await expect(page.getByRole('list', { name: `Stock de ${e.s1.nombre}` })).toBeVisible();
  });

  afirmarReportesSoloLeen(supervisor, [
    /^\/reportes\/inventario\/stock(\?|$)/,
    /^\/reportes\/inventario\/kardex\/[^?]+/,
  ]);
});

test('Mermas: totales por origen, lista con su costo y el filtro por origen y periodo', async () => {
  const { page } = supervisor;
  await irAVistaDeInventario(page, 'Mermas');

  await test.step('los totales: merma manual S/ 5.00 (2 botellas), ítem anulado S/ 2.50 (1) y cierre del día sin nada', async () => {
    const origenes = page.getByRole('list', { name: 'Mermas por origen', exact: true });
    const manual = origenes.getByRole('listitem').filter({ hasText: 'Merma manual' });
    await expect(manual).toContainText('1 movimiento');
    await expect(manual).toContainText('2 unidades o porciones');
    await expect(manual).toContainText(monto('5.00'));
    const anulado = origenes.getByRole('listitem').filter({ hasText: 'Ítem anulado' });
    await expect(anulado).toContainText('1 movimiento');
    await expect(anulado).toContainText(monto('2.50'));
    await expect(
      origenes.getByRole('listitem').filter({ hasText: 'Cierre del día' }),
    ).toContainText('0 movimientos');
    const lista = page.getByRole('list', { name: 'Mermas', exact: true });
    await expect(lista.getByRole('link')).toHaveCount(2);
    await expect(lista).toContainText(STOCK_9B.motivoDeLaMerma);
    await page.screenshot({ path: 'e2e/resultados/reportes-inv-3-mermas.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Inventario › Mermas');
  });

  await test.step('«Ítem anulado» deja solo la anulación y pide solo ese origen a la API', async () => {
    const pedida = page.waitForResponse(
      (r) =>
        /\/reportes\/inventario\/mermas\?/.test(r.url()) && r.url().includes('origen=ANULACION'),
    );
    await page
      .getByRole('group', { name: 'Origen de la merma' })
      .getByRole('button', { name: 'Ítem anulado', exact: true })
      .click();
    expect((await pedida).status()).toBe(200);
    const lista = page.getByRole('list', { name: 'Mermas', exact: true });
    await expect(lista.getByRole('link')).toHaveCount(1);
    await expect(lista).toContainText('Ítem anulado');
    await expect(lista).not.toContainText(STOCK_9B.motivoDeLaMerma);
    await expect(
      page.getByRole('list', { name: 'Mermas por origen' }).getByRole('listitem'),
    ).toHaveCount(1);
  });

  await test.step('«Cierre del día» no tiene nada; «Todas» devuelve las dos mermas', async () => {
    const origen = page.getByRole('group', { name: 'Origen de la merma' });
    await origen.getByRole('button', { name: 'Cierre del día', exact: true }).click();
    await expect(page.getByText('No hay mermas en este periodo')).toBeVisible();
    await origen.getByRole('button', { name: 'Todas', exact: true }).click();
    await expect(
      page.getByRole('list', { name: 'Mermas', exact: true }).getByRole('link'),
    ).toHaveCount(2);
  });

  await test.step('«Ayer» no tiene mermas; «Hoy» las trae de vuelta', async () => {
    await page.getByLabel('Periodo').selectOption({ label: 'Ayer' });
    await expect(page.getByText('No hay mermas en este periodo')).toBeVisible();
    await page.getByLabel('Periodo').selectOption({ label: 'Hoy' });
    await expect(
      page.getByRole('list', { name: 'Mermas', exact: true }).getByRole('link'),
    ).toHaveCount(2);
  });

  await test.step('tocar una merma abre el kardex y «Mermas» vuelve a la lista', async () => {
    await page.getByRole('list', { name: 'Mermas', exact: true }).getByRole('link').first().click();
    await expect(page).toHaveURL(/[?&]ver=kardex/);
    await expect(page.getByRole('heading', { name: CERVEZA.nombre, level: 2 })).toBeVisible();
    await page.getByRole('link', { name: 'Mermas', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Mermas por origen' })).toBeVisible();
  });

  afirmarReportesSoloLeen(supervisor, [/^\/reportes\/inventario\/mermas(\?|$)/]);
});

test('Comprobantes: el mes, la cuota del plan, el enlace al panel de 006 y sin «Exportar a Excel» para el Supervisor', async () => {
  const { page } = supervisor;
  await irAGrupoDeReportes(page, 'Comprobantes');

  await test.step('el mes es el de hoy y la sucursal es la suya, sin selector', async () => {
    await expect(page.getByLabel('Mes', { exact: true })).toHaveValue(MES);
    await expect(page.getByLabel('Sucursal', { exact: true })).toHaveCount(0);
  });

  await test.step('la cuota del plan: «2 de 500 comprobantes del plan» y sin excedente', async () => {
    const cuota = page.getByRole('list', { name: `Cuota del plan de ${e.s1.nombre}` });
    await expect(cuota).toContainText('2 de 500 comprobantes del plan');
    await expect(cuota).toContainText('Plan E2E con cuota');
    await expect(cuota).not.toContainText('Excedente');
  });

  await test.step('por tipo: dos boletas que suman S/ 37.00', async () => {
    const tipos = page.getByRole('list', { name: `Comprobantes de ${e.s1.nombre} por tipo` });
    const boletas = tipos.getByRole('listitem').filter({ hasText: 'Boleta' });
    await expect(boletas).toContainText('2 comprobantes');
    await expect(boletas).toContainText(monto('37.00'));
    await page.screenshot({ path: 'e2e/resultados/reportes-comp-1-mes.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Comprobantes');
  });

  await test.step('cada estado con comprobantes enlaza al panel de Caja, en ese estado y en ese mes', async () => {
    const estados = page.getByRole('list', {
      name: `Estado de los comprobantes de ${e.s1.nombre}`,
    });
    const enlaces = estados.getByRole('link', { name: /Ver en el panel de comprobantes/ });
    expect(await enlaces.count(), 'algún estado con comprobantes enlaza al panel').toBeGreaterThan(
      0,
    );
    const enlace = enlaces.first();
    const etiqueta = (await enlace.getAttribute('aria-label')) ?? '';
    await enlace.click();
    await expect(page).toHaveURL(/\/caja\/comprobantes\?/);
    await expect(page).toHaveURL(new RegExp(`desde=${MES}-01`));
    await expect(page).toHaveURL(/estado=[A-Z_]+/);
    await expect(page.getByRole('heading', { name: 'Comprobantes', level: 1 })).toBeVisible();
    expect(etiqueta).toMatch(/: [12]\./);
    await expect(filaDelPanel(page, 'B001-00000001')).toBeVisible();
    await expect(filaDelPanel(page, 'B001-00000002')).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Reportes', level: 1 })).toBeVisible();
  });

  await test.step('el Supervisor no ve «Exportar a Excel» ni pide la exportación', async () => {
    await expect(page.getByRole('button', { name: 'Exportar a Excel' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Exportar a Excel' })).toHaveCount(0);
    await expect(page.getByText('Excel para tu contador')).toHaveCount(0);
    expect(supervisor.exportaciones, 'ninguna petición a la exportación').toEqual([]);
  });

  afirmarReportesSoloLeen(supervisor, [/^\/reportes\/comprobantes\?/]);
});

test('el Administrador exporta el mes a Excel (todas las sucursales y una sola) y ve el excedente de la cuota', async ({
  browser,
  request,
}) => {
  const admin = await entrar(browser, e.administrador, CELULAR, e.s1.nombre);
  const { page } = admin;
  await abrirReportes(page);
  await irAGrupoDeReportes(page, 'Comprobantes');

  const nombresDescargados: string[] = [];

  /** Toca «Exportar a Excel» y devuelve la descarga: el navegador la entrega con el nombre que la PWA le puso. */
  async function exportar() {
    const [descarga] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Exportar a Excel', exact: true }).click(),
    ]);
    nombresDescargados.push(descarga.suggestedFilename());
    return descarga;
  }

  await test.step('con dos sucursales elige cuál mirar y ve el botón «Exportar a Excel» con su ayuda', async () => {
    await expect(page.getByLabel('Sucursal', { exact: true })).toHaveValue('');
    const exportacion = page.getByRole('region', { name: 'Exportar a Excel' });
    await expect(exportacion).toContainText('Excel para tu contador');
    await expect(exportacion).toContainText('todas tus sucursales');
    await expect(page.getByRole('button', { name: 'Exportar a Excel', exact: true })).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/reportes-comp-2-admin.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Comprobantes › Administrador');
  });

  await test.step('«Todas las sucursales»: descarga comprobantes-AAAA-MM.xlsx, un archivo de verdad', async () => {
    const descarga = await exportar();
    expect(descarga.suggestedFilename()).toBe(`comprobantes-${MES}.xlsx`);
    const ruta = await descarga.path();
    const bytes = await readFile(ruta);
    // Un .xlsx es un zip: empieza con «PK» y trae su hoja de cálculo.
    expect(bytes.subarray(0, 2).toString('latin1'), 'el archivo es un zip').toBe('PK');
    expect(bytes.length, 'el archivo trae contenido').toBeGreaterThan(1_000);
    expect(
      bytes.includes(Buffer.from('xl/worksheets/sheet1.xml')),
      'trae la hoja Comprobantes',
    ).toBe(true);
    const aviso = page.getByRole('region', { name: 'Exportar a Excel' });
    await expect(aviso).toContainText('Archivo descargado');
    await expect(aviso).toContainText(`comprobantes-${MES}.xlsx`);
    await page.screenshot({
      path: 'e2e/resultados/reportes-comp-3-descargado.png',
      fullPage: true,
    });
  });

  await test.step('con una sucursal elegida: el nombre lleva la sucursal y el mes', async () => {
    await page.getByLabel('Sucursal', { exact: true }).selectOption(e.s1.id);
    await expect(page.getByRole('region', { name: 'Exportar a Excel' })).toContainText(e.s1.nombre);
    // Otra sucursal es otro archivo: el aviso del anterior se va.
    await expect(page.getByText('Archivo descargado')).toHaveCount(0);
    const descarga = await exportar();
    const nombre = descarga.suggestedFilename();
    expect(nombre).toMatch(new RegExp(`^comprobantes-.+-${MES}\\.xlsx$`));
    expect(nombre.toLowerCase()).toContain('miraflores');
    expect(nombre, 'el nombre no lleva espacios ni tildes').toMatch(/^[\w.-]+$/);
    const bytes = await readFile(await descarga.path());
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
  });

  await test.step('cada exportación pidió el archivo una sola vez, con el tipo de Excel', async () => {
    expect(admin.exportaciones.map((x) => x.estado)).toEqual([200, 200]);
    expect(admin.exportaciones[0]?.ruta).toBe(`/reportes/comprobantes/exportacion?mes=${MES}`);
    expect(admin.exportaciones[1]?.ruta).toBe(
      `/reportes/comprobantes/exportacion?mes=${MES}&sucursalId=${e.s1.id}`,
    );
    // El nombre con el que se descargó es el que la API puso en `Content-Disposition` (la PWA no lo puede leer entre
    // orígenes y arma el mismo nombre por su cuenta: los dos tienen que coincidir).
    expect(admin.exportaciones[0]?.disposicion).toBe(
      `attachment; filename="${nombresDescargados[0]}"`,
    );
    expect(admin.exportaciones[1]?.disposicion).toBe(
      `attachment; filename="${nombresDescargados[1]}"`,
    );
    for (const x of admin.exportaciones) {
      expect(x.tipo).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }
  });

  await test.step('con la cuota del plan en 1, el reporte dice «2 de 1» y «Excedente: 1»', async () => {
    await cambiarLaCuotaDelPlan(request, e, 1);
    await page.getByRole('button', { name: 'Actualizar' }).click();
    const cuota = page.getByRole('list', { name: `Cuota del plan de ${e.s1.nombre}` });
    await expect(cuota).toContainText('2 de 1 comprobantes del plan');
    await expect(cuota).toContainText('Excedente: 1');
    await expect(cuota).toContainText('La cuota no bloquea la emisión');
    await page.screenshot({ path: 'e2e/resultados/reportes-comp-4-excedente.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Comprobantes › Excedente');
  });

  await test.step('el panel al que lleva el Administrador es el de Ajustes, con la sucursal elegida', async () => {
    const enlace = page
      .getByRole('list', { name: `Estado de los comprobantes de ${e.s1.nombre}` })
      .getByRole('link', { name: /Ver en el panel de comprobantes/ })
      .first();
    await enlace.click();
    await expect(page).toHaveURL(/\/administracion\/comprobantes\?/);
    await expect(page).toHaveURL(new RegExp(`sucursal=${e.s1.id}`));
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Reportes', level: 1 })).toBeVisible();
  });

  afirmarReportesSoloLeen(admin, [
    /^\/reportes\/comprobantes\?/,
    /^\/reportes\/comprobantes\/exportacion\?/,
  ]);
});

test('el Administrador ve el inventario de la sucursal que lo tiene y un aviso de la que no', async ({
  browser,
}) => {
  const admin = await entrar(browser, e.administrador, CELULAR, e.s1.nombre);
  const { page } = admin;
  await abrirReportes(page);
  await irAGrupoDeReportes(page, 'Inventario');

  await test.step('con «Todas las sucursales» solo suma S1 y dice que S2 no tiene Inventario en su plan', async () => {
    await expect(page.getByLabel('Sucursal', { exact: true })).toHaveValue('');
    await expect(page.getByRole('list', { name: 'Valor del stock', exact: true })).toContainText(
      monto(VALORIZADO),
    );
    await expect(page.getByRole('list', { name: `Stock de ${e.s1.nombre}` })).toBeVisible();
    await expect(page.getByText('Faltan sucursales en este reporte')).toBeVisible();
    await expect(
      page.getByText(
        `${e.s2.nombre} no tiene Inventario en su plan, así que sus cifras no suman aquí.`,
      ),
    ).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/reportes-inv-4-admin.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Inventario › Administrador');
  });

  await test.step('pedir expresamente la sucursal sin el módulo dice por qué no hay inventario', async () => {
    await page.getByLabel('Sucursal', { exact: true }).selectOption(e.s2.id);
    await expect(
      page.getByText('El inventario no está incluido en el plan de esta sucursal.'),
    ).toBeVisible();
    await page.getByLabel('Sucursal', { exact: true }).selectOption('');
    await expect(page.getByRole('list', { name: `Stock de ${e.s1.nombre}` })).toBeVisible();
  });

  await test.step('el kardex de la cerveza, desde las mermas de «Todas», dice de qué sucursal es', async () => {
    await irAVistaDeInventario(page, 'Mermas');
    await page.getByRole('list', { name: 'Mermas', exact: true }).getByRole('link').first().click();
    await expect(page.getByRole('heading', { name: CERVEZA.nombre, level: 2 })).toBeVisible();
    await expect(page.locator('.reportes__kardex-titulo').getByText(e.s1.nombre)).toBeVisible();
    await expect(
      page.getByRole('list', { name: `Movimientos de ${CERVEZA.nombre}` }),
    ).toBeVisible();
  });

  // El 403 de S2 es la respuesta esperada de esa sola petición: lo demás sale con 200 y nada se escribe.
  expect(admin.escriturasDeReportes, 'escrituras a /reportes').toEqual([]);
  expect(
    admin.peticionesDeReportes.filter((p) => p.estado !== 200).map((p) => `${p.estado} ${p.ruta}`),
  ).toEqual([expect.stringMatching(/^403 \/reportes\/inventario\/stock\?.*sucursalId=/)]);
});

test('en una sucursal sin el módulo INVENTARIO no se ofrecen los reportes de inventario', async ({
  browser,
}) => {
  const admin = await entrar(browser, e.administrador, CELULAR, e.s2.nombre);
  const { page } = admin;

  await test.step('Reportes ofrece Ventas, Control y Comprobantes, pero no Inventario', async () => {
    await abrirReportes(page);
    const grupos = page.getByRole('group', { name: 'Tipo de reporte' });
    await expect(grupos.getByRole('button')).toHaveText(['Ventas', 'Control', 'Comprobantes']);
    await expect(grupos.getByRole('button', { name: 'Inventario' })).toHaveCount(0);
  });

  await test.step('la dirección del stock tampoco promete datos: explica que el plan no lo incluye', async () => {
    await page.goto('/reportes?ver=stock');
    const aviso = page.getByRole('status').filter({
      hasText: 'El inventario no está en el plan de esta sucursal',
    });
    await expect(aviso).toBeVisible();
    await expect(aviso).toContainText(`${e.s2.nombre} no tiene el módulo de Inventario`);
    await expect(page.getByRole('list', { name: /^Stock de / })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Reportes de inventario' })).toHaveCount(0);
    await page.screenshot({ path: 'e2e/resultados/reportes-inv-5-sin-modulo.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › sin el módulo de Inventario');
  });

  await test.step('Comprobantes sí sale: el consolidado trae S1 y S2, y el plan de S2 no tiene cuota', async () => {
    await irAGrupoDeReportes(page, 'Comprobantes');
    await expect(page.getByRole('heading', { name: e.s2.nombre, level: 2 })).toBeVisible();
    const cuotaDeS2 = page.getByRole('list', { name: `Cuota del plan de ${e.s2.nombre}` });
    await expect(cuotaDeS2).toContainText('0 comprobantes emitidos');
    await expect(cuotaDeS2).toContainText('Plan E2E sin inventario (sin cuota)');
    await expect(
      page.getByRole('list', { name: `Cuota del plan de ${e.s1.nombre}` }),
    ).toContainText('comprobantes del plan');
  });

  expect(
    admin.peticionesDeReportes.filter((p) => p.ruta.startsWith('/reportes/inventario')),
    'no se pidió ningún reporte de inventario',
  ).toEqual([]);
  afirmarReportesSoloLeen(admin, [/^\/reportes\/comprobantes\?/]);
});

test('en una tableta, stock, mermas y comprobantes caben sin desplazarse de lado', async ({
  browser,
}) => {
  const persona = await entrar(browser, e.supervisor, TABLETA);
  const { page } = persona;
  await abrirReportes(page);

  const sinDesplazamiento = async (donde: string) => {
    const medida = await medirPantalla(page);
    expect(medida.scrollWidth, `${donde}: la pantalla se desplaza de lado`).toBeLessThanOrEqual(
      medida.clientWidth,
    );
    const tabla = page.locator('.ui-tabla-envoltorio').first();
    if ((await tabla.count()) > 0) {
      const medidaDeTabla = await tabla.evaluate((el) => ({
        scroll: el.scrollWidth,
        ancho: el.clientWidth,
      }));
      expect(medidaDeTabla.scroll, `${donde}: la tabla se desplaza de lado`).toBeLessThanOrEqual(
        medidaDeTabla.ancho,
      );
    }
  };

  await irAGrupoDeReportes(page, 'Inventario');
  const stock = page.getByRole('table', { name: `Stock de ${e.s1.nombre}` });
  for (const columna of ['Producto', 'Saldo', 'Costo promedio', 'Valorizado', 'Mínimo']) {
    await expect(stock.getByRole('columnheader', { name: columna })).toBeVisible();
  }
  const fila = stock.getByRole('row').filter({ hasText: CERVEZA.nombre });
  await expect(fila).toContainText(monto('2.50'));
  await expect(fila).toContainText(monto(VALORIZADO));
  await sinDesplazamiento('Stock');
  await page.screenshot({
    path: 'e2e/resultados/reportes-inv-6-stock-tableta.png',
    fullPage: true,
  });

  await fila.getByRole('link', { name: CERVEZA.nombre }).click();
  await expect(page.getByRole('heading', { name: CERVEZA.nombre, level: 2 })).toBeVisible();
  const kardex = page.getByRole('table', { name: `Movimientos de ${CERVEZA.nombre}` });
  await expect(kardex).toContainText('Ingreso');
  await sinDesplazamiento('Kardex');
  await page.screenshot({
    path: 'e2e/resultados/reportes-inv-7-kardex-tableta.png',
    fullPage: true,
  });
  await page.getByRole('link', { name: 'Stock', exact: true }).click();

  await irAVistaDeInventario(page, 'Mermas');
  const mermas = page.getByRole('table', { name: 'Mermas', exact: true });
  for (const columna of ['Fecha', 'Producto', 'Origen', 'Cantidad', 'Costo', 'Registró']) {
    await expect(mermas.getByRole('columnheader', { name: columna })).toBeVisible();
  }
  await expect(mermas.getByRole('row').filter({ hasText: STOCK_9B.motivoDeLaMerma })).toContainText(
    monto('5.00'),
  );
  await sinDesplazamiento('Mermas');
  await page.screenshot({
    path: 'e2e/resultados/reportes-inv-8-mermas-tableta.png',
    fullPage: true,
  });

  await irAGrupoDeReportes(page, 'Comprobantes');
  await expect(
    filaDeReporte(page, `Cuota del plan de ${e.s1.nombre}`, 'comprobantes del plan'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Exportar a Excel' })).toHaveCount(0);
  await sinDesplazamiento('Comprobantes');
  await page.screenshot({ path: 'e2e/resultados/reportes-comp-5-tableta.png', fullPage: true });

  afirmarReportesSoloLeen(persona, [
    /^\/reportes\/inventario\/stock(\?|$)/,
    /^\/reportes\/inventario\/mermas(\?|$)/,
    /^\/reportes\/comprobantes\?/,
  ]);
});
