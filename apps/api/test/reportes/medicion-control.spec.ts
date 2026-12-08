// Historia 009, entrega 9a (T13, no protegida) · T-medición de "Mediciones" de `plan.md`: el reporte de control con 10 000
// eventos de auditoría de una sucursal repartidos en los 93 días del rango máximo. La primera página debe responder en
// menos de 1 s (cada evento con su monto, solicitante y, uno de cada tres, autorizador).
//
// Los eventos se siembran como administrador y con los disparadores apagados (`session_replication_role = replica`: la
// trazabilidad exige un actor de transacción), con la forma que guardan 004 y 006 en el `detalle`. Además de medir,
// comprueba lo que se sabe de antemano: los totales cubren los 10 000 eventos (no solo la página) y recorrer las páginas
// con el cursor no repite ni pierde ninguno.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { reporteControlSchema } from '@restaurante/contratos';
import { ACCIONES_DE_CONTROL } from '@restaurante/dominio/reportes';
import { admin } from '../caja-critica/fabrica-caja';
import {
  cerrarAdmin,
  filas,
  leer,
  Mundo,
  pedir,
  RUTAS_9A,
  type Consulta,
} from '../reportes-critica/fabrica-reportes';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const EVENTOS = 10_000;
const PRIMER_DIA = '2026-09-01';
const ULTIMO_DIA = '2026-12-02';
const RANGO = { desde: PRIMER_DIA, hasta: ULTIMO_DIA };

let m: Mundo;

beforeAll(async () => {
  m = await Mundo.crear();
  const ana = m.persona('A', 'ana').id;
  const carlos = m.persona('A', 'carlos').id;
  const cliente = await admin();
  await cliente.query('SET session_replication_role = replica');
  // Un evento cada 13 minutos desde las 08:00 del 1 de septiembre (unos 90 días), las siete acciones por turnos, una de
  // cada tres con la clave de Carlos.
  await cliente.query(
    `INSERT INTO auditoria
       (empresa_id, sucursal_id, ocurrido_en, origen, accion, actor_usuario_id, autorizado_por_id, autorizacion_id,
        motivo, entidad, entidad_id, detalle)
     SELECT $1::uuid, $2::uuid,
            (($3::date + time '08:00') AT TIME ZONE 'America/Lima') + g * interval '13 minutes',
            'empresa', a.accion, $4::uuid,
            CASE WHEN g % 3 = 0 THEN $5::uuid END, CASE WHEN g % 3 = 0 THEN gen_random_uuid() END,
            'Medición', 'orden', gen_random_uuid(),
            CASE a.accion
              WHEN 'anular_item' THEN jsonb_build_object('ordenId', gen_random_uuid(), 'nombre', 'Lomo saltado',
                'cantidadAnulada', 1, 'totalAnulado', '28.00', 'destinoStock', 'VUELVE')
              WHEN 'anular_orden' THEN jsonb_build_object('mesas',
                jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'nombre', 'Mesa 4')),
                'totalAnulado', '37.00', 'destinoStock', 'MERMA')
              WHEN 'aplicar_descuento' THEN jsonb_build_object('ordenId', gen_random_uuid(), 'itemId', NULL,
                'nombre', NULL, 'monto', '3.50')
              WHEN 'quitar_descuento' THEN jsonb_build_object('ordenId', gen_random_uuid(), 'itemId', NULL,
                'nombre', NULL, 'monto', '3.50')
              WHEN 'aplicar_cortesia' THEN jsonb_build_object('ordenId', gen_random_uuid(), 'nombre', 'Gaseosa 1 L',
                'cantidad', 1, 'valorReferencial', '9.00')
              WHEN 'quitar_cortesia' THEN jsonb_build_object('ordenId', gen_random_uuid(), 'nombre', 'Gaseosa 1 L',
                'cantidad', 1, 'valorReferencial', '9.00')
              ELSE jsonb_build_object('numero', 'BC01-' || lpad(g::text, 8, '0'), 'total', '12.30')
            END
       FROM generate_series(1, ${EVENTOS}) g
       CROSS JOIN LATERAL (SELECT (ARRAY[${ACCIONES_DE_CONTROL.map((a) => `'${a}'`).join(', ')}])[1 + g % 7] AS accion) a`,
    [m.A.id, m.A.S1, PRIMER_DIA, ana, carlos],
  );
  await cliente.query('SET session_replication_role = DEFAULT');
  await cliente.query('ANALYZE auditoria');
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

/** Mide una petición y devuelve la respuesta y los milisegundos que tardó. */
async function medir(consulta: Consulta): Promise<{
  ms: number;
  res: Awaited<ReturnType<typeof pedir>>;
}> {
  const token = await m.tok('A', 'admin', 'S1');
  const inicio = performance.now();
  const res = await pedir(m.ctx, token, RUTAS_9A.control, consulta);
  return { ms: Math.round(performance.now() - inicio), res };
}

describe('T-medición · control con 10 000 eventos de auditoría (plan: primera página en menos de 1 s)', () => {
  it('la primera página responde en menos de 1 s y los totales cubren todos los eventos', async () => {
    const [fila] = await filas<{ n: string }>(
      `SELECT count(*)::text AS n FROM auditoria WHERE empresa_id = $1 AND accion = ANY($2::text[])`,
      [m.A.id, [...ACCIONES_DE_CONTROL]],
    );
    const n = fila!.n;
    expect(Number(n)).toBeGreaterThanOrEqual(EVENTOS);
    // Una petición calienta el plan y la caché de la base; se miden las tres siguientes.
    await medir(RANGO);
    const tiempos: number[] = [];
    let cuerpo = null as ReturnType<typeof reporteControlSchema.parse> | null;
    for (let i = 0; i < 3; i++) {
      const { ms, res } = await medir(RANGO);
      tiempos.push(ms);
      cuerpo = leer(res, reporteControlSchema, 'control, primera página');
    }
    console.log(`[T-medición] control con ${n} eventos, primera página: ${tiempos.join(', ')} ms`);
    const r = cuerpo!;
    expect(r.eventos).toHaveLength(50);
    expect(r.siguiente).not.toBeNull();
    expect(r.totales.reduce((s, t) => s + t.cantidad, 0)).toBe(Number(n));
    expect(Math.max(...tiempos)).toBeLessThan(1000);
  });

  it('recorrer las 200 páginas con el cursor da cada evento una vez, y la última responde en menos de 1 s', async () => {
    const vistos = new Set<string>();
    let cursor: string | null = null;
    let paginas = 0;
    let ultimoMs = 0;
    let mayorMs = 0;
    do {
      const { ms, res } = await medir({ ...RANGO, ...(cursor === null ? {} : { cursor }) });
      const r = leer(res, reporteControlSchema, 'control, página');
      for (const e of r.eventos) {
        expect(vistos.has(e.id), `evento repetido ${e.id}`).toBe(false);
        vistos.add(e.id);
      }
      cursor = r.siguiente;
      ultimoMs = ms;
      mayorMs = Math.max(mayorMs, ms);
      paginas++;
    } while (cursor !== null);
    console.log(
      `[T-medición] control: ${paginas} páginas, ${vistos.size} eventos, última página ${ultimoMs} ms, la más lenta ${mayorMs} ms`,
    );
    expect(vistos.size).toBeGreaterThanOrEqual(EVENTOS);
    expect(ultimoMs).toBeLessThan(1000);
  });
});
