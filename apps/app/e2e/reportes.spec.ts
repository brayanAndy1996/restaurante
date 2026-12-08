import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { CELULAR } from './ayudas';
import {
  PLATOS,
  abrirCajaConFondo,
  abrirElCobroDeLaMesa,
  abrirMesaYComandar,
  botonDeCobrar,
  cobrarYEsperar,
  darClaveDeSupervisor,
  vigilarEscriturasDeCaja,
} from './ayudas-caja';
import { afirmarPantallaDeCelular, entrarEnCelular, medirPantalla } from './ayudas-carta';
import {
  CUENTA_C,
  TOTAL_CUENTA_C,
  abrirReportes,
  crearEscenarioDeReportes,
  filaDeReporte,
  irASeccionDeReportes,
  monto,
  vigilarEscriturasDeReportes,
  vigilarPeticionesDeReportes,
} from './ayudas-reportes';
import {
  afirmarClavesDelSalon,
  destino,
  itemDeCuenta,
  CARTA,
  type EscenarioDeSalon,
} from './ayudas-salon';

/**
 * Reportes de la entrega 9a (historia 009, criterio 53) en celulares de 360 px y en una tableta, contra la API real y
 * PostgreSQL, sin ningún mock. Cuatro personas de la misma empresa, cada una en su propio contexto:
 *
 * - el Mozo comanda la «cuenta C» de 006 (2 Lomo saltado, Gaseosa 1 L, 2 bolsas y 1 Mandarina: S/ 69.20) y el Cajero la
 *   cobra en efectivo;
 * - el Supervisor abre Reportes › Ventas y ve S/ 69.20 en el total y en Efectivo; el Mozo anula un ítem de otra mesa con
 *   la clave del Supervisor y el Supervisor lo ve en Control con su nombre como quien autorizó;
 * - el Cajero no ve «Reportes» ni llega a la pantalla por la dirección; el Administrador ve el consolidado.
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

let e: EscenarioDeSalon;
const abiertos: BrowserContext[] = [];

interface Persona {
  page: Page;
  escrituras: ReturnType<typeof vigilarEscriturasDeCaja>;
  escriturasDeReportes: string[];
  peticionesDeReportes: { ruta: string; estado: number }[];
}
let mozo: Persona;
let cajero: Persona;
let supervisor: Persona;

test.beforeAll(async ({ request }) => {
  e = await crearEscenarioDeReportes(request);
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

// ---------------------------------------------------------------------------------------------------------

test('el Mozo comanda la cuenta C en la mesa 1 y el Cajero la cobra en efectivo (S/ 69.20)', async ({
  browser,
}) => {
  mozo = await entrar(browser, e.mozo);
  cajero = await entrar(browser, e.cajero);

  await test.step('el Mozo abre la mesa 1 y comanda 2 lomos, una gaseosa de 1 L, 2 bolsas y una mandarina', async () => {
    await abrirMesaYComandar(mozo.page, '1', [
      PLATOS.lomo,
      PLATOS.lomo,
      CUENTA_C.gaseosaGrande,
      CUENTA_C.bolsa,
      CUENTA_C.bolsa,
      CUENTA_C.mandarina,
    ]);
    // La cuenta del Mozo suma los precios (S/ 68.20); el ICBPER de las 2 bolsas (S/ 1.00) se agrega al cobrar.
    await expect(mozo.page.locator('.cuenta__total')).toContainText(monto('68.20'));
  });

  await test.step('el Cajero abre Caja 1 con S/ 200.00 y cobra la mesa 1 entera en efectivo', async () => {
    const { page } = cajero;
    await abrirCajaConFondo(page, 'Caja 1', '200');
    await abrirElCobroDeLaMesa(page, '1');
    await expect(botonDeCobrar(page)).toHaveText(
      new RegExp(`^Cobrar ${monto(TOTAL_CUENTA_C).source}$`),
    );
    const cobro = await cobrarYEsperar(page);
    expect(cobro.comprobante.numero).toBe('B001-00000001');
    expect(cobro.cuenta).toMatchObject({ estado: 'CERRADA', saldo: '0.00' });
    await expect(page.getByText('Boleta · B001-00000001')).toBeVisible();
  });

  afirmarClavesDelSalon(mozo.escrituras, [['POST', /\/ordenes\/[^/]+\/envios$/]]);
  afirmarClavesDelSalon(cajero.escrituras, [
    ['POST', /^\/turnos$/],
    ['POST', /\/cuentas\/[^/]+\/cobros$/],
  ]);
});

test('el Supervisor abre Reportes › Ventas y ve S/ 69.20 en el total y en Efectivo', async ({
  browser,
}) => {
  supervisor = await entrar(browser, e.supervisor);
  const { page } = supervisor;

  await test.step('su barra tiene Reportes; Disponibilidad pasó a Cocina', async () => {
    const barra = page.getByRole('navigation', { name: 'Principal' });
    await expect(barra.getByRole('link')).toHaveText([
      'Salón',
      'Caja',
      'Cocina',
      'Inventario',
      'Reportes',
    ]);
    await expect(barra.getByRole('link', { name: 'Disponibilidad' })).toHaveCount(0);
    await destino(page, 'Cocina').click();
    await page.getByRole('link', { name: /Disponibilidad/ }).click();
    await expect(page).toHaveURL(/\/disponibilidad$/);
  });

  await test.step('Ventas › Resumen: el total vendido es S/ 69.20 y Efectivo también', async () => {
    await abrirReportes(page);
    await expect(page.getByRole('group', { name: 'Reportes de ventas' })).toBeVisible();
    const total = filaDeReporte(page, 'Ventas del periodo', 'Total vendido');
    await expect(total).toContainText(monto(TOTAL_CUENTA_C));
    await expect(total).toContainText('1 comprobante');
    await expect(filaDeReporte(page, 'Ventas del periodo', 'Ventas netas')).toContainText(
      monto(TOTAL_CUENTA_C),
    );
    const efectivo = filaDeReporte(page, 'Por medio de pago', 'Efectivo');
    await expect(efectivo).toContainText(monto(TOTAL_CUENTA_C));
    await expect(efectivo).toContainText('1 pago');
    await expect(efectivo).toContainText('100');
    // Ningún otro medio tiene ventas.
    for (const medio of ['Yape', 'Plin', 'Tarjeta de crédito', 'Tarjeta de débito']) {
      await expect(filaDeReporte(page, 'Por medio de pago', medio)).toContainText(monto('0.00'));
    }
    // Las bolsas dejan su ICBPER de S/ 1.00.
    await expect(filaDeReporte(page, 'Detalle de las ventas', 'ICBPER')).toContainText(
      monto('1.00'),
    );
    await expect(page.getByText(/^Generado /)).toBeVisible();
    await page.screenshot({ path: 'e2e/resultados/reportes-1-resumen.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Ventas › Resumen');
  });

  await test.step('Turnos, Productos y Mozos dicen lo mismo con sus propias palabras', async () => {
    await irASeccionDeReportes(page, 'Turnos');
    const turno = page.getByRole('list', { name: 'Turnos de caja' });
    await expect(turno).toContainText('Caja 1');
    await expect(turno).toContainText(e.cajero.nombre);
    await page.screenshot({ path: 'e2e/resultados/reportes-2-turnos.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Ventas › Turnos');

    await irASeccionDeReportes(page, 'Productos');
    const productos = page.getByRole('list', { name: 'Ventas por producto' });
    await expect(productos).toContainText(CARTA.lomo);
    await expect(productos).toContainText(CUENTA_C.mandarina.nombre);
    await page.screenshot({ path: 'e2e/resultados/reportes-3-productos.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Ventas › Productos');

    await irASeccionDeReportes(page, 'Mozos');
    const mozos = page.getByRole('list', { name: 'Ventas por mozo' });
    await expect(mozos).toContainText(e.mozo.nombre);
    await expect(mozos).toContainText(monto(TOTAL_CUENTA_C));
    await page.screenshot({ path: 'e2e/resultados/reportes-4-mozos.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Ventas › Mozos');
  });

  afirmarReportesSoloLeen(supervisor, [
    /^\/reportes\/ventas\/resumen\?/,
    /^\/reportes\/ventas\/turnos\?/,
    /^\/reportes\/ventas\/productos\?/,
    /^\/reportes\/ventas\/mozos\?/,
  ]);
});

test('el Mozo anula un ítem de la mesa 2 con la clave del Supervisor y el Supervisor lo ve en Control', async () => {
  const { page } = mozo;
  const { page: paginaDelSupervisor } = supervisor;

  await test.step('el Mozo abre la mesa 2 y comanda un ceviche y un lomo', async () => {
    await abrirMesaYComandar(page, '2', [PLATOS.ceviche, PLATOS.lomo]);
  });

  await test.step('anula el ceviche con su motivo, y la ventana de clave la da el Supervisor', async () => {
    await page.getByRole('button', { name: `Anular ${CARTA.ceviche}` }).click();
    const hoja = page.getByRole('dialog', { name: 'Anular ítem' });
    await expect(hoja).toBeVisible();
    await hoja.getByRole('button', { name: 'Error al comandar' }).click();
    await hoja.getByRole('radio', { name: /Vuelve al stock/ }).check();
    await page.waitForTimeout(400); // la hoja termina de subir
    await hoja.getByRole('button', { name: 'Pedir clave de supervisor' }).click();
    await darClaveDeSupervisor(page, e.supervisor.pin);
    await expect(page.getByText(`Anulaste 1 × ${CARTA.ceviche}.`)).toBeVisible();
    await expect(itemDeCuenta(page, CARTA.ceviche)).toContainText('Anulado');
    afirmarClavesDelSalon(mozo.escrituras, [
      ['POST', /\/autorizaciones$/],
      ['POST', /\/items\/[^/]+\/anulaciones$/],
    ]);
  });

  await test.step('Control: los totales por tipo, y el evento con quién pidió y quién autorizó', async () => {
    await irASeccionDeReportes(paginaDelSupervisor, 'Control');
    const page = paginaDelSupervisor;
    // Los reportes no se refrescan solos: el Supervisor ya estaba en Reportes cuando el Mozo anuló.
    const tipos = page.getByRole('list', { name: /Eventos por tipo/ });
    await expect(
      tipos.getByRole('button', { name: /^Ítems anulados: 1 evento, S\/\s38\.00$/ }),
    ).toBeVisible();
    const evento = page.getByRole('article', { name: `Ítem anulado: 1 × ${CARTA.ceviche}` });
    await expect(evento).toBeVisible();
    await expect(evento).toContainText(monto('38.00'));
    await expect(evento).toContainText('Motivo: Error al comandar');
    await expect(evento).toContainText('El stock vuelve');
    await expect(evento).toContainText(
      `Pidió ${e.mozo.nombre} · Autorizó ${e.supervisor.nombre} (con clave)`,
    );
    await page.screenshot({ path: 'e2e/resultados/reportes-5-control.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › Control');
  });

  await test.step('tocar un tipo filtra la lista; la persona filtra por quien pidió o autorizó', async () => {
    const page = paginaDelSupervisor;
    await page
      .getByRole('list', { name: /Eventos por tipo/ })
      .getByRole('button', { name: /^Descuentos: / })
      .first()
      .click();
    await expect(page.getByText('No hay eventos de control en este periodo')).toBeVisible();
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await expect(
      page.getByRole('article', { name: `Ítem anulado: 1 × ${CARTA.ceviche}` }),
    ).toBeVisible();
    await page.getByLabel('Persona').selectOption({ label: e.supervisor.nombre });
    await expect(
      page.getByRole('article', { name: `Ítem anulado: 1 × ${CARTA.ceviche}` }),
    ).toBeVisible();
    await page.getByLabel('Persona').selectOption('');
  });

  await test.step('anular un ítem no cobrado no cambia lo vendido: el resumen sigue en S/ 69.20', async () => {
    const page = paginaDelSupervisor;
    await irASeccionDeReportes(page, 'Resumen');
    await page.getByRole('button', { name: 'Actualizar' }).click();
    await expect(filaDeReporte(page, 'Ventas del periodo', 'Total vendido')).toContainText(
      monto(TOTAL_CUENTA_C),
    );
  });

  afirmarReportesSoloLeen(supervisor, [/^\/reportes\/control\?/]);
});

test('el Cajero no ve «Reportes» y la dirección lo devuelve al inicio; el Administrador ve el consolidado', async ({
  browser,
}) => {
  await test.step('el Cajero: ni el destino ni la pantalla', async () => {
    const { page } = cajero;
    await expect(
      page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Reportes' }),
    ).toHaveCount(0);
    await page.goto('/reportes');
    await expect(page).not.toHaveURL(/\/reportes/);
    await expect(page.getByRole('heading', { name: 'Reportes', level: 1 })).toHaveCount(0);
    expect(cajero.peticionesDeReportes, 'el Cajero no pidió ningún reporte').toEqual([]);
  });

  await test.step('el Mozo tampoco', async () => {
    const { page } = mozo;
    await page.goto('/reportes');
    await expect(page).not.toHaveURL(/\/reportes/);
    expect(mozo.peticionesDeReportes, 'el Mozo no pidió ningún reporte').toEqual([]);
  });

  await test.step('el Administrador tiene Reportes y Ajustes, con Carta dentro de Ajustes', async () => {
    const admin = await entrar(browser, e.administrador, CELULAR, e.s1.nombre);
    const { page } = admin;
    const barra = page.getByRole('navigation', { name: 'Principal' });
    await expect(barra.getByRole('link', { name: 'Reportes', exact: true })).toBeVisible();
    await expect(barra.getByRole('link', { name: 'Ajustes', exact: true })).toBeVisible();
    await expect(barra.getByRole('link', { name: 'Carta', exact: true })).toHaveCount(0);
    await abrirReportes(page);
    // Con dos sucursales elige cuál mirar; «Todas» es el consolidado y hoy solo vendió S1.
    await expect(page.getByLabel('Sucursal')).toHaveValue('');
    await expect(filaDeReporte(page, 'Ventas del periodo', 'Total vendido')).toContainText(
      monto(TOTAL_CUENTA_C),
    );
    await expect(filaDeReporte(page, 'Por sucursal', e.s1.nombre)).toContainText(
      monto(TOTAL_CUENTA_C),
    );
    await expect(filaDeReporte(page, 'Por sucursal', e.s2.nombre)).toContainText(monto('0.00'));
    await page.screenshot({ path: 'e2e/resultados/reportes-6-consolidado.png', fullPage: true });
    await afirmarPantallaDeCelular(page, 'Reportes › consolidado del Administrador');
    afirmarReportesSoloLeen(admin, [/^\/reportes\/ventas\/resumen\?/]);
  });
});

test('en una tableta, los reportes de Ventas y Control pasan a tabla', async ({ browser }) => {
  const persona = await entrar(browser, e.supervisor, TABLETA);
  const { page } = persona;
  await abrirReportes(page);
  await expect(filaDeReporte(page, 'Por medio de pago', 'Efectivo')).toContainText(
    monto(TOTAL_CUENTA_C),
  );
  await page.screenshot({ path: 'e2e/resultados/reportes-7-resumen-tableta.png', fullPage: true });

  const sinDesplazamiento = async (donde: string) => {
    const medida = await medirPantalla(page);
    expect(medida.scrollWidth, `${donde}: la pantalla se desplaza de lado`).toBeLessThanOrEqual(
      medida.clientWidth,
    );
    const tabla = await page
      .locator('.ui-tabla-envoltorio')
      .first()
      .evaluate((el) => ({ scroll: el.scrollWidth, ancho: el.clientWidth }));
    expect(tabla.scroll, `${donde}: la tabla se desplaza de lado`).toBeLessThanOrEqual(tabla.ancho);
  };

  await irASeccionDeReportes(page, 'Mozos');
  const mozos = page.getByRole('table', { name: 'Ventas por mozo' });
  for (const columna of ['Mozo', 'Órdenes', 'Comprobantes', 'Total']) {
    await expect(mozos.getByRole('columnheader', { name: columna })).toBeVisible();
  }
  await expect(mozos).toContainText(e.mozo.nombre);
  await sinDesplazamiento('Mozos');
  await page.screenshot({ path: 'e2e/resultados/reportes-8-mozos-tableta.png', fullPage: true });

  await irASeccionDeReportes(page, 'Productos');
  const productos = page.getByRole('table', { name: 'Ventas por producto' });
  for (const columna of ['Cantidad', 'Cortesías', 'Importe']) {
    await expect(productos.getByRole('columnheader', { name: columna })).toBeVisible();
  }
  await expect(productos).toContainText(CARTA.lomo);
  await sinDesplazamiento('Productos');

  await irASeccionDeReportes(page, 'Turnos');
  const turnos = page.getByRole('table', { name: 'Turnos de caja' });
  await expect(turnos).toContainText('Caja 1');
  await sinDesplazamiento('Turnos');
  await page.screenshot({ path: 'e2e/resultados/reportes-9-turnos-tableta.png', fullPage: true });

  await irASeccionDeReportes(page, 'Control');
  const control = page.getByRole('table', { name: 'Eventos de control' });
  for (const columna of ['Cuándo', 'Qué', 'Monto', 'Quién pidió', 'Quién autorizó']) {
    await expect(control.getByRole('columnheader', { name: columna })).toBeVisible();
  }
  const fila = control.getByRole('row').filter({ hasText: CARTA.ceviche });
  await expect(fila).toContainText(e.mozo.nombre);
  await expect(fila).toContainText(e.supervisor.nombre);
  await expect(fila).toContainText('Con clave de supervisor');
  await sinDesplazamiento('Control');
  await page.screenshot({ path: 'e2e/resultados/reportes-10-control-tableta.png', fullPage: true });
  afirmarReportesSoloLeen(persona, [/^\/reportes\/ventas\/mozos\?/, /^\/reportes\/control\?/]);
});
