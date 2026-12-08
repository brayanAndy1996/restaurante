// Historia 009, entrega 9a (T11, no protegida) · T-medición de "Mediciones" de `plan.md`: un consolidado de dos sucursales con
// 20 000 comprobantes en 93 días y los reportes de ventas sobre esos datos. Criterio 10: el resumen responde en menos de 3 s.
//
// Los datos se siembran copiando, como administrador y con los disparadores apagados (`session_replication_role = replica`),
// una boleta real de cada sucursal (con su orden, sus ítems, su cobro, su pago y sus líneas), así la API lee filas con la
// misma forma que las que escribe un cobro. Además de medir, comprueba lo que se puede saber de antemano: cada cobro copiado
// es de 69.20 en efectivo, así que los totales son exactos.
//
// Entrega 9c (T41): el último caso suma 1 000 notas de crédito sobre boletas sembradas de S1, 100 de ellas de un cambio a
// factura (con su factura de cambio), y mide otra vez el resumen consolidado: la condición de `notasDelRango` que deja fuera
// las notas del cambio busca una factura de cambio por nota del rango (criterio 78) y la meta sigue siendo menos de 3 s.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  reporteMozosSchema,
  reporteProductosSchema,
  reporteTurnosSchema,
  reporteVentasSchema,
} from '@restaurante/contratos';
import {
  cerrarAdmin,
  ejemplo,
  filas,
  leer,
  montoDe,
  Mundo,
  pedir,
  RUTAS_9A,
  type Ejemplo,
} from '../reportes-critica/fabrica-reportes';
import { admin } from '../caja-critica/fabrica-caja';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const POR_SUCURSAL = 10_000;
const DIAS = 93;
const PRIMER_DIA = '2026-09-01';
const ULTIMO_DIA = '2026-12-02';
/** Lo que cobra cada boleta copiada en céntimos: la cuenta C del ejemplo (`"69.20"`). */
const CENTIMOS_POR_BOLETA = 6920n;
const TOTAL_ESPERADO = montoDe(BigInt(2 * POR_SUCURSAL) * CENTIMOS_POR_BOLETA);

let m: Mundo;
let ej: Ejemplo;

/** Los nombres de las columnas de una tabla, en su orden. */
async function columnasDe(tabla: string): Promise<string[]> {
  const r = await filas<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
    [tabla],
  );
  return r.map((c) => c.column_name);
}

/**
 * Copia las filas de `tabla` que salen de `desde` (una consulta con alias `t` de la tabla y `s` del sembrado), cambiando
 * solo las columnas de `cambios`.
 */
async function copiar(
  tabla: string,
  desde: string,
  cambios: Record<string, string>,
): Promise<void> {
  const columnas = await columnasDe(tabla);
  const lista = columnas.join(', ');
  const valores = columnas.map((c) => cambios[c] ?? `t.${c}`).join(', ');
  await (await admin()).query(`INSERT INTO ${tabla} (${lista}) SELECT ${valores} ${desde}`);
}

/** Siembra `POR_SUCURSAL` boletas de una sucursal copiando la del ejemplo. */
async function sembrar(sucursal: string, plantillaComprobante: string): Promise<void> {
  const cliente = await admin();
  const [plantilla] = await filas<{ orden_id: string; cobro_id: string; serie_id: string }>(
    'SELECT orden_id, cobro_id, serie_id FROM comprobante WHERE id = $1',
    [plantillaComprobante],
  );
  const { orden_id: ordenId, cobro_id: cobroId, serie_id: serieId } = plantilla!;
  await cliente.query('DROP TABLE IF EXISTS sembrado');
  await cliente.query('DROP TABLE IF EXISTS sembrado_item');
  await cliente.query(
    `CREATE TABLE sembrado AS
       SELECT g, gen_random_uuid() AS orden_id, gen_random_uuid() AS cobro_id,
              gen_random_uuid() AS comprobante_id,
              ($1::date + (g % ${DIAS}))::date AS dia
         FROM generate_series(1, ${POR_SUCURSAL}) g`,
    [PRIMER_DIA],
  );
  await cliente.query(
    `CREATE TABLE sembrado_item AS
       SELECT s.g, i.item_id AS viejo, gen_random_uuid() AS nuevo
         FROM sembrado s
        CROSS JOIN (SELECT DISTINCT item_id FROM comprobante_linea
                     WHERE comprobante_id = $1 AND item_id IS NOT NULL) i`,
    [plantillaComprobante],
  );
  // Un número de comprobante por boleta copiada, lejos de los que usa el ejemplo y distinto en cada sucursal.
  const base = sucursal === 'S1' ? 1_000_000 : 2_000_000;

  await copiar('orden', `FROM orden t CROSS JOIN sembrado s WHERE t.id = '${ordenId}'`, {
    id: 's.orden_id',
  });
  await copiar(
    'item',
    `FROM item t JOIN sembrado_item si ON si.viejo = t.id JOIN sembrado s ON s.g = si.g`,
    { id: 'si.nuevo', orden_id: 's.orden_id' },
  );
  await copiar('cobro', `FROM cobro t CROSS JOIN sembrado s WHERE t.id = '${cobroId}'`, {
    id: 's.cobro_id',
    orden_id: 's.orden_id',
    comprobante_id: 's.comprobante_id',
  });
  await copiar('pago', `FROM pago t CROSS JOIN sembrado s WHERE t.cobro_id = '${cobroId}'`, {
    id: 'gen_random_uuid()',
    cobro_id: 's.cobro_id',
  });
  await copiar(
    'comprobante',
    `FROM comprobante t CROSS JOIN sembrado s WHERE t.id = '${plantillaComprobante}'`,
    {
      id: 's.comprobante_id',
      cobro_id: 's.cobro_id',
      orden_id: 's.orden_id',
      numero: `${base} + s.g`,
      dia_operativo: 's.dia',
      fecha_emision: 's.dia',
      emitido_en: `(s.dia + time '12:00') AT TIME ZONE 'America/Lima'`,
      serie_id: `'${serieId}'::uuid`,
    },
  );
  await copiar(
    'comprobante_linea',
    `FROM comprobante_linea t
       CROSS JOIN sembrado s
       LEFT JOIN sembrado_item si ON si.g = s.g AND si.viejo = t.item_id
      WHERE t.comprobante_id = '${plantillaComprobante}'`,
    {
      id: 'gen_random_uuid()',
      comprobante_id: 's.comprobante_id',
      item_id: 'si.nuevo',
    },
  );
  await cliente.query('DROP TABLE sembrado_item');
  await cliente.query('DROP TABLE sembrado');
}

beforeAll(async () => {
  m = await Mundo.crear();
  ej = await ejemplo(m);
  const cliente = await admin();
  // Como administrador y sin disparadores: la trazabilidad pide un actor y las llaves se verifican con lo que se copia.
  await cliente.query('SET session_replication_role = replica');
  await sembrar('S1', ej.comprobantesT1[0]!);
  await sembrar('S2', ej.comprobanteT2);
  await cliente.query('SET session_replication_role = DEFAULT');
  await cliente.query(
    'ANALYZE comprobante; ANALYZE comprobante_linea; ANALYZE cobro; ANALYZE pago; ANALYZE orden; ANALYZE item',
  );
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

const RANGO = { desde: PRIMER_DIA, hasta: ULTIMO_DIA };

/** Mide una petición y devuelve la respuesta y los milisegundos que tardó. */
async function medir(
  ruta: string,
  consulta: Record<string, string>,
): Promise<{ ms: number; res: Awaited<ReturnType<typeof pedir>> }> {
  const token = await m.tok('A', 'admin', 'S1');
  const inicio = performance.now();
  const res = await pedir(m.ctx, token, ruta, consulta);
  return { ms: Math.round(performance.now() - inicio), res };
}

describe('T-medición · 20 000 comprobantes de dos sucursales en 93 días (criterio 10)', () => {
  it('el resumen consolidado cuadra con lo sembrado y responde en menos de 3 s', async () => {
    // Una primera petición calienta el plan y la caché de la base; se mide la segunda y la mejor de tres.
    await medir(RUTAS_9A.resumen, RANGO);
    const tiempos: number[] = [];
    let cuerpo = null as ReturnType<typeof reporteVentasSchema.parse> | null;
    for (let i = 0; i < 3; i++) {
      const { ms, res } = await medir(RUTAS_9A.resumen, RANGO);
      tiempos.push(ms);
      cuerpo = leer(res, reporteVentasSchema, 'resumen consolidado');
    }
    console.log(`[T-medición] resumen consolidado de 20000 comprobantes: ${tiempos.join(', ')} ms`);
    const r = cuerpo!;
    expect(r.sucursales.length).toBeGreaterThanOrEqual(2);
    expect(r.ventas.cantidad).toBe(2 * POR_SUCURSAL);
    expect(r.ventas.total).toBe(TOTAL_ESPERADO);
    expect(r.ventas.porMedio[0]).toMatchObject({ medio: 'EFECTIVO', cantidad: 2 * POR_SUCURSAL });
    expect(r.porDia).toHaveLength(DIAS);
    expect(Math.min(...tiempos)).toBeLessThan(3000);
  });

  it('productos, mozos y turnos sobre los mismos datos responden en menos de 3 s', async () => {
    const productos = await medir(RUTAS_9A.productos, RANGO);
    const p = leer(productos.res, reporteProductosSchema, 'productos');
    const mozos = await medir(RUTAS_9A.mozos, RANGO);
    const z = leer(mozos.res, reporteMozosSchema, 'mozos');
    const turnos = await medir(RUTAS_9A.turnos, RANGO);
    leer(turnos.res, reporteTurnosSchema, 'turnos');
    console.log(
      `[T-medición] productos ${productos.ms} ms, mozos ${mozos.ms} ms, turnos ${turnos.ms} ms`,
    );
    expect(z.total).toBe(TOTAL_ESPERADO);
    expect(p.total).toBe(z.total);
    expect(productos.ms).toBeLessThan(3000);
    expect(mozos.ms).toBeLessThan(3000);
    expect(turnos.ms).toBeLessThan(3000);
  });

  it('9c: con 1 000 notas de crédito, 100 de ellas de un cambio a factura, el resumen consolidado sigue en menos de 3 s', async () => {
    const NOTAS = 1_000;
    const CAMBIOS = 100;
    const BASE_NOTAS = 3_000_000;
    const BASE_FACTURAS = 4_000_000;
    const cliente = await admin();
    await cliente.query('SET session_replication_role = replica');
    try {
      const columnas = await columnasDe('comprobante');
      const lista = columnas.join(', ');
      const copiaDe = (cambios: Record<string, string>): string =>
        columnas.map((c) => cambios[c] ?? `b.${c}`).join(', ');
      // Las primeras NOTAS boletas de S1 de la empresa A (numeradas desde 1 000 001; el filtro por empresa evita copiar las que
      // otro archivo fabrique con esos mismos números en la base compartida), cada una con una nota de anulación sin turno.
      await cliente.query(
        `INSERT INTO comprobante (${lista})
         SELECT ${copiaDe({
           id: 'gen_random_uuid()',
           tipo: "'NOTA_CREDITO_BOLETA'",
           cobro_id: 'NULL',
           orden_id: 'NULL',
           numero_parte: 'NULL',
           detalle_parte: 'NULL',
           turno_id: 'NULL',
           afecta_a_id: 'b.id',
           tipo_nota: "'ANULACION'",
           motivo_nota: "'Medición'",
           numero: `${BASE_NOTAS} + (b.numero - 1000000)`,
         })}
           FROM comprobante b
          WHERE b.empresa_id = '${m.A.id}' AND b.tipo = 'BOLETA' AND b.numero BETWEEN 1000001 AND ${1_000_000 + NOTAS}`,
      );
      // Las primeras CAMBIOS de ellas, además, tienen su factura de cambio (sin cobro, que reemplaza a la boleta).
      await cliente.query(
        `INSERT INTO comprobante (${lista})
         SELECT ${copiaDe({
           id: 'gen_random_uuid()',
           tipo: "'FACTURA'",
           cobro_id: 'NULL',
           orden_id: 'NULL',
           numero_parte: 'NULL',
           detalle_parte: 'NULL',
           reemplaza_a_id: 'b.id',
           motivo_reemplazo: "'CAMBIO_A_FACTURA'",
           numero: `${BASE_FACTURAS} + (b.numero - 1000000)`,
         })}
           FROM comprobante b
          WHERE b.empresa_id = '${m.A.id}' AND b.tipo = 'BOLETA' AND b.numero BETWEEN 1000001 AND ${1_000_000 + CAMBIOS}`,
      );
    } finally {
      await cliente.query('SET session_replication_role = DEFAULT');
    }
    await cliente.query('ANALYZE comprobante');

    await medir(RUTAS_9A.resumen, RANGO);
    const tiempos: number[] = [];
    let cuerpo = null as ReturnType<typeof reporteVentasSchema.parse> | null;
    for (let i = 0; i < 3; i++) {
      const { ms, res } = await medir(RUTAS_9A.resumen, RANGO);
      tiempos.push(ms);
      cuerpo = leer(res, reporteVentasSchema, 'resumen consolidado con notas');
    }
    console.log(
      `[T-medición 9c] resumen consolidado de 20000 comprobantes con ${NOTAS} notas (${CAMBIOS} de cambio): ${tiempos.join(', ')} ms`,
    );
    const r = cuerpo!;
    // Las notas del cambio no cuentan y las demás (900) sí; cada nota acredita lo que la boleta copiada (69.20).
    expect(r.ventas.cantidad).toBe(2 * POR_SUCURSAL);
    expect(r.ventas.total).toBe(TOTAL_ESPERADO);
    expect(r.notasCredito.cantidad).toBe(NOTAS - CAMBIOS);
    expect(r.notasCredito.total).toBe(montoDe(BigInt(NOTAS - CAMBIOS) * CENTIMOS_POR_BOLETA));
    expect(Math.min(...tiempos)).toBeLessThan(3000);
  });
});
