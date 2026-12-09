import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { EmuladorEscPos, type SimuladorPuente } from '../../api/test/soporte/puente';
import { CELULAR, llamarApi } from './ayudas';
import {
  IMPRESORA_DE_CAJA,
  abrirCajaConFondo,
  cobrarYEsperar,
  cerrarConZ,
  escribirConteo,
  irAAjustes,
  irACaja,
  irACerrarCaja,
  prepararImpresionDeCaja,
  tokenPorApi,
} from './ayudas-caja';
import { afirmarPantallaDeCelular, entrarEnCelular } from './ayudas-carta';
import { destino, tarjetaDeCocina } from './ayudas-salon';
import {
  crearEscenarioDePedidos,
  crearPedidoWeb,
  productosPublicos,
  type EscenarioDePedidos,
} from './ayudas-pedidos';

/**
 * "Para llevar y delivery" de punta a punta (historia 008, entrega 8a, criterio 94), contra la API real y
 * PostgreSQL, con un emulador de impresora ESC/POS (sin mocks). El Administrador, el Cajero y Cocina/Barra,
 * cada uno en su propio equipo; el cliente se simula con las peticiones que haría su navegador a la API
 * pública (como en el E2E de los llamados, historia 005).
 *
 * El recorrido: el Administrador configura delivery desde Ajustes; un cliente simulado pide por la web
 * (delivery); el Cajero recibe el aviso con sonido, abre el pedido, baja una cantidad, pone el costo de envío
 * y confirma; Cocina ve "Delivery 1 · Rosa Quispe" y el stock de la Hamburguesa clásica baja; sale el ticket
 * del pedido en el emulador; el Cajero abre WhatsApp con el mensaje de confirmación (se comprueba el enlace,
 * sin abrirlo) y cobra en efectivo; otro pedido se rechaza con un atajo; el Cajero registra un pedido por
 * teléfono con el cliente ya conocido, eligiendo una de sus direcciones; con un pedido web pendiente,
 * "Cerrar caja" responde con el bloqueo.
 */
test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 15_000 });

const TABLETA: BrowserContextOptions = {
  ...CELULAR,
  viewport: { width: 768, height: 1024 },
  isMobile: false,
};
const enTableta = () => test.info().project.name === 'tablet';
const equipoBase = (): BrowserContextOptions => (enTableta() ? TABLETA : CELULAR);

let e: EscenarioDePedidos;
let emulador: EmuladorEscPos;
let puente: SimuladorPuente | undefined;
const abiertos: BrowserContext[] = [];

interface Persona {
  contexto: BrowserContext;
  page: Page;
}
let admin: Persona;
let cajero: Persona;
let cocina: Persona;
let productos: Record<string, string> = {};
/** `ordenId` de cada pedido, conforme se crean. */
const ordenes: Record<string, string> = {};

test.beforeAll(async ({ request }) => {
  e = await crearEscenarioDePedidos(request);
  emulador = await EmuladorEscPos.iniciar({ anchoMm: 80, nombre: IMPRESORA_DE_CAJA });
  puente = await prepararImpresionDeCaja(request, e, emulador);
  productos = await productosPublicos(request, e);
});
test.afterAll(async () => {
  for (const contexto of abiertos) await contexto.close().catch(() => undefined);
  await puente?.detener().catch(() => undefined);
  await emulador?.cerrar();
});

async function entrar(
  browser: Browser,
  persona: Parameters<typeof entrarEnCelular>[1],
  sucursal?: string,
): Promise<Persona> {
  const { contexto, page } = await entrarEnCelular(browser, persona, sucursal, equipoBase());
  abiertos.push(contexto);
  return { contexto, page };
}

// ---------------------------------------------------------------------------------------------------------

test('el Administrador configura el delivery de S1: recibe pedidos, activa delivery y elige el producto de envío', async ({
  browser,
}) => {
  admin = await entrar(browser, e.administrador, e.s1.nombre);
  const { page } = admin;

  await irAAjustes(page, 'Delivery');
  await expect(page.getByRole('switch', { name: 'Recibir pedidos por la web' })).toBeVisible();
  await page.getByRole('switch', { name: 'Recibir pedidos por la web' }).click();
  await page.getByRole('switch', { name: 'Delivery', exact: true }).click();
  await page.getByLabel('Producto de envío').selectOption({ label: 'Delivery' });
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText('Cambios guardados.').first()).toBeVisible();
  await afirmarPantallaDeCelular(page, 'Ajustes › Delivery');
});

test('el Cajero abre su caja; un cliente simulado pide delivery y el Cajero lo recibe con el aviso', async ({
  browser,
}) => {
  cajero = await entrar(browser, e.cajero);
  const { page } = cajero;
  await abrirCajaConFondo(page, e.cajaNombre, '100.00');

  await test.step('un cliente simulado (su navegador) pide 2 Combo hamburguesa por delivery', async () => {
    const pedido = await crearPedidoWeb(cajero.contexto.request, e, {
      tipo: 'ENVIO',
      productoId: productos['Combo hamburguesa']!,
      cantidad: 2,
      nombre: 'Rosa Quispe',
      telefono: '987 111 222',
    });
    expect(pedido.estado, 'creación del pedido web').toBe(201);
    expect(pedido.cuerpo.numero).toBe(1);
    ordenes.w1 = pedido.cuerpo.id;
  });

  await test.step('el aviso llega a cualquier pantalla, con "Ver" hacia la bandeja', async () => {
    await expect(page.getByText(/Pedido web 1 · Delivery/)).toBeVisible();
    await page.getByRole('link', { name: 'Ver', exact: true }).click();
    await expect(page).toHaveURL(/\/caja\/pedidos$/);
    await expect(page.getByRole('button', { name: /^Por confirmar \(1\)$/ })).toBeVisible();
  });
});

test('el Cajero abre el pedido, baja una cantidad, pone el costo de envío y confirma; sale el enlace de WhatsApp', async () => {
  const { page } = cajero;
  await page.getByText('Pedido 1 · Delivery').click();
  await expect(page.getByRole('heading', { name: 'Pedido 1 · Delivery' })).toBeVisible();

  await page.getByRole('button', { name: 'Quitar una unidad de Combo hamburguesa' }).click();
  await page.getByLabel('Costo de envío (a coordinar con el cliente)').fill('5.00');

  const confirmacion = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/pedidos\/[^/]+\/confirmacion$/.test(r.url()),
  );
  await page.getByRole('button', { name: 'Confirmar y enviar a cocina' }).click();
  const respuesta = await confirmacion;
  expect(respuesta.status(), 'la confirmación se aceptó').toBe(200);

  const enlace = page.getByRole('link', { name: 'Enviar mensaje por WhatsApp' });
  await expect(enlace).toBeVisible();
  await expect(enlace).toHaveAttribute('href', /^https:\/\/wa\.me\/51987111222\?text=/);
  await afirmarPantallaDeCelular(page, 'Pedidos › Por confirmar');
});

test('Cocina/Barra recibe "Delivery 1 · Rosa Quispe" y el stock de la Hamburguesa clásica baja', async ({
  browser,
  request,
}) => {
  cocina = await entrar(browser, e.cocina);
  const { page } = cocina;
  await destino(page, 'Cocina').click();
  const tarjeta = tarjetaDeCocina(page, 'Comanda', 'Delivery 1', 'Cocina');
  await expect(tarjeta).toBeVisible();
  await expect(tarjeta).toContainText('Cliente: Rosa Quispe');
  await expect(tarjeta).toContainText('Combo hamburguesa');

  const token = await tokenPorApi(request, e.administrador);
  await llamarApi(request, '/sesion/sucursal', {
    metodo: 'PUT',
    token,
    cuerpo: { sucursalId: e.s1.id },
  });
  const saldo = await llamarApi<{ productos: { productoId: string; saldo: number }[] }>(
    request,
    '/inventario/stock',
    { token },
  );
  const hamburguesa = saldo.cuerpo.productos.find((p) => p.productoId === e.hamburguesaId);
  expect(hamburguesa?.saldo, 'bajó de 4 a 3 porciones').toBe(3);
  await llamarApi(request, '/sesion', { metodo: 'DELETE', token });
});

test('sale el ticket del pedido en el emulador, con los datos de entrega', async () => {
  const ticket = await emulador.esperarTicket(10_000);
  expect(ticket.texto).toContain('DELIVERY 1');
  expect(ticket.texto).toContain('Rosa Quispe');
  expect(ticket.texto).toContain('No es un comprobante');
  emulador.limpiar();
});

test('el Cajero cobra en efectivo y la orden queda cerrada', async () => {
  const { page } = cajero;
  // Al confirmarse, la bandeja ya pasó el pedido a "en curso": la propia pantalla del pedido lo muestra
  // sin que la persona tenga que volver a buscarlo.
  await expect(page.getByRole('heading', { name: 'Pedido 1 · Delivery' })).toBeVisible();
  await page.getByRole('link', { name: 'Cobrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cobrar', level: 1 })).toBeVisible();
  const cobro = await cobrarYEsperar(page);
  expect(cobro.cuenta.estado, 'la orden quedó cerrada').toBe('CERRADA');
});

test('otro pedido web se rechaza con un atajo de motivo', async ({ request }) => {
  const pedido = await crearPedidoWeb(request, e, {
    tipo: 'RECOJO',
    productoId: productos['Combo hamburguesa']!,
    cantidad: 1,
    nombre: 'Juan Pérez',
    telefono: '912 345 678',
  });
  expect(pedido.estado, 'creación de W2').toBe(201);
  ordenes.w2 = pedido.cuerpo.id;

  const { page } = cajero;
  await irACaja(page);
  await page.getByRole('button', { name: /^Pedidos/ }).click();
  await expect(page.getByText(/^Por confirmar/)).toBeVisible();
  await page.getByText('Pedido 2 · Para recoger').click();
  await page.getByRole('button', { name: 'Rechazar', exact: true }).click();

  const hoja = page.getByRole('dialog', { name: 'Rechazar pedido' });
  await expect(hoja).toBeVisible();
  await hoja.getByRole('button', { name: 'Se agotó', exact: true }).click();
  const rechazo = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/pedidos\/[^/]+\/rechazo$/.test(r.url()),
  );
  await hoja.getByRole('button', { name: 'Rechazar pedido', exact: true }).click();
  expect((await rechazo).status(), 'el rechazo se aceptó').toBe(200);
  await expect(page.getByText(/no podemos atender tu pedido/)).toBeVisible();
});

test('el Cajero registra un pedido por teléfono con el cliente ya conocido y elige una de sus direcciones', async () => {
  const { page } = cajero;
  await page.getByRole('link', { name: 'Volver a Pedidos' }).click();
  await page.getByRole('link', { name: 'Nuevo pedido por teléfono' }).click();
  await expect(page.getByRole('heading', { name: 'Pedido por teléfono', level: 1 })).toBeVisible();

  await page.getByLabel('Teléfono').fill('987111222');
  await expect(page.getByText('Cliente conocido')).toBeVisible();
  await page.getByRole('button', { name: /^Av\. Larco 345/ }).click();
  await expect(page.getByLabel('Nombre')).toHaveValue('Rosa Quispe');

  await page.getByRole('button', { name: 'Fondos' }).click();
  await page.getByRole('button', { name: /^Combo hamburguesa, S\/ 22\.90$/ }).click();
  const hoja = page.getByRole('dialog', { name: 'Combo hamburguesa' });
  await expect(hoja).toBeVisible();
  await hoja.getByRole('button', { name: 'Agregar · S/ 22.90', exact: true }).click();
  await expect(hoja).toBeHidden();

  await page.getByRole('checkbox', { name: 'El cliente aceptó que guardemos sus datos' }).check();
  const registro = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/pedidos',
  );
  await page.getByRole('button', { name: 'Registrar y enviar a cocina' }).click();
  const respuesta = await registro;
  expect(respuesta.status(), 'el registro se aceptó').toBe(201);
  const cuerpo = (await respuesta.json()) as { pedido: { ordenId: string; numero: number } };
  ordenes.t1 = cuerpo.pedido.ordenId;
  await expect(
    page.getByText(new RegExp(`Pedido ${cuerpo.pedido.numero} · Delivery`)),
  ).toBeVisible();

  await expect(
    tarjetaDeCocina(cocina.page, 'Comanda', `Delivery ${cuerpo.pedido.numero}`, 'Cocina'),
  ).toBeVisible();
});

test('con un pedido web pendiente, "Cerrar caja" responde con el bloqueo', async ({ request }) => {
  const pedido = await crearPedidoWeb(request, e, {
    tipo: 'RECOJO',
    productoId: productos['Combo hamburguesa']!,
    cantidad: 1,
    nombre: 'Ana Torres',
    telefono: '945 111 222',
  });
  expect(pedido.estado, 'creación de W4 (pendiente)').toBe(201);
  ordenes.w4 = pedido.cuerpo.id;

  const { page } = cajero;
  await irACerrarCaja(page);
  await escribirConteo(page, {
    Efectivo: '159.80',
    'Tarjeta de crédito': '0',
    'Tarjeta de débito': '0',
    Yape: '0',
    Plin: '0',
  });
  const cierre = await cerrarConZ(page);
  expect(cierre.status(), 'el cierre se bloquea').toBe(409);
  await expect(page.getByText(/cuenta(s)? abierta(s)?/)).toBeVisible();
});
