// Historia 009, entrega 9a (T22, no protegida): criterios 23, 24 y 31 de `spec.md`, que las pruebas protegidas no cubrían.
// - Criterio 23: un turno que cruza la hora de corte aparece una sola vez, en el día operativo de su apertura, con todas
//   sus ventas; las ventas tardías cuentan en el resumen del día en que se cobraron.
// - Criterio 24: el responsable o quien cerró un turno, ya desactivado, sigue saliendo con su nombre.
// - Criterio 31: un mozo desactivado sigue saliendo con su nombre en ventas por mozo.
// Usa solo las rutas públicas y el `Mundo` de las fábricas protegidas (sin modificarlo).
import { randomUUID } from 'node:crypto';
import {
  reporteMozosSchema,
  reporteTurnosSchema,
  reporteVentasSchema,
} from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  api,
  centimos,
  cerrarAdmin,
  cerrarTurnoCrudo,
  conteo,
  DIA,
  DIA_D,
  exigirEstado,
  leer,
  montoDe,
  Mundo,
  pedir,
  RUTAS_9A,
  type Consulta,
  type Sucursal,
} from '../reportes-critica/fabrica-reportes';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let m: Mundo;

beforeAll(async () => {
  m = await Mundo.crear();
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

const verTurnos = async (consulta: Consulta = DIA, sucursal: Sucursal = 'S1') =>
  leer(
    await pedir(m.ctx, await m.tok('A', 'supervisor', sucursal), RUTAS_9A.turnos, consulta),
    reporteTurnosSchema,
    `GET ${RUTAS_9A.turnos}`,
  );

const verMozos = async (consulta: Consulta = DIA, sucursal: Sucursal = 'S1') =>
  leer(
    await pedir(m.ctx, await m.tok('A', 'supervisor', sucursal), RUTAS_9A.mozos, consulta),
    reporteMozosSchema,
    `GET ${RUTAS_9A.mozos}`,
  );

const verResumen = async (consulta: Consulta, sucursal: Sucursal = 'S1') =>
  leer(
    await pedir(m.ctx, await m.tok('A', 'supervisor', sucursal), RUTAS_9A.resumen, consulta),
    reporteVentasSchema,
    `GET ${RUTAS_9A.resumen}`,
  );

async function desactivar(id: string, quien: string): Promise<void> {
  const admin = await m.tok('A', 'admin', null);
  exigirEstado(
    await api(m.ctx, admin, 'patch', `/usuarios/${id}`, { activo: false }),
    200,
    `Desactivar a ${quien} (002)`,
  );
}

/** Una venta de un Lomo en efectivo de la mesa del mozo, cobrada por el cajero en el turno; devuelve el total cobrado. */
async function vender(mozo: string, cajero: string, turnoId: string): Promise<string> {
  const cuenta = await m.cuenta('A', 'S1', await m.tok('A', mozo, 'S1'), [['lomo', 1]]);
  const cobro = await m.cobrarParte(cuenta, await m.tok('A', cajero, 'S1'), turnoId, {
    pagos: 'EFECTIVO',
  });
  return cobro.total;
}

describe('criterio 24 · responsables inactivos', () => {
  it('el responsable y quien cerró el turno, ya desactivados, salen con su nombre', async () => {
    const cajera = await m.personaNueva('A', [{ sucursal: 'S1', rol: 'CAJERO' }], 'Elena Cajera');
    const supervisor = await m.personaNueva(
      'A',
      [{ sucursal: 'S1', rol: 'SUPERVISOR' }],
      'Pedro Supervisor',
    );
    m.registrar('A', 'elena', cajera, 'S1');
    m.registrar('A', 'pedro', supervisor, 'S1');

    const turnoId = await m.abrirTurnoDe('A', 'elena', 'S1', 'caja1');
    await vender('ana', 'elena', turnoId);
    const x = await m.reporteDeTurno(await m.tok('A', 'elena', 'S1'), turnoId);
    const contado = Object.fromEntries(x.esperado.map((e) => [e.medio, e.monto]));
    exigirEstado(
      await cerrarTurnoCrudo(
        m.ctx,
        await m.tok('A', 'pedro', 'S1'),
        turnoId,
        conteo(contado),
        randomUUID(),
      ),
      200,
      'El Supervisor cierra el turno de la cajera (006)',
    );

    const antes = (await verTurnos()).turnos.find((t) => t.id === turnoId);
    expect(antes?.responsable).toEqual({ id: cajera.id, nombre: 'Elena Cajera' });
    expect(antes?.cerradoPor).toEqual({ id: supervisor.id, nombre: 'Pedro Supervisor' });

    await desactivar(cajera.id, 'la cajera');
    await desactivar(supervisor.id, 'el supervisor');

    const turno = (await verTurnos()).turnos.find((t) => t.id === turnoId);
    expect(turno).toBeDefined();
    expect(turno!.estado).toBe('CERRADO');
    expect(turno!.responsable).toEqual({ id: cajera.id, nombre: 'Elena Cajera' });
    expect(turno!.cerradoPor).toEqual({ id: supervisor.id, nombre: 'Pedro Supervisor' });
  });
});

describe('criterio 31 · mozo desactivado', () => {
  it('un mozo desactivado sigue saliendo con su nombre y sus ventas en ventas por mozo', async () => {
    const mozo = await m.personaNueva('A', [{ sucursal: 'S1', rol: 'MOZO' }], 'Mateo Mozo');
    m.registrar('A', 'mateo', mozo, 'S1');
    const turnoId = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja2');
    const total = await vender('mateo', 'cajero', turnoId);

    await desactivar(mozo.id, 'el mozo');

    const fila = (await verMozos()).filas.find((f) => f.mozo?.id === mozo.id);
    expect(fila).toBeDefined();
    expect(fila!.mozo).toEqual({ id: mozo.id, nombre: 'Mateo Mozo' });
    expect(fila).toMatchObject({ ordenes: 1, comprobantes: 1, total });
  });
});

// Mueve el reloj: va al final.
describe('criterio 23 · turno que cruza días', () => {
  it('aparece una sola vez, en el día de apertura y con todas sus ventas; las tardías cuentan en el resumen del día en que se cobraron', async () => {
    // Hora de corte 05:00 en S1: a las 12:00 del 3 es el día operativo 2026-12-03.
    const nocturna = await m.personaNueva('A', [{ sucursal: 'S1', rol: 'CAJERO' }], 'Rita Cajera');
    m.registrar('A', 'rita', nocturna, 'S1');
    const turnoId = await m.abrirTurnoDe('A', 'rita', 'S1', 'caja3');
    const temprana = await vender('ana', 'rita', turnoId);
    const resumenAntes = (await verResumen(DIA)).ventas;

    await m.en('2026-12-04T06:00:00-05:00');
    const tardia = await vender('ana', 'rita', turnoId);
    const total = montoDe(centimos(temprana) + centimos(tardia));

    const dosDias = await verTurnos({ desde: DIA_D, hasta: '2026-12-04' });
    const apariciones = dosDias.turnos.filter((t) => t.id === turnoId);
    expect(apariciones).toHaveLength(1);
    expect(apariciones[0]).toMatchObject({ diaOperativo: DIA_D, estado: 'ABIERTO' });
    expect(apariciones[0]!.ventas).toMatchObject({ total, cantidad: 2 });

    // Con el rango del día siguiente, el turno no sale (su día operativo es el de apertura).
    const siguiente = await verTurnos({ desde: '2026-12-04', hasta: '2026-12-04' });
    expect(siguiente.turnos.some((t) => t.id === turnoId)).toBe(false);
    // Con el del día de apertura sí, con todas sus ventas.
    const apertura = (await verTurnos(DIA)).turnos.filter((t) => t.id === turnoId);
    expect(apertura).toHaveLength(1);
    expect(apertura[0]!.ventas.total).toBe(total);

    // Las ventas tardías cuentan en el resumen del día en que se cobraron.
    const resumenSiguiente = await verResumen({ desde: '2026-12-04', hasta: '2026-12-04' });
    expect(resumenSiguiente.ventas).toMatchObject({ total: tardia, cantidad: 1 });
    // El resumen del día de apertura no cambia con la venta tardía.
    const resumenApertura = (await verResumen(DIA)).ventas;
    expect(resumenApertura.total).toBe(resumenAntes.total);
    expect(resumenApertura.cantidad).toBe(resumenAntes.cantidad);
  });
});
