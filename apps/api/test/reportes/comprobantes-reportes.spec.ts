// Historia 009, entrega 9b (T28, no protegida): criterios 60, 61, 62 y 64 de `spec.md` (estado de los comprobantes del mes).
// - 60: forma y mes (por defecto el de Lima; uno inválido es 400).
// - 61: lo que cuenta (todos los comprobantes del mes, simulados incluidos y también en `simulados`; estados, tipos y
//   sumas frente a lo guardado; `alertas` con la regla del panel de 006).
// - 62: la cuota sale del consumo guardado de plataforma y del plan vigente; `excedente` = lo que pasa de la cuota.
// - 64: el enlace al panel es de la PWA; aquí solo se comprueba que el conteo de `alertas` coincide con el que ve el panel.
// Usa el mundo de reportes de 9b (`libro9b`) y solo rutas públicas; lo guardado se lee por SQL de solo lectura.
import { randomUUID } from 'node:crypto';
import { alertasRespuestaSchema, reporteComprobantesSchema } from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  api,
  cerrarAdmin,
  exigirEstado,
  filas,
  libro9b,
  MES_D,
  Mundo,
  pedir,
  RUTA_COMPROBANTES,
  sumarMontos,
  type Libre,
  type Libro9b,
  type Sucursal,
} from '../reportes-critica/fabrica-reportes';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

let m: Mundo;
let libro: Libro9b;

const ESTADOS = ['POR_ENVIAR', 'ENVIADO', 'ACEPTADO', 'RECHAZADO', 'ANULADO'] as const;

beforeAll(async () => {
  m = await Mundo.crear();
  libro = await libro9b(m);
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

const leer = async (
  quien: string,
  sucursal: Sucursal | null,
  consulta: Record<string, string> = {},
) => {
  const res = await pedir(m.ctx, await m.tok('A', quien, sucursal), RUTA_COMPROBANTES, consulta);
  exigirEstado(res, 200, `GET ${RUTA_COMPROBANTES}`);
  return reporteComprobantesSchema.parse(res.body);
};

/** Lo guardado: cantidad por estado, tipo, simulados y total por tipo de una sucursal en el mes. */
async function guardado(sucursalId: string, mes: string) {
  const r = await filas<{ estado: string; tipo: string; simulado: boolean; total: string }>(
    `SELECT estado, tipo, simulado, total::text AS total FROM comprobante
      WHERE empresa_id = $1 AND sucursal_id = $2 AND to_char(fecha_emision, 'YYYY-MM') = $3`,
    [m.A.id, sucursalId, mes],
  );
  const porEstado: Record<string, number> = Object.fromEntries(ESTADOS.map((e) => [e, 0]));
  const porTipo = new Map<string, { cantidad: number; totales: string[] }>();
  for (const f of r) {
    porEstado[f.estado] = (porEstado[f.estado] ?? 0) + 1;
    const t = porTipo.get(f.tipo) ?? { cantidad: 0, totales: [] };
    t.cantidad += 1;
    t.totales.push(f.total);
    porTipo.set(f.tipo, t);
  }
  return { porEstado, porTipo, simulados: r.filter((f) => f.simulado).length, cantidad: r.length };
}

describe('criterios 60 y 61 · forma y conteo', () => {
  it('cada sucursal del alcance cuenta lo guardado: estados, tipos con su suma, simulados y cantidad total', async () => {
    const r = await leer('admin', 'S1', { mes: MES_D });
    expect(r.mes).toBe(MES_D);
    const ids = r.sucursales.map((s) => s.sucursal.id);
    expect(ids).toEqual(
      expect.arrayContaining([m.A.sucursalId('S1'), m.A.sucursalId('S2'), m.A.sucursalId('S3')]),
    );
    let total = 0;
    for (const s of r.sucursales) {
      const g = await guardado(s.sucursal.id, MES_D);
      expect(s.porEstado, s.sucursal.nombre).toEqual(g.porEstado);
      expect(s.simulados, s.sucursal.nombre).toBe(g.simulados);
      expect(s.porTipo.map((t) => [t.tipo, t.cantidad]).sort(), s.sucursal.nombre).toEqual(
        [...g.porTipo].map(([tipo, v]) => [tipo, v.cantidad]).sort(),
      );
      for (const t of s.porTipo) expect(t.total).toBe(sumarMontos(g.porTipo.get(t.tipo)!.totales));
      total += g.cantidad;
    }
    expect(r.totales.cantidad).toBe(total);
    for (const e of ESTADOS) {
      expect(r.totales.porEstado[e], e).toBe(
        r.sucursales.reduce((suma, s) => suma + s.porEstado[e], 0),
      );
    }
    // Lo de S1 del libro de ejemplo: notas de crédito, reemisión y cambio a factura cuentan; los dos simulados, también.
    const s1 = r.sucursales.find((s) => s.sucursal.id === m.A.sucursalId('S1'))!;
    expect(s1.simulados).toBe(libro.simulados.length);
    expect(s1.porTipo.map((t) => t.tipo)).toEqual(
      expect.arrayContaining(['BOLETA', 'FACTURA', 'NOTA_CREDITO_BOLETA']),
    );
  });

  it('las sucursales del alcance sin el módulo REPORTES salen en sucursalesSinModulo (id y nombre), no en sucursales (criterio 5)', async () => {
    // S4 pasa a un plan sin REPORTES: queda fuera del consolidado y se avisa.
    await m.cambiarPlan('A', 'S4', [
      'SALON',
      'COCINA',
      'CAJA',
      'FACTURACION',
      'PEDIDOS_WEB',
      'INVENTARIO',
    ]);
    const consolidado = await leer('admin', 'S1', { mes: MES_D });
    const s4 = m.A.sucursalId('S4');
    expect(consolidado.sucursales.map((s) => s.sucursal.id)).not.toContain(s4);
    expect(consolidado.sucursalesSinModulo.map((s) => s.id)).toEqual([s4]);
    const nombre = (
      await filas<{ nombre: string }>('SELECT nombre FROM sucursal WHERE id = $1', [s4])
    )[0]!.nombre;
    expect(consolidado.sucursalesSinModulo[0]).toEqual({ id: s4, nombre });
    // Con sucursalId de una sucursal que sí tiene el módulo, la lista va vacía; el Supervisor tampoco ve otras sucursales.
    const deS2 = await leer('admin', 'S1', { mes: MES_D, sucursalId: m.A.sucursalId('S2') });
    expect(deS2.sucursalesSinModulo).toEqual([]);
    expect((await leer('supervisor', 'S1', { mes: MES_D })).sucursalesSinModulo).toEqual([]);
  });

  it('el Supervisor ve solo su sucursal; el Administrador puede limitar con sucursalId', async () => {
    const supervisor = await leer('supervisor', 'S1', { mes: MES_D });
    expect(supervisor.sucursales.map((s) => s.sucursal.id)).toEqual([m.A.sucursalId('S1')]);
    const s2 = await leer('admin', 'S1', { mes: MES_D, sucursalId: m.A.sucursalId('S2') });
    expect(s2.sucursales.map((s) => s.sucursal.id)).toEqual([m.A.sucursalId('S2')]);
    expect(s2.totales.cantidad).toBe((await guardado(m.A.sucursalId('S2'), MES_D)).cantidad);
  });

  it('por defecto el mes es el de Lima actual; un mes sin comprobantes sale en cero; uno inválido es 400', async () => {
    const porDefecto = await leer('admin', 'S1');
    expect(porDefecto.mes).toBe(MES_D);
    expect(porDefecto.totales.cantidad).toBeGreaterThan(0);
    const vacio = await leer('admin', 'S1', { mes: '2025-01' });
    expect(vacio.totales.cantidad).toBe(0);
    for (const s of vacio.sucursales) {
      expect(s.porTipo).toEqual([]);
      expect(Object.values(s.porEstado).every((n) => n === 0)).toBe(true);
    }
    for (const mes of ['2026-13', '2026-1', '2026', 'diciembre', '2026-12-01']) {
      const res = await pedir(m.ctx, await m.tok('A', 'admin', 'S1'), RUTA_COMPROBANTES, { mes });
      expect(res.status, mes).toBe(400);
      expect(res.body.codigo, mes).toBe('DATOS_INVALIDOS');
    }
  });

  it('solo lee: no escribe auditoría, idempotencia ni comprobantes', async () => {
    const contar = async () =>
      (
        await filas<{ n: number }>(
          `SELECT (SELECT count(*) FROM auditoria WHERE empresa_id = $1)::int
                + (SELECT count(*) FROM idempotencia WHERE empresa_id = $1)::int
                + (SELECT count(*) FROM comprobante WHERE empresa_id = $1)::int AS n`,
          [m.A.id],
        )
      )[0]!.n;
    const antes = await contar();
    await leer('admin', 'S1', { mes: MES_D });
    expect(await contar()).toBe(antes);
  });
});

describe('criterio 62 · cuota', () => {
  it('con el plan sin cuota, emitidos es lo consumido guardado, cuota null y excedente 0', async () => {
    const r = await leer('admin', 'S1', { mes: MES_D });
    for (const s of r.sucursales) {
      const guardadoDeConsumo = await filas<{ emitidos: number }>(
        `SELECT emitidos FROM consumo_comprobantes WHERE sucursal_id = $1 AND periodo = $2`,
        [s.sucursal.id, MES_D],
      );
      expect(s.cuota.emitidos, s.sucursal.nombre).toBe(guardadoDeConsumo[0]?.emitidos ?? 0);
      expect(s.cuota.plan.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(s.cuota.plan.nombre).not.toBe('');
      expect(s.cuota.cuota).toBeNull();
      expect(s.cuota.excedente).toBe(0);
    }
  });

  it('con un plan con cuota, el excedente es lo emitido que pasa de la cuota; sin pasar, 0', async () => {
    const antes = (await leer('admin', 'S1', { mes: MES_D })).sucursales.find(
      (s) => s.sucursal.id === m.A.sucursalId('S3'),
    )!;
    expect(antes.cuota.emitidos).toBeGreaterThanOrEqual(2);
    const cuota = antes.cuota.emitidos - 1;
    const plan = await api(m.ctx, m.esc.sa.token, 'post', '/plataforma/planes', {
      codigo: `Q-${randomUUID().slice(0, 8)}`,
      nombre: 'Plan con cuota',
      diasGracia: 7,
      modulos: ['SALON', 'COCINA', 'CAJA', 'FACTURACION', 'PEDIDOS_WEB', 'INVENTARIO', 'REPORTES'],
      cuotaComprobantesMes: cuota,
      porDefecto: false,
      activo: true,
      motivo: 'Plan con cuota de prueba',
    });
    exigirEstado(plan, 201, 'crear el plan con cuota');
    const suscripcion = m.A.base.suscripciones[m.A.sucursalId('S3')]!;
    const cambio = await api(
      m.ctx,
      m.esc.sa.token,
      'patch',
      `/plataforma/suscripciones/${suscripcion.id}`,
      { planId: plan.body.id, motivo: 'Cambio de plan con cuota' },
    );
    exigirEstado(cambio, 200, 'cambiar el plan de S3');

    const r = await leer('admin', 'S1', { mes: MES_D });
    const s3 = r.sucursales.find((s) => s.sucursal.id === m.A.sucursalId('S3'))!;
    expect(s3.cuota).toMatchObject({
      plan: { id: plan.body.id, nombre: 'Plan con cuota' },
      cuota,
      emitidos: antes.cuota.emitidos,
      excedente: 1,
    });
    // Las otras sucursales siguen con su plan sin cuota.
    const s1 = r.sucursales.find((s) => s.sucursal.id === m.A.sucursalId('S1'))!;
    expect(s1.cuota.excedente).toBe(0);
    expect(s1.cuota.cuota).toBeNull();
  });
});

describe('criterios 61 y 64 · alertas', () => {
  it('cuenta los comprobantes del mes con alerta vigente según la regla del panel: sin alerta al día y con la demora de media hora después', async () => {
    const antes = await leer('supervisor', 'S1', { mes: MES_D });
    const s1Antes = antes.sucursales[0]!;
    // Recién emitidos: el rechazado ya tiene su reemisión (sin alerta) y nada pasó de los 30 minutos.
    expect(s1Antes.porEstado.RECHAZADO).toBe(1);
    expect(s1Antes.alertas).toBe(0);

    // Una hora después, lo que sigue por enviar o enviado ya es una alerta de demora.
    await m.en('2026-12-03T13:30:00-05:00');
    const despues = (await leer('supervisor', 'S1', { mes: MES_D })).sucursales[0]!;
    expect(despues.alertas).toBeGreaterThanOrEqual(2);

    const panel = await api(
      m.ctx,
      await m.tok('A', 'supervisor', 'S1'),
      'get',
      '/facturacion/alertas',
    );
    exigirEstado(panel, 200, 'GET /facturacion/alertas (006)');
    const a = alertasRespuestaSchema.parse(panel.body as Libre);
    // La suma de las alertas del panel de 006 de la sucursal es la misma que cuenta el reporte del mes.
    expect(despues.alertas).toBe(a.rechazados + a.demorados + a.detenidos + a.sinConfiguracion);
  });
});
