// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7b: falla F2, criterio 75.
// `GET /inventario/ingresos?antesDe=<cursor>` acepta un instante `AAAA-MM-DDTHH:MM:SS[.fff]Z`, solo o con el id del
// último ingreso de la página (`<instante>_<id>`, `cursorDeIngresosSchema` de `packages/contratos`). Un cursor con una
// fecha que el calendario no tiene (30 de febrero, 31 de abril, año 0000) es un dato inválido: 400 `DATOS_INVALIDOS`,
// nunca un 500 de la base. Hoy fallan: el esquema solo comprueba el formato y `Date.parse` de V8 "corrige" la fecha, así
// que PostgreSQL recibe el instante y lo rechaza con un error no controlado (500).
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  crearMundo,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { huellaCompras, listarIngresosCrudo } from './fabrica-compras';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

/** Fechas con el formato del cursor pero que el calendario no tiene. */
const INSTANTES_INEXISTENTES = [
  '2026-02-30T00:00:00Z',
  '2026-02-29T00:00:00Z', // 2026 no es bisiesto
  '2026-04-31T10:00:00.000Z',
  '2026-06-31T23:59:59Z',
  '2026-09-31T00:00:00.123456Z',
  '0000-01-01T00:00:00Z',
];

const consulta = (cursor: string): string => `?antesDe=${encodeURIComponent(cursor)}`;

describe('cursor antesDe con una fecha inexistente (criterio 75)', () => {
  for (const instante of INSTANTES_INEXISTENTES) {
    it(`antesDe=${instante} responde 400 DATOS_INVALIDOS y no 500`, async () => {
      const res = await listarIngresosCrudo(ctx, A().t.cajero, consulta(instante));
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ codigo: 'DATOS_INVALIDOS' });
    });

    it(`antesDe=${instante}_<id> (forma de cursor con el id) responde 400 DATOS_INVALIDOS y no 500`, async () => {
      const res = await listarIngresosCrudo(
        ctx,
        A().t.cajero,
        consulta(`${instante}_${randomUUID()}`),
      );
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ codigo: 'DATOS_INVALIDOS' });
    });
  }

  it('el rechazo no escribe nada', async () => {
    const antes = await huellaCompras(admin, A().empresaId);
    for (const instante of INSTANTES_INEXISTENTES) {
      await listarIngresosCrudo(ctx, A().t.cajero, consulta(instante));
    }
    expect(await huellaCompras(admin, A().empresaId)).toEqual(antes);
  });

  it('el Supervisor recibe el mismo 400 que el Cajero', async () => {
    const res = await listarIngresosCrudo(ctx, A().t.supervisor, consulta('2026-02-30T00:00:00Z'));
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ codigo: 'DATOS_INVALIDOS' });
  });
});

describe('control: los cursores con una fecha real se siguen aceptando (criterio 75)', () => {
  // Estas pruebas pasan hoy y deben seguir pasando: el rechazo de fechas inexistentes no puede cerrar las reales.
  for (const instante of [
    '2026-02-28T23:59:59Z',
    '2028-02-29T00:00:00.000Z', // 2028 sí es bisiesto
    '2026-04-30T10:00:00.123Z',
    '2026-12-31T23:59:59Z',
  ]) {
    it(`antesDe=${instante} responde 200`, async () => {
      const res = await listarIngresosCrudo(ctx, A().t.cajero, consulta(instante));
      expect(res.status).toBe(200);
    });
  }

  it('antesDe=<instante real>_<id> responde 200', async () => {
    const res = await listarIngresosCrudo(
      ctx,
      A().t.cajero,
      consulta(`2026-04-30T10:00:00.000Z_${randomUUID()}`),
    );
    expect(res.status).toBe(200);
  });
});
