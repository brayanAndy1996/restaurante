import type { ProductoDeVenta } from '@restaurante/contratos';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardarTokenDeSesion } from '../src/lib/almacen';
import { espera } from '../src/lib/api';
import { ErrorApi } from '../src/lib/errores';
import { demuestraQueNoSeGuardo } from '../src/modulos/salon/enviar-borrador';
import {
  consumoDelBorrador,
  disponibleDeProducto,
  etiquetaDeStock,
  productosPorId,
  rechazosDeStock,
  type StockDelComandero,
} from '../src/modulos/salon/stock';
import { claveDeBorrador, type LineaBorrador } from '../src/modulos/salon/borrador';
import { ID, json, renderApp } from './ayudas';
import {
  ORDEN_ID,
  P_COMBO,
  cartaDeEjemplo,
  productoDeVenta,
  servidorDeCuenta,
} from './ayudas-comandero';
import { sesionDeRol, uuid } from './ayudas-salon';

// spec: 007-inventario, criterios 49 a 51 (el comandero con stock; pruebas no protegidas, no es ruta crítica).

const TOKEN =
  'se.11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.secreto';
const HAMBURGUESA = uuid(2401);
const GASEOSA = uuid(2003);

/** La carta de ejemplo con la hamburguesa del combo por porciones y la gaseosa por unidades. */
function cartaConStock() {
  const carta = cartaDeEjemplo();
  carta.familias[0]!.productos.push(
    productoDeVenta(HAMBURGUESA, 'Hamburguesa clásica', {
      seVendeSolo: false,
      precio: null,
      tipoControlStock: 'PORCIONES',
    }),
  );
  for (const f of carta.familias) {
    for (const p of f.productos) if (p.id === GASEOSA) p.tipoControlStock = 'UNIDADES';
  }
  return carta;
}

const linea = (
  productoId: string,
  nombre: string,
  cantidad: number,
  clave = nombre,
): LineaBorrador => ({
  clave,
  productoId,
  nombre,
  modificadores: [],
  cantidad,
  observacion: '',
  tiempo: 1,
  paraLlevar: false,
  precioUnitario: '10.00',
});

describe('lógica del stock del comandero (criterio 50)', () => {
  const carta = cartaConStock();
  const productos = productosPorId(carta.familias);
  const stock = (saldos: [string, number][], bloquearUnidades = false): StockDelComandero => ({
    productos,
    saldos: new Map(saldos),
    bloquearUnidades,
  });
  const combo = productos.get(P_COMBO) as ProductoDeVenta;
  const gaseosa = productos.get(GASEOSA) as ProductoDeVenta;

  it('el consumo del borrador suma los componentes del combo (partesDeStock)', () => {
    const consumo = consumoDelBorrador([linea(P_COMBO, 'Combo', 2)], productos);
    expect(consumo.get(HAMBURGUESA)).toBe(2);
  });

  it('un combo cuyo componente es por porciones queda limitado a lo que alcanza', () => {
    const s = stock([[HAMBURGUESA, 3]]);
    const d = disponibleDeProducto(
      combo,
      [],
      s,
      consumoDelBorrador([linea(P_COMBO, 'Combo', 1)], productos),
    );
    expect(d).toMatchObject({ quedan: 2, tope: 2 });
    expect(etiquetaDeStock(combo, s, new Map())).toEqual({
      texto: 'Quedan 3',
      sinStock: false,
      apaga: false,
    });
  });

  it('con 0 por porciones la baldosa se apaga: «Sin stock»', () => {
    expect(etiquetaDeStock(combo, stock([[HAMBURGUESA, 0]]), new Map())).toMatchObject({
      texto: 'Sin stock',
      apaga: true,
    });
  });

  it('unidades sin bloqueo avisan y no limitan; con bloqueo, sí', () => {
    const s = stock([[GASEOSA, 1]]);
    expect(disponibleDeProducto(gaseosa, [], s, new Map())).toMatchObject({
      quedan: 1,
      tope: null,
    });
    expect(disponibleDeProducto(gaseosa, [], stock([[GASEOSA, 1]], true), new Map())).toMatchObject(
      {
        quedan: 1,
        tope: 1,
      },
    );
    // Un saldo negativo (vendido de más) dice «Sin stock» y, con bloqueo, no deja agregar ni una.
    expect(etiquetaDeStock(gaseosa, stock([[GASEOSA, -2]]), new Map())).toMatchObject({
      texto: 'Sin stock',
      apaga: false,
    });
    expect(etiquetaDeStock(gaseosa, stock([[GASEOSA, -2]], true), new Map())).toMatchObject({
      apaga: true,
    });
  });

  it('un producto sin control, o cuyo saldo no se conoce, no dice nada ni limita', () => {
    expect(
      etiquetaDeStock(productos.get(uuid(2001)) as ProductoDeVenta, stock([]), new Map()),
    ).toBeNull();
    expect(disponibleDeProducto(combo, [], stock([]), new Map())).toMatchObject({
      quedan: null,
      tope: null,
    });
  });

  it('las líneas con un producto de faltantes quedan marcadas con «Quedan N»', () => {
    const lineas = [linea(P_COMBO, 'Combo hamburguesa', 3), linea(GASEOSA, 'Gaseosa 1 L', 1)];
    const marcas = rechazosDeStock(
      lineas,
      [{ productoId: HAMBURGUESA, nombre: 'Hamburguesa clásica', disponible: 2, pedido: 3 }],
      productos,
    );
    expect(marcas.get(0)).toBe('Quedan 2 de Hamburguesa clásica');
    expect(marcas.has(1)).toBe(false);
    // Sin la carta a mano, solo se marca la línea del propio producto.
    const propia = rechazosDeStock(
      [linea(HAMBURGUESA, 'Hamburguesa clásica', 3)],
      [{ productoId: HAMBURGUESA, nombre: 'Hamburguesa clásica', disponible: 0, pedido: 3 }],
      null,
    );
    expect(propia.get(0)).toBe('Quedan 0');
  });

  it('un 422 STOCK_INSUFICIENTE demuestra que no se guardó nada (se puede liberar el id del envío)', () => {
    const e = new ErrorApi({ estado: 422, codigo: 'STOCK_INSUFICIENTE', mensaje: 'No alcanza' });
    expect(demuestraQueNoSeGuardo(e)).toBe(true);
  });
});

describe('Comandero con stock', () => {
  beforeEach(() => {
    vi.spyOn(espera, 'dormir').mockResolvedValue();
    guardarTokenDeSesion(TOKEN);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function conStock(saldo: number, extra: Record<string, never> = {}) {
    return servidorDeCuenta({
      sesion: sesionDeRol('MOZO', { modulos: ['SALON', 'INVENTARIO'] }),
      carta: cartaConStock(),
      extra: {
        'GET /inventario/reglas': () =>
          json(200, {
            sucursalId: ID.sucursalA,
            controlActivo: true,
            bloquearUnidadesSinStock: false,
          }),
        'GET /salon/stock': () =>
          json(200, {
            productos: [
              { productoId: HAMBURGUESA, disponible: saldo },
              { productoId: GASEOSA, disponible: 5 },
            ],
          }),
        ...extra,
      },
    });
  }

  it('la baldosa del combo dice «Quedan 2»; la hoja no deja pasar de 2 y avisa', async () => {
    const s = conStock(2);
    renderApp(`/salon/ordenes/${ORDEN_ID}/agregar`);
    const baldosa = await screen.findByRole('button', { name: /^Combo hamburguesa.*Quedan 2$/ });
    expect(s.de('GET', '/salon/stock')[0]?.ruta).toBe('/salon/stock');
    await userEvent.click(baldosa);
    const hoja = await screen.findByRole('dialog', { name: 'Combo hamburguesa' });
    expect(within(hoja).getByText(/Quedan 2/)).toBeVisible();
    const mas = within(hoja).getByRole('button', { name: /Agregar una unidad/ });
    await userEvent.click(mas);
    expect(mas).toHaveAttribute('aria-disabled', 'true');
    expect(within(hoja).getByRole('group', { name: /^Cantidad de/ })).toHaveTextContent('2');
    expect(hoja).toHaveTextContent('No hay más para agregar');
  });

  it('sin saldo, el combo se ve «Sin stock» y no abre la hoja', async () => {
    conStock(0);
    renderApp(`/salon/ordenes/${ORDEN_ID}/agregar`);
    const baldosa = await screen.findByRole('button', { name: /^Combo hamburguesa.*Sin stock$/ });
    expect(baldosa).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(baldosa);
    expect(screen.queryByRole('dialog', { name: 'Combo hamburguesa' })).toBeNull();
  });

  it('sin el módulo de Inventario no pide stock ni dice cantidades', async () => {
    const s = servidorDeCuenta({ carta: cartaConStock() });
    renderApp(`/salon/ordenes/${ORDEN_ID}/agregar`);
    await screen.findByRole('button', { name: /^Combo hamburguesa/ });
    expect(s.de('GET', '/salon/stock')).toHaveLength(0);
    expect(s.de('GET', '/inventario/reglas')).toHaveLength(0);
    expect(screen.queryByText(/Quedan/)).toBeNull();
  });

  it('ante un 422 STOCK_INSUFICIENTE marca la línea con «Quedan N» y no pierde el borrador', async () => {
    conStock(3, {
      [`POST /ordenes/${ORDEN_ID}/envios`]: () =>
        json(422, {
          codigo: 'STOCK_INSUFICIENTE',
          mensaje: 'No alcanza: Hamburguesa clásica (quedan 1)',
          faltantes: [
            { productoId: HAMBURGUESA, nombre: 'Hamburguesa clásica', disponible: 1, pedido: 2 },
          ],
        }),
    } as never);
    renderApp(`/salon/ordenes/${ORDEN_ID}/agregar`);
    await userEvent.click(await screen.findByRole('button', { name: /^Combo hamburguesa/ }));
    const hoja = await screen.findByRole('dialog', { name: 'Combo hamburguesa' });
    await userEvent.click(within(hoja).getByRole('radio', { name: /Chicha morada/ }));
    await userEvent.click(within(hoja).getByRole('button', { name: /Agregar una unidad/ }));
    await userEvent.click(within(hoja).getByRole('button', { name: /^Agregar( ·|$)/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Enviar' }));
    const alerta = await screen.findByText(/No pasó:/);
    expect(alerta.parentElement).toHaveTextContent('Quedan 1 de Hamburguesa clásica');
    expect(await screen.findByText(/No alcanza: Hamburguesa clásica \(quedan 1\)/)).toBeVisible();
    // El borrador sigue entero y se puede reenviar con otro id.
    const guardado = JSON.parse(
      localStorage.getItem(claveDeBorrador(ID.empresa, ID.usuario, ORDEN_ID)) ?? '{}',
    );
    expect(guardado.lineas).toHaveLength(1);
    expect(guardado.envioId).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled());
  });
});
