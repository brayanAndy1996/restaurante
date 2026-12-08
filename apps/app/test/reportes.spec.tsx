import type { ReporteControl, SesionRespuesta } from '@restaurante/contratos';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardarTokenDeSesion } from '../src/lib/almacen';
import { espera } from '../src/lib/api';
import { json, renderApp, servidor, type Manejador } from './ayudas';
import {
  ANA,
  CARLOS,
  GENERADO,
  HOY,
  MODULOS_CON_REPORTES,
  S1,
  S2,
  administrador,
  consolidadoDelDia,
  eventoDeControl,
  reporteDeControl,
  reporteDeMozos,
  reporteDeProductos,
  reporteDeTurnos,
  resumenDeT1,
  resumenVacio,
  sucursalConCorte,
  supervisor,
  turnoDeReporte,
} from './ayudas-reportes';
import { sesionDeRol, uuid } from './ayudas-salon';

// spec: 009-reportes, criterios 46 a 51 (la pantalla de Reportes: filtros, Resumen, Turnos, Productos, Mozos y Control;
// pruebas no protegidas, no son ruta crítica). Los datos son los del ejemplo de la especificación (turno T1 del día D).

const TOKEN =
  'se.11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.secreto';

type Consulta = URLSearchParams;

/** Servidor con `GET /sesion`, la hora de corte y los reportes dados; guarda la consulta de cada petición a un reporte. */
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
  const s = servidor(tabla);
  return { ...s, consultas };
}

const soles = (valor: string) => `S/ ${valor}`;

/** La baldosa (lista) de un bloque del resumen, por el título del bloque. */
async function bloque(titulo: string) {
  const encabezado = await screen.findByRole('heading', { name: titulo, level: 2 });
  return within(encabezado.closest('section') as HTMLElement);
}

beforeEach(() => {
  vi.spyOn(espera, 'dormir').mockResolvedValue();
  // Hoy es lunes 7 de diciembre de 2026, 10:00 en Lima: con corte a las 05:00 es el día operativo 2026-12-07.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T15:00:00.000Z'));
  guardarTokenDeSesion(TOKEN);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Reportes › Ventas › Resumen (criterios 47, 48 y 51)', () => {
  it('el Supervisor ve el resumen de hoy de su sucursal, sin elegir sucursal ni mandar `sucursalId`', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()),
    });
    renderApp('/reportes');

    expect(await screen.findByRole('heading', { name: 'Reportes', level: 1 })).toBeInTheDocument();
    const ventas = await bloque('Ventas del periodo');
    expect((await ventas.findByText('Total vendido')).closest('li')).toHaveTextContent(
      soles('310.14'),
    );
    expect(ventas.getByText('5 comprobantes')).toBeInTheDocument();
    expect(ventas.getByText('Ventas netas')).toBeInTheDocument();

    const consulta = s.consultas['GET /reportes/ventas/resumen']!.at(-1)!;
    expect(consulta.get('desde')).toBe(HOY);
    expect(consulta.get('hasta')).toBe(HOY);
    expect(consulta.has('sucursalId')).toBe(false);

    // El Supervisor ve el nombre de su sucursal y ningún selector.
    expect(
      within(screen.getByText('Sucursal').closest('p') as HTMLElement).getByText('Miraflores'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Sucursal' })).toBeNull();
    // La pantalla dice cuándo se generó el reporte y ofrece actualizarlo.
    expect(screen.getByText(/^Generado /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeInTheDocument();
  });

  it('por medio de pago: cinco filas con monto y porcentaje, más redondeos y vueltos (los montos son los de la API)', async () => {
    reportes(supervisor(), { 'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()) });
    renderApp('/reportes');

    const medios = await bloque('Por medio de pago');
    const efectivo = (await medios.findByText('Efectivo')).closest('li') as HTMLElement;
    expect(efectivo).toHaveTextContent(soles('102.50'));
    expect(efectivo).toHaveTextContent('2 pagos · 33 %');
    expect(medios.getByText('Tarjeta de crédito').closest('li')).toHaveTextContent(soles('69.20'));
    expect(medios.getByText('Tarjeta de débito').closest('li')).toHaveTextContent(soles('40.00'));
    expect(medios.getByText('Yape').closest('li')).toHaveTextContent('1 pago · 9 %');
    expect(medios.getByText('Plin').closest('li')).toHaveTextContent(soles('69.20'));
    expect(medios.getByText('Redondeos').closest('li')).toHaveTextContent(soles('0.04'));
    expect(medios.getByText('Vueltos').closest('li')).toHaveTextContent(soles('47.50'));

    const detalle = await bloque('Detalle de las ventas');
    expect(detalle.getByText('Boletas').closest('li')).toHaveTextContent(soles('310.14'));
    expect(detalle.getByText('IGV').closest('li')).toHaveTextContent(soles('44.84'));
    expect(detalle.getByText('ICBPER').closest('li')).toHaveTextContent(soles('4.00'));
    expect(detalle.getByText('Descuentos').closest('li')).toHaveTextContent(soles('0.00'));
    expect(detalle.getByText('Cortesías').closest('li')).toHaveTextContent(soles('0.00'));
  });

  it('por día, por tipo de orden y por canal: todos los tipos, también los que están en cero', async () => {
    reportes(supervisor(), { 'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()) });
    renderApp('/reportes');

    const tipos = await bloque('Por tipo de orden');
    expect((await tipos.findByText('Mesa')).closest('li')).toHaveTextContent(soles('276.80'));
    expect(tipos.getByText('Mostrador').closest('li')).toHaveTextContent(soles('33.34'));
    expect(tipos.getByText('Para llevar').closest('li')).toHaveTextContent(soles('0.00'));
    expect(tipos.getByText('Delivery').closest('li')).toHaveTextContent(soles('0.00'));
    const canales = await bloque('Por canal');
    expect(canales.getByText('Salón').closest('li')).toHaveTextContent(soles('310.14'));
    expect(canales.getByText('Carta web')).toBeInTheDocument();
    expect(canales.getByText('Teléfono')).toBeInTheDocument();
    const dias = await bloque('Por día');
    expect(dias.getByText('lun 07/12').closest('li')).toHaveTextContent(soles('310.14'));
    // Una sola sucursal: no hay desglose por sucursal.
    expect(screen.queryByRole('heading', { name: 'Por sucursal' })).toBeNull();
  });

  it('el Administrador ve el consolidado con su desglose por sucursal, las notas de crédito y los simulados', async () => {
    const s = reportes(administrador(), {
      'GET /reportes/ventas/resumen': (consulta) =>
        json(200, consulta.has('sucursalId') ? resumenDeT1() : consolidadoDelDia()),
    });
    renderApp('/reportes');

    const ventas = await bloque('Ventas del periodo');
    expect((await ventas.findByText('Total vendido')).closest('li')).toHaveTextContent(
      soles('379.34'),
    );
    expect(ventas.getByText('6 comprobantes')).toBeInTheDocument();
    expect(ventas.getByText('Notas de crédito').closest('li')).toHaveTextContent(soles('28.00'));
    expect(ventas.getByText('1 nota · devuelto S/ 28.00')).toBeInTheDocument();
    expect(ventas.getByText('Ventas netas').closest('li')).toHaveTextContent(soles('351.34'));
    // Criterio 85: la ayuda dice por qué el cambio de boleta a factura no aparece entre las notas de crédito.
    expect(
      ventas.getByText('No incluye los cambios de boleta a factura: no devuelven dinero'),
    ).toBeInTheDocument();
    expect(screen.getByText('Incluye 2 comprobantes simulados')).toBeInTheDocument();

    const sucursales = await bloque('Por sucursal');
    expect(sucursales.getByText('Miraflores').closest('li')).toHaveTextContent(soles('310.14'));
    expect(sucursales.getByText('Surco').closest('li')).toHaveTextContent(soles('69.20'));

    // «Todas las sucursales» es el consolidado: sin `sucursalId`.
    const selector = screen.getByRole('combobox', { name: 'Sucursal' });
    expect(selector).toHaveValue('');
    expect(s.consultas['GET /reportes/ventas/resumen']!.at(-1)!.has('sucursalId')).toBe(false);

    // Elegir una sucursal pide solo esa, con su id.
    await userEvent.selectOptions(selector, S2.nombre);
    await waitFor(() =>
      expect(s.consultas['GET /reportes/ventas/resumen']!.at(-1)!.get('sucursalId')).toBe(S2.id),
    );
    expect(screen.getByRole('combobox', { name: 'Sucursal' })).toHaveValue(S2.id);
  });

  it('el Supervisor nunca manda `sucursalId`, aunque la dirección lo traiga', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()),
    });
    renderApp(`/reportes?sucursal=${S2.id}`);
    await (await bloque('Ventas del periodo')).findByText('Total vendido');
    expect(s.consultas['GET /reportes/ventas/resumen']!.every((c) => !c.has('sucursalId'))).toBe(
      true,
    );
  });

  it('dice qué sucursales dejó fuera el plan', async () => {
    reportes(administrador(), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1({ sucursalesSinModulo: [S2] })),
    });
    renderApp('/reportes');
    expect(await screen.findByText('Faltan sucursales en este reporte')).toBeInTheDocument();
    expect(screen.getByText(/Surco no tiene Reportes en su plan/)).toBeInTheDocument();
  });

  it('"Actualizar" vuelve a pedir el reporte y no se refresca solo', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1({ generadoEn: GENERADO })),
    });
    renderApp('/reportes');
    await (await bloque('Ventas del periodo')).findByText('Total vendido');
    expect(s.consultas['GET /reportes/ventas/resumen']).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(s.consultas['GET /reportes/ventas/resumen']).toHaveLength(2));
  });

  it('sin ventas en el periodo: estado vacío con palabras', async () => {
    reportes(supervisor(), { 'GET /reportes/ventas/resumen': () => json(200, resumenVacio()) });
    renderApp('/reportes');
    expect(await screen.findByText('No hay ventas en este periodo')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Por medio de pago' })).toBeNull();
  });

  it('un error de carga dice el problema y se reintenta en la misma pantalla', async () => {
    let falla = true;
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () =>
        falla
          ? json(500, { codigo: 'ERROR_INTERNO', mensaje: 'Algo falló' })
          : json(200, resumenDeT1()),
    });
    renderApp('/reportes');
    expect(await screen.findByText('No pudimos cargar el reporte')).toBeInTheDocument();
    falla = false;
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(
      await (await bloque('Ventas del periodo')).findByText('Total vendido'),
    ).toBeInTheDocument();
    expect(s.consultas['GET /reportes/ventas/resumen']!.length).toBeGreaterThanOrEqual(2);
  });

  it('sin conexión: "Los reportes necesitan conexión", sin guardar nada en el equipo', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()),
    });
    s.poner('GET /reportes/ventas/resumen', () => {
      throw new TypeError('Failed to fetch');
    });
    renderApp('/reportes');
    expect(await screen.findByText('Los reportes necesitan conexión')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
  });

  it('un 403 de módulo se explica con palabras del plan', async () => {
    reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () =>
        json(403, { codigo: 'MODULO_NO_INCLUIDO', mensaje: 'x' }),
    });
    renderApp('/reportes');
    expect(
      await screen.findByText('Los reportes no están incluidos en el plan de esta sucursal.'),
    ).toBeInTheDocument();
  });
});

describe('Filtros del reporte (criterio 47)', () => {
  it('cada periodo rápido pide su rango: Ayer, Este mes y Mes anterior', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()),
    });
    renderApp('/reportes');
    await (await bloque('Ventas del periodo')).findByText('Total vendido');
    const ultima = () => s.consultas['GET /reportes/ventas/resumen']!.at(-1)!;
    const periodo = () => screen.getByRole('combobox', { name: 'Periodo' });
    expect(periodo()).toHaveValue('HOY');

    await userEvent.selectOptions(periodo(), 'Ayer');
    await waitFor(() => expect(ultima().get('desde')).toBe('2026-12-06'));
    expect(ultima().get('hasta')).toBe('2026-12-06');

    await userEvent.selectOptions(periodo(), 'Este mes');
    await waitFor(() => expect(ultima().get('desde')).toBe('2026-12-01'));
    expect(ultima().get('hasta')).toBe(HOY);

    await userEvent.selectOptions(periodo(), 'Mes anterior');
    await waitFor(() => expect(ultima().get('desde')).toBe('2026-11-01'));
    expect(ultima().get('hasta')).toBe('2026-11-30');

    // Volver a Hoy deja la dirección limpia y pide el día de hoy.
    await userEvent.selectOptions(periodo(), 'Hoy');
    await waitFor(() => expect(ultima().get('desde')).toBe(HOY));
  });

  it('con la hora de corte, "hoy" es el día operativo: a las 02:00 de Lima todavía es el día anterior', async () => {
    vi.setSystemTime(new Date('2026-12-07T07:00:00.000Z')); // 02:00 en Lima
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()),
    });
    renderApp('/reportes');
    await waitFor(() => {
      const ultima = s.consultas['GET /reportes/ventas/resumen']?.at(-1);
      expect(ultima?.get('desde')).toBe('2026-12-06');
      expect(ultima?.get('hasta')).toBe('2026-12-06');
    });
  });

  it('un rango personalizado de más de 93 días se explica y no pide nada; uno válido sí', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()),
    });
    renderApp('/reportes?desde=2026-12-01&hasta=2026-12-05');
    await (await bloque('Ventas del periodo')).findByText('Total vendido');
    expect(screen.getByRole('combobox', { name: 'Periodo' })).toHaveValue('PERSONALIZADO');
    const antes = s.consultas['GET /reportes/ventas/resumen']!.length;

    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-08-01' } });
    expect(await screen.findByText('El rango no puede pasar de 93 días')).toBeInTheDocument();
    expect(screen.getByText('Corrige el periodo')).toBeInTheDocument();
    expect(s.consultas['GET /reportes/ventas/resumen']).toHaveLength(antes);

    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-12-03' } });
    await waitFor(() =>
      expect(s.consultas['GET /reportes/ventas/resumen']!.at(-1)!.get('desde')).toBe('2026-12-03'),
    );
    expect(screen.queryByText('Corrige el periodo')).toBeNull();
  });

  it('un "desde" posterior a "hasta" también se dice', async () => {
    reportes(supervisor(), { 'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()) });
    renderApp('/reportes?desde=2026-12-05&hasta=2026-12-01');
    expect(await screen.findByText('No puede ser anterior a la fecha inicial')).toBeInTheDocument();
  });

  it('las secciones se cambian con dos filas de botones y la dirección las recuerda', async () => {
    reportes(supervisor(), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()),
      'GET /reportes/ventas/mozos': () => json(200, reporteDeMozos()),
      'GET /reportes/control': () => json(200, reporteDeControl([])),
    });
    renderApp('/reportes');
    await (await bloque('Ventas del periodo')).findByText('Total vendido');
    const tipos = screen.getByRole('group', { name: 'Tipo de reporte' });
    expect(within(tipos).getByRole('button', { name: 'Ventas' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await userEvent.click(
      within(screen.getByRole('group', { name: 'Reportes de ventas' })).getByRole('button', {
        name: 'Mozos',
      }),
    );
    expect(await screen.findByRole('list', { name: 'Ventas por mozo' })).toBeInTheDocument();

    await userEvent.click(within(tipos).getByRole('button', { name: 'Control' }));
    expect(
      await screen.findByText('No hay eventos de control en este periodo'),
    ).toBeInTheDocument();
    // En Control ya no hay las cuatro vistas de Ventas.
    expect(screen.queryByRole('group', { name: 'Reportes de ventas' })).toBeNull();
  });
});

describe('Reportes › Ventas › Turnos (criterio 49)', () => {
  it('lista cada turno con sus ventas, su arqueo y el enlace a su reporte X o Z en Caja', async () => {
    const cerrado = turnoDeReporte(1, {
      diferencias: [
        { medio: 'EFECTIVO', diferencia: '-2.00' },
        { medio: 'YAPE', diferencia: '0.00' },
      ],
      notasCredito: { cantidad: 1, total: '28.00', devuelto: '28.00' },
    });
    const abierto = turnoDeReporte(2, {
      estado: 'ABIERTO',
      cerradoEn: null,
      cerradoPor: null,
      diferencias: null,
      responsable: { id: uuid(402), nombre: 'Luis Ramos' },
      ventas: {
        total: '69.20',
        cantidad: 1,
        porMedio: [{ medio: 'EFECTIVO', cantidad: 1, monto: '69.20' }],
        redondeos: '0.00',
        vueltos: '0.80',
      },
    });
    reportes(supervisor(), {
      'GET /reportes/ventas/turnos': () => json(200, reporteDeTurnos([cerrado, abierto])),
    });
    renderApp('/reportes?ver=turnos');

    const lista = await screen.findByRole('list', { name: 'Turnos de caja' });
    const [t1, t2] = within(lista).getAllByRole('article') as [HTMLElement, HTMLElement];
    expect(t1).toHaveTextContent('Caja 1');
    expect(t1).toHaveTextContent(soles('310.14'));
    expect(t1).toHaveTextContent('5 comprobantes');
    expect(t1).toHaveTextContent('Cerrado');
    expect(t1).toHaveTextContent('Efectivo: Faltan S/ 2.00');
    expect(t1).toHaveTextContent('notas de crédito S/ 28.00 (devuelto S/ 28.00)');
    expect(within(t1).getByRole('link', { name: /Ver el reporte Z de Caja 1/ })).toHaveAttribute(
      'href',
      `/caja/turnos/${cerrado.id}`,
    );
    expect(t2).toHaveTextContent('Luis Ramos');
    expect(t2).toHaveTextContent('Abierto desde las 08:00');
    expect(t2).toHaveTextContent('Se cuenta al cerrar');
    expect(within(t2).getByRole('link', { name: /Ver el reporte X de Caja 2/ })).toHaveAttribute(
      'href',
      `/caja/turnos/${abierto.id}`,
    );
    // Un turno cuyos medios cuadran lo dice con palabras.
    expect(screen.getByText('Cada turno aparece en el día en que se abrió.')).toBeInTheDocument();
  });

  it('un turno cuyo arqueo cuadra dice "Cuadra"', async () => {
    reportes(supervisor(), {
      'GET /reportes/ventas/turnos': () => json(200, reporteDeTurnos([turnoDeReporte(1)])),
    });
    renderApp('/reportes?ver=turnos');
    const lista = await screen.findByRole('list', { name: 'Turnos de caja' });
    expect(within(lista).getByText('Cuadra')).toBeInTheDocument();
  });

  it('"Cargar más turnos" pide la página siguiente con su cursor y la suma a la lista', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/turnos': (consulta) =>
        consulta.get('cursor') === 'pagina-2'
          ? json(
              200,
              reporteDeTurnos([
                turnoDeReporte(2, { responsable: { id: uuid(402), nombre: 'Rosa' } }),
              ]),
            )
          : json(200, reporteDeTurnos([turnoDeReporte(1)], { siguiente: 'pagina-2' })),
    });
    renderApp('/reportes?ver=turnos');
    await screen.findByRole('list', { name: 'Turnos de caja' });
    await userEvent.click(screen.getByRole('button', { name: 'Cargar más turnos' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Turnos de caja' })).getAllByRole('article'),
      ).toHaveLength(2),
    );
    expect(s.consultas['GET /reportes/ventas/turnos']!.at(-1)!.get('cursor')).toBe('pagina-2');
    expect(screen.queryByRole('button', { name: 'Cargar más turnos' })).toBeNull();
  });

  it('en el consolidado, el turno de otra sucursal dice dónde verlo en lugar de enlazar', async () => {
    reportes(administrador(), {
      'GET /reportes/ventas/turnos': () =>
        json(
          200,
          reporteDeTurnos([turnoDeReporte(1), turnoDeReporte(2, { sucursal: S2 })], {
            sucursales: [S1, S2],
          }),
        ),
    });
    renderApp('/reportes?ver=turnos');
    const lista = await screen.findByRole('list', { name: 'Turnos de caja' });
    const [propio, ajeno] = within(lista).getAllByRole('article');
    expect(propio).toHaveTextContent('Miraflores');
    expect(within(propio!).getByRole('link')).toBeInTheDocument();
    expect(ajeno).toHaveTextContent('Surco');
    expect(within(ajeno!).queryByRole('link')).toBeNull();
    expect(ajeno).toHaveTextContent('Ver el reporte Z en Surco');
  });

  it('sin turnos en el periodo: estado vacío', async () => {
    reportes(supervisor(), { 'GET /reportes/ventas/turnos': () => json(200, reporteDeTurnos([])) });
    renderApp('/reportes?ver=turnos');
    expect(await screen.findByText('No hay turnos en este periodo')).toBeInTheDocument();
  });
});

describe('Reportes › Ventas › Productos y Mozos (criterio 49)', () => {
  it('Productos: cantidad, cortesías e importe, y la fila "Sin desglose (partes iguales)"', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/productos': () => json(200, reporteDeProductos()),
    });
    renderApp('/reportes?ver=productos');
    const lista = await screen.findByRole('list', { name: 'Ventas por producto' });
    const lomo = within(lista).getByText('Lomo saltado').closest('div') as HTMLElement;
    expect(lomo).toHaveTextContent('Fondos · 4 vendidos · 1 cortesía');
    expect(lomo).toHaveTextContent(soles('112.00'));
    const sin = screen.getByText('Sin desglose (partes iguales)').closest('li') as HTMLElement;
    expect(sin).toHaveTextContent(soles('8.00'));
    expect(sin).toHaveTextContent('1 comprobante de cuentas pagadas en partes iguales');
    expect(screen.getByText('ICBPER (bolsas)').closest('li')).toHaveTextContent(soles('2.00'));
    expect(screen.getByText('Total vendido').closest('li')).toHaveTextContent(soles('140.00'));
    expect(s.consultas['GET /reportes/ventas/productos']!.at(-1)!.get('agrupar')).toBe('PRODUCTO');
  });

  it('Productos: un producto que solo salió de cortesía se lee sin "vendidos" ni un 0 delante', async () => {
    reportes(supervisor(), {
      'GET /reportes/ventas/productos': () =>
        json(
          200,
          reporteDeProductos({
            filas: [
              {
                id: uuid(603),
                nombre: 'Chicha morada',
                familia: { id: uuid(702), nombre: 'Bebidas' },
                cantidad: 0,
                cantidadCortesia: 1,
                importe: '0.00',
              },
              {
                id: uuid(604),
                nombre: 'Picarones',
                familia: { id: uuid(703), nombre: 'Postres' },
                cantidad: 1,
                cantidadCortesia: 0,
                importe: '12.00',
              },
            ],
          }),
        ),
    });
    renderApp('/reportes?ver=productos');
    const lista = await screen.findByRole('list', { name: 'Ventas por producto' });
    const chicha = within(lista).getByText('Chicha morada').closest('div') as HTMLElement;
    expect(chicha).toHaveTextContent('Bebidas · 1 cortesía');
    expect(chicha).not.toHaveTextContent('vendido');
    const picarones = within(lista).getByText('Picarones').closest('div') as HTMLElement;
    expect(picarones).toHaveTextContent('Postres · 1 vendido');
  });

  it('el selector Producto/Familia pide `agrupar=FAMILIA` y vuelve a Producto', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/ventas/productos': (consulta) =>
        json(
          200,
          consulta.get('agrupar') === 'FAMILIA'
            ? reporteDeProductos({
                agrupar: 'FAMILIA',
                filas: [
                  {
                    id: uuid(701),
                    nombre: 'Fondos',
                    familia: null,
                    cantidad: 4,
                    cantidadCortesia: 1,
                    importe: '112.00',
                  },
                ],
              })
            : reporteDeProductos(),
        ),
    });
    renderApp('/reportes?ver=productos');
    await screen.findByRole('list', { name: 'Ventas por producto' });
    const agrupar = screen.getByRole('group', { name: 'Agrupar ventas por' });
    expect(within(agrupar).getByRole('button', { name: 'Producto' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(within(agrupar).getByRole('button', { name: 'Familia' }));
    expect(await screen.findByRole('list', { name: 'Ventas por familia' })).toBeInTheDocument();
    expect(s.consultas['GET /reportes/ventas/productos']!.at(-1)!.get('agrupar')).toBe('FAMILIA');
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Agrupar ventas por' })).getByRole('button', {
        name: 'Producto',
      }),
    );
    await waitFor(() =>
      expect(s.consultas['GET /reportes/ventas/productos']!.at(-1)!.get('agrupar')).toBe(
        'PRODUCTO',
      ),
    );
  });

  it('Productos sin ventas: estado vacío', async () => {
    reportes(supervisor(), {
      'GET /reportes/ventas/productos': () =>
        json(
          200,
          reporteDeProductos({
            filas: [],
            sinDesglose: { comprobantes: 0, importe: '0.00' },
            icbper: '0.00',
            total: '0.00',
          }),
        ),
    });
    renderApp('/reportes?ver=productos');
    expect(await screen.findByText('No hay ventas en este periodo')).toBeInTheDocument();
  });

  it('Mozos: cada mozo con sus órdenes y su total, y "Sin mozo" al final', async () => {
    reportes(supervisor(), { 'GET /reportes/ventas/mozos': () => json(200, reporteDeMozos()) });
    renderApp('/reportes?ver=mozos');
    const lista = await screen.findByRole('list', { name: 'Ventas por mozo' });
    const filas = within(lista).getAllByRole('listitem');
    expect(filas).toHaveLength(3);
    expect(filas[0]).toHaveTextContent('Ana');
    expect(filas[0]).toHaveTextContent('3 órdenes · 3 comprobantes');
    expect(filas[0]).toHaveTextContent(soles('207.60'));
    expect(filas[1]).toHaveTextContent('Luis');
    expect(filas[2]).toHaveTextContent('Sin mozo');
    expect(filas[2]).toHaveTextContent(soles('33.34'));
    expect(screen.getByText('Total vendido').closest('li')).toHaveTextContent(soles('310.14'));
  });
});

describe('Reportes › Control (HU-36, criterio 50)', () => {
  const eventos = () => [
    eventoDeControl(1),
    eventoDeControl(2, {
      tipo: 'DESCUENTO',
      autorizadoPor: null,
      conClave: false,
      motivo: null,
      descripcion: 'Toda la cuenta',
      cantidad: null,
      monto: '10.00',
      destinoStock: null,
      equipo: null,
      solicitante: { tipo: 'PERSONA', id: CARLOS.id, nombre: CARLOS.nombre },
    }),
  ];

  it('cada evento dice qué fue, de cuánto, el motivo, quién lo pidió y quién lo autorizó ("Con su rol" si no hubo clave)', async () => {
    reportes(supervisor(), {
      'GET /reportes/control': () => json(200, reporteDeControl(eventos())),
    });
    renderApp('/reportes?ver=control');

    const lista = await screen.findByRole('list', { name: 'Eventos de control' });
    const [anulacion, descuento] = within(lista).getAllByRole('article');
    expect(anulacion).toHaveTextContent('Ítem anulado');
    expect(anulacion).toHaveTextContent('1 × Lomo saltado');
    expect(anulacion).toHaveTextContent(soles('28.00'));
    expect(anulacion).toHaveTextContent('Motivo: Cliente se retiró');
    expect(anulacion).toHaveTextContent('Se registra como merma');
    expect(anulacion).toHaveTextContent('Pidió Ana · Autorizó Carlos (con clave)');
    expect(anulacion).toHaveTextContent('Equipo: Chrome · Android');
    expect(descuento).toHaveTextContent('Descuento');
    expect(descuento).toHaveTextContent('Toda la cuenta');
    expect(descuento).toHaveTextContent('Pidió Carlos · Autorizó: con su rol');
    expect(descuento).not.toHaveTextContent('Motivo:');
  });

  it('los totales por tipo cubren todo el filtro y tocar uno filtra la lista (tocarlo otra vez lo quita)', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/control': () => json(200, reporteDeControl(eventos())),
    });
    renderApp('/reportes?ver=control');
    const totales = await screen.findByRole('list', { name: /Eventos por tipo/ });
    const items = within(totales).getByRole('button', { name: /^Ítems anulados:/ });
    expect(items).toHaveTextContent('2');
    expect(items).toHaveTextContent(soles('56.00'));
    expect(items).toHaveAttribute('aria-pressed', 'false');
    expect(within(totales).getAllByRole('button')).toHaveLength(7);

    await userEvent.click(items);
    await waitFor(() =>
      expect(s.consultas['GET /reportes/control']!.at(-1)!.getAll('tipo')).toEqual([
        'ANULACION_ITEM',
      ]),
    );
    expect(within(totales).getByRole('button', { name: /^Ítems anulados:/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await userEvent.click(within(totales).getByRole('button', { name: /^Descuentos:/ }));
    await waitFor(() =>
      expect(s.consultas['GET /reportes/control']!.at(-1)!.getAll('tipo').sort()).toEqual([
        'ANULACION_ITEM',
        'DESCUENTO',
      ]),
    );
    await userEvent.click(within(totales).getByRole('button', { name: /^Ítems anulados:/ }));
    await waitFor(() =>
      expect(s.consultas['GET /reportes/control']!.at(-1)!.getAll('tipo')).toEqual(['DESCUENTO']),
    );
  });

  it('el filtro de persona usa la lista de `usuarios` y manda `usuarioId`; "Quitar filtros" lo deja todo', async () => {
    const s = reportes(supervisor(), {
      'GET /reportes/control': () => json(200, reporteDeControl(eventos())),
    });
    renderApp('/reportes?ver=control');
    await screen.findByRole('list', { name: 'Eventos de control' });
    expect(screen.queryByRole('button', { name: 'Quitar filtros' })).toBeNull();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Persona' }), 'Carlos');
    await waitFor(() =>
      expect(s.consultas['GET /reportes/control']!.at(-1)!.get('usuarioId')).toBe(CARLOS.id),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Quitar filtros' }));
    await waitFor(() =>
      expect(s.consultas['GET /reportes/control']!.at(-1)!.has('usuarioId')).toBe(false),
    );
  });

  it('la persona elegida conserva su nombre aunque, al tocar un tipo sin eventos suyos, ya no venga en `usuarios`', async () => {
    const s = reportes(supervisor(), {
      // Con un tipo elegido, `usuarios` respeta el filtro: Carlos no tiene eventos de ese tipo y no viene.
      'GET /reportes/control': (consulta) =>
        json(
          200,
          reporteDeControl(eventos(), {
            usuarios: consulta.getAll('tipo').length > 0 ? [ANA] : [ANA, CARLOS],
          }),
        ),
    });
    renderApp('/reportes?ver=control');
    await screen.findByRole('list', { name: 'Eventos de control' });

    const persona = screen.getByRole('combobox', { name: 'Persona' });
    await userEvent.selectOptions(persona, 'Carlos');
    await waitFor(() =>
      expect(s.consultas['GET /reportes/control']!.at(-1)!.get('usuarioId')).toBe(CARLOS.id),
    );

    const totales = await screen.findByRole('list', { name: /Eventos por tipo/ });
    await userEvent.click(within(totales).getByRole('button', { name: /^Descuentos:/ }));
    await waitFor(() =>
      expect(s.consultas['GET /reportes/control']!.at(-1)!.getAll('tipo')).toEqual(['DESCUENTO']),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Eventos de control' })).getAllByRole('article'),
      ).toHaveLength(2),
    );

    const selector = screen.getByRole('combobox', { name: 'Persona' });
    expect(selector).toHaveValue(CARLOS.id);
    expect(within(selector).getByRole('option', { name: 'Carlos' })).toBeInTheDocument();
    expect(within(selector).queryByRole('option', { name: 'Persona elegida' })).toBeNull();
  });

  it('si se entra por la dirección con una persona que nunca vino en `usuarios`, el marcador genérico la representa', async () => {
    reportes(supervisor(), {
      'GET /reportes/control': () => json(200, reporteDeControl(eventos(), { usuarios: [ANA] })),
    });
    renderApp(`/reportes?ver=control&usuario=${CARLOS.id}`);
    await screen.findByRole('list', { name: 'Eventos de control' });
    const selector = screen.getByRole('combobox', { name: 'Persona' });
    expect(selector).toHaveValue(CARLOS.id);
    expect(within(selector).getByRole('option', { name: 'Persona elegida' })).toBeInTheDocument();
  });

  it('en el consolidado, cada evento dice su sucursal; "Cargar más eventos" sigue con el cursor', async () => {
    const s = reportes(administrador(), {
      'GET /reportes/control': (consulta) =>
        consulta.get('cursor') === 'sigue'
          ? json(
              200,
              reporteDeControl(
                [eventoDeControl(3, { sucursal: S2, descripcion: 'Gaseosa 1 L', cantidad: 2 })],
                { sucursales: [S1, S2] },
              ),
            )
          : json(200, reporteDeControl(eventos(), { sucursales: [S1, S2], siguiente: 'sigue' })),
    });
    renderApp('/reportes?ver=control');
    const lista = await screen.findByRole('list', { name: 'Eventos de control' });
    expect(within(lista).getAllByRole('article')[0]).toHaveTextContent('Miraflores');
    await userEvent.click(screen.getByRole('button', { name: 'Cargar más eventos' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Eventos de control' })).getAllByRole('article'),
      ).toHaveLength(3),
    );
    expect(s.consultas['GET /reportes/control']!.at(-1)!.get('cursor')).toBe('sigue');
    expect(
      within(screen.getByRole('list', { name: 'Eventos de control' })).getAllByRole('article')[2],
    ).toHaveTextContent('Surco');
    expect(screen.queryByRole('button', { name: 'Cargar más eventos' })).toBeNull();
  });

  it('una anulación de soporte o del sistema lo dice con palabras; un evento sin monto no inventa uno', async () => {
    reportes(supervisor(), {
      'GET /reportes/control': () =>
        json(
          200,
          reporteDeControl([
            eventoDeControl(1, {
              solicitante: { tipo: 'SOPORTE' },
              autorizadoPor: null,
              conClave: false,
              monto: null,
            }),
            eventoDeControl(2, {
              solicitante: { tipo: 'SISTEMA' },
              autorizadoPor: null,
              conClave: false,
            }),
          ]),
        ),
    });
    renderApp('/reportes?ver=control');
    const lista = await screen.findByRole('list', { name: 'Eventos de control' });
    const [soporte, sistema] = within(lista).getAllByRole('article');
    expect(soporte).toHaveTextContent('Pidió Soporte de la plataforma');
    expect(soporte).toHaveTextContent('Sin monto');
    expect(sistema).toHaveTextContent('Pidió El sistema');
  });

  it('sin eventos: estado vacío; con filtros, lo dice y ofrece quitarlos', async () => {
    reportes(supervisor(), {
      'GET /reportes/control': () => json(200, reporteDeControl([])),
    });
    renderApp('/reportes?ver=control&tipo=DESCUENTO');
    expect(
      await screen.findByText('No hay eventos de control en este periodo'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Ningún evento coincide con estos filtros. Quita un filtro o prueba con otro periodo.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar filtros' })).toBeInTheDocument();
  });

  it('un error de carga se reintenta y un 400 de cursor no rompe la lista ya cargada', async () => {
    let falla = true;
    const respuesta: ReporteControl = reporteDeControl(eventos(), { siguiente: 'sigue' });
    reportes(supervisor(), {
      'GET /reportes/control': (consulta) => {
        if (consulta.get('cursor') === 'sigue')
          return json(400, { codigo: 'DATOS_INVALIDOS', mensaje: 'Cursor inválido' });
        return falla ? json(500, { codigo: 'ERROR_INTERNO', mensaje: 'x' }) : json(200, respuesta);
      },
    });
    renderApp('/reportes?ver=control');
    const reintentar = await screen.findByRole('button', { name: 'Reintentar' });
    falla = false;
    await userEvent.click(reintentar);
    const lista = await screen.findByRole('list', { name: 'Eventos de control' });
    expect(within(lista).getAllByRole('article')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Cargar más eventos' }));
    expect(await screen.findByText(/No pudimos cargar más eventos/)).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Eventos de control' })).getAllByRole('article'),
    ).toHaveLength(2);
  });
});

describe('Quién ve Reportes y el reporte del turno en Caja (criterios 46 y 49)', () => {
  it('el Cajero, el Mozo y Cocina/Barra no abren /reportes: los devuelve a su inicio', async () => {
    const s = reportes(sesionDeRol('CAJERO', { modulos: MODULOS_CON_REPORTES }), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()),
    });
    renderApp('/reportes');
    expect(
      await screen.findByRole('heading', { name: 'Salón', level: 1 }).catch(() => null),
    ).not.toBeNull();
    expect(screen.queryByRole('heading', { name: 'Reportes' })).toBeNull();
    expect(s.consultas['GET /reportes/ventas/resumen']).toBeUndefined();
  });

  it('con el plan sin el módulo, ni el Supervisor ni el Administrador abren /reportes', async () => {
    const s = reportes(supervisor(['SALON', 'COCINA', 'CAJA']), {
      'GET /reportes/ventas/resumen': () => json(200, resumenDeT1()),
    });
    renderApp('/reportes');
    expect(await screen.findByRole('heading', { name: 'Salón', level: 1 })).toBeInTheDocument();
    expect(s.consultas['GET /reportes/ventas/resumen']).toBeUndefined();
  });

  it('desde un turno se abre su reporte en Caja y se vuelve a Reportes con los mismos filtros', async () => {
    const turno = turnoDeReporte(1, {
      estado: 'ABIERTO',
      cerradoEn: null,
      cerradoPor: null,
      diferencias: null,
    });
    reportes(
      supervisor(),
      { 'GET /reportes/ventas/turnos': () => json(200, reporteDeTurnos([turno])) },
      {
        [`GET /turnos/${turno.id}/reporte`]: () =>
          json(200, {
            turno: {
              id: turno.id,
              caja: turno.caja,
              responsable: turno.responsable,
              estado: 'ABIERTO',
              abiertoEn: turno.abiertoEn,
              diaOperativo: turno.diaOperativo,
              fondo: '200.00',
              cerradoEn: null,
              cerradoPor: null,
            },
            generadoEn: GENERADO,
            fondo: '200.00',
            ventas: {
              total: '310.14',
              cantidad: 5,
              porTipo: [{ tipo: 'BOLETA', cantidad: 5, total: '310.14' }],
              porMedio: resumenDeT1().ventas.porMedio,
              descuentos: '0.00',
              cortesias: '0.00',
              igv: '44.84',
              icbper: '4.00',
              redondeos: '0.04',
              vueltos: '47.50',
            },
            movimientos: { ingresos: '0.00', egresos: '0.00', lista: [] },
            esperado: resumenDeT1().ventas.porMedio.map((m) => ({
              medio: m.medio,
              monto: m.monto,
            })),
          }),
      },
    );
    renderApp('/reportes?ver=turnos&desde=2026-12-02&hasta=2026-12-05');
    await userEvent.click(await screen.findByRole('link', { name: /Ver el reporte X de Caja 1/ }));
    expect(await screen.findByRole('heading', { name: 'Reporte X', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText('Total vendido')).toBeInTheDocument();
    const volver = screen.getByRole('link', { name: 'Volver a Reportes' });
    expect(volver).toHaveAttribute(
      'href',
      '/reportes?ver=turnos&desde=2026-12-02&hasta=2026-12-05',
    );
    await userEvent.click(volver);
    expect(await screen.findByRole('list', { name: 'Turnos de caja' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Periodo' })).toHaveValue('PERSONALIZADO');
  });
});
