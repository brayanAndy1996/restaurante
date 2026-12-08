// spec: 009-reportes (pruebas protegidas)
//
// Revisión de la entrega 9b · hueco en el criterio 68: la reemisión de una NOTA DE CRÉDITO rechazada sale en la columna del
// documento relacionado como "modifica Boleta X" (la reemisión copia el documento que la nota original modifica) y no dice
// a qué nota reemplaza. La prueba protegida de 68 en `exportacion-montos.spec.ts` solo cubre la reemisión de una boleta.
//
// Criterio de 009: 68 ("los rechazados y anulados se incluyen con su estado y, si tienen reemisión, la reemisión es otra fila
// que dice a cuál reemplaza"), en lo que toca al contenido del archivo de `GET /reportes/comprobantes/exportacion?mes&sucursalId`
// (Administrador), leído de vuelta con `exceljs` y comparado con lo guardado en `comprobante` (lectura de solo lectura).
//
// Lecturas de la especificación (las mismas de `exportacion-montos.spec.ts`):
// - La celda de "documento que modifica o reemplaza" de una reemisión trae el tipo (boleta o factura, o nota de crédito), la
//   serie y el número (con o sin ceros a la izquierda) del documento que reemplaza. Para la reemisión de una nota rechazada,
//   ese documento es la NOTA rechazada, no la boleta que la nota modifica: la celda puede mencionar además la boleta, pero
//   debe identificar a la nota rechazada por su serie y número. Una nota (no reemisión) sigue diciendo qué documento modifica.
// - Armado por las rutas de la API: cobro de una boleta, nota de crédito de anulación (`POST /notas-credito`), rechazo de esa
//   nota con el simulador del PSE (`rechazarNumero`) y reemisión (`POST /facturacion/comprobantes/:id/reemision` con
//   `{ tipo: 'NOTA_CREDITO_BOLETA' }`, como hace `facturacion-critica/reemision.spec.ts`, criterio 134). La única escritura por
//   SQL (con actor fijado) es `declararNoSimulados`, igual que en las demás pruebas de 9b. El control es la reemisión de una
//   boleta rechazada, que ya dice a cuál reemplaza.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  api,
  cerrarAdmin,
  claveDeFila,
  declararNoSimulados,
  descargar,
  exigirEstado,
  filas,
  emitirNota,
  leerComprobantes,
  leerLibro,
  Mundo,
  procesar,
  RUTA_EXPORTACION,
  type FilaDeExcel,
  type Libre,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const MES = '2026-12';

interface Guardado {
  id: string;
  tipo: string;
  serie: string;
  numero: number;
  ruc: string;
  estado: string;
  total: string;
}

let m: Mundo;
/** Boleta anulada con una nota de crédito que el PSE rechazó, y la reemisión de esa nota. */
let boletaAnulada: Guardado;
let notaRechazada: Guardado;
let reemisionDeNota: Guardado;
/** Control: una boleta rechazada y su reemisión. */
let boletaRechazada: Guardado;
let reemisionDeBoleta: Guardado;

const guardado = async (id: string): Promise<Guardado> => {
  const r = await filas<Guardado>(
    `SELECT id, tipo, serie, numero::int AS numero, emisor->>'ruc' AS ruc, estado, total::text AS total
       FROM comprobante WHERE id = $1`,
    [id],
  );
  if (r.length !== 1) throw new Error(`No hay un comprobante con id ${id}`);
  return r[0]!;
};

const reemisionDe = async (id: string): Promise<Guardado> => {
  const r = await filas<{ id: string }>('SELECT id FROM comprobante WHERE reemplaza_a_id = $1', [
    id,
  ]);
  if (r.length !== 1) throw new Error(`Se esperaba una reemisión de ${id} y hay ${r.length}`);
  return guardado(r[0]!.id);
};

beforeAll(async () => {
  m = await Mundo.crear();
  const supervisor = await m.tok('A', 'supervisor', 'S1');
  const mozo = await m.tok('A', 'mozo', 'S1');
  const cajero = await m.tok('A', 'cajero', 'S1');
  const turno = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja1');
  const vender = async () => {
    const cuenta = await m.cuentaC('A', 'S1', mozo);
    const r = await m.cobrarParte(cuenta, cajero, turno, { pagos: 'EFECTIVO' });
    return {
      id: r.comprobanteId,
      total: r.total,
      numero: (r.cuerpo.comprobante as Libre).numero as string,
    };
  };
  const reemitir = async (id: string, tipo: string) =>
    exigirEstado(
      await api(
        m.ctx,
        supervisor,
        'post',
        `/facturacion/comprobantes/${id}/reemision`,
        { tipo },
        { 'Idempotency-Key': randomUUID() },
      ),
      201,
      `Reemitir el rechazado ${id} (006, criterio 134)`,
    );

  // Una boleta aceptada, anulada con una nota de crédito que el PSE rechaza; la nota se reemite y la reemisión se acepta.
  const original = await vender();
  await procesar(m.ctx, m.A.id, original.id);
  const anulacion = await emitirNota(m.ctx, supervisor, {
    comprobanteId: original.id,
    tipo: 'ANULACION',
    total: original.total,
    motivo: 'Venta mal digitada',
  });
  const nota = anulacion.nota as Libre;
  m.ctx.pse.reglas.rechazarNumero(nota.numero as string, {
    codigo: '2800',
    mensaje: 'Rechazo de la nota de prueba',
  });
  await procesar(m.ctx, m.A.id, nota.id as string);
  m.ctx.pse.reglas.limpiar();
  await reemitir(nota.id as string, 'NOTA_CREDITO_BOLETA');
  boletaAnulada = await guardado(original.id);
  notaRechazada = await guardado(nota.id as string);
  reemisionDeNota = await reemisionDe(notaRechazada.id);
  await procesar(m.ctx, m.A.id, reemisionDeNota.id);

  // Control: una boleta rechazada y su reemisión (la prueba protegida de 68 ya la cubre; aquí es el término de comparación).
  const rechazada = await vender();
  m.ctx.pse.reglas.rechazarNumero(rechazada.numero, {
    codigo: '2800',
    mensaje: 'Rechazo de la boleta de prueba',
  });
  await procesar(m.ctx, m.A.id, rechazada.id);
  m.ctx.pse.reglas.limpiar();
  await reemitir(rechazada.id, 'BOLETA');
  boletaRechazada = await guardado(rechazada.id);
  reemisionDeBoleta = await reemisionDe(rechazada.id);
  await procesar(m.ctx, m.A.id, reemisionDeBoleta.id);

  await declararNoSimulados(m.A.id);
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

async function exportar(): Promise<FilaDeExcel[]> {
  const token = await m.tok('A', 'admin', 'S1');
  const d = await descargar(m.ctx, token, RUTA_EXPORTACION, { mes: MES, sucursalId: m.A.S1 });
  return leerComprobantes(await leerLibro(d, 'exportación de S1')).filas;
}

const filaDe = (filasDelArchivo: FilaDeExcel[], g: Guardado): FilaDeExcel => {
  const f = filasDelArchivo.find((x) => claveDeFila(x) === claveDeFila(g));
  if (!f) throw new Error(`No hay fila para ${g.tipo} ${g.serie}-${g.numero}`);
  return f;
};

/** La serie y el número (con o sin ceros a la izquierda) del documento, sin pegarse a otro número más largo. */
const menciona = (texto: string, g: Guardado): boolean =>
  new RegExp(`${g.serie}[^0-9]*0*${g.numero}(?![0-9])`).test(texto);

// ------------------------------------------------------------------------------------------------
// Criterio 68 · la reemisión de una nota de crédito rechazada
// ------------------------------------------------------------------------------------------------

describe('criterio 68 · la reemisión de una nota de crédito rechazada', () => {
  it('armado: la nota quedó RECHAZADA, la boleta que anula sigue aceptada y la reemisión es otra nota con otro número', () => {
    expect(notaRechazada.tipo).toBe('NOTA_CREDITO_BOLETA');
    expect(notaRechazada.estado).toBe('RECHAZADO');
    expect(boletaAnulada.estado).toBe('ACEPTADO');
    expect(reemisionDeNota.tipo).toBe('NOTA_CREDITO_BOLETA');
    expect(reemisionDeNota.serie).toBe(notaRechazada.serie);
    expect(reemisionDeNota.numero).not.toBe(notaRechazada.numero);
  });

  it('(a) la nota rechazada es una fila con estado "Rechazado" y sigue diciendo qué boleta modifica', async () => {
    const f = filaDe(await exportar(), notaRechazada);
    expect(f.estado).toBe('Rechazado');
    expect(f.tipo).toBe('Nota de crédito (boleta)');
    expect(f.documento, `documento de la nota rechazada: "${f.documento}"`).toSatisfy((t: string) =>
      menciona(t, boletaAnulada),
    );
    expect(f.motivo).toBe('Venta mal digitada');
  });

  it('(b) la reemisión es otra fila, aceptada, y su documento relacionado dice que reemplaza a la nota rechazada, por serie y número', async () => {
    const f = filaDe(await exportar(), reemisionDeNota);
    expect(f.estado).toBe('Aceptado');
    expect(f.tipo).toBe('Nota de crédito (boleta)');
    expect(
      f.documento,
      `la reemisión (${reemisionDeNota.serie}-${reemisionDeNota.numero}) debía decir que reemplaza a la nota ${notaRechazada.serie}-${notaRechazada.numero}; la celda dice "${f.documento}"`,
    ).toSatisfy((t: string) => menciona(t, notaRechazada));
  });

  it('(b) la celda de la reemisión no confunde a la nota con la reemisión misma y las dos filas son distintas', async () => {
    const todas = await exportar();
    const nota = filaDe(todas, notaRechazada);
    const reemision = filaDe(todas, reemisionDeNota);
    expect(claveDeFila(nota)).not.toBe(claveDeFila(reemision));
    // El documento relacionado de la reemisión no es ella misma.
    expect(menciona(reemision.documento, reemisionDeNota)).toBe(false);
  });

  it('(c) control: la reemisión de una boleta rechazada sigue diciendo a cuál reemplaza', async () => {
    const todas = await exportar();
    const rechazada = filaDe(todas, boletaRechazada);
    const reemision = filaDe(todas, reemisionDeBoleta);
    expect(rechazada.estado).toBe('Rechazado');
    expect(reemision.estado).toBe('Aceptado');
    expect(reemision.tipo).toBe('Boleta');
    expect(
      reemision.documento,
      `documento de la reemisión de la boleta: "${reemision.documento}"`,
    ).toSatisfy((t: string) => menciona(t, boletaRechazada));
  });
});
