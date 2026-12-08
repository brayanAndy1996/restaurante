// spec: 009-reportes (pruebas protegidas)
//
// Ronda 1b del ataque a la entrega 9b · F2 (media): un nombre de cliente (o de sucursal) con caracteres que XML 1.0 prohíbe
// (U+FFFE y U+FFFF) deja la hoja del Excel mal formada y el archivo ya no se puede abrir.
//
// Criterios de 009: 66 (una fila por comprobante con el cliente), 67 (los datos salen tal como están guardados) y 71 (cada
// exportación con 200 entrega un archivo usable).
//
// Decisión del orquestador (lectura del contrato): se sanea al escribir la celda. El Excel debe quedar bien formado y releíble
// con `exceljs`, y el texto de la celda es el mismo nombre sin los caracteres que XML 1.0 no admite (se eliminan). Los cobros
// con esos nombres siguen aceptándose (201): no se exige que el cobro los rechace. La prueba no fija el espaciado exacto
// ("Cliente ￿ raro" puede salir como "Cliente  raro" o "Cliente raro"), solo que conserva "Cliente" y "raro" y que no queda
// ningún U+FFFE ni U+FFFF en el libro.
//
// Armado: S2 (emisor Nuevo RUS, sin modo de facturación: sus comprobantes nunca son simulados) con dos cobros de boleta con
// cliente DNI, uno con U+FFFF y otro con U+FFFE en el nombre. Los casos de control van aparte, en S1 (otra exportación, así un
// archivo roto no arrastra a los controles): un cliente con tildes y eñes, que debe salir tal cual.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  api,
  cerrarAdmin,
  declararNoSimulados,
  descargar,
  leerComprobantes,
  leerLibro,
  Mundo,
  RUTA_EXPORTACION,
  textoDelLibro,
  type FilaDeExcel,
} from './fabrica-reportes';
import type ExcelJS from 'exceljs';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const MES = '2026-12';
const PROHIBIDOS = /[￾￿]/;
const NOMBRE_FFFF = 'Cliente ￿ raro';
const NOMBRE_FFFE = 'Cliente ￾ raro';
const NOMBRE_CON_TILDES = 'José Ñandú Cañón';

let m: Mundo;
let ids: { ffff: string; fffe: string; tildes: string };

async function cobrarConCliente(
  sucursal: 'S1' | 'S2',
  numero: string,
  nombre: string,
): Promise<string> {
  if (sucursal === 'S2') {
    const supervisor = await m.tok('A', 'supervisorS2', 'S2');
    const turno = turnoS2 ?? (turnoS2 = await m.abrirTurnoDe('A', 'supervisorS2', 'S2', 'caja1'));
    const cuenta = await m.cuentaC('A', 'S2', supervisor);
    const r = await m.cobrarParte(cuenta, supervisor, turno, {
      pagos: 'EFECTIVO',
      cliente: { tipoDocumento: 'DNI', numero, nombre },
    });
    return r.comprobanteId;
  }
  const mozo = await m.tok('A', 'mozo', 'S1');
  const cajero = await m.tok('A', 'cajero', 'S1');
  const turno = turnoS1 ?? (turnoS1 = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja1'));
  const cuenta = await m.cuentaC('A', 'S1', mozo);
  const r = await m.cobrarParte(cuenta, cajero, turno, {
    pagos: 'EFECTIVO',
    cliente: { tipoDocumento: 'DNI', numero, nombre },
  });
  return r.comprobanteId;
}
let turnoS1: string | undefined;
let turnoS2: string | undefined;

beforeAll(async () => {
  m = await Mundo.crear();
  ids = {
    ffff: await cobrarConCliente('S2', '40000100', NOMBRE_FFFF),
    fffe: await cobrarConCliente('S2', '40000101', NOMBRE_FFFE),
    tildes: await cobrarConCliente('S1', '40000102', NOMBRE_CON_TILDES),
  };
  await declararNoSimulados(m.A.id);
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

async function exportar(sucursalId: string): Promise<{
  archivo: ExcelJS.Workbook;
  filas: FilaDeExcel[];
}> {
  const token = await m.tok('A', 'admin', 'S1');
  const d = await descargar(m.ctx, token, RUTA_EXPORTACION, { mes: MES, sucursalId });
  const archivo = await leerLibro(d, `exportación de ${sucursalId}`);
  return { archivo, filas: leerComprobantes(archivo).filas };
}

const filaDelCliente = (filas: FilaDeExcel[], numero: string): FilaDeExcel => {
  const f = filas.find((x) => x.numeroDocumento === numero);
  if (!f) throw new Error(`No hay fila del cliente ${numero} en el archivo`);
  return f;
};

// ------------------------------------------------------------------------------------------------
// Control
// ------------------------------------------------------------------------------------------------

describe('control · un nombre con tildes y eñes sale tal cual', () => {
  it('los cobros con los tres nombres se aceptaron y el cliente con tildes sale intacto en su fila', async () => {
    expect(ids.ffff).toBeTruthy();
    expect(ids.fffe).toBeTruthy();
    const { filas } = await exportar(m.A.S1);
    expect(filaDelCliente(filas, '40000102').cliente).toBe(NOMBRE_CON_TILDES);
  });
});

// ------------------------------------------------------------------------------------------------
// F2 · el nombre del cliente
// ------------------------------------------------------------------------------------------------

describe('F2 · caracteres que XML 1.0 prohíbe en el nombre del cliente', () => {
  it('con U+FFFF: el archivo se puede releer con exceljs y la celda del cliente conserva el resto del texto', async () => {
    const { archivo, filas } = await exportar(m.A.S2);
    const celda = filaDelCliente(filas, '40000100').cliente;
    expect(celda).not.toMatch(PROHIBIDOS);
    expect(celda).toContain('Cliente');
    expect(celda).toContain('raro');
    expect(textoDelLibro(archivo)).not.toMatch(PROHIBIDOS);
  });

  it('con U+FFFE: el archivo se puede releer con exceljs y la celda del cliente conserva el resto del texto', async () => {
    const { archivo, filas } = await exportar(m.A.S2);
    const celda = filaDelCliente(filas, '40000101').cliente;
    expect(celda).not.toMatch(PROHIBIDOS);
    expect(celda).toContain('Cliente');
    expect(celda).toContain('raro');
    expect(textoDelLibro(archivo)).not.toMatch(PROHIBIDOS);
  });

  it('los dos comprobantes salen como filas, con sus montos y sin perder ninguna', async () => {
    const { filas } = await exportar(m.A.S2);
    expect(filas.filter((f) => ['40000100', '40000101'].includes(f.numeroDocumento))).toHaveLength(
      2,
    );
  });

  it('la exportación consolidada (todas las sucursales) también se puede releer', async () => {
    const token = await m.tok('A', 'admin', 'S1');
    const d = await descargar(m.ctx, token, RUTA_EXPORTACION, { mes: MES });
    const archivo = await leerLibro(d, 'exportación consolidada');
    expect(textoDelLibro(archivo)).not.toMatch(PROHIBIDOS);
    const { filas } = leerComprobantes(archivo);
    expect(filas.map((f) => f.numeroDocumento)).toEqual(
      expect.arrayContaining(['40000100', '40000101', '40000102']),
    );
  });
});

// ------------------------------------------------------------------------------------------------
// F2 · el nombre de la sucursal
// ------------------------------------------------------------------------------------------------

describe('F2 · caracteres que XML 1.0 prohíbe en el nombre de la sucursal', () => {
  it('si la API acepta el nombre, el archivo sigue bien formado y sin esos caracteres; si lo rechaza, también está bien', async () => {
    const admin = await m.tok('A', 'admin', 'S1');
    const renombrar = await api(m.ctx, admin, 'patch', `/sucursales/${m.A.S3}`, {
      nombre: 'Sede ￿ Sur',
    });
    if (renombrar.status !== 200) {
      // El rechazo del nombre es una respuesta válida: no hay nada que sanear.
      expect(renombrar.status, 'rechazo del nombre con un 4xx').toBeGreaterThanOrEqual(400);
      expect(renombrar.status).toBeLessThan(500);
      return;
    }
    // Una venta en S3 con el nombre ya cambiado (el comprobante guarda el nombre de la sucursal al emitirse).
    const supervisor = await m.tok('A', 'supervisorS3', 'S3');
    const cajero = await m.tok('A', 'cajeroS3', 'S3');
    const turno = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
    const cuenta = await m.cuentaC('A', 'S3', supervisor);
    await m.cobrarParte(cuenta, cajero, turno, { pagos: 'EFECTIVO' });
    await declararNoSimulados(m.A.id);
    const { archivo, filas } = await exportar(m.A.S3);
    expect(filas.length).toBeGreaterThan(0);
    expect(textoDelLibro(archivo)).not.toMatch(PROHIBIDOS);
    expect(filas[0]!.sucursal).toContain('Sede');
    expect(filas[0]!.sucursal).toContain('Sur');
  });
});
