import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardarTokenDeSesion } from '../src/lib/almacen';
import { espera } from '../src/lib/api';
import { ID, json, renderApp, servidor } from './ayudas';
import { sesionDeRol, uuid } from './ayudas-salon';

// spec: 007-inventario, criterio 52 (Contar, Merma, kardex y porciones; pruebas no protegidas, no es ruta crítica).

const TOKEN =
  'se.11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.secreto';
const CERVEZA = uuid(7001);
const HAMBURGUESA = uuid(7002);
const MODULOS = ['SALON', 'COCINA', 'CAJA', 'INVENTARIO'] as const;

const stock = (saldoCerveza: number) => ({
  sucursalId: ID.sucursalA,
  diaOperativo: '2026-11-29',
  totalValorizado: '0.00',
  productos: [
    {
      productoId: CERVEZA,
      nombre: 'Cerveza Pilsen',
      familia: { id: uuid(7100), nombre: 'Bebidas' },
      tipoControlStock: 'UNIDADES',
      activo: true,
      saldo: saldoCerveza,
      costoPromedio: null,
      valorizado: null,
      stockMinimo: null,
      bajoMinimo: false,
      ultimoMovimientoEn: null,
    },
  ],
});

beforeEach(() => {
  vi.spyOn(espera, 'dormir').mockResolvedValue();
  guardarTokenDeSesion(TOKEN);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Inventario', () => {
  it('Contar: muestra la diferencia antes de confirmar y manda el ajuste con su id y su clave', async () => {
    const s = servidor({
      'GET /sesion': () => json(200, sesionDeRol('SUPERVISOR', { modulos: [...MODULOS] })),
      'GET /inventario/stock': () => json(200, stock(10)),
      'POST /inventario/ajustes': ({ cuerpo }) => {
        const entrada = cuerpo as { id: string; motivo: string };
        return json(201, {
          id: entrada.id,
          tipo: 'AJUSTE',
          motivo: entrada.motivo,
          lineas: [
            {
              productoId: CERVEZA,
              nombre: 'Cerveza Pilsen',
              cantidad: -3,
              saldoAntes: 10,
              saldoDespues: 7,
            },
          ],
          registradaPor: { id: ID.usuario, nombre: 'Marta' },
          registradaEn: '2026-11-29T20:00:00.000Z',
        });
      },
    });
    renderApp('/inventario/contar');
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Contado: Cerveza Pilsen' }),
      '7',
    );
    expect(await screen.findByText('Faltan 3')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Revisar conteo' }));
    const hoja = await screen.findByRole('dialog', { name: 'Confirmar conteo' });
    expect(hoja).toHaveTextContent('10 → 7');
    await userEvent.click(within(hoja).getByRole('button', { name: 'Error de carga' }));
    await userEvent.click(within(hoja).getByRole('button', { name: 'Guardar conteo' }));
    await waitFor(() => expect(s.de('POST', '/inventario/ajustes')).toHaveLength(1));
    const llamada = s.de('POST', '/inventario/ajustes')[0]!;
    expect(llamada.cuerpo).toMatchObject({
      motivo: 'Error de carga',
      lineas: [{ productoId: CERVEZA, cantidadContada: 7 }],
    });
    expect(llamada.cabeceras.get('Idempotency-Key')).toBeTruthy();
  });

  it('Merma: no deja pasar del saldo y no ofrece lo que no tiene', async () => {
    servidor({
      'GET /sesion': () => json(200, sesionDeRol('SUPERVISOR', { modulos: [...MODULOS] })),
      'GET /inventario/stock': () => json(200, stock(4)),
    });
    renderApp('/inventario/merma');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Sale: Cerveza Pilsen' }), '9');
    expect(await screen.findByText(/Solo hay 4/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Revisar merma' })).toBeDisabled();
  });

  it('el kardex marca el cierre pendiente y dice quién hizo cada movimiento', async () => {
    servidor({
      'GET /sesion': () => json(200, sesionDeRol('SUPERVISOR', { modulos: [...MODULOS] })),
      [`GET /inventario/productos/${HAMBURGUESA}/kardex`]: () =>
        json(200, {
          producto: {
            id: HAMBURGUESA,
            nombre: 'Hamburguesa clásica',
            tipoControlStock: 'PORCIONES',
          },
          sucursalId: ID.sucursalA,
          saldo: 0,
          costoPromedio: null,
          valorizado: null,
          siguiente: null,
          movimientos: [
            {
              numero: null,
              pendiente: true,
              fecha: '2026-11-30T10:00:00.000Z',
              diaOperativo: '2026-11-29',
              tipo: 'MERMA',
              origen: { tipo: 'CIERRE_DIA', id: null },
              cantidad: -2,
              saldo: 0,
              costoUnitario: null,
              costoTotal: null,
              costoPromedio: null,
              motivo: 'Sobrantes del día 2026-11-29',
              autor: { tipo: 'SISTEMA' },
            },
            {
              numero: 1,
              pendiente: false,
              fecha: '2026-11-29T15:00:00.000Z',
              diaOperativo: '2026-11-29',
              tipo: 'CARGA',
              origen: { tipo: 'CARGA', id: uuid(7300) },
              cantidad: 2,
              saldo: 2,
              costoUnitario: null,
              costoTotal: null,
              costoPromedio: null,
              motivo: null,
              autor: { tipo: 'PERSONA', id: ID.usuario, nombre: 'Pedro Cocina' },
            },
          ],
        }),
    });
    renderApp(`/inventario/${HAMBURGUESA}`);
    const lista = await screen.findByRole('list', { name: 'Movimientos de Hamburguesa clásica' });
    const filas = within(lista).getAllByRole('listitem');
    expect(filas[0]).toHaveTextContent('Cierre pendiente');
    expect(filas[0]).toHaveTextContent('−2');
    expect(filas[1]).toHaveTextContent('Pedro Cocina');
  });

  it('quien no ajusta el stock vuelve a su inicio', async () => {
    servidor({
      'GET /sesion': () => json(200, sesionDeRol('MOZO', { modulos: [...MODULOS] })),
      'GET /salon': () => json(200, { zonas: [], sinZona: [] }),
    });
    renderApp('/inventario');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Inventario' })).toBeNull());
  });
});
