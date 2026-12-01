// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P1 (parte 2) · Referencias cruzadas entre empresas de las tablas nuevas de 008, por SQL (ruta crítica), criterio 83:
// con el contexto de A, insertar o actualizar una fila de A que apunte a una de B (una entrega o un `pedido_web` con
// orden o sucursal de B; una entrega con cliente de B; una dirección con cliente de B; una `delivery_sucursal` con
// sucursal o producto de B; una tarifa o un contador con sucursal de B; un `pedido_web` con usuario, equipo o sesión de B
// al confirmar o al rechazar) falla por la llave foránea compuesta, igual que con un id inexistente: mismo código 23503
// y misma restricción, y nunca un error de unicidad (que revelaría que la fila de B existe).
// Las filas se siembran por las rutas de la historia (nunca por SQL); la copia o el cambio de prueba se hace como
// `restaurante_api` con el contexto de A y el actor `prueba` fijados. Hoy las tablas no existen: fallan por eso.
import { randomBytes, randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enTransaccion, errorDe } from '../aislamiento/fabrica';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  prepararMundo,
  sembrarDelivery,
  type AppInventario,
  type MundoDelivery,
  type Sembrado,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let apiCliente: Client;

beforeAll(async () => {
  ctx = await arrancarDelivery({ poolMax: 2 });
  admin = await abrirCliente('admin');
  apiCliente = await abrirCliente('api');
});

afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
  await apiCliente?.end();
});

let sembradoPendiente: Promise<{ w: MundoDelivery; A: Sembrado; B: Sembrado }> | undefined;
function sembrado() {
  sembradoPendiente ??= (async () => {
    const w = await prepararMundo(ctx);
    const A = await sembrarDelivery(w, w.A, admin);
    const B = await sembrarDelivery(w, w.B, admin);
    return { w, A, B };
  })();
  return sembradoPendiente;
}

const ACTOR_DE_LA_COPIA = {
  creado_por_usuario_id: null,
  creado_por_equipo_id: null,
  creado_por_superadministrador_id: null,
  creado_por_sistema: 'prueba',
  actualizado_por_usuario_id: null,
  actualizado_por_equipo_id: null,
  actualizado_por_superadministrador_id: null,
  actualizado_por_sistema: 'prueba',
};

const fotoDe = async (tabla: string, empresaId: string) =>
  (
    await admin.query(
      `SELECT to_jsonb(t) AS fila FROM ${tabla} t WHERE empresa_id = $1 ORDER BY id::text`,
      [empresaId],
    )
  ).rows.map((f) => f.fila);

const comoApi = <T>(empresaId: string, fn: () => Promise<T>) =>
  enTransaccion(apiCliente, empresaId, fn);

type Tabla =
  | 'entrega'
  | 'pedido_web'
  | 'cliente_direccion'
  | 'delivery_sucursal'
  | 'tarifa_envio'
  | 'contador_pedido';
type Objetivo = 'orden' | 'sucursal' | 'cliente' | 'usuario' | 'equipo' | 'sesion' | 'producto';

interface Referencia {
  tabla: Tabla;
  columna: string;
  objetivo: Objetivo;
  /** Qué fila de A se cambia: la de un pedido confirmado, la de uno rechazado o cualquiera de la tabla. */
  fila: 'confirmado' | 'rechazado' | 'cualquiera';
}

/** Cada llave foránea compuesta de las tablas de 008 hacia otra tabla de empresa (y hacia `sucursal`). */
const REFERENCIAS: Referencia[] = [
  { tabla: 'entrega', columna: 'orden_id', objetivo: 'orden', fila: 'confirmado' },
  { tabla: 'entrega', columna: 'sucursal_id', objetivo: 'sucursal', fila: 'confirmado' },
  { tabla: 'entrega', columna: 'cliente_id', objetivo: 'cliente', fila: 'confirmado' },
  { tabla: 'pedido_web', columna: 'orden_id', objetivo: 'orden', fila: 'confirmado' },
  { tabla: 'pedido_web', columna: 'sucursal_id', objetivo: 'sucursal', fila: 'confirmado' },
  {
    tabla: 'pedido_web',
    columna: 'confirmado_por_usuario_id',
    objetivo: 'usuario',
    fila: 'confirmado',
  },
  {
    tabla: 'pedido_web',
    columna: 'confirmado_por_equipo_id',
    objetivo: 'equipo',
    fila: 'confirmado',
  },
  {
    tabla: 'pedido_web',
    columna: 'confirmado_por_sesion_id',
    objetivo: 'sesion',
    fila: 'confirmado',
  },
  {
    tabla: 'pedido_web',
    columna: 'rechazado_por_usuario_id',
    objetivo: 'usuario',
    fila: 'rechazado',
  },
  {
    tabla: 'pedido_web',
    columna: 'rechazado_por_equipo_id',
    objetivo: 'equipo',
    fila: 'rechazado',
  },
  {
    tabla: 'pedido_web',
    columna: 'rechazado_por_sesion_id',
    objetivo: 'sesion',
    fila: 'rechazado',
  },
  { tabla: 'cliente_direccion', columna: 'cliente_id', objetivo: 'cliente', fila: 'cualquiera' },
  { tabla: 'delivery_sucursal', columna: 'sucursal_id', objetivo: 'sucursal', fila: 'cualquiera' },
  {
    tabla: 'delivery_sucursal',
    columna: 'producto_envio_id',
    objetivo: 'producto',
    fila: 'cualquiera',
  },
  { tabla: 'tarifa_envio', columna: 'sucursal_id', objetivo: 'sucursal', fila: 'cualquiera' },
  { tabla: 'contador_pedido', columna: 'sucursal_id', objetivo: 'sucursal', fila: 'cualquiera' },
];

/** El id de B al que apunta la referencia cruzada. */
function deB(s: { w: MundoDelivery; A: Sembrado; B: Sembrado }, r: Referencia): string {
  const b = s.B;
  switch (r.objetivo) {
    case 'orden':
      return b.confirmadoId;
    case 'sucursal':
      return b.sucursalId;
    case 'cliente':
      return b.clienteId;
    case 'usuario':
      return b.usuarioId;
    case 'equipo':
      return b.equipoId;
    case 'sesion':
      return r.fila === 'rechazado' ? b.sesionRechazoId : b.sesionConfirmoId;
    case 'producto':
      return s.w.B.delivery;
  }
}

/** El `id` de la fila de A que se cambia o se copia. */
async function filaDeA(s: { A: Sembrado }, r: Referencia): Promise<string> {
  const ordenId =
    r.fila === 'rechazado' ? s.A.rechazadoId : r.fila === 'confirmado' ? s.A.confirmadoId : null;
  const consulta: Record<Tabla, [string, unknown[]]> = {
    entrega: [
      `SELECT id FROM entrega WHERE empresa_id = $1 AND orden_id = $2`,
      [s.A.empresaId, ordenId],
    ],
    pedido_web: [
      `SELECT id FROM pedido_web WHERE empresa_id = $1 AND orden_id = $2`,
      [s.A.empresaId, ordenId],
    ],
    cliente_direccion: [
      `SELECT id FROM cliente_direccion WHERE empresa_id = $1 AND cliente_id = $2 LIMIT 1`,
      [s.A.empresaId, s.A.clienteId],
    ],
    delivery_sucursal: [
      `SELECT id FROM delivery_sucursal WHERE empresa_id = $1 AND sucursal_id = $2`,
      [s.A.empresaId, s.A.sucursalId],
    ],
    tarifa_envio: [
      `SELECT id FROM tarifa_envio WHERE empresa_id = $1 AND sucursal_id = $2 LIMIT 1`,
      [s.A.empresaId, s.A.sucursalId],
    ],
    contador_pedido: [
      `SELECT id FROM contador_pedido WHERE empresa_id = $1 AND sucursal_id = $2 LIMIT 1`,
      [s.A.empresaId, s.A.sucursalId],
    ],
  };
  const [sql, parametros] = consulta[r.tabla];
  const { rows } = await admin.query<{ id: string }>(sql, parametros);
  expect(rows, `la fila de A en ${r.tabla}`).toHaveLength(1);
  return rows[0]!.id;
}

describe.each(REFERENCIAS)('criterio 83 · $tabla · $columna apunta a otra empresa', (r) => {
  it('actualizar una fila de A para que apunte a una de B falla por la llave foránea, igual que con un id inexistente, y no cambia la fila', async () => {
    const s = await sembrado();
    const origen = await filaDeA(s, r);
    const antes = await fotoDe(r.tabla, s.A.empresaId);
    const actualizar = (valor: string) =>
      apiCliente.query(
        `UPDATE ${r.tabla} SET ${r.columna} = $1 WHERE id = $2 AND empresa_id = $3`,
        [valor, origen, s.A.empresaId],
      );
    const cruzada = await comoApi(s.A.empresaId, () => errorDe(actualizar(deB(s, r))));
    const inexistente = await comoApi(s.A.empresaId, () => errorDe(actualizar(randomUUID())));
    expect(cruzada.code, cruzada.message).toBe('23503');
    expect(inexistente.code, inexistente.message).toBe('23503');
    expect(cruzada.constraint, 'llave foránea nombrada').toBeTruthy();
    expect(cruzada.constraint).toBe(inexistente.constraint);
    expect(await fotoDe(r.tabla, s.A.empresaId)).toEqual(antes);
  });
});

describe('criterio 83 · inserciones con una referencia cruzada', () => {
  it('cliente_direccion: una dirección de A con el cliente de B falla por la llave foránea (23503), como con un cliente inexistente; el control sin la referencia cruzada se inserta', async () => {
    const s = await sembrado();
    const origen = await filaDeA(s, {
      tabla: 'cliente_direccion',
      columna: 'cliente_id',
      objetivo: 'cliente',
      fila: 'cualquiera',
    });
    const copiar = (cliente: string | null) =>
      apiCliente.query(
        `INSERT INTO cliente_direccion
           SELECT (jsonb_populate_record(NULL::cliente_direccion, to_jsonb(x) || $1::jsonb)).*
             FROM cliente_direccion x WHERE x.id = $2 AND x.empresa_id = $3`,
        [
          JSON.stringify({
            id: randomUUID(),
            clave_normalizada: `copia-${randomBytes(4).toString('hex')}`,
            ...(cliente === null ? {} : { cliente_id: cliente }),
            ...ACTOR_DE_LA_COPIA,
          }),
          origen,
          s.A.empresaId,
        ],
      );
    const control = await comoApi(s.A.empresaId, () => copiar(null));
    expect(control.rowCount).toBe(1);
    const cruzada = await comoApi(s.A.empresaId, () => errorDe(copiar(s.B.clienteId)));
    const inexistente = await comoApi(s.A.empresaId, () => errorDe(copiar(randomUUID())));
    expect(cruzada.code, cruzada.message).toBe('23503');
    expect(inexistente.code, inexistente.message).toBe('23503');
    expect(cruzada.constraint).toBe(inexistente.constraint);
  });

  it('tarifa_envio: una tarifa de A con la sucursal de B falla por la llave foránea (23503), como con una sucursal inexistente', async () => {
    const s = await sembrado();
    const origen = await filaDeA(s, {
      tabla: 'tarifa_envio',
      columna: 'sucursal_id',
      objetivo: 'sucursal',
      fila: 'cualquiera',
    });
    const copiar = (sucursal: string | null) =>
      apiCliente.query(
        `INSERT INTO tarifa_envio
           SELECT (jsonb_populate_record(NULL::tarifa_envio, to_jsonb(x) || $1::jsonb)).*
             FROM tarifa_envio x WHERE x.id = $2 AND x.empresa_id = $3`,
        [
          JSON.stringify({
            id: randomUUID(),
            distrito: 'Copia',
            distrito_normalizado: `copia-${randomBytes(4).toString('hex')}`,
            ...(sucursal === null ? {} : { sucursal_id: sucursal }),
            ...ACTOR_DE_LA_COPIA,
          }),
          origen,
          s.A.empresaId,
        ],
      );
    const control = await comoApi(s.A.empresaId, () => copiar(null));
    expect(control.rowCount).toBe(1);
    const cruzada = await comoApi(s.A.empresaId, () => errorDe(copiar(s.B.sucursalId)));
    const inexistente = await comoApi(s.A.empresaId, () => errorDe(copiar(randomUUID())));
    expect(cruzada.code, cruzada.message).toBe('23503');
    expect(inexistente.code, inexistente.message).toBe('23503');
    expect(cruzada.constraint).toBe(inexistente.constraint);
  });
});

describe('criterio 83 · el rechazo no revela a B', () => {
  it('ningún mensaje de error de las referencias cruzadas trae ids ni nombres de la empresa B', async () => {
    const s = await sembrado();
    const secretos = [
      s.B.empresaId,
      s.B.sucursalId,
      s.B.pendienteId,
      s.B.confirmadoId,
      s.B.rechazadoId,
      s.B.clienteId,
      s.B.usuarioId,
      s.B.equipoId,
      s.B.sesionConfirmoId,
      s.B.sesionRechazoId,
      s.w.B.delivery,
    ];
    const fallos: string[] = [];
    for (const r of REFERENCIAS) {
      const origen = await filaDeA(s, r);
      const error = await comoApi(s.A.empresaId, () =>
        errorDe(
          apiCliente.query(
            `UPDATE ${r.tabla} SET ${r.columna} = $1 WHERE id = $2 AND empresa_id = $3`,
            [deB(s, r), origen, s.A.empresaId],
          ),
        ),
      );
      const texto = JSON.stringify([error.message, error.detail, error.hint]);
      // El valor que escribió el atacante puede aparecer en el mensaje ("Key (x)=(…) is not present"); lo que no puede
      // aparecer es otro dato de B.
      for (const secreto of secretos) {
        if (secreto !== deB(s, r) && texto.includes(secreto)) {
          fallos.push(`${r.tabla}.${r.columna}: el error nombra ${secreto}`);
        }
      }
    }
    expect(fallos).toEqual([]);
  });
});
