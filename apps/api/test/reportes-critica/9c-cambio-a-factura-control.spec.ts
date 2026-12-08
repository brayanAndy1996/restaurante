// spec: 009-reportes (pruebas protegidas)
//
// P4c · El cambio de boleta por factura en el reporte de control (ruta crítica), 009 criterio 83 (entrega 9c):
// `GET /reportes/control`. El cambio sigue apareciendo una vez como evento `NOTA_CREDITO` (criterio 34) con su solicitante, su
// autorizador, `conClave`, motivo y equipo (criterio 35), y además:
// - `monto: null` (no es una pérdida) y `descripcion` `«nota» · Cambio a factura de «original» por «factura»`;
// - en `totales`, cuenta en la `cantidad` de `NOTA_CREDITO` y no suma en su `monto`, así que `monto` es la suma de los `monto` de
//   los eventos del filtro (criterio 36), con cambios, anulaciones y devoluciones mezclados;
// - el filtro `tipo=NOTA_CREDITO` lo incluye y la reemisión de su nota no agrega eventos.
// Las notas `ANULACION` y `DEVOLUCION` que no son de un cambio no cambian (monto = total, descripción = número).
//
// Lecturas de la especificación:
// - Los números de documento no se fijan: salen de las respuestas de las rutas de 006 (el original, la nota y la factura).
// - «Con y sin clave del Supervisor»: sin clave, el Supervisor emite con el permiso de su rol (`autorizadoPor` `null`); con
//   clave, el Cajero emite con la autorización `EMITIR_NOTA_CREDITO` que da el Supervisor con su PIN para ese cambio (006,
//   criterio 145) y el autorizador es ese Supervisor.
// - La fila de auditoría `emitir_nota_credito` del cambio trae `detalle.tipoNota = 'CAMBIO_A_FACTURA'` (el mismo valor que
//   `tipo` de `POST /notas-credito`); se lee con el cliente administrador de solo lectura.
// - `descripcion` de las anulaciones y devoluciones es el número de la nota, como en `control.spec.ts`.
// Hoy falla porque el evento del cambio trae `monto` igual al total de la boleta (`"28.00"`), la descripción es solo el número
// de la nota y `totales` suma ese monto.
import { randomUUID } from 'node:crypto';
import {
  reporteControlSchema,
  type EventoDeControl,
  type ReporteControl,
} from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  auditoriaDe,
  cerrarAdmin,
  CLIENTE_RUC,
  DIA,
  emitirNota,
  escribir,
  exigirEstado,
  api,
  leer,
  Mundo,
  pedir,
  posicionDe,
  procesar,
  RUTAS_9A,
  sumarMontos,
  type Consulta,
  type Libre,
  type Sucursal,
} from './fabrica-reportes';
import { autorizarNota, objetivoNota } from '../facturacion-critica/fabrica-notas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let m: Mundo;
let turno: string;

beforeAll(async () => {
  m = await Mundo.crear();
  turno = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja1');
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

async function control(
  quien: string,
  sucursal: Sucursal,
  consulta: Consulta = DIA,
): Promise<ReporteControl> {
  const res = await pedir(m.ctx, await m.tok('A', quien, sucursal), RUTAS_9A.control, consulta);
  return leer(res, reporteControlSchema, 'GET /reportes/control');
}
const verSupervisor = (consulta: Consulta = DIA) => control('supervisor', 'S1', consulta);

const notasDe = (r: ReporteControl) => r.eventos.filter((e) => e.tipo === 'NOTA_CREDITO');
const totalDeNotas = (r: ReporteControl) => r.totales.find((t) => t.tipo === 'NOTA_CREDITO')!;
const deLaNota = (r: ReporteControl, numero: string): EventoDeControl[] =>
  notasDe(r).filter((e) => (e.descripcion ?? '').startsWith(numero));

/** Una boleta de 1 Lomo (`"28.00"`) de S1 cobrada en efectivo (aún sin aceptar). */
async function unaBoleta() {
  const cuenta = await m.cuenta('A', 'S1', await m.tok('A', 'ana', 'S1'), [['lomo', 1]]);
  const r = await m.cobrarParte(cuenta, await m.tok('A', 'cajero', 'S1'), turno, {
    pagos: 'EFECTIVO',
  });
  return { ...r, numero: (r.cuerpo.comprobante as Libre).numero as string };
}

const supervisor = () => m.tok('A', 'supervisor', 'S1');

/** El cambio de la boleta, emitido por el Supervisor con su permiso (sin clave). */
async function cambiar(
  boleta: { comprobanteId: string; total: string },
  motivo = 'El cliente pidió factura',
) {
  await procesar(m.ctx, m.A.id, boleta.comprobanteId);
  const r = await emitirNota(m.ctx, await supervisor(), {
    comprobanteId: boleta.comprobanteId,
    tipo: 'CAMBIO_A_FACTURA',
    motivo,
    total: boleta.total,
    cliente: CLIENTE_RUC,
  });
  return { nota: r.nota as Libre, factura: r.factura as Libre };
}

const descripcionDeCambio = (nota: Libre, original: string, factura: Libre): string =>
  `${nota.numero as string} · Cambio a factura de ${original} por ${factura.numero as string}`;

// ------------------------------------------------------------------------------------------------
// Criterio 83 · el ejemplo
// ------------------------------------------------------------------------------------------------

describe('criterio 83 · el evento del cambio (sin clave, Supervisor)', () => {
  it('el cambio sale una vez como NOTA_CREDITO con monto null y la descripción del cambio; totales pasa de { 0, "0.00" } a { 1, "0.00" }', async () => {
    const antes = await verSupervisor();
    expect(totalDeNotas(antes)).toEqual({ tipo: 'NOTA_CREDITO', cantidad: 0, monto: '0.00' });
    const boleta = await unaBoleta();
    const { nota, factura } = await cambiar(boleta);

    const r = await verSupervisor();
    const eventos = deLaNota(r, nota.numero as string);
    expect(eventos, 'un solo evento por el cambio').toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      tipo: 'NOTA_CREDITO',
      solicitante: { tipo: 'PERSONA', id: m.persona('A', 'supervisor').id },
      autorizadoPor: null,
      conClave: false,
      motivo: 'El cliente pidió factura',
      descripcion: descripcionDeCambio(nota, boleta.numero, factura),
      cantidad: null,
      monto: null,
      sucursal: { id: m.A.S1 },
    });
    expect(eventos[0]!.descripcion).toMatch(
      /^[A-Z0-9]+-\d{8} · Cambio a factura de [A-Z0-9]+-\d{8} por F\d+-\d{8}$/,
    );
    expect(totalDeNotas(r)).toEqual({ tipo: 'NOTA_CREDITO', cantidad: 1, monto: '0.00' });
  });

  it('la fila de auditoría del cambio trae detalle.tipoNota CAMBIO_A_FACTURA', async () => {
    const boleta = await unaBoleta();
    const { nota } = await cambiar(boleta);
    const fila = (await auditoriaDe(m.A.id, ['emitir_nota_credito'])).find(
      (f) => (f.detalle as Libre).numero === nota.numero,
    );
    expect(fila, 'fila emitir_nota_credito del cambio').toBeDefined();
    expect((fila!.detalle as Libre).tipoNota).toBe('CAMBIO_A_FACTURA');
  });

  it('el filtro tipo=NOTA_CREDITO incluye el cambio', async () => {
    const boleta = await unaBoleta();
    const { nota, factura } = await cambiar(boleta);
    const r = await verSupervisor({ ...DIA, tipo: 'NOTA_CREDITO' });
    const eventos = deLaNota(r, nota.numero as string);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.descripcion).toBe(descripcionDeCambio(nota, boleta.numero, factura));
    expect(eventos[0]!.monto).toBeNull();
    // Y el filtro de otro tipo no lo trae.
    const otro = await verSupervisor({ ...DIA, tipo: 'ANULACION_ITEM' });
    expect(deLaNota(otro, nota.numero as string)).toEqual([]);
  });
});

describe('criterio 83 · el cambio con la clave del Supervisor (el Cajero lo pide)', () => {
  it('queda el Cajero como solicitante, el Supervisor como autorizador, conClave true, monto null y la descripción del cambio', async () => {
    const boleta = await unaBoleta();
    await procesar(m.ctx, m.A.id, boleta.comprobanteId);
    const cajero = await m.tok('A', 'cajero', 'S1');
    const clave = await autorizarNota(
      m.ctx,
      cajero,
      m.persona('A', 'supervisor').pin,
      objetivoNota(boleta.comprobanteId, 'CAMBIO_A_FACTURA', boleta.total),
    );
    const r = await emitirNota(
      m.ctx,
      cajero,
      {
        comprobanteId: boleta.comprobanteId,
        tipo: 'CAMBIO_A_FACTURA',
        motivo: 'Pidió factura en caja',
        total: boleta.total,
        cliente: CLIENTE_RUC,
      },
      { autorizacion: clave.autorizacionId },
    );
    const nota = r.nota as Libre;
    const eventos = deLaNota(await verSupervisor(), nota.numero as string);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      tipo: 'NOTA_CREDITO',
      solicitante: { tipo: 'PERSONA', id: m.persona('A', 'cajero').id },
      autorizadoPor: { id: m.persona('A', 'supervisor').id },
      conClave: true,
      motivo: 'Pidió factura en caja',
      descripcion: descripcionDeCambio(nota, boleta.numero, r.factura as Libre),
      cantidad: null,
      monto: null,
    });
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 83 · los totales con notas mezcladas
// ------------------------------------------------------------------------------------------------

describe('criterio 83 · totales con cambios, anulaciones y devoluciones mezclados', () => {
  it('la cantidad cuenta todas las notas y el monto es la suma de los monto de los eventos (solo anulaciones y devoluciones)', async () => {
    const supervisorS1 = await supervisor();
    const antes = await verSupervisor();
    const base = totalDeNotas(antes);

    const cambio1 = await cambiar(await unaBoleta());
    const cambio2 = await cambiar(await unaBoleta());
    // Una anulación de 28.00 y una devolución de 28.00 (1 Lomo en efectivo).
    const aAnular = await unaBoleta();
    await procesar(m.ctx, m.A.id, aAnular.comprobanteId);
    const anulacion = await emitirNota(m.ctx, supervisorS1, {
      comprobanteId: aAnular.comprobanteId,
      tipo: 'ANULACION',
      total: aAnular.total,
    });
    const aDevolver = await unaBoleta();
    await procesar(m.ctx, m.A.id, aDevolver.comprobanteId);
    const detalle = await api(
      m.ctx,
      supervisorS1,
      'get',
      `/facturacion/comprobantes/${aDevolver.comprobanteId}`,
    );
    exigirEstado(detalle, 200, 'Detalle del comprobante (006)');
    const devolucion = await emitirNota(m.ctx, supervisorS1, {
      comprobanteId: aDevolver.comprobanteId,
      tipo: 'DEVOLUCION',
      motivo: 'El lomo llegó frío',
      total: '28.00',
      lineas: [{ posicion: posicionDe(detalle.body, /Lomo/), cantidad: 1 }],
      devolucion: {
        turnoId: turno,
        pagos: [{ medio: 'EFECTIVO', monto: '28.00' }],
        redondeo: '0.00',
      },
    });

    const r = await verSupervisor();
    const total = totalDeNotas(r);
    // 4 notas más (2 cambios, 1 anulación, 1 devolución), pero solo la anulación y la devolución suman monto.
    expect(total.cantidad).toBe(base.cantidad + 4);
    expect(total.monto).toBe(sumarMontos([base.monto, '28.00', '28.00']));

    // Anulación y devolución: monto = total y descripción = número de la nota.
    const anul = deLaNota(r, (anulacion.nota as Libre).numero as string);
    expect(anul).toHaveLength(1);
    expect(anul[0]).toMatchObject({
      monto: '28.00',
      descripcion: (anulacion.nota as Libre).numero,
    });
    const dev = deLaNota(r, (devolucion.nota as Libre).numero as string);
    expect(dev).toHaveLength(1);
    expect(dev[0]).toMatchObject({
      monto: '28.00',
      descripcion: (devolucion.nota as Libre).numero,
    });
    // Los dos cambios, sin monto.
    for (const c of [cambio1, cambio2]) {
      const e = deLaNota(r, c.nota.numero as string);
      expect(e).toHaveLength(1);
      expect(e[0]!.monto).toBeNull();
    }

    // La regla general (criterio 36): `monto` de `totales` es la suma de los `monto` de los eventos del filtro.
    const eventos = notasDe(r);
    expect(eventos.length).toBe(total.cantidad);
    expect(total.monto).toBe(sumarMontos(eventos.map((e) => e.monto ?? '0.00')));
    expect(
      eventos.filter((e) => e.monto === null).length,
      'los dos cambios (y ninguna otra nota) salen sin monto',
    ).toBe(eventos.filter((e) => (e.descripcion ?? '').includes('Cambio a factura')).length);

    // También con el filtro `tipo=NOTA_CREDITO` y desde otro usuario con acceso (el Administrador).
    const filtrado = await control('admin', 'S1', { ...DIA, tipo: 'NOTA_CREDITO' });
    expect(totalDeNotas(filtrado)).toEqual(total);
    expect(sumarMontos(notasDe(filtrado).map((e) => e.monto ?? '0.00'))).toBe(total.monto);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 83 · la reemisión de la nota del cambio no agrega eventos
// ------------------------------------------------------------------------------------------------

describe('criterio 83 · la reemisión de la nota del cambio no agrega eventos', () => {
  it('rechazar la nota del cambio y reemitirla deja los mismos eventos y los mismos totales', async () => {
    const boleta = await unaBoleta();
    const { nota, factura } = await cambiar(boleta);
    const tras = await verSupervisor();
    expect(deLaNota(tras, nota.numero as string)).toHaveLength(1);

    m.ctx.pse.reglas.rechazarNumero(nota.numero as string, {
      codigo: '2800',
      mensaje: 'Rechazo de la nota',
    });
    await procesar(m.ctx, m.A.id, nota.id as string);
    const reemision = await escribir(
      m.ctx,
      await supervisor(),
      'post',
      `/facturacion/comprobantes/${nota.id as string}/reemision`,
      { tipo: 'NOTA_CREDITO_BOLETA' },
      { 'Idempotency-Key': randomUUID() },
    );
    exigirEstado(reemision, 201, 'Reemitir la nota rechazada (006, criterio 134)');
    await procesar(m.ctx, m.A.id, reemision.body.comprobante.id as string);
    await procesar(m.ctx, m.A.id, factura.id as string);

    const despues = await verSupervisor();
    expect(despues.eventos.map((e) => e.id)).toEqual(tras.eventos.map((e) => e.id));
    expect(despues.totales).toEqual(tras.totales);
    // El único evento del cambio sigue siendo el de la nota original.
    const numeroReemision = reemision.body.comprobante.numero as string;
    expect(deLaNota(despues, numeroReemision)).toEqual([]);
    expect(deLaNota(despues, nota.numero as string)).toHaveLength(1);
  });
});
