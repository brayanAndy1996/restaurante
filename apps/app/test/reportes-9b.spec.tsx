import type { SesionRespuesta } from '@restaurante/contratos';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardarTokenDeSesion } from '../src/lib/almacen';
import { espera } from '../src/lib/api';
import { json, renderApp, servidor, type Manejador } from './ayudas';
import { administrador, supervisor, sucursalConCorte } from './ayudas-reportes';
import {
  MODULOS_9B,
  S1,
  S2,
  comprobantesDeSucursal,
  kardexDe,
  productoDeStock,
  reporteDeComprobantes,
  reporteDeMermas,
  reporteDeStock,
  stockDe,
} from './ayudas-reportes-9b';
import { uuid } from './ayudas-salon';

// spec: 009-reportes, criterios 74 a 77 (Reportes › Inventario y Comprobantes, y "Exportar a Excel"; pruebas no
// protegidas, no son ruta crítica).

const TOKEN =
  'se.11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.secreto';
const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Consulta = URLSearchParams;

function reportes(
  sesion: SesionRespuesta,
  manejadores: Record<string, (consulta: Consulta) => Response | Promise<Response>> = {},
  extra: Record<string, Manejador> = {},
) {
  const consultas: Record<string, Consulta[]> = {};
  const tabla: Record<string, Manejador> = {
    'GET /sesion': () => json(200, sesion),
    'GET /sucursales/*': () => json(200, sucursalConCorte('05:00')),
    ...extra,
  };
  for (const [clave, manejador] of Object.entries(manejadores)) {
    tabla[clave] = ({ url }) => {
      (consultas[clave] ??= []).push(url.searchParams);
      return manejador(url.searchParams);
    };
  }
  return { ...servidor(tabla), consultas };
}

const conInventario = (rol: 'S' | 'A') =>
  rol === 'S' ? supervisor(MODULOS_9B) : administrador(MODULOS_9B);

beforeEach(() => {
  vi.spyOn(espera, 'dormir').mockResolvedValue();
  // Hoy es lunes 7 de diciembre de 2026, 10:00 en Lima: el mes actual es 2026-12.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T15:00:00.000Z'));
  guardarTokenDeSesion(TOKEN);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Reportes › Inventario › Stock (criterios 54 y 74)', () => {
  const stockS1 = stockDe(
    S1.id,
    [
      productoDeStock(1, { nombre: 'Corvina', saldo: 24, valorizado: '444.00' }),
      productoDeStock(2, { nombre: 'Gaseosa', saldo: 0, valorizado: '0.00', bajoMinimo: true }),
    ],
    '444.00',
  );
  const stockS2 = stockDe(S2.id, [productoDeStock(11, { nombre: 'Cerveza', saldo: 48 })], '120.00');

  it('el Supervisor ve el stock de su sucursal, valorizado, sin mandar `sucursalId`', async () => {
    const s = reportes(conInventario('S'), {
      'GET /reportes/inventario/stock': () => json(200, reporteDeStock([stockS1], '444.00')),
    });
    renderApp('/reportes?ver=stock');

    const valor = (await screen.findByText('Valorizado al costo promedio')).closest('li');
    expect(valor).toHaveTextContent('S/ 444.00');
    expect(
      await screen.findByRole('heading', { name: 'Miraflores', level: 2 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Corvina')).toBeInTheDocument();
    expect(screen.getByText('Sin stock')).toBeInTheDocument();
    expect(screen.getByText('Bajo su mínimo')).toBeInTheDocument();
    expect(s.consultas['GET /reportes/inventario/stock']!.every((c) => !c.has('sucursalId'))).toBe(
      true,
    );
    // Sin selector de sucursal: ve el nombre de la suya.
    expect(screen.queryByRole('combobox', { name: 'Sucursal' })).toBeNull();
    expect(screen.getByText('Generado', { exact: false })).toBeInTheDocument();
  });

  it('el Administrador ve cada sucursal con su nombre (el stock trae solo el id) y la suma de todas', async () => {
    const s = reportes(conInventario('A'), {
      'GET /reportes/inventario/stock': (c) =>
        json(
          200,
          c.get('sucursalId') === S2.id
            ? reporteDeStock([stockS2], '120.00')
            : reporteDeStock([stockS1, stockS2], '564.00'),
        ),
    });
    renderApp('/reportes?ver=stock');

    expect(await screen.findByRole('heading', { name: 'Surco', level: 2 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Miraflores', level: 2 })).toBeInTheDocument();
    expect(screen.getByText('Valorizado al costo promedio').closest('li')).toHaveTextContent(
      'S/ 564.00',
    );
    expect(screen.getByText('Suma de todas las sucursales')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sucursal' }), S2.nombre);
    await waitFor(() =>
      expect(s.consultas['GET /reportes/inventario/stock']!.at(-1)!.get('sucursalId')).toBe(S2.id),
    );
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Miraflores', level: 2 })).toBeNull(),
    );
  });

  it('el filtro de control va a la dirección y a la consulta', async () => {
    const s = reportes(conInventario('S'), {
      'GET /reportes/inventario/stock': () => json(200, reporteDeStock([stockS1], '444.00')),
    });
    renderApp('/reportes?ver=stock');
    await screen.findByText('Corvina');
    await userEvent.click(screen.getByRole('button', { name: 'Porciones' }));
    await waitFor(() =>
      expect(s.consultas['GET /reportes/inventario/stock']!.at(-1)!.get('control')).toBe(
        'PORCIONES',
      ),
    );
  });

  it('dice qué sucursales dejó fuera el plan por no tener Inventario', async () => {
    reportes(conInventario('A'), {
      'GET /reportes/inventario/stock': () => json(200, reporteDeStock([stockS1], '444.00', [S2])),
    });
    renderApp('/reportes?ver=stock');
    expect(await screen.findByText('Faltan sucursales en este reporte')).toBeInTheDocument();
    expect(screen.getByText(/Surco no tiene Inventario en su plan/)).toBeInTheDocument();
  });

  it('sin el módulo Inventario en la sucursal activa: no hay pestaña ni se pide nada', async () => {
    const s = reportes(supervisor(['SALON', 'COCINA', 'CAJA', 'REPORTES']), {
      'GET /reportes/ventas/resumen': () => json(500, { codigo: 'ERROR_INTERNO', mensaje: 'x' }),
    });
    renderApp('/reportes');
    await screen.findByRole('button', { name: 'Comprobantes' });
    expect(screen.queryByRole('button', { name: 'Inventario' })).toBeNull();
    expect(s.llamadas.some((l) => l.ruta.startsWith('/reportes/inventario'))).toBe(false);
  });

  it('una dirección de Inventario sin el módulo lo dice y no pide datos', async () => {
    const s = reportes(supervisor(['SALON', 'COCINA', 'CAJA', 'REPORTES']));
    renderApp('/reportes?ver=stock');
    expect(
      await screen.findByText('El inventario no está en el plan de esta sucursal'),
    ).toBeInTheDocument();
    expect(s.llamadas.some((l) => l.ruta.startsWith('/reportes/inventario'))).toBe(false);
  });

  it('un 403 de módulo se explica con palabras del inventario, y reintentar vuelve a pedir', async () => {
    const s = reportes(conInventario('S'), {
      'GET /reportes/inventario/stock': () =>
        json(403, { codigo: 'MODULO_NO_INCLUIDO', mensaje: 'x' }),
    });
    renderApp('/reportes?ver=stock');
    expect(
      await screen.findByText('El inventario no está incluido en el plan de esta sucursal.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(s.consultas['GET /reportes/inventario/stock']!.length).toBe(2));
  });

  it('sin conexión: "Los reportes necesitan conexión"', async () => {
    const s = reportes(conInventario('S'));
    s.poner('GET /reportes/inventario/stock', () => {
      throw new TypeError('Failed to fetch');
    });
    renderApp('/reportes?ver=stock');
    expect(await screen.findByText('Los reportes necesitan conexión')).toBeInTheDocument();
  });

  it('sin productos con control: estado vacío con palabras', async () => {
    reportes(conInventario('S'), {
      'GET /reportes/inventario/stock': () =>
        json(200, reporteDeStock([stockDe(S1.id, [], '0.00')], '0.00')),
    });
    renderApp('/reportes?ver=stock');
    expect(await screen.findByText('Sin productos con control')).toBeInTheDocument();
  });
});

describe('Reportes › Inventario › Kardex (criterios 56 y 74)', () => {
  it('tocar un producto abre su kardex en la sucursal, con el cierre pendiente arriba y la vuelta al stock', async () => {
    const s = reportes(conInventario('S'), {
      'GET /reportes/inventario/stock': () =>
        json(
          200,
          reporteDeStock(
            [stockDe(S1.id, [productoDeStock(1, { nombre: 'Corvina' })], '25.00')],
            '25.00',
          ),
        ),
      'GET /reportes/inventario/kardex/*': () => json(200, kardexDe(S1.id)),
    });
    renderApp('/reportes?ver=stock');
    await screen.findByText('Corvina');
    await userEvent.click(screen.getByRole('link', { name: /Corvina/ }));

    expect(await screen.findByText('Saldo ahora')).toBeInTheDocument();
    expect(screen.getByText('Cierre pendiente')).toBeInTheDocument();
    // El Supervisor nunca manda `sucursalId`; sí el producto y el límite de página.
    const consulta = s.consultas['GET /reportes/inventario/kardex/*']!.at(-1)!;
    expect(consulta.has('sucursalId')).toBe(false);
    expect(consulta.has('limite')).toBe(true);
    const llamada = s.llamadas.find((l) => l.ruta.startsWith('/reportes/inventario/kardex/'))!;
    expect(llamada.ruta).toBe(`/reportes/inventario/kardex/${uuid(501)}`);
    // En su sucursal activa se puede abrir el ingreso de mercadería.
    expect(screen.getByRole('link', { name: /Pesquera Mar Azul/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: 'Stock' }));
    expect(await screen.findByText('Corvina')).toBeInTheDocument();
    expect(screen.queryByText('Saldo ahora')).toBeNull();
  });

  it('el Administrador abre el kardex de la otra sucursal con su `sucursalId`, sin enlaces a sus ingresos', async () => {
    const urls: string[] = [];
    reportes(
      conInventario('A'),
      {},
      {
        'GET /reportes/inventario/kardex/*': ({ url }) => {
          urls.push(`${url.pathname}${url.search}`);
          return json(200, kardexDe(S2.id));
        },
      },
    );
    renderApp(`/reportes?ver=kardex&producto=${uuid(501)}&en=${S2.id}`);
    expect(await screen.findByText('Saldo ahora')).toBeInTheDocument();
    expect(urls[0]).toContain(`sucursalId=${S2.id}`);
    // Se dice de cuál sucursal es, y los ingresos de otra sucursal no se ofrecen (no se abren desde la activa).
    expect(screen.getByText('Surco')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Pesquera Mar Azul/ })).toBeNull();
  });

  it('el Supervisor nunca manda `sucursalId`, aunque la dirección traiga `en`', async () => {
    const urls: string[] = [];
    reportes(
      conInventario('S'),
      {},
      {
        'GET /reportes/inventario/kardex/*': ({ url }) => {
          urls.push(url.search);
          return json(200, kardexDe(S1.id));
        },
      },
    );
    renderApp(`/reportes?ver=kardex&producto=${uuid(501)}&en=${S2.id}`);
    await screen.findByText('Saldo ahora');
    expect(urls.every((u) => !u.includes('sucursalId'))).toBe(true);
  });

  it('un producto que no se entiende en la dirección vuelve al stock', async () => {
    reportes(conInventario('S'), {
      'GET /reportes/inventario/stock': () =>
        json(200, reporteDeStock([stockDe(S1.id, [], '0.00')], '0.00')),
    });
    renderApp('/reportes?ver=kardex&producto=hola');
    expect(await screen.findByText('Sin productos con control')).toBeInTheDocument();
  });

  it('un producto que no existe dice "No encontramos este producto"', async () => {
    reportes(
      conInventario('S'),
      {},
      {
        'GET /reportes/inventario/kardex/*': () =>
          json(404, { codigo: 'NO_ENCONTRADO', mensaje: 'x' }),
      },
    );
    renderApp(`/reportes?ver=kardex&producto=${uuid(501)}`);
    expect(await screen.findByText('No encontramos este producto')).toBeInTheDocument();
  });
});

describe('Reportes › Inventario › Mermas (criterios 57 a 59 y 74)', () => {
  it('los totales por origen con los tres orígenes, el costo guardado y lo que no tiene costo', async () => {
    const s = reportes(conInventario('S'), {
      'GET /reportes/inventario/mermas': () => json(200, reporteDeMermas()),
    });
    renderApp('/reportes?ver=mermas');

    const manual = (await screen.findByText('Merma manual', { selector: 'span' })).closest('li');
    expect(manual).toHaveTextContent('S/ 37.00');
    expect(manual).toHaveTextContent('2 movimientos');
    expect(manual).toHaveTextContent('5 unidades o porciones');
    // El origen que no vino sale en cero, no desaparece.
    const origenes = within(screen.getByLabelText('Mermas por origen'));
    expect(origenes.getByText('Ítem anulado').closest('li')).toHaveTextContent('S/ 0.00');
    expect(origenes.getByText('Cierre del día').closest('li')).toHaveTextContent('1 sin costo');
    expect(screen.getByText(/no suma lo que no tiene costo/)).toBeInTheDocument();

    // La lista: el cierre pendiente se dice con palabras y sin costo; la merma registrada lleva el suyo.
    expect(screen.getByText('Cierre pendiente')).toBeInTheDocument();
    expect(screen.getByText('Sin costo')).toBeInTheDocument();
    expect(screen.getByText('S/ 37.00', { selector: '.texto-ayuda' })).toBeInTheDocument();
    const consulta = s.consultas['GET /reportes/inventario/mermas']!.at(-1)!;
    expect(consulta.get('desde')).toBe('2026-12-07');
    expect(consulta.has('sucursalId')).toBe(false);
    expect(consulta.has('origen')).toBe(false);
  });

  it('filtrar por origen lo manda a la API y la dirección lo guarda', async () => {
    const s = reportes(conInventario('S'), {
      'GET /reportes/inventario/mermas': () => json(200, reporteDeMermas()),
    });
    renderApp('/reportes?ver=mermas');
    await screen.findByText('Cierre pendiente');
    await userEvent.click(screen.getByRole('button', { name: 'Ítem anulado' }));
    await waitFor(() =>
      expect(s.consultas['GET /reportes/inventario/mermas']!.at(-1)!.get('origen')).toBe(
        'ANULACION',
      ),
    );
  });

  it('"Cargar más mermas" pide la página que sigue con el cursor', async () => {
    const s = reportes(conInventario('S'), {
      'GET /reportes/inventario/mermas': (c) =>
        json(200, reporteDeMermas(c.has('cursor') ? { siguiente: null } : { siguiente: 'sigue' })),
    });
    renderApp('/reportes?ver=mermas');
    await userEvent.click(await screen.findByRole('button', { name: 'Cargar más mermas' }));
    await waitFor(() =>
      expect(s.consultas['GET /reportes/inventario/mermas']!.at(-1)!.get('cursor')).toBe('sigue'),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Cargar más mermas' })).toBeNull(),
    );
  });

  it('sin mermas en el periodo: estado vacío', async () => {
    reportes(conInventario('S'), {
      'GET /reportes/inventario/mermas': () =>
        json(200, reporteDeMermas({ totales: [], mermas: [] })),
    });
    renderApp('/reportes?ver=mermas');
    expect(await screen.findByText('No hay mermas en este periodo')).toBeInTheDocument();
  });

  it('el Administrador, en el consolidado, ve la sucursal de cada merma', async () => {
    reportes(conInventario('A'), {
      'GET /reportes/inventario/mermas': () => json(200, reporteDeMermas({ sucursales: [S1, S2] })),
    });
    renderApp('/reportes?ver=mermas');
    await screen.findByText('Cierre pendiente');
    expect(screen.getAllByText(/Miraflores/).length).toBeGreaterThan(0);
  });
});

describe('Reportes › Comprobantes (criterios 60 a 64 y 75)', () => {
  const dosSucursales = () =>
    reporteDeComprobantes([
      comprobantesDeSucursal(S1),
      comprobantesDeSucursal(S2, {
        porEstado: { POR_ENVIAR: 0, ENVIADO: 0, ACEPTADO: 160, RECHAZADO: 1, ANULADO: 0 },
        alertas: 1,
        simulados: 2,
        cuota: {
          plan: { id: uuid(60), nombre: 'Plan Local' },
          cuota: 150,
          emitidos: 162,
          excedente: 12,
        },
      }),
    ]);

  it('el mes actual por defecto: estados con su cantidad, tipos con su total y la cuota con su excedente', async () => {
    const s = reportes(conInventario('A'), {
      'GET /reportes/comprobantes': () => json(200, dosSucursales()),
    });
    renderApp('/reportes?ver=comprobantes');

    expect(await screen.findByText('312 de 500 comprobantes del plan')).toBeInTheDocument();
    expect(screen.getByText('162 de 150 comprobantes del plan')).toBeInTheDocument();
    expect(screen.getByText('Excedente: 12')).toBeInTheDocument();
    expect(screen.getAllByText('Boleta')[0]!.closest('li')).toHaveTextContent('S/ 14,210.30');
    expect(screen.getAllByText('Nota de crédito de boleta')[0]).toBeInTheDocument();
    expect(screen.getByText(/2 simulados incluidos/)).toBeInTheDocument();
    const consulta = s.consultas['GET /reportes/comprobantes']!.at(-1)!;
    expect(consulta.get('mes')).toBe('2026-12');
    expect(consulta.has('sucursalId')).toBe(false);
    expect(screen.getByRole('combobox', { name: 'Mes' })).toHaveValue('2026-12');
  });

  it('elegir otro mes lo manda a la API y a la dirección; el mes actual deja la dirección limpia', async () => {
    const s = reportes(conInventario('S'), {
      'GET /reportes/comprobantes': (c) =>
        json(200, reporteDeComprobantes([comprobantesDeSucursal(S1)], c.get('mes') ?? '')),
    });
    renderApp('/reportes?ver=comprobantes');
    await screen.findByText('312 de 500 comprobantes del plan');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Mes' }), '2026-11');
    await waitFor(() =>
      expect(s.consultas['GET /reportes/comprobantes']!.at(-1)!.get('mes')).toBe('2026-11'),
    );
    expect(screen.getByRole('combobox', { name: 'Mes' })).toHaveValue('2026-11');
  });

  it('cada estado con comprobantes lleva al panel de 006 filtrado por estado y mes (Administrador, con su sucursal)', async () => {
    reportes(conInventario('A'), {
      'GET /reportes/comprobantes': () => json(200, dosSucursales()),
    });
    renderApp('/reportes?ver=comprobantes&mes=2026-11');
    await screen.findByText('312 de 500 comprobantes del plan');

    const rechazadoDeSurco = screen.getAllByRole('link', { name: /Rechazado: 1/ })[0]!;
    const href = new URL(rechazadoDeSurco.getAttribute('href')!, 'http://x');
    expect(href.pathname).toBe('/administracion/comprobantes');
    expect(href.searchParams.get('estado')).toBe('RECHAZADO');
    expect(href.searchParams.get('desde')).toBe('2026-11-01');
    expect(href.searchParams.get('hasta')).toBe('2026-11-30');
    expect(href.searchParams.get('sucursal')).toBe(S2.id);

    const conAlerta = screen.getAllByRole('link', { name: /Con alerta: 3/ })[0]!;
    const hrefAlerta = new URL(conAlerta.getAttribute('href')!, 'http://x');
    expect(hrefAlerta.searchParams.get('alerta')).toBe('1');
    expect(hrefAlerta.searchParams.get('sucursal')).toBe(S1.id);
    // Un estado en cero no lleva a ninguna parte.
    expect(screen.queryByRole('link', { name: /Anulado: 0/ })).toBeNull();
  });

  it('el Supervisor va al panel de Caja, sin sucursal en la dirección', async () => {
    reportes(conInventario('S'), {
      'GET /reportes/comprobantes': () =>
        json(200, reporteDeComprobantes([comprobantesDeSucursal(S1)])),
    });
    renderApp('/reportes?ver=comprobantes');
    await screen.findByText('312 de 500 comprobantes del plan');
    const href = new URL(
      screen.getByRole('link', { name: /Aceptado: 305/ }).getAttribute('href')!,
      'http://x',
    );
    expect(href.pathname).toBe('/caja/comprobantes');
    expect(href.searchParams.has('sucursal')).toBe(false);
  });

  it('quien no ve el panel (sin Facturación en el plan) ve las cifras sin enlaces', async () => {
    reportes(supervisor(['SALON', 'COCINA', 'CAJA', 'INVENTARIO', 'REPORTES']), {
      'GET /reportes/comprobantes': () =>
        json(200, reporteDeComprobantes([comprobantesDeSucursal(S1)])),
    });
    renderApp('/reportes?ver=comprobantes');
    await screen.findByText('312 de 500 comprobantes del plan');
    expect(screen.getByText('Aceptado').closest('li')).toHaveTextContent('305');
    expect(screen.queryByRole('link', { name: /Aceptado/ })).toBeNull();
  });

  it('un plan sin cuota solo cuenta lo emitido; un mes sin comprobantes dice que no hay', async () => {
    const respuestas = [
      reporteDeComprobantes([
        comprobantesDeSucursal(S1, {
          cuota: {
            plan: { id: uuid(60), nombre: 'Plan Local' },
            cuota: null,
            emitidos: 320,
            excedente: 0,
          },
        }),
      ]),
      reporteDeComprobantes(
        [
          comprobantesDeSucursal(S1, {
            porEstado: { POR_ENVIAR: 0, ENVIADO: 0, ACEPTADO: 0, RECHAZADO: 0, ANULADO: 0 },
            porTipo: [],
            alertas: 0,
          }),
        ],
        '2026-10',
      ),
    ];
    reportes(conInventario('S'), {
      'GET /reportes/comprobantes': (c) =>
        json(200, respuestas[c.get('mes') === '2026-12' ? 0 : 1]),
    });
    renderApp('/reportes?ver=comprobantes');
    expect(await screen.findByText('320 comprobantes emitidos')).toBeInTheDocument();
    expect(screen.queryByText(/Excedente/)).toBeNull();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Mes' }), '2026-10');
    expect(await screen.findByText('No hay comprobantes en octubre de 2026')).toBeInTheDocument();
  });

  it('avisa de las sucursales que no tienen Reportes en su plan', async () => {
    reportes(conInventario('A'), {
      'GET /reportes/comprobantes': () =>
        json(200, reporteDeComprobantes([comprobantesDeSucursal(S1)], '2026-12', [S2])),
    });
    renderApp('/reportes?ver=comprobantes');
    await screen.findByText('312 de 500 comprobantes del plan');
    expect(screen.getByText('Faltan sucursales en este reporte')).toBeInTheDocument();
    expect(
      screen.getByText(
        `${S2.nombre} no tiene Reportes en su plan, así que sus cifras no suman aquí.`,
      ),
    ).toBeInTheDocument();
  });

  it('sin sucursales fuera del plan no hay aviso', async () => {
    reportes(conInventario('A'), {
      'GET /reportes/comprobantes': () =>
        json(200, reporteDeComprobantes([comprobantesDeSucursal(S1)])),
    });
    renderApp('/reportes?ver=comprobantes');
    await screen.findByText('312 de 500 comprobantes del plan');
    expect(screen.queryByText('Faltan sucursales en este reporte')).toBeNull();
  });

  it('una sucursal sin suscripción dice "Sin plan asignado", no "Tu plan:" en blanco', async () => {
    reportes(conInventario('S'), {
      'GET /reportes/comprobantes': () =>
        json(
          200,
          reporteDeComprobantes([
            comprobantesDeSucursal(S1, {
              cuota: {
                plan: { id: uuid(60), nombre: '' },
                cuota: null,
                emitidos: 12,
                excedente: 0,
              },
            }),
          ]),
        ),
    });
    renderApp('/reportes?ver=comprobantes');
    expect(await screen.findByText('12 comprobantes emitidos')).toBeInTheDocument();
    expect(screen.getByText('Sin plan asignado')).toBeInTheDocument();
    expect(screen.queryByText(/Tu plan/)).toBeNull();
  });

  it('un error de carga se reintenta en la misma pantalla', async () => {
    let falla = true;
    reportes(conInventario('S'), {
      'GET /reportes/comprobantes': () =>
        falla
          ? json(500, { codigo: 'ERROR_INTERNO', mensaje: 'x' })
          : json(200, reporteDeComprobantes([comprobantesDeSucursal(S1)])),
    });
    renderApp('/reportes?ver=comprobantes');
    expect(await screen.findByText('No pudimos cargar el reporte')).toBeInTheDocument();
    falla = false;
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('312 de 500 comprobantes del plan')).toBeInTheDocument();
  });
});

describe('Exportar a Excel (criterios 65, 76 y 77)', () => {
  let descargas: { nombre: string; direccion: string }[];

  beforeEach(() => {
    descargas = [];
    URL.createObjectURL = vi.fn(() => 'blob:prueba');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      descargas.push({ nombre: this.download, direccion: this.href });
    });
  });

  const archivo = (cabeceras: Record<string, string> = {}) =>
    new Response(new TextEncoder().encode('PK-libro'), {
      status: 200,
      headers: {
        'Content-Type': TIPO_XLSX,
        'Content-Disposition': 'attachment; filename="comprobantes-2026-12.xlsx"',
        ...cabeceras,
      },
    });

  const abrir = (exportacion: Manejador, rol: 'S' | 'A' = 'A') => {
    const s = reportes(
      conInventario(rol),
      {
        'GET /reportes/comprobantes': () =>
          json(200, reporteDeComprobantes([comprobantesDeSucursal(S1)])),
      },
      { 'GET /reportes/comprobantes/exportacion': exportacion },
    );
    renderApp('/reportes?ver=comprobantes');
    return s;
  };

  it('solo el Administrador ve "Exportar a Excel"', async () => {
    abrir(() => archivo(), 'S');
    await screen.findByText('312 de 500 comprobantes del plan');
    expect(screen.queryByRole('button', { name: 'Exportar a Excel' })).toBeNull();
  });

  it('descarga el archivo del mes con su nombre, pidiendo un .xlsx con la sesión de siempre', async () => {
    const s = abrir(() => archivo());
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar a Excel' }));

    await waitFor(() => expect(descargas).toHaveLength(1));
    expect(descargas[0]!.nombre).toBe('comprobantes-2026-12.xlsx');
    expect(await screen.findByText(/Se guardó comprobantes-2026-12\.xlsx/)).toBeInTheDocument();
    const [llamada] = s.de('GET', '/reportes/comprobantes/exportacion');
    expect(llamada!.cabeceras.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(llamada!.cabeceras.get('Accept')).toContain(TIPO_XLSX);
    const consulta = s.simulado.mock.calls
      .map(([u]) => new URL(String(u)))
      .find((u) => u.pathname === '/reportes/comprobantes/exportacion')!;
    expect(consulta.searchParams.get('mes')).toBe('2026-12');
    expect(consulta.searchParams.has('sucursalId')).toBe(false);
  });

  it('con una sucursal elegida la exporta con su `sucursalId`; sin cabecera, el nombre sale del mes y la sucursal', async () => {
    const s = abrir(
      () =>
        new Response(new TextEncoder().encode('PK'), {
          status: 200,
          headers: { 'Content-Type': TIPO_XLSX },
        }),
    );
    await screen.findByText('312 de 500 comprobantes del plan');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sucursal' }), S2.nombre);
    await userEvent.click(screen.getByRole('button', { name: 'Exportar a Excel' }));
    await waitFor(() => expect(descargas).toHaveLength(1));
    expect(descargas[0]!.nombre).toBe('comprobantes-surco-2026-12.xlsx');
    const consulta = s.simulado.mock.calls
      .map(([u]) => new URL(String(u)))
      .find((u) => u.pathname === '/reportes/comprobantes/exportacion')!;
    expect(consulta.searchParams.get('sucursalId')).toBe(S2.id);
  });

  it('un doble toque pide un solo archivo', async () => {
    let liberar: () => void = () => undefined;
    const espera = new Promise<void>((r) => (liberar = r));
    const s = abrir(async () => {
      await espera;
      return archivo();
    });
    const boton = await screen.findByRole('button', { name: 'Exportar a Excel' });
    await userEvent.dblClick(boton);
    expect(await screen.findByRole('button', { name: /Preparando el archivo/ })).toBeDisabled();
    liberar();
    await waitFor(() => expect(descargas).toHaveLength(1));
    expect(s.de('GET', '/reportes/comprobantes/exportacion')).toHaveLength(1);
  });

  it('el 422 muestra el mensaje de la API y no descarga nada', async () => {
    abrir(() =>
      json(422, {
        codigo: 'EXPORTACION_DEMASIADO_GRANDE',
        mensaje:
          'El mes tiene demasiados comprobantes para un solo archivo (más de 50 000). Exporta por sucursal.',
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar a Excel' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('más de 50 000');
    expect(alerta).toHaveTextContent('Exporta por sucursal.');
    expect(
      screen.getByText('Hay demasiados comprobantes para un solo archivo'),
    ).toBeInTheDocument();
    expect(descargas).toHaveLength(0);
    // Se puede volver a intentar.
    expect(screen.getByRole('button', { name: 'Exportar a Excel' })).toBeEnabled();
  });

  it('el 403 dice que solo el Administrador exporta', async () => {
    abrir(() => json(403, { codigo: 'PROHIBIDO', mensaje: 'x' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar a Excel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Solo el Administrador puede exportar los comprobantes a Excel.',
    );
  });

  it('sin conexión: dice que no se descargó y qué hacer, sin descargar un archivo roto, tras una sola petición', async () => {
    const s = abrir(() => {
      throw new TypeError('Failed to fetch');
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar a Excel' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('No hay conexión');
    expect(alerta).toHaveTextContent('toca «Exportar a Excel» otra vez');
    expect(descargas).toHaveLength(0);
    // Un toque, una petición: sin reintento automático (cada 200 deja una fila de auditoría).
    expect(s.de('GET', '/reportes/comprobantes/exportacion')).toHaveLength(1);
    // La persona puede volver a tocar el botón.
    expect(screen.getByRole('button', { name: 'Exportar a Excel' })).toBeEnabled();
  });

  it('un 503 de paso tampoco se reintenta solo: un error claro y una sola petición', async () => {
    const s = abrir(() => json(503, { codigo: 'SERVICIO_NO_DISPONIBLE', mensaje: 'x' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar a Excel' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('Algo falló de nuestro lado. Inténtalo de nuevo');
    expect(descargas).toHaveLength(0);
    expect(s.de('GET', '/reportes/comprobantes/exportacion')).toHaveLength(1);
  });

  it('el 429 dice que hay otra exportación en curso, no reintenta solo y deja el botón listo (criterio 92)', async () => {
    const s = abrir(() =>
      json(429, {
        codigo: 'EXPORTACION_OCUPADA',
        mensaje: 'Hay otra exportación en curso; inténtalo en unos segundos.',
        reintentarEnSegundos: 5,
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar a Excel' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('Hay otra exportación en curso');
    expect(alerta).toHaveTextContent('Inténtalo en unos segundos.');
    expect(descargas).toHaveLength(0);
    expect(s.de('GET', '/reportes/comprobantes/exportacion')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Exportar a Excel' })).toBeEnabled();
  });

  it('el 503 `EXPORTACION_DEMORADA` sugiere una sucursal en el consolidado, y no si ya hay una elegida (criterio 92)', async () => {
    const s = abrir(() =>
      json(503, { codigo: 'EXPORTACION_DEMORADA', mensaje: 'La exportación tardó demasiado.' }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar a Excel' }));
    const todas = await screen.findByRole('alert');
    expect(todas).toHaveTextContent('El archivo tardó demasiado en prepararse');
    expect(todas).toHaveTextContent(
      'Inténtalo en unos minutos o elige una sucursal arriba para exportar de a una.',
    );
    expect(descargas).toHaveLength(0);
    expect(s.de('GET', '/reportes/comprobantes/exportacion')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Exportar a Excel' })).toBeEnabled();

    // Con una sucursal elegida ya no hay a dónde acotar: solo se pide esperar.
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sucursal' }), S2.nombre);
    await userEvent.click(screen.getByRole('button', { name: 'Exportar a Excel' }));
    const una = await screen.findByRole('alert');
    expect(una).toHaveTextContent('Inténtalo en unos minutos.');
    expect(una).not.toHaveTextContent('elige una sucursal');
    expect(s.de('GET', '/reportes/comprobantes/exportacion')).toHaveLength(2);
  });

  it('un archivo vacío no se entrega como si fuera un archivo', async () => {
    abrir(
      () =>
        new Response(new Uint8Array(0), { status: 200, headers: { 'Content-Type': TIPO_XLSX } }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar a Excel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El archivo llegó vacío');
    expect(descargas).toHaveLength(0);
  });

  it('cambiar de mes borra el aviso del archivo anterior', async () => {
    abrir(() => archivo());
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar a Excel' }));
    await screen.findByText(/Se guardó/);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Mes' }), '2026-11');
    await waitFor(() => expect(screen.queryByText(/Se guardó/)).toBeNull());
  });
});

describe('navegación entre grupos de Reportes', () => {
  it('los cuatro grupos para quien tiene Inventario; Inventario ofrece Stock y Mermas', async () => {
    reportes(conInventario('A'), {
      'GET /reportes/ventas/resumen': () => json(500, { codigo: 'ERROR_INTERNO', mensaje: 'x' }),
      'GET /reportes/inventario/stock': () => json(200, reporteDeStock([], '0.00')),
    });
    renderApp('/reportes');
    const grupos = await screen.findByRole('group', { name: 'Tipo de reporte' });
    for (const nombre of ['Ventas', 'Control', 'Inventario', 'Comprobantes'])
      expect(within(grupos).getByRole('button', { name: nombre })).toBeInTheDocument();
    await userEvent.click(within(grupos).getByRole('button', { name: 'Inventario' }));
    const vistas = await screen.findByRole('group', { name: 'Reportes de inventario' });
    expect(
      within(vistas).getByRole('button', { name: 'Stock', pressed: true }),
    ).toBeInTheDocument();
    expect(within(vistas).getByRole('button', { name: 'Mermas' })).toBeInTheDocument();
  });
});
