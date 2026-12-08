// spec: 009-reportes (pruebas protegidas)
//
// P3a · Ventas por turno (ruta crítica), 009 criterio 22: `GET /reportes/ventas/turnos`. Cada turno de la lista trae
// exactamente las cifras de `GET /turnos/:id/reporte` de ese turno (el X si está abierto, la Z si está cerrado): ventas,
// cantidad, medios, redondeos, vueltos y notas de crédito; las diferencias son `null` en un turno abierto y, en uno
// cerrado, la diferencia guardada de cada medio con conteo. También, del criterio 21, que un cursor alterado responde 400.
//
// Lecturas de la especificación:
// - `diferencias` de un turno cerrado trae una fila por cada medio con conteo en la Z (el cajero cuenta los cinco medios,
//   así que son cinco filas en el orden de `MEDIOS_PAGO`), con la diferencia guardada (`cierre.conteo[].diferencia`).
// - `notasCredito` de un turno sin notas es `{ cantidad: 0, total: "0.00", devuelto: "0.00" }` (el X lo omite).
// - El orden de la lista (del más reciente al más antiguo por `abiertoEn`) se prueba con turnos abiertos en instantes
//   distintos; los empates se desempatan por id y no se prueban.
import { randomUUID } from 'node:crypto';
import {
  reporteTurnosSchema,
  type ReporteCaja,
  type ReporteTurnos,
  type TurnoDeReporte,
} from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  aleatorio,
  api,
  centimos,
  cerrarAdmin,
  cerrarTurnoCrudo,
  conteo,
  DIA,
  DIA_D,
  ejemplo,
  emitirNota,
  exigirEstado,
  HORA_D,
  leer,
  MEDIOS,
  montoDe,
  Mundo,
  pedir,
  posicionDe,
  procesar,
  RUTAS_9A,
  ventaAlAzar,
  type Consulta,
  type Ejemplo,
  type Sucursal,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let m: Mundo;
let ej: Ejemplo;

beforeAll(async () => {
  m = await Mundo.crear();
  ej = await ejemplo(m);
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

async function verTurnos(
  quien: string,
  sucursal: Sucursal,
  consulta: Consulta = DIA,
): Promise<ReporteTurnos> {
  const res = await pedir(m.ctx, await m.tok('A', quien, sucursal), RUTAS_9A.turnos, consulta);
  return leer(res, reporteTurnosSchema, `GET ${RUTAS_9A.turnos}`);
}

const SIN_NOTAS = { cantidad: 0, total: '0.00', devuelto: '0.00' };

/** El turno de la lista es, cifra por cifra, el reporte X o Z que pide su dueño (criterio 22). */
async function igualAlReporte(turno: TurnoDeReporte, dueno: string): Promise<ReporteCaja> {
  const x = await m.reporteDeTurno(await m.tok('A', dueno), turno.id);
  expect(turno.estado, `estado de ${turno.id}`).toBe(x.turno.estado);
  expect(turno.ventas.total, `total de ${turno.id}`).toBe(x.ventas.total);
  expect(turno.ventas.cantidad).toBe(x.ventas.cantidad);
  expect(turno.ventas.porMedio).toEqual(x.ventas.porMedio);
  expect(turno.ventas.redondeos).toBe(x.ventas.redondeos);
  expect(turno.ventas.vueltos).toBe(x.ventas.vueltos);
  expect(turno.notasCredito).toEqual(x.notasCredito ?? SIN_NOTAS);
  if (x.cierre) {
    expect(turno.diferencias).toEqual(
      x.cierre.conteo.map((c) => ({ medio: c.medio, diferencia: c.diferencia })),
    );
    expect(turno.cerradoPor?.id).toBe(x.cierre.cerradoPor.id);
    expect(turno.cerradoEn).not.toBeNull();
  } else {
    expect(turno.diferencias).toBeNull();
    expect(turno.cerradoEn).toBeNull();
    expect(turno.cerradoPor).toBeNull();
  }
  return x;
}

describe('criterio 22 · cada turno igual a su X o su Z', () => {
  it('T1 abierto: la lista de S1 del día D trae un turno con 310.14, 5 comprobantes y el mismo porMedio del X, sin diferencias', async () => {
    const r = await verTurnos('supervisor', 'S1');
    expect(r.turnos).toHaveLength(1);
    expect(r.siguiente).toBeNull();
    const t = r.turnos[0]!;
    expect(t.id).toBe(ej.t1);
    expect(t.ventas.total).toBe('310.14');
    expect(t.ventas.cantidad).toBe(5);
    expect(t.ventas.porMedio).toEqual([
      { medio: 'EFECTIVO', cantidad: 2, monto: '102.50' },
      { medio: 'TARJETA_CREDITO', cantidad: 1, monto: '69.20' },
      { medio: 'TARJETA_DEBITO', cantidad: 1, monto: '40.00' },
      { medio: 'YAPE', cantidad: 1, monto: '29.20' },
      { medio: 'PLIN', cantidad: 1, monto: '69.20' },
    ]);
    expect(t.ventas.redondeos).toBe('0.04');
    expect(t.ventas.vueltos).toBe('47.50');
    expect(t).toMatchObject({
      sucursal: { id: m.A.S1 },
      responsable: { id: m.persona('A', 'cajero').id },
      diaOperativo: DIA_D,
      estado: 'ABIERTO',
      cerradoEn: null,
      cerradoPor: null,
      diferencias: null,
    });
    expect(Date.parse(t.abiertoEn)).toBe(Date.parse(HORA_D));
    await igualAlReporte(t, 'cajero');
  });

  it('el Administrador sin sucursalId ve T1 y T2 (S2: 69.20, vuelto 0.80), cada uno igual a su X', async () => {
    const r = await verTurnos('admin', 'S1');
    const t1 = r.turnos.find((t) => t.id === ej.t1);
    const t2 = r.turnos.find((t) => t.id === ej.t2);
    expect(t1).toBeDefined();
    expect(t2).toBeDefined();
    expect(t2!.sucursal.id).toBe(m.A.S2);
    expect(t2!.ventas).toMatchObject({ total: '69.20', cantidad: 1, vueltos: '0.80' });
    await igualAlReporte(t1!, 'cajero');
    await igualAlReporte(t2!, 'supervisorS2');
    // Con sucursalId de S2, solo los de S2.
    const s2 = await verTurnos('admin', 'S1', { ...DIA, sucursalId: m.A.S2 });
    expect(s2.turnos.map((t) => t.id)).toEqual([ej.t2]);
  });

  it('con una nota de crédito del turno (devolución de 1 Lomo en efectivo), notasCredito del turno es la del X', async () => {
    const supervisor = await m.tok('A', 'supervisor', 'S1');
    await procesar(m.ctx, m.A.id, ej.comprobantesT1[0]!);
    const comprobante = await api(
      m.ctx,
      supervisor,
      'get',
      `/facturacion/comprobantes/${ej.comprobantesT1[0]}`,
    );
    exigirEstado(comprobante, 200, 'Detalle del comprobante (006)');
    await emitirNota(m.ctx, supervisor, {
      comprobanteId: ej.comprobantesT1[0]!,
      tipo: 'DEVOLUCION',
      motivo: 'El lomo llegó frío',
      total: '28.00',
      lineas: [{ posicion: posicionDe(comprobante.body, /Lomo/), cantidad: 1 }],
      devolucion: {
        turnoId: ej.t1,
        pagos: [{ medio: 'EFECTIVO', monto: '28.00' }],
        redondeo: '0.00',
      },
    });
    const t = (await verTurnos('supervisor', 'S1')).turnos.find((x) => x.id === ej.t1)!;
    expect(t.notasCredito).toEqual({ cantidad: 1, total: '28.00', devuelto: '28.00' });
    expect(t.ventas.total).toBe('310.14');
    await igualAlReporte(t, 'cajero');
  });

  it('T1 cerrado con diferencias (faltan 2.50 en efectivo y sobran 0.10 en Yape): diferencias es la guardada de cada medio y el resto sigue igual a la Z', async () => {
    const cajero = await m.tok('A', 'cajero', 'S1');
    const x = await m.reporteDeTurno(cajero, ej.t1);
    const contado = Object.fromEntries(x.esperado.map((e) => [e.medio, e.monto]));
    contado.EFECTIVO = montoDe(centimos(contado.EFECTIVO!) - 250n);
    contado.YAPE = montoDe(centimos(contado.YAPE!) + 10n);
    const cierre = await cerrarTurnoCrudo(
      m.ctx,
      cajero,
      ej.t1,
      conteo(contado, { EFECTIVO: 'Faltante de monedas', YAPE: 'Vuelto en Yape de más' }),
      randomUUID(),
    );
    exigirEstado(cierre, 200, 'Cerrar el turno T1 con la Z (006, criterio 31)');
    const t = (await verTurnos('supervisor', 'S1')).turnos.find((x) => x.id === ej.t1)!;
    expect(t.estado).toBe('CERRADO');
    expect(t.ventas.total).toBe('310.14');
    expect(t.ventas.cantidad).toBe(5);
    expect(t.diferencias).toEqual([
      { medio: 'EFECTIVO', diferencia: '-2.50' },
      { medio: 'TARJETA_CREDITO', diferencia: '0.00' },
      { medio: 'TARJETA_DEBITO', diferencia: '0.00' },
      { medio: 'YAPE', diferencia: '0.10' },
      { medio: 'PLIN', diferencia: '0.00' },
    ]);
    expect(t.cerradoPor?.id).toBe(m.persona('A', 'cajero').id);
    await igualAlReporte(t, 'cajero');
  });

  it('varios turnos del día: del más reciente al más antiguo, y uno sin cobros sale con todo en cero', async () => {
    await m.en('2026-12-03T14:00:00-05:00');
    const turnoB = await m.abrirTurnoDe('A', 'cajero2', 'S1', 'caja2');
    const cuenta = await m.cuenta('A', 'S1', await m.tok('A', 'ana', 'S1'), [['lomo', 1]]);
    await m.cobrarParte(cuenta, await m.tok('A', 'cajero2', 'S1'), turnoB, { pagos: 'EFECTIVO' });
    await m.en('2026-12-03T16:00:00-05:00');
    const turnoC = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja1');

    const r = await verTurnos('supervisor', 'S1');
    expect(r.turnos.map((t) => t.id)).toEqual([turnoC, turnoB, ej.t1]);
    const [c, b, a] = r.turnos;
    expect(c!.ventas).toEqual({
      total: '0.00',
      cantidad: 0,
      porMedio: MEDIOS.map((medio) => ({ medio, cantidad: 0, monto: '0.00' })),
      redondeos: '0.00',
      vueltos: '0.00',
    });
    expect(c!.notasCredito).toEqual(SIN_NOTAS);
    expect(c!.diferencias).toBeNull();
    expect(b!.ventas.total).toBe('28.00');
    await igualAlReporte(c!, 'cajero');
    await igualAlReporte(b!, 'cajero2');
    await igualAlReporte(a!, 'cajero');
  });

  it('con cobros al azar en dos turnos de S3 (uno cerrado y otro abierto), cada turno es igual a su Z o su X', async () => {
    const rng = aleatorio(9022);
    const quien = { mozo: 'supervisorS3', cajero: 'cajeroS3', supervisor: 'supervisorS3' };
    const cajero = await m.tok('A', 'cajeroS3', 'S3');
    const primero = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
    for (let i = 0; i < 5; i++) await ventaAlAzar(m, 'A', 'S3', rng, quien, primero);
    const x = await m.reporteDeTurno(cajero, primero);
    const contado = Object.fromEntries(x.esperado.map((e) => [e.medio, e.monto]));
    exigirEstado(
      await cerrarTurnoCrudo(m.ctx, cajero, primero, conteo(contado), randomUUID()),
      200,
      'Cerrar el primer turno de S3',
    );
    const segundo = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
    for (let i = 0; i < 4; i++) await ventaAlAzar(m, 'A', 'S3', rng, quien, segundo);

    const r = await verTurnos('supervisorS3', 'S3');
    expect(r.turnos.map((t) => t.id).sort()).toEqual([primero, segundo].sort());
    for (const t of r.turnos) {
      await igualAlReporte(t, 'cajeroS3');
      expect(t.estado).toBe(t.id === primero ? 'CERRADO' : 'ABIERTO');
    }
    const cerrado = r.turnos.find((t) => t.id === primero)!;
    expect(cerrado.diferencias).toEqual(MEDIOS.map((medio) => ({ medio, diferencia: '0.00' })));
  });
});

describe('criterio 21 · cursor', () => {
  it('un cursor alterado responde 400 DATOS_INVALIDOS', async () => {
    for (const cursor of ['no-es-un-cursor', 'AAAA.BBBB', '%%%']) {
      const res = await pedir(m.ctx, await m.tok('A', 'supervisor', 'S1'), RUTAS_9A.turnos, {
        ...DIA,
        cursor,
      });
      expect({ estado: res.status, codigo: res.body?.codigo }).toEqual({
        estado: 400,
        codigo: 'DATOS_INVALIDOS',
      });
    }
  });
});
