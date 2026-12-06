import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardarTokenDeSesion } from '../src/lib/almacen';
import { espera } from '../src/lib/api';
import { ID, json, renderApp, servidor, type Manejador } from './ayudas';
import { mesa, salon, sesionDeRol, uuid, zona, Z_SALON } from './ayudas-salon';
import { socketVigente } from './ayudas-tiempo-real';

// spec: 007-inventario, criterios 75, 82, 86, 88 a 92 (pantallas de la 7b; pruebas no protegidas, no es ruta crítica).

const TOKEN =
  'se.11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.secreto';
const MODULOS = ['SALON', 'COCINA', 'CAJA', 'INVENTARIO'] as const;
const INCA = uuid(8201);
const INGRESO = uuid(8301);
const PROVEEDOR = uuid(8001);

const alertas = (productos = 1) => ({
  sucursalId: ID.sucursalA,
  alertas: Array.from({ length: productos }, (_, i) => ({
    productoId: i === 0 ? INCA : uuid(8210 + i),
    nombre: i === 0 ? 'Inca Kola 500 ml' : `Producto ${i}`,
    saldo: 3,
    stockMinimo: 12,
    desde: '2026-12-05T15:00:00.000Z',
  })),
});

const ingreso = (extra: Record<string, unknown> = {}) => ({
  id: INGRESO,
  sucursalId: ID.sucursalA,
  proveedor: { id: PROVEEDOR, nombre: 'Distribuidora Andina', ruc: '20123456786' },
  documento: { tipo: 'FACTURA', numero: 'F001-123' },
  fechaDocumento: '2026-12-05',
  observacion: null,
  total: '60.00',
  lineas: [
    {
      productoId: INCA,
      nombre: 'Inca Kola 500 ml',
      cantidad: 24,
      costoTotal: '60.00',
      costoUnitario: '2.500000',
      saldoDespues: 27,
      costoPromedioDespues: '2.500000',
    },
  ],
  registradoPor: { id: ID.usuario, nombre: 'Rosa Caja' },
  registradoEn: '2026-12-05T15:00:00.000Z',
  anulacion: null,
  ...extra,
});

function conServidor(
  rol: Parameters<typeof sesionDeRol>[0],
  extra: Record<string, Manejador> = {},
) {
  return servidor({
    'GET /sesion': () => json(200, sesionDeRol(rol, { modulos: [...MODULOS] })),
    'GET /inventario/alertas': () => json(200, alertas(3)),
    'GET /salon': () => json(200, salon([zona(Z_SALON, 'Salón', [mesa(1, '1')])])),
    ...extra,
  });
}

beforeEach(() => {
  vi.spyOn(espera, 'dormir').mockResolvedValue();
  guardarTokenDeSesion(TOKEN);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Alertas de stock en el marco de la app (criterio 90)', () => {
  it('el Supervisor ve "3 productos bajo su mínimo" en su inicio, con un enlace a la lista', async () => {
    conServidor('SUPERVISOR');
    renderApp('/salon');
    expect(await screen.findByText('3 productos bajo su mínimo')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Ver las alertas de stock' })).toHaveAttribute(
      'href',
      '/inventario/alertas',
    );
  });

  it('el Administrador también lo ve; con una sola alerta, en singular', async () => {
    conServidor('ADMINISTRADOR', { 'GET /inventario/alertas': () => json(200, alertas(1)) });
    renderApp('/salon');
    expect(await screen.findByText('1 producto bajo su mínimo')).toBeVisible();
  });

  it.each(['MOZO', 'CAJERO'] as const)('%s no ve alertas ni pide la lista', async (rol) => {
    const s = conServidor(rol);
    renderApp('/salon');
    await screen.findByRole('grid', { name: 'Mesas de Salón' });
    expect(screen.queryByText(/bajo su mínimo/)).toBeNull();
    expect(s.de('GET', '/inventario/alertas')).toHaveLength(0);
  });

  it('sin productos bajo su mínimo no hay aviso', async () => {
    const s = conServidor('SUPERVISOR', {
      'GET /inventario/alertas': () => json(200, alertas(0)),
    });
    renderApp('/salon');
    await waitFor(() => expect(s.de('GET', '/inventario/alertas')).toHaveLength(1));
    await screen.findByRole('grid', { name: 'Mesas de Salón' });
    expect(screen.queryByText(/bajo su mínimo/)).toBeNull();
  });

  it('al llegar inventario.alerta con bajoMinimo avisa con el nombre, lo que queda y el mínimo', async () => {
    const s = conServidor('SUPERVISOR', { 'GET /inventario/alertas': () => json(200, alertas(0)) });
    renderApp('/salon');
    await screen.findByRole('grid', { name: 'Mesas de Salón' });
    await waitFor(() => expect(s.de('GET', '/inventario/alertas')).toHaveLength(1));
    s.poner('GET /inventario/alertas', () => json(200, alertas(1)));
    act(() =>
      socketVigente()?.desdeElServidor('inventario.alerta', {
        sucursalId: ID.sucursalA,
        productoId: INCA,
        bajoMinimo: true,
      }),
    );
    expect(
      await screen.findByText('Inca Kola 500 ml bajó de su mínimo: quedan 3, mínimo 12'),
    ).toBeVisible();
  });

  it('un evento que sale del mínimo (bajoMinimo false) renueva la lista pero no avisa', async () => {
    const s = conServidor('SUPERVISOR', { 'GET /inventario/alertas': () => json(200, alertas(0)) });
    renderApp('/salon');
    await screen.findByRole('grid', { name: 'Mesas de Salón' });
    await waitFor(() => expect(s.de('GET', '/inventario/alertas')).toHaveLength(1));
    act(() =>
      socketVigente()?.desdeElServidor('inventario.alerta', {
        sucursalId: ID.sucursalA,
        productoId: INCA,
        bajoMinimo: false,
      }),
    );
    await waitFor(() => expect(s.de('GET', '/inventario/alertas').length).toBeGreaterThan(1));
    expect(screen.queryByText(/bajó de su mínimo/)).toBeNull();
  });
});

describe('Alertas de stock: la lista manda sobre el evento (criterio 90)', () => {
  const OTRO = uuid(8299);
  /** Una lista con solo `OTRO`: el producto del evento (INCA) no figura en ella. */
  const listaSoloConOtro = () => ({
    sucursalId: ID.sucursalA,
    alertas: [
      {
        productoId: OTRO,
        nombre: 'Chicha morada 1 L',
        saldo: 2,
        stockMinimo: 6,
        desde: '2026-12-05T15:00:00.000Z',
      },
    ],
  });
  const bajoMinimo = (productoId: string, valor = true) =>
    act(() =>
      socketVigente()?.desdeElServidor('inventario.alerta', {
        sucursalId: ID.sucursalA,
        productoId,
        bajoMinimo: valor,
      }),
    );

  it('si el producto del evento no figura en la lista renovada, no hay aviso ni texto a medias, y el contador sigue la lista', async () => {
    // Los plazos largos (la espera de la lista) se dejan correr a mano, sin esperar de verdad.
    const largos: (() => void)[] = [];
    const original = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((alto: TimerHandler, ms?: number) => {
      if (typeof alto === 'function' && (ms ?? 0) >= 3000) largos.push(alto as () => void);
      return original(alto, ms);
    }) as typeof window.setTimeout);
    const s = conServidor('SUPERVISOR', { 'GET /inventario/alertas': () => json(200, alertas(0)) });
    renderApp('/salon');
    await screen.findByRole('grid', { name: 'Mesas de Salón' });
    await waitFor(() => expect(s.de('GET', '/inventario/alertas')).toHaveLength(1));
    // La API publicó el evento de un producto que la lista no muestra (inactivo o no disponible en la sucursal).
    s.poner('GET /inventario/alertas', () => json(200, listaSoloConOtro()));
    bajoMinimo(INCA);
    expect(await screen.findByText('1 producto bajo su mínimo')).toBeVisible();
    // Ni enseguida ni pasado el tiempo que antes bastaba para un aviso sin detalle.
    act(() => largos.forEach((correr) => correr()));
    expect(screen.queryByText(/bajó de su mínimo/)).toBeNull();
    expect(screen.queryByText(/undefined|quedan —|Un producto/)).toBeNull();
    expect(screen.queryByText(/Inca Kola/)).toBeNull();
    expect(screen.getByText('1 producto bajo su mínimo')).toBeVisible();
  });

  it('el contador no suma por el evento: con la lista igual, un aviso bajoMinimo true no lo cambia', async () => {
    const s = conServidor('SUPERVISOR', { 'GET /inventario/alertas': () => json(200, alertas(3)) });
    renderApp('/salon');
    expect(await screen.findByText('3 productos bajo su mínimo')).toBeVisible();
    // Un producto que la lista no trae (la lista sigue con 3 y sin él).
    bajoMinimo(uuid(8777));
    await waitFor(() => expect(s.de('GET', '/inventario/alertas').length).toBeGreaterThan(1));
    expect(screen.getByText('3 productos bajo su mínimo')).toBeVisible();
    expect(screen.queryByText('4 productos bajo su mínimo')).toBeNull();
  });

  it('el contador no resta por el evento: bajoMinimo false con la lista igual lo deja; con la lista nueva, lo cambia', async () => {
    const s = conServidor('SUPERVISOR', { 'GET /inventario/alertas': () => json(200, alertas(3)) });
    renderApp('/salon');
    expect(await screen.findByText('3 productos bajo su mínimo')).toBeVisible();
    bajoMinimo(INCA, false);
    await waitFor(() => expect(s.de('GET', '/inventario/alertas').length).toBeGreaterThan(1));
    expect(screen.getByText('3 productos bajo su mínimo')).toBeVisible();
    s.poner('GET /inventario/alertas', () => json(200, alertas(2)));
    bajoMinimo(INCA, false);
    expect(await screen.findByText('2 productos bajo su mínimo')).toBeVisible();
  });

  it('si no se pudo renovar la lista, no hay aviso y lo ya mostrado se conserva', async () => {
    const s = conServidor('SUPERVISOR', { 'GET /inventario/alertas': () => json(200, alertas(1)) });
    renderApp('/salon');
    expect(await screen.findByText('1 producto bajo su mínimo')).toBeVisible();
    s.poner('GET /inventario/alertas', () => json(500, { codigo: 'ERROR', mensaje: 'Falló' }));
    bajoMinimo(INCA);
    await waitFor(() => expect(s.de('GET', '/inventario/alertas').length).toBeGreaterThan(1));
    expect(screen.queryByText(/bajó de su mínimo/)).toBeNull();
    expect(screen.getByText('1 producto bajo su mínimo')).toBeVisible();
  });

  it('al entrar a la lista de alertas se vuelve a pedir, aunque no haya llegado ningún evento', async () => {
    const s = conServidor('SUPERVISOR', { 'GET /inventario/alertas': () => json(200, alertas(3)) });
    renderApp('/salon');
    expect(await screen.findByText('3 productos bajo su mínimo')).toBeVisible();
    const antes = s.de('GET', '/inventario/alertas').length;
    // Cambió sin evento (se desactivó un producto o cambió su disponibilidad).
    s.poner('GET /inventario/alertas', () => json(200, alertas(1)));
    await userEvent.click(screen.getByRole('link', { name: 'Ver las alertas de stock' }));
    expect(await screen.findByText(/^1 producto bajo su mínimo\. Primero/)).toBeVisible();
    expect(s.de('GET', '/inventario/alertas').length).toBeGreaterThan(antes);
  });

  it('al recuperar la conexión de tiempo real se vuelve a pedir la lista', async () => {
    const s = conServidor('SUPERVISOR', { 'GET /inventario/alertas': () => json(200, alertas(3)) });
    renderApp('/salon');
    expect(await screen.findByText('3 productos bajo su mínimo')).toBeVisible();
    const primero = socketVigente();
    act(() => primero?.conectar());
    await waitFor(() => expect(s.de('GET', '/inventario/alertas').length).toBeGreaterThan(1));
    // Se cae la conexión y, mientras tanto, la lista cambia sin que llegue ningún evento.
    s.poner('GET /inventario/alertas', () => json(200, alertas(1)));
    act(() => primero?.desdeElServidor('disconnect'));
    await waitFor(() => expect(socketVigente()).toBeDefined(), { timeout: 4000 });
    const antes = s.de('GET', '/inventario/alertas').length;
    act(() => socketVigente()?.conectar());
    expect(await screen.findByText('1 producto bajo su mínimo')).toBeVisible();
    expect(s.de('GET', '/inventario/alertas').length).toBeGreaterThan(antes);
  });
});

describe('Mercadería según el rol (criterios 71 y 75)', () => {
  it('el Cajero registra y consulta mercadería desde Caja, sin pasar por Inventario', async () => {
    conServidor('CAJERO', {
      'GET /inventario/ingresos': () =>
        json(200, { sucursalId: ID.sucursalA, ingresos: [ingreso()], siguiente: null }),
      'GET /inventario/proveedores': () => json(200, []),
    });
    renderApp('/caja/mercaderia');
    expect(await screen.findByText('Distribuidora Andina')).toBeVisible();
    expect(screen.getByRole('link', { name: /Registrar ingreso/ })).toHaveAttribute(
      'href',
      '/caja/mercaderia/nueva',
    );
    expect(screen.getByRole('link', { name: 'Proveedores' })).toBeVisible();
    // Sin secciones de Inventario (stock, alertas): esas son del Supervisor y del Administrador.
    expect(screen.queryByRole('group', { name: 'Secciones de inventario' })).toBeNull();
  });

  it('el Mozo no entra a la mercadería de Caja', async () => {
    conServidor('MOZO');
    renderApp('/caja/mercaderia');
    await waitFor(() => expect(screen.queryByText('Mercadería')).toBeNull());
  });

  it('la lista vacía invita a registrar el primer ingreso', async () => {
    conServidor('SUPERVISOR', {
      'GET /inventario/ingresos': () =>
        json(200, { sucursalId: ID.sucursalA, ingresos: [], siguiente: null }),
      'GET /inventario/proveedores': () => json(200, []),
    });
    renderApp('/inventario/mercaderia');
    expect(await screen.findByText('Aún no hay ingresos de mercadería')).toBeVisible();
  });
});

describe('Detalle y anulación de un ingreso (criterios 82 y 92)', () => {
  it('muestra las líneas con su costo y deja anular con un motivo; manda una clave de idempotencia', async () => {
    let anulado = false;
    const s = conServidor('SUPERVISOR', {
      [`GET /inventario/ingresos/${INGRESO}`]: () =>
        json(
          200,
          ingreso(
            anulado
              ? {
                  anulacion: {
                    motivo: 'Error al digitar',
                    anuladoPor: { id: ID.usuario, nombre: 'Marta Pérez' },
                    anuladoEn: '2026-12-06T15:00:00.000Z',
                  },
                }
              : {},
          ),
        ),
      [`POST /inventario/ingresos/${INGRESO}/anulacion`]: ({ cuerpo }) => {
        anulado = true;
        return json(
          200,
          ingreso({
            anulacion: {
              motivo: (cuerpo as { motivo: string }).motivo,
              anuladoPor: { id: ID.usuario, nombre: 'Marta Pérez' },
              anuladoEn: '2026-12-06T15:00:00.000Z',
            },
          }),
        );
      },
    });
    renderApp(`/inventario/mercaderia/${INGRESO}`);
    expect(await screen.findByText('Factura F001-123')).toBeVisible();
    expect(screen.getAllByText('Inca Kola 500 ml').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('button', { name: 'Anular ingreso' }));
    const hoja = await screen.findByRole('dialog');
    // «No anular» es lo primero que tiene el foco: anular exige una decisión explícita.
    expect(within(hoja).getByRole('button', { name: 'No anular' })).toHaveFocus();
    await userEvent.click(within(hoja).getByRole('button', { name: 'Error al digitar' }));
    await userEvent.click(within(hoja).getByRole('button', { name: /Sí, anular|Anular ingreso/ }));

    await waitFor(() =>
      expect(s.de('POST', `/inventario/ingresos/${INGRESO}/anulacion`)).toHaveLength(1),
    );
    const llamada = s.de('POST', `/inventario/ingresos/${INGRESO}/anulacion`)[0]!;
    expect(llamada.cabeceras.get('Idempotency-Key')).toBeTruthy();
    expect(llamada.cuerpo).toMatchObject({ motivo: 'Error al digitar' });
    expect(await screen.findByText('Ingreso anulado')).toBeVisible();
  });

  it('el Cajero ve el ingreso pero no tiene cómo anularlo', async () => {
    conServidor('CAJERO', {
      [`GET /inventario/ingresos/${INGRESO}`]: () => json(200, ingreso()),
    });
    renderApp(`/caja/mercaderia/${INGRESO}`);
    expect(await screen.findByText('Factura F001-123')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Anular ingreso' })).toBeNull();
  });
});

describe('Alertas (criterio 88)', () => {
  it('lista el producto, su saldo y su mínimo; vacía dice que todo está bien', async () => {
    const s = conServidor('SUPERVISOR');
    renderApp('/inventario/alertas');
    expect((await screen.findAllByText('Inca Kola 500 ml')).length).toBeGreaterThan(0);
    s.poner('GET /inventario/alertas', () => json(200, alertas(0)));
    act(() =>
      socketVigente()?.desdeElServidor('inventario.alerta', {
        sucursalId: ID.sucursalA,
        productoId: INCA,
        bajoMinimo: false,
      }),
    );
    expect(await screen.findByText('Ningún producto está bajo su mínimo')).toBeVisible();
  });
});
