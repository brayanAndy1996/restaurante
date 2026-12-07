import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { API, fechaDeLima, llamarApi } from './ayudas';
import { tokenPorApi, type Plato } from './ayudas-caja';
import { tokenDeSuperadmin } from './ayudas-facturacion';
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

// ---------------------------------------------------------------------------------------------------------
// Entrega 9b (criterios 54 a 77): inventario, estado de comprobantes y Excel.
// ---------------------------------------------------------------------------------------------------------

/** La cerveza de la prueba de 9b: se controla por unidades y se vende a S/ 9.00. */
export const CERVEZA = {
  nombre: 'Cerveza Pilsen',
  precio: 'S/ 9.00',
  familia: 'bebidas',
} as const satisfies Plato;

/** El resto de los datos de stock de la prueba de 9b. */
export const STOCK_9B = {
  hamburguesa: 'Hamburguesa clásica',
  proveedor: 'Distribuidora Andina',
  motivoDeLaMerma: 'Botellas rotas en el almacén',
} as const;

export interface EscenarioDeReportes9b extends EscenarioDeSalon {
  cervezaId: string;
  hamburguesaId: string;
  /** El plan de S1 (con cuota de 500 comprobantes al mes y todos los módulos). */
  planConCuotaId: string;
  /** El plan de S2: trae todos los módulos menos `INVENTARIO`. */
  planSinInventarioId: string;
  /** Para cambiar la cuota del plan de S1 a mitad de la prueba. */
  superadmin: string;
}

const MOTIVO_DE_PLATAFORMA = 'Prueba E2E de los reportes de inventario y comprobantes';

/**
 * El escenario de 9a (la empresa, sus personas, el mapa de mesas, la caja con su serie y la «cuenta C») más lo que piden
 * los reportes de 9b, todo por la API porque es el alta y no lo que se prueba:
 *
 * - «Cerveza Pilsen» (por unidades, S/ 9.00) y «Hamburguesa clásica» (por porciones, no se vende sola);
 * - 24 cervezas ingresadas con una factura de S/ 60.00 (costo promedio S/ 2.50), 2 mermadas por botellas rotas y
 *   10 porciones de hamburguesa cargadas;
 * - S1 con un plan de 500 comprobantes al mes y S2 con un plan sin el módulo `INVENTARIO`.
 */
export async function crearEscenarioDeReportes9b(
  request: APIRequestContext,
): Promise<EscenarioDeReportes9b> {
  const e = await crearEscenarioDeReportes(request);
  const token = await tokenPorApi(request, e.administrador);

  async function escribir<T>(
    ruta: string,
    cuerpo: unknown,
    metodo: 'POST' | 'PUT' | 'PATCH' = 'POST',
  ): Promise<T> {
    const r = await llamarApi<T>(request, ruta, { metodo, token, cuerpo, idempotente: true });
    expect(r.estado, `${metodo} ${ruta} ${JSON.stringify(cuerpo)}`).toBeLessThan(300);
    return r.cuerpo;
  }
  async function listar(ruta: string): Promise<{ id: string; nombre: string }[]> {
    const r = await llamarApi<{ id: string; nombre: string }[]>(request, ruta, { token });
    expect(r.estado, `GET ${ruta}`).toBe(200);
    return r.cuerpo;
  }
  const barra = (await listar('/carta/estaciones')).find((s) => s.nombre === 'Barra');
  const cocina = (await listar('/carta/estaciones')).find((s) => s.nombre === 'Cocina');
  const familias = await listar('/carta/familias');
  const bebidas = familias.find((f) => f.nombre === 'Bebidas');
  const fondos = familias.find((f) => f.nombre === 'Fondos');
  expect(barra && cocina && bebidas && fondos, 'estaciones y familias de la carta').toBeTruthy();

  const cerveza = await escribir<{ id: string }>('/carta/productos', {
    tipo: 'SIMPLE',
    nombre: CERVEZA.nombre,
    familiaId: bebidas!.id,
    precio: '9.00',
    estacionId: barra!.id,
    tipoControlStock: 'UNIDADES',
  });
  const hamburguesa = await escribir<{ id: string }>('/carta/productos', {
    tipo: 'SIMPLE',
    nombre: STOCK_9B.hamburguesa,
    familiaId: fondos!.id,
    seVendeSolo: false,
    estacionId: cocina!.id,
    tipoControlStock: 'PORCIONES',
  });

  // El stock vive en la sucursal activa de la sesión: S1.
  await escribir(`/sesion/sucursal`, { sucursalId: e.s1.id }, 'PUT');
  const proveedor = await escribir<{ id: string }>('/inventario/proveedores', {
    nombre: STOCK_9B.proveedor,
  });
  await escribir('/inventario/ingresos', {
    id: randomUUID(),
    proveedorId: proveedor.id,
    documento: { tipo: 'FACTURA', numero: 'F001-4521' },
    fechaDocumento: fechaDeLima(),
    lineas: [{ productoId: cerveza.id, cantidad: 24, costoTotal: '60.00' }],
  });
  await escribir('/inventario/mermas', {
    id: randomUUID(),
    motivo: STOCK_9B.motivoDeLaMerma,
    lineas: [{ productoId: cerveza.id, cantidad: 2 }],
  });
  await escribir('/inventario/cargas', {
    id: randomUUID(),
    lineas: [{ productoId: hamburguesa.id, cantidad: 10 }],
  });
  await llamarApi(request, '/sesion', { metodo: 'DELETE', token });

  // Los planes: la suscripción de cada sucursal pasa a uno propio de la empresa de la corrida.
  const superadmin = await tokenDeSuperadmin(request);
  const sufijo = e.s1.nombre.split(' ').pop() ?? Date.now().toString(36);
  async function plataforma<T>(
    ruta: string,
    cuerpo: unknown,
    metodo: 'POST' | 'PUT' | 'PATCH' = 'POST',
  ): Promise<T> {
    const r = await llamarApi<T>(request, ruta, { metodo, token: superadmin, cuerpo });
    expect(r.estado, `${metodo} ${ruta}`).toBeLessThan(300);
    return r.cuerpo;
  }
  const todos = ['SALON', 'COCINA', 'CAJA', 'FACTURACION', 'PEDIDOS_WEB', 'INVENTARIO', 'REPORTES'];
  const conCuota = await plataforma<{ id: string }>('/plataforma/planes', {
    codigo: `E2E-CUOTA-${sufijo}`.slice(0, 30),
    nombre: 'Plan E2E con cuota',
    precioMensual: '99.00',
    cuotaComprobantesMes: 500,
    precioExcedente: '0.2000',
    diasGracia: 7,
    modulos: todos,
    porDefecto: false,
    activo: true,
    motivo: MOTIVO_DE_PLATAFORMA,
  });
  const sinInventario = await plataforma<{ id: string }>('/plataforma/planes', {
    codigo: `E2E-SININV-${sufijo}`.slice(0, 30),
    nombre: 'Plan E2E sin inventario',
    diasGracia: 7,
    modulos: todos.filter((m) => m !== 'INVENTARIO'),
    porDefecto: false,
    activo: true,
    motivo: MOTIVO_DE_PLATAFORMA,
  });
  const suscripciones = await llamarApi<{ id: string; sucursalId: string }[]>(
    request,
    '/plataforma/suscripciones',
    { token: superadmin },
  );
  expect(suscripciones.estado, 'GET /plataforma/suscripciones').toBe(200);
  for (const [sucursalId, planId] of [
    [e.s1.id, conCuota.id],
    [e.s2.id, sinInventario.id],
  ] as const) {
    const suscripcion = suscripciones.cuerpo.find((s) => s.sucursalId === sucursalId);
    expect(suscripcion, `la suscripción de la sucursal ${sucursalId}`).toBeTruthy();
    await plataforma(
      `/plataforma/suscripciones/${suscripcion!.id}`,
      { planId, motivo: MOTIVO_DE_PLATAFORMA },
      'PATCH',
    );
  }

  return {
    ...e,
    cervezaId: cerveza.id,
    hamburguesaId: hamburguesa.id,
    planConCuotaId: conCuota.id,
    planSinInventarioId: sinInventario.id,
    superadmin,
  };
}

/** Cambia la cuota mensual del plan de S1 (el alta de plataforma: no es lo que se prueba). */
export async function cambiarLaCuotaDelPlan(
  request: APIRequestContext,
  e: Pick<EscenarioDeReportes9b, 'planConCuotaId' | 'superadmin'>,
  cuota: number,
): Promise<void> {
  const r = await llamarApi(request, `/plataforma/planes/${e.planConCuotaId}`, {
    metodo: 'PATCH',
    token: e.superadmin,
    cuerpo: { cuotaComprobantesMes: cuota, motivo: MOTIVO_DE_PLATAFORMA },
  });
  expect(r.estado, 'cambio de la cuota del plan').toBe(200);
}

/** El mes de hoy en Lima (`AAAA-MM`), el que abren los reportes de comprobantes. */
export const mesDeHoy = (): string => fechaDeLima().slice(0, 7);

/** Cuántas peticiones a la exportación de Excel salieron de esta pantalla (y con qué código). */
export function vigilarExportaciones(
  page: Page,
): { ruta: string; estado: number; tipo: string; disposicion: string }[] {
  const respuestas: { ruta: string; estado: number; tipo: string; disposicion: string }[] = [];
  page.on('response', (respuesta) => {
    const url = new URL(respuesta.url());
    if (url.origin === API && url.pathname === '/reportes/comprobantes/exportacion') {
      respuestas.push({
        ruta: `${url.pathname}${url.search}`,
        estado: respuesta.status(),
        tipo: respuesta.headers()['content-type'] ?? '',
        // Playwright ve todas las cabeceras; la PWA solo las que la API expone entre orígenes.
        disposicion: respuesta.headers()['content-disposition'] ?? '',
      });
    }
  });
  return respuestas;
}

/** Elige el grupo de Reportes («Ventas», «Control», «Inventario» o «Comprobantes») con los segmentos de arriba. */
export async function irAGrupoDeReportes(
  page: Page,
  grupo: 'Ventas' | 'Control' | 'Inventario' | 'Comprobantes',
): Promise<void> {
  const boton = page
    .getByRole('group', { name: 'Tipo de reporte' })
    .getByRole('button', { name: grupo, exact: true });
  await boton.click();
  await expect(boton).toHaveAttribute('aria-pressed', 'true');
}

/** Elige la vista de Reportes › Inventario («Stock» o «Mermas»). */
export async function irAVistaDeInventario(page: Page, vista: 'Stock' | 'Mermas'): Promise<void> {
  const boton = page
    .getByRole('group', { name: 'Reportes de inventario' })
    .getByRole('button', { name: vista, exact: true });
  await boton.click();
  await expect(boton).toHaveAttribute('aria-pressed', 'true');
}
