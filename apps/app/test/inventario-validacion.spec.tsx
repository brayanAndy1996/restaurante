import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardarTokenDeSesion } from '../src/lib/almacen';
import { espera } from '../src/lib/api';
import { ID, json, renderApp, servidor } from './ayudas';
import { sesionDeRol, uuid } from './ayudas-salon';

// spec: 007-inventario, criterio 52 y decisiones de la ronda 12 (no es ruta crítica; pruebas del desarrollador).
// Contar fija en 0 un producto sin control, marca la línea que la API no aceptó y respeta los máximos de líneas.

const TOKEN =
  'se.11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.secreto';
const MODULOS = ['SALON', 'COCINA', 'CAJA', 'INVENTARIO'] as const;
const CERVEZA = uuid(7001);
const GASEOSA = uuid(7002);
const SIN_CONTROL = uuid(7003);

const producto = (
  id: string,
  nombre: string,
  saldo: number,
  tipoControlStock: 'UNIDADES' | 'PORCIONES' | 'SIN_CONTROL' = 'UNIDADES',
) => ({
  productoId: id,
  nombre,
  familia: { id: uuid(7100), nombre: 'Bebidas' },
  tipoControlStock,
  activo: true,
  saldo,
  costoPromedio: null,
  valorizado: null,
  stockMinimo: null,
  bajoMinimo: false,
  ultimoMovimientoEn: null,
});

const stock = (productos: ReturnType<typeof producto>[]) => ({
  sucursalId: ID.sucursalA,
  diaOperativo: '2026-11-30',
  totalValorizado: '0.00',
  productos,
});

const sesion = () => json(200, sesionDeRol('SUPERVISOR', { modulos: [...MODULOS] }));

const rechazo = (campos: { campo: string; mensaje: string }[]) =>
  json(422, { codigo: 'DATOS_INVALIDOS', mensaje: 'Datos inválidos', campos });

/** El resumen fijo de abajo (los avisos de la pantalla también son `status`). */
const resumenDelPie = () => document.querySelector('.operacion__resumen') as HTMLElement;

beforeEach(() => {
  vi.spyOn(espera, 'dormir').mockResolvedValue();
  guardarTokenDeSesion(TOKEN);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Contar: un producto sin control solo se deja en 0', () => {
  const lista = () =>
    stock([
      producto(CERVEZA, 'Cerveza Pilsen', 10),
      producto(SIN_CONTROL, 'Chicha morada', 5, 'SIN_CONTROL'),
    ]);

  it('el campo no se escribe, no entra solo en el conteo y «Dejar en 0» lo manda en 0', async () => {
    const s = servidor({
      'GET /sesion': sesion,
      'GET /inventario/stock': () => json(200, lista()),
      'POST /inventario/ajustes': ({ cuerpo }) =>
        json(201, {
          id: (cuerpo as { id: string }).id,
          tipo: 'AJUSTE',
          motivo: 'Conteo',
          lineas: [
            {
              productoId: SIN_CONTROL,
              nombre: 'Chicha morada',
              cantidad: -5,
              saldoAntes: 5,
              saldoDespues: 0,
            },
          ],
          registradaPor: { id: ID.usuario, nombre: 'Marta' },
          registradaEn: '2026-11-30T20:00:00.000Z',
        }),
    });
    renderApp('/inventario/contar');
    const campo = await screen.findByRole('textbox', { name: 'Contado: Chicha morada' });
    expect(campo).toBeDisabled();
    expect(screen.getByText(/solo se puede dejar en 0/)).toBeVisible();
    // Sin tocar nada, no hay nada que revisar.
    expect(screen.getByRole('button', { name: 'Revisar conteo' })).toBeDisabled();
    await userEvent.type(campo, '9');
    expect(campo).toHaveValue('');

    await userEvent.click(screen.getByRole('button', { name: 'Dejar en 0: Chicha morada' }));
    expect(campo).toHaveValue('0');
    expect(await screen.findByText('Faltan 5')).toBeVisible();
    // Se puede deshacer.
    await userEvent.click(
      screen.getByRole('button', { name: 'Quitar el conteo de Chicha morada' }),
    );
    expect(campo).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Dejar en 0: Chicha morada' }));

    await userEvent.click(screen.getByRole('button', { name: 'Revisar conteo' }));
    const hoja = await screen.findByRole('dialog', { name: 'Confirmar conteo' });
    await userEvent.click(within(hoja).getByRole('button', { name: 'Guardar conteo' }));
    await waitFor(() => expect(s.de('POST', '/inventario/ajustes')).toHaveLength(1));
    expect(s.de('POST', '/inventario/ajustes')[0]!.cuerpo).toMatchObject({
      lineas: [{ productoId: SIN_CONTROL, cantidadContada: 0 }],
    });
    expect(s.de('POST', '/inventario/ajustes')[0]!.cuerpo).not.toMatchObject({
      lineas: [{ productoId: CERVEZA }],
    });
  });

  it('en Merma el mismo producto sí admite una cantidad (la merma solo saca lo que hay)', async () => {
    servidor({
      'GET /sesion': sesion,
      'GET /inventario/stock': () => json(200, lista()),
    });
    renderApp('/inventario/merma');
    const campo = await screen.findByRole('textbox', { name: 'Sale: Chicha morada' });
    expect(campo).toBeEnabled();
  });
});

describe('Contar y Merma: la línea que la API no aceptó se marca con su mensaje', () => {
  it('Contar: marca la fila y la línea de la hoja de la posición que señala la API, no otra', async () => {
    const s = servidor({
      'GET /sesion': sesion,
      'GET /inventario/stock': () =>
        json(
          200,
          stock([producto(CERVEZA, 'Cerveza Pilsen', 10), producto(GASEOSA, 'Gaseosa 1 L', 8)]),
        ),
      'POST /inventario/ajustes': () =>
        rechazo([{ campo: 'lineas.1.cantidadContada', mensaje: 'La cantidad pasa del máximo.' }]),
    });
    renderApp('/inventario/contar');
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Contado: Cerveza Pilsen' }),
      '7',
    );
    await userEvent.type(screen.getByRole('textbox', { name: 'Contado: Gaseosa 1 L' }), '5');
    await userEvent.click(screen.getByRole('button', { name: 'Revisar conteo' }));
    const hoja = await screen.findByRole('dialog', { name: 'Confirmar conteo' });
    await userEvent.click(within(hoja).getByRole('button', { name: 'Guardar conteo' }));
    await waitFor(() => expect(s.de('POST', '/inventario/ajustes')).toHaveLength(1));

    // El aviso no es el genérico: dice cuántos hay que revisar.
    expect(await within(hoja).findByText(/Revisa el producto marcado\./)).toBeVisible();
    expect(screen.queryByText(/Revisa los datos marcados/)).toBeNull();
    // La línea de la hoja del segundo producto (posición 1) lleva el mensaje; la del primero no.
    const lineas = within(hoja).getByRole('list', { name: 'Lo que se va a guardar' });
    const [primera, segunda] = within(lineas).getAllByRole('listitem');
    expect(segunda).toHaveTextContent('Gaseosa 1 L');
    expect(segunda).toHaveTextContent('La cantidad pasa del máximo.');
    expect(primera).not.toHaveTextContent('La cantidad pasa del máximo.');

    // Al volver a la lista, la fila del producto lleva el mensaje y el campo queda marcado.
    await userEvent.click(within(hoja).getByRole('button', { name: 'Seguir revisando' }));
    const campoGaseosa = screen.getByRole('textbox', { name: 'Contado: Gaseosa 1 L' });
    expect(campoGaseosa).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('textbox', { name: 'Contado: Cerveza Pilsen' })).not.toHaveAttribute(
      'aria-invalid',
    );
    expect(resumenDelPie()).toHaveTextContent('Revisa el producto marcado.');

    // Corregir esa fila quita la marca.
    await userEvent.type(campoGaseosa, '1');
    expect(campoGaseosa).not.toHaveAttribute('aria-invalid');
  });

  it('Merma: marca el producto de la línea 0 con el mensaje de la API', async () => {
    servidor({
      'GET /sesion': sesion,
      'GET /inventario/stock': () =>
        json(
          200,
          stock([producto(CERVEZA, 'Cerveza Pilsen', 10), producto(GASEOSA, 'Gaseosa 1 L', 8)]),
        ),
      'POST /inventario/mermas': () =>
        rechazo([{ campo: 'lineas.0.cantidad', mensaje: 'Esta cantidad no es válida.' }]),
    });
    renderApp('/inventario/merma');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Sale: Cerveza Pilsen' }), '3');
    await userEvent.click(screen.getByRole('button', { name: 'Revisar merma' }));
    const hoja = await screen.findByRole('dialog', { name: 'Confirmar merma' });
    await userEvent.click(within(hoja).getByRole('button', { name: 'Vencido' }));
    await userEvent.click(within(hoja).getByRole('button', { name: 'Registrar merma' }));
    expect(await within(hoja).findByText('Esta cantidad no es válida.')).toBeVisible();
    await userEvent.click(within(hoja).getByRole('button', { name: 'Seguir revisando' }));
    expect(screen.getByRole('textbox', { name: 'Sale: Cerveza Pilsen' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  it('si el error es del motivo, el aviso lo dice con palabras y ninguna fila se marca', async () => {
    servidor({
      'GET /sesion': sesion,
      'GET /inventario/stock': () => json(200, stock([producto(CERVEZA, 'Cerveza Pilsen', 10)])),
      'POST /inventario/ajustes': () =>
        rechazo([{ campo: 'motivo', mensaje: 'Escribe un motivo.' }]),
    });
    renderApp('/inventario/contar');
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Contado: Cerveza Pilsen' }),
      '7',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Revisar conteo' }));
    const hoja = await screen.findByRole('dialog', { name: 'Confirmar conteo' });
    await userEvent.click(within(hoja).getByRole('button', { name: 'Guardar conteo' }));
    expect(
      await within(hoja).findByText('El motivo no es válido: Escribe un motivo.'),
    ).toBeVisible();
    expect(within(hoja).queryByText(/marcado/)).toBeNull();
  });
});

describe('Contar y Merma: no se pasa de 200 productos', () => {
  const muchos = (n: number) =>
    stock(Array.from({ length: n }, (_, i) => producto(uuid(8000 + i), `Insumo ${i + 1}`, 10)));

  async function escribirEnTodos(n: number, campo: string) {
    const cajas = await screen.findAllByRole('textbox', { name: new RegExp(`^${campo}: Insumo`) });
    expect(cajas.length).toBeGreaterThanOrEqual(n);
    cajas.slice(0, n).forEach((caja) => fireEvent.change(caja, { target: { value: '1' } }));
  }

  it('con 200 deja revisar; con 201 dice cuántos lleva, cuál es el máximo y no deja', async () => {
    servidor({
      'GET /sesion': sesion,
      'GET /inventario/stock': () => json(200, muchos(201)),
    });
    renderApp('/inventario/contar');
    await escribirEnTodos(200, 'Contado');
    const revisar = screen.getByRole('button', { name: 'Revisar conteo' });
    expect(revisar).toBeEnabled();
    expect(resumenDelPie()).toHaveTextContent('200 productos contados');

    fireEvent.change(screen.getByRole('textbox', { name: 'Contado: Insumo 201' }), {
      target: { value: '1' },
    });
    expect(revisar).toBeDisabled();
    expect(resumenDelPie()).toHaveTextContent(
      'Llevas 201 productos y el máximo es 200. Quita 1 para continuar.',
    );

    fireEvent.change(screen.getByRole('textbox', { name: 'Contado: Insumo 201' }), {
      target: { value: '' },
    });
    expect(revisar).toBeEnabled();
  }, 30_000);

  it('Merma tiene el mismo máximo', async () => {
    servidor({
      'GET /sesion': sesion,
      'GET /inventario/stock': () => json(200, muchos(201)),
    });
    renderApp('/inventario/merma');
    await escribirEnTodos(201, 'Sale');
    expect(screen.getByRole('button', { name: 'Revisar merma' })).toBeDisabled();
    expect(resumenDelPie()).toHaveTextContent('Llevas 201 productos y el máximo es 200.');
  }, 30_000);
});

describe('Cargar porciones: validación de líneas', () => {
  const porcion = (i: number, nombre = `Plato ${i}`) => ({
    productoId: uuid(9000 + i),
    nombre,
    familia: { id: uuid(9100), nombre: 'Del día' },
    disponible: 4,
    cargadasHoy: 0,
    vendidasHoy: 0,
    destinoSobrantes: 'MERMA' as const,
    agotado: false,
  });
  const porciones = (n: number) => ({
    sucursalId: ID.sucursalA,
    diaOperativo: '2026-11-30',
    productos: Array.from({ length: n }, (_, i) => porcion(i + 1)),
  });

  async function cargar(nombre: string) {
    await userEvent.click(await screen.findByRole('button', { name: `Cargar ${nombre}` }));
    const hoja = await screen.findByRole('dialog');
    await userEvent.click(within(hoja).getByRole('button', { name: '5' }));
    await userEvent.click(within(hoja).getByRole('button', { name: 'Agregar a la carga' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }

  it('marca el producto de la línea que la API no aceptó, con su mensaje', async () => {
    const s = servidor({
      'GET /sesion': sesion,
      'GET /inventario/porciones': () => json(200, porciones(3)),
      'POST /inventario/cargas': () =>
        rechazo([{ campo: 'lineas.1.cantidad', mensaje: 'La cantidad no es válida.' }]),
    });
    renderApp('/disponibilidad?ver=porciones');
    await cargar('Plato 1');
    await cargar('Plato 3');
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar carga' }));
    await waitFor(() => expect(s.de('POST', '/inventario/cargas')).toHaveLength(1));

    // Posición 1 = el segundo producto cargado = Plato 3.
    expect(await screen.findByText('La cantidad no es válida.')).toBeVisible();
    expect(screen.getAllByText('La cantidad no es válida.')).toHaveLength(1);
    expect(screen.getByText(/Revisa el producto marcado\./)).toBeVisible();
    expect(screen.queryByText(/Revisa los datos marcados/)).toBeNull();
    const fila3 = screen.getByText('Plato 3').closest('.porciones__fila')!;
    expect(fila3).toHaveTextContent('La cantidad no es válida.');
    expect(screen.getByText('Plato 1').closest('.porciones__fila')).not.toHaveTextContent(
      'La cantidad no es válida.',
    );

    // Lo escrito sigue ahí, y cambiar esa carga quita la marca.
    expect(fila3).toHaveTextContent('+5 por confirmar');
    await userEvent.click(
      within(fila3 as HTMLElement).getByRole('button', { name: /Cambiar la carga de Plato 3/ }),
    );
    expect(screen.queryByText('La cantidad no es válida.')).toBeNull();
  });

  it('al llegar a 50 productos avisa, no deja sumar otro y sigue pudiendo confirmar los 50', async () => {
    servidor({
      'GET /sesion': sesion,
      'GET /inventario/porciones': () => json(200, porciones(51)),
    });
    renderApp('/disponibilidad?ver=porciones');
    for (let i = 1; i <= 49; i += 1) await cargar(`Plato ${i}`);
    expect(screen.getByText('49 productos · 245 porciones por cargar')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cargar Plato 51' })).toBeEnabled();

    await cargar('Plato 50');
    expect(
      screen.getByText(
        '50 de 50 productos: es el máximo por carga. Confirma estos y carga el resto después.',
      ),
    ).toBeVisible();
    expect(screen.getByText('Esta carga ya lleva 50 productos')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cargar Plato 51' })).toBeDisabled();
    // Uno que ya está en la carga se puede seguir cambiando.
    expect(screen.getByRole('button', { name: 'Cambiar la carga de Plato 1: 5' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Confirmar carga' })).toBeEnabled();

    // Quitar uno libera el lugar.
    await userEvent.click(screen.getByRole('button', { name: 'Quitar la carga de Plato 50' }));
    expect(screen.getByRole('button', { name: 'Cargar Plato 51' })).toBeEnabled();
  }, 60_000);
});
