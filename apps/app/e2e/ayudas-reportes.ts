import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { API, fechaDeLima, llamarApi } from './ayudas';
import { tokenPorApi, type Plato } from './ayudas-caja';
import { crearSalonPorApi } from './ayudas-impresion';
import { crearEscenarioDeSalon, type EscenarioDeSalon } from './ayudas-salon';

/**
 * Preparación y atajos del E2E de Reportes (historia 009, entrega 9a, criterio 53). La empresa, sus personas, el mapa de
 * mesas, la carta de la «cuenta C», la tasa de IGV y la caja salen de la API (es el alta, no lo que se prueba); comandar,
 * abrir la caja, cobrar, anular con clave y leer los reportes lo hacen las personas desde la PWA.
 */

/**
 * Los productos de la «cuenta C» de 006 que la carta del salón no trae: «Gaseosa 1 L» (S/ 9.00), «Bolsa plástica»
 * (S/ 0.10, con ICBPER) y «Mandarina» (S/ 3.00, exonerada). Junto con dos «Lomo saltado» (S/ 28.00) suman S/ 69.20.
 */
export const CUENTA_C = {
  gaseosaGrande: { nombre: 'Gaseosa 1 L', precio: 'S/ 9.00', familia: 'bebidas' },
  bolsa: { nombre: 'Bolsa plástica', precio: 'S/ 0.10', familia: 'fondos' },
  mandarina: { nombre: 'Mandarina', precio: 'S/ 3.00', familia: 'fondos' },
} as const satisfies Record<string, Plato>;

/** Lo que cuesta la cuenta C entera, como lo dice la pantalla de cobro y el reporte. */
export const TOTAL_CUENTA_C = '69.20';

/** Un monto tal como lo escribe la PWA (`S/ 69.20`, con un espacio de los que no se parten), para buscarlo en un texto. */
export const monto = (valor: string): RegExp =>
  new RegExp(`S/\\s${valor.replace(/[.]/g, '\\.')}(?!\\d)`);

export async function crearEscenarioDeReportes(
  request: APIRequestContext,
): Promise<EscenarioDeSalon> {
  const e = await crearEscenarioDeSalon(request);
  await crearSalonPorApi(request, e);
  const token = await tokenPorApi(request, e.administrador);

  async function listar(ruta: string): Promise<{ id: string; nombre: string }[]> {
    const r = await llamarApi<{ id: string; nombre: string }[]>(request, ruta, { token });
    expect(r.estado, `GET ${ruta}`).toBe(200);
    return r.cuerpo;
  }
  const barra = (await listar('/carta/estaciones')).find((s) => s.nombre === 'Barra');
  const fondos = (await listar('/carta/familias')).find((f) => f.nombre === 'Fondos');
  const bebidas = (await listar('/carta/familias')).find((f) => f.nombre === 'Bebidas');
  expect(barra && fondos && bebidas, 'estaciones y familias de la carta').toBeTruthy();

  async function crearProducto(cuerpo: unknown): Promise<void> {
    const r = await llamarApi(request, '/carta/productos', {
      metodo: 'POST',
      token,
      cuerpo,
      idempotente: true,
    });
    expect(r.estado, `POST /carta/productos ${JSON.stringify(cuerpo)}`).toBe(201);
  }
  await crearProducto({
    tipo: 'SIMPLE',
    nombre: CUENTA_C.gaseosaGrande.nombre,
    familiaId: bebidas!.id,
    precio: '9.00',
    estacionId: barra!.id,
    tipoControlStock: 'SIN_CONTROL',
  });
  await crearProducto({
    tipo: 'SIMPLE',
    nombre: CUENTA_C.bolsa.nombre,
    familiaId: fondos!.id,
    precio: '0.10',
    estacionId: null,
    aplicaIcbper: true,
    tipoControlStock: 'SIN_CONTROL',
  });
  await crearProducto({
    tipo: 'SIMPLE',
    nombre: CUENTA_C.mandarina.nombre,
    familiaId: fondos!.id,
    precio: '3.00',
    estacionId: null,
    afectacionIgv: 'EXONERADO',
    tipoControlStock: 'SIN_CONTROL',
  });

  // La caja: la tasa de IGV del emisor de S1 y «Caja 1» con su serie de boletas (lo que el Administrador deja listo en
  // Ajustes; la E2E de la caja ya lo recorre por la pantalla).
  const sucursal = await llamarApi<{ emisorId: string }>(request, `/sucursales/${e.s1.id}`, {
    token,
  });
  expect(sucursal.estado, 'GET de la sucursal').toBe(200);
  const tasa = await llamarApi(
    request,
    `/emisores/${sucursal.cuerpo.emisorId}/tasas-igv/${fechaDeLima(-30)}`,
    { metodo: 'PUT', token, cuerpo: { tasa: '18' } },
  );
  expect(tasa.estado, 'tasa de IGV').toBe(200);
  const caja = await llamarApi<{ id: string }>(request, `/sucursales/${e.s1.id}/cajas`, {
    metodo: 'POST',
    token,
    idempotente: true,
    cuerpo: { nombre: 'Caja 1' },
  });
  expect(caja.estado, 'alta de Caja 1').toBe(201);
  const serie = await llamarApi(
    request,
    `/sucursales/${e.s1.id}/cajas/${caja.cuerpo.id}/series/BOLETA`,
    { metodo: 'PUT', token, cuerpo: { serie: 'B001' } },
  );
  expect(serie.estado, 'serie de boletas').toBe(200);

  await llamarApi(request, '/sesion', { metodo: 'DELETE', token });
  return e;
}

/** Cada petición que no es de lectura a `/reportes`: debe quedar vacía (los reportes solo leen). */
export function vigilarEscriturasDeReportes(page: Page): string[] {
  const escrituras: string[] = [];
  page.on('request', (peticion) => {
    const metodo = peticion.method();
    if (metodo === 'GET' || metodo === 'OPTIONS' || metodo === 'HEAD') return;
    const url = new URL(peticion.url());
    // Solo la API: la dirección `/reportes` de la propia PWA también es una ruta de la pantalla.
    if (url.origin === API && url.pathname.startsWith('/reportes')) {
      escrituras.push(`${metodo} ${url.pathname}`);
    }
  });
  return escrituras;
}

/** Cada petición a `/reportes` con su código de respuesta (para saber que se pidió de verdad y que la API contestó 200). */
export function vigilarPeticionesDeReportes(page: Page): { ruta: string; estado: number }[] {
  const respuestas: { ruta: string; estado: number }[] = [];
  page.on('response', (respuesta) => {
    const url = new URL(respuesta.url());
    if (
      url.origin === API &&
      url.pathname.startsWith('/reportes') &&
      respuesta.request().method() === 'GET'
    ) {
      respuestas.push({ ruta: `${url.pathname}${url.search}`, estado: respuesta.status() });
    }
  });
  return respuestas;
}

/** La lista de un bloque del reporte («Por medio de pago», «Ventas del periodo»…). */
export const bloqueDeReporte = (page: Page, nombre: string): Locator =>
  page.getByRole('list', { name: nombre, exact: true });

/** Una fila de ese bloque por su etiqueta («Efectivo»). */
export const filaDeReporte = (page: Page, bloque: string, etiqueta: string): Locator =>
  bloqueDeReporte(page, bloque).getByRole('listitem').filter({ hasText: etiqueta });

/** Abre Reportes desde la barra y espera a que llegue el resumen de hoy. */
export async function abrirReportes(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: 'Reportes', exact: true })
    .click();
  await expect(page).toHaveURL(/\/reportes(\?.*)?$/);
  await expect(page.getByRole('heading', { name: 'Reportes', level: 1 })).toBeVisible();
}

/** Elige una sección de Reportes («Resumen», «Turnos», «Productos», «Mozos» o «Control») con los segmentos de la pantalla. */
export async function irASeccionDeReportes(
  page: Page,
  seccion: 'Resumen' | 'Turnos' | 'Productos' | 'Mozos' | 'Control',
): Promise<void> {
  if (seccion === 'Control') {
    await page
      .getByRole('group', { name: 'Tipo de reporte' })
      .getByRole('button', { name: 'Control', exact: true })
      .click();
    await expect(page.getByRole('list', { name: /Eventos por tipo/ })).toBeVisible();
    return;
  }
  const ventas = page
    .getByRole('group', { name: 'Tipo de reporte' })
    .getByRole('button', { name: 'Ventas', exact: true });
  if ((await ventas.getAttribute('aria-pressed')) !== 'true') await ventas.click();
  const boton = page
    .getByRole('group', { name: 'Reportes de ventas' })
    .getByRole('button', { name: seccion, exact: true });
  await boton.click();
  await expect(boton).toHaveAttribute('aria-pressed', 'true');
}
