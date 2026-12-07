// Historia 009, entrega 9a (no protegida) · observación O2 de la ronda 2 de ataque, criterio 40: el `usuarioId` del
// reporte de control es el mismo filtro escrito en minúsculas o en mayúsculas. El cursor de la página 1 pedida con una
// escritura sirve para la página 2 pedida con la otra (antes respondía 400 "El cursor no es válido").
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { reporteControlSchema } from '@restaurante/contratos';
import { PIN_PEPPER_LOCAL, type Entorno } from '../../src/config/entorno';
import { CursorDeReportes, huellaDeFiltro } from '../../src/modulos/reportes/cursor';
import { admin } from '../caja-critica/fabrica-caja';
import {
  cerrarAdmin,
  leer,
  Mundo,
  pedir,
  RUTAS_9A,
  type Consulta,
} from '../reportes-critica/fabrica-reportes';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const EVENTOS = 120;
const DIA = '2026-12-01';
const RANGO = { desde: DIA, hasta: DIA };

let m: Mundo;
let ana: string;

beforeAll(async () => {
  m = await Mundo.crear();
  ana = m.persona('A', 'ana').id;
  const cliente = await admin();
  // Con los disparadores apagados (la trazabilidad exige un actor de transacción), como la prueba de medición.
  await cliente.query('SET session_replication_role = replica');
  await cliente.query(
    `INSERT INTO auditoria
       (empresa_id, sucursal_id, ocurrido_en, origen, accion, actor_usuario_id, motivo, entidad, entidad_id, detalle)
     SELECT $1::uuid, $2::uuid, (($3::date + time '08:00') AT TIME ZONE 'America/Lima') + g * interval '1 minute',
            'empresa', 'aplicar_descuento', $4::uuid, 'Cliente frecuente', 'orden', gen_random_uuid(),
            jsonb_build_object('ordenId', gen_random_uuid(), 'itemId', NULL, 'nombre', NULL, 'monto', '3.50')
       FROM generate_series(1, ${EVENTOS}) g`,
    [m.A.id, m.A.S1, DIA, ana],
  );
  await cliente.query('SET session_replication_role = DEFAULT');
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

async function control(consulta: Consulta) {
  const token = await m.tok('A', 'admin', 'S1');
  const res = await pedir(m.ctx, token, RUTAS_9A.control, consulta);
  return { res, estado: res.status };
}

describe('criterio 40 · el cursor no distingue mayúsculas en usuarioId', () => {
  it('la página 1 con el UUID en minúsculas y la página 2 en mayúsculas es el mismo filtro', async () => {
    const primera = await control({ ...RANGO, usuarioId: ana.toLowerCase() });
    expect(primera.estado).toBe(200);
    const p1 = leer(primera.res, reporteControlSchema, 'control, página 1');
    expect(p1.eventos).toHaveLength(50);
    expect(p1.siguiente).not.toBeNull();

    const segunda = await control({
      ...RANGO,
      usuarioId: ana.toUpperCase(),
      cursor: p1.siguiente!,
    });
    expect(segunda.estado).toBe(200);
    const p2 = leer(segunda.res, reporteControlSchema, 'control, página 2');
    expect(p2.eventos).toHaveLength(50);
    const vistos = new Set([...p1.eventos, ...p2.eventos].map((e) => e.id));
    expect(vistos.size).toBe(100);
  });

  it('la página 1 en mayúsculas y la página 2 en minúsculas también', async () => {
    const primera = await control({ ...RANGO, usuarioId: ana.toUpperCase() });
    expect(primera.estado).toBe(200);
    const p1 = leer(primera.res, reporteControlSchema, 'control, página 1');
    expect(p1.siguiente).not.toBeNull();

    const segunda = await control({
      ...RANGO,
      usuarioId: ana.toLowerCase(),
      cursor: p1.siguiente!,
    });
    expect(segunda.estado).toBe(200);
    const p2 = leer(segunda.res, reporteControlSchema, 'control, página 2');
    expect(p2.eventos.length).toBeGreaterThan(0);
    expect(p2.eventos.some((e) => p1.eventos.some((o) => o.id === e.id))).toBe(false);
  });

  it('otra persona es otro filtro: su cursor sigue respondiendo 400', async () => {
    const primera = await control({ ...RANGO, usuarioId: ana.toUpperCase() });
    const p1 = leer(primera.res, reporteControlSchema, 'control, página 1');
    const carlos = m.persona('A', 'carlos').id;
    const otra = await control({ ...RANGO, usuarioId: carlos, cursor: p1.siguiente! });
    expect(otra.estado).toBe(400);
  });
});

describe('huella del cursor · los UUID van en minúsculas', () => {
  const E = 'AAAAAAAA-1111-4111-8111-111111111111';
  const S = 'BBBBBBBB-2222-4222-8222-222222222222';
  const U = 'CCCCCCCC-3333-4333-8333-333333333333';
  const base = {
    lista: 'control' as const,
    empresaId: E,
    sucursalIds: [S],
    desde: DIA,
    hasta: DIA,
    usuarioId: U,
  };

  it('empresa, sucursales y usuario dan la misma huella en mayúsculas o minúsculas', () => {
    expect(
      huellaDeFiltro({
        ...base,
        empresaId: E.toLowerCase(),
        sucursalIds: [S.toLowerCase()],
        usuarioId: U.toLowerCase(),
      }),
    ).toBe(huellaDeFiltro(base));
  });

  it('un cursor firmado con el usuario en mayúsculas verifica con el mismo en minúsculas', () => {
    const cursores = new CursorDeReportes({ PIN_PEPPER: PIN_PEPPER_LOCAL } as unknown as Entorno);
    const posicion = { instante: '2026-12-01T13:00:00.000Z', id: 'a'.repeat(8) };
    const cursor = cursores.firmar(base, posicion);
    expect(cursores.verificar(cursor, { ...base, usuarioId: U.toLowerCase() })).toEqual(posicion);
  });
});
