// spec: 009-reportes (pruebas protegidas)
//
// Ronda 1b del ataque a la entrega 9b · O3: `HEAD /reportes/comprobantes/exportacion?mes=…` como Administrador arma el libro
// completo y deja una fila `exportar_comprobantes` sin entregar ningún archivo.
//
// Criterio de 009: 71 ("Cada exportación que responde 200 deja exactamente una fila `exportar_comprobantes`"; los rechazos no
// dejan filas). Un `HEAD` no entrega archivo, así que no es una exportación.
//
// Decisión del orquestador: es un defecto de P4. La ruta solo existe para `GET`: `HEAD` responde 405 y NO deja fila de
// auditoría. El `GET` sigue respondiendo 200 con el archivo y deja exactamente una fila.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  auditoriaDe,
  cerrarAdmin,
  declararNoSimulados,
  descargar,
  leerComprobantes,
  leerLibro,
  Mundo,
  RUTA_EXPORTACION,
} from './fabrica-reportes';
import { llamar } from '../carta-critica/fabrica-permisos-carta';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const ACCION = 'exportar_comprobantes';
const MES = '2026-12';

let m: Mundo;

beforeAll(async () => {
  m = await Mundo.crear();
  // Un cobro en el mes para que el GET de control traiga al menos una fila.
  const turno = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja1');
  const cuenta = await m.cuentaC('A', 'S1', await m.tok('A', 'mozo', 'S1'));
  await m.cobrarParte(cuenta, await m.tok('A', 'cajero', 'S1'), turno, { pagos: 'EFECTIVO' });
  await declararNoSimulados(m.A.id);
  // Las sesiones se abren antes de contar: abrir una sesión también escribe auditoría.
  await m.tok('A', 'admin', 'S1');
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

const head = (token: string | undefined, consulta: string) =>
  llamar(m.ctx, token, {
    metodo: 'head' as never,
    ruta: `${RUTA_EXPORTACION}${consulta}`,
  }) as unknown as Promise<{ status: number; headers: Record<string, string> }>;

describe('criterio 71 · HEAD no es una exportación', () => {
  it('HEAD como Administrador responde 405 y no deja ninguna fila de auditoría', async () => {
    const admin = await m.tok('A', 'admin', 'S1');
    const antes = await auditoriaDe(m.A.id, [ACCION]);
    const res = await head(admin, `?mes=${MES}`);
    const despues = await auditoriaDe(m.A.id, [ACCION]);
    expect(res.status).toBe(405);
    expect(despues, 'ninguna fila nueva').toHaveLength(antes.length);
  });

  it('HEAD con sucursalId tampoco deja fila', async () => {
    const admin = await m.tok('A', 'admin', 'S1');
    const antes = await auditoriaDe(m.A.id, [ACCION]);
    const res = await head(admin, `?mes=${MES}&sucursalId=${m.A.S1}`);
    const despues = await auditoriaDe(m.A.id, [ACCION]);
    expect(res.status).toBe(405);
    expect(despues).toHaveLength(antes.length);
  });

  it('control · el GET sigue respondiendo 200 con el archivo y deja exactamente una fila', async () => {
    const admin = await m.tok('A', 'admin', 'S1');
    const antes = await auditoriaDe(m.A.id, [ACCION]);
    const d = await descargar(m.ctx, admin, RUTA_EXPORTACION, { mes: MES });
    expect(d.status).toBe(200);
    const filasDelArchivo = leerComprobantes(await leerLibro(d)).filas;
    expect(filasDelArchivo.length).toBeGreaterThan(0);
    const despues = await auditoriaDe(m.A.id, [ACCION]);
    const nuevas = despues.filter((f) => !antes.some((a) => a.id === f.id));
    expect(nuevas).toHaveLength(1);
    expect((nuevas[0]!.detalle as { filas: number }).filas).toBe(filasDelArchivo.length);
  });

  it('después de un HEAD y un GET, la auditoría tiene una sola fila más (la del GET)', async () => {
    const admin = await m.tok('A', 'admin', 'S1');
    const antes = await auditoriaDe(m.A.id, [ACCION]);
    const res = await head(admin, `?mes=${MES}`);
    const d = await descargar(m.ctx, admin, RUTA_EXPORTACION, { mes: MES });
    expect(d.status).toBe(200);
    const despues = await auditoriaDe(m.A.id, [ACCION]);
    expect(res.status).toBe(405);
    expect(despues).toHaveLength(antes.length + 1);
  });
});
