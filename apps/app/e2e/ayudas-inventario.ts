import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { llamarApi } from './ayudas';
import type { Escritura } from './ayudas-carta';
import { crearSalonPorApi } from './ayudas-impresion';
import { crearEscenarioDeSalon, type EscenarioDeSalon } from './ayudas-salon';

/**
 * Preparación del E2E del inventario (historia 007, entrega 7a, criterio 99). La empresa, sus personas, el mapa de
 * mesas y la carta se crean por la API (es el alta, no lo que se prueba); cargar porciones, comandar, anular, contar y
 * mermar lo hacen las personas desde la PWA.
 */

/** Los productos de la carta de la prueba (los de `spec.md`, "Datos de ejemplo"). */
export const INVENTARIO = {
  hamburguesa: 'Hamburguesa clásica',
  combo: 'Combo hamburguesa',
  comboPrecio: 'S/ 22.90',
  comboDosPrecio: 'S/ 45.80',
  cerveza: 'Cerveza Pilsen',
} as const;

export interface EscenarioDeInventario extends EscenarioDeSalon {
  /** El producto por porciones que consume el combo. */
  hamburguesaId: string;
  /** La bebida por unidades, para contar y mermar. */
  cervezaId: string;
}

/**
 * La empresa del salón (Administrador, Cocina/Barra, Cajero, Mozo y Supervisor, con el plan base que trae Inventario),
 * tres mesas y dos productos más: «Hamburguesa clásica» (por porciones, no se vende sola) dentro de «Combo
 * hamburguesa», y «Cerveza Pilsen» por unidades.
 */
export async function crearEscenarioDeInventario(
  request: APIRequestContext,
): Promise<EscenarioDeInventario> {
  const e = await crearEscenarioDeSalon(request);
  await crearSalonPorApi(request, e);

  const sesion = await llamarApi<{ token: string }>(request, '/sesiones/contrasena', {
    metodo: 'POST',
    cuerpo: { usuario: e.administrador.usuario, contrasena: e.administrador.contrasena },
  });
  expect(sesion.estado, 'ingreso del Administrador').toBe(201);
  const token = sesion.cuerpo.token;

  async function listar(ruta: string): Promise<{ id: string; nombre: string }[]> {
    const r = await llamarApi<{ id: string; nombre: string }[]>(request, ruta, { token });
    expect(r.estado, `GET ${ruta}`).toBe(200);
    return r.cuerpo;
  }
  const cocina = (await listar('/carta/estaciones')).find((s) => s.nombre === 'Cocina');
  const barra = (await listar('/carta/estaciones')).find((s) => s.nombre === 'Barra');
  const fondos = (await listar('/carta/familias')).find((f) => f.nombre === 'Fondos');
  const bebidas = (await listar('/carta/familias')).find((f) => f.nombre === 'Bebidas');
  expect(cocina && barra && fondos && bebidas, 'estaciones y familias de la carta').toBeTruthy();

  async function crear(cuerpo: unknown): Promise<{ id: string }> {
    const r = await llamarApi<{ id: string }>(request, '/carta/productos', {
      metodo: 'POST',
      token,
      cuerpo,
      idempotente: true,
    });
    expect(r.estado, `POST /carta/productos ${JSON.stringify(cuerpo)}`).toBe(201);
    return r.cuerpo;
  }
  const hamburguesa = await crear({
    tipo: 'SIMPLE',
    nombre: INVENTARIO.hamburguesa,
    familiaId: fondos!.id,
    seVendeSolo: false,
    estacionId: cocina!.id,
    tipoControlStock: 'PORCIONES',
  });
  await crear({
    tipo: 'COMBO',
    nombre: INVENTARIO.combo,
    familiaId: fondos!.id,
    precio: '22.90',
    tipoControlStock: 'SIN_CONTROL',
    componentes: [{ productoId: hamburguesa.id, cantidad: 1 }],
  });
  const cerveza = await crear({
    tipo: 'SIMPLE',
    nombre: INVENTARIO.cerveza,
    familiaId: bebidas!.id,
    precio: '9.00',
    estacionId: barra!.id,
    tipoControlStock: 'UNIDADES',
  });

  await llamarApi(request, '/sesion', { metodo: 'DELETE', token });
  return { ...e, hamburguesaId: hamburguesa.id, cervezaId: cerveza.id };
}

// --- Lo que la PWA le manda a la API ---------------------------------------------------------------------

/** Las escrituras de inventario y del salón que esta prueba espera ver con su clave de idempotencia. */
const ESCRITURA_DE_INVENTARIO =
  /^\/(ordenes|inventario|autorizaciones)(\/|$)|^\/sucursales\/[^/]+\/inventario$/;

/** Anota cada escritura de inventario y del salón que hace la PWA, con su clave de idempotencia. */
export function vigilarEscriturasDeInventario(page: Page): Escritura[] {
  const escrituras: Escritura[] = [];
  page.on('request', (peticion) => {
    const metodo = peticion.method();
    if (metodo === 'GET' || metodo === 'OPTIONS') return;
    const ruta = new URL(peticion.url()).pathname;
    if (!ESCRITURA_DE_INVENTARIO.test(ruta)) return;
    escrituras.push({ metodo, ruta, clave: peticion.headers()['idempotency-key'] });
  });
  return escrituras;
}

// --- Atajos de la pantalla ---------------------------------------------------------------------------

/** La baldosa del combo en la carta del comandero, con lo que dice del stock ("Quedan 2", "Sin stock"). */
export const baldosaDelCombo = (page: Page, stock: string | RegExp): Locator =>
  page.getByRole('button', {
    name:
      typeof stock === 'string'
        ? `${INVENTARIO.combo}, ${INVENTARIO.comboPrecio}, ${stock}`
        : new RegExp(`^${INVENTARIO.combo}, ${INVENTARIO.comboPrecio}, ${stock.source}$`),
  });

/** La fila de un producto en la lista de porciones o de stock (celular: lista; tableta: tabla). */
export const filaDeProducto = (page: Page, nombre: string): Locator =>
  page
    .locator('.porciones__fila, .ui-fila, tbody tr, .operacion__fila')
    .filter({ hasText: nombre });

/** Escribe una cantidad en el teclado numérico propio de una hoja. */
export async function escribirCantidad(hoja: Locator, cantidad: string): Promise<void> {
  for (const digito of cantidad) {
    await hoja.getByRole('button', { name: digito, exact: true }).click();
  }
}
