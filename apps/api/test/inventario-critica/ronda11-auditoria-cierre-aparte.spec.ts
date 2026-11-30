// spec: 007-inventario (pruebas protegidas)
//
// Ronda 11 de ataque adversarial contra 7a (ruta crítica P4), falla 2 (criterios 36, 56 y 57): la auditoría del agotado que
// registra el cierre aparte (`marcar_agotado`) queda con el `sesion_id` de la sesión HTTP que disparó la operación (el mozo). Plan,
// "Decisiones tras la ronda 11": dentro de la transacción independiente el actor es el sistema (`sistema:cierre-porciones`) y la
// auditoría se registra con `sesion_id: null`, igual que la del barrido: el mismo cierre no debe verse distinto en la auditoría
// según lo haya registrado el barrido o una venta rechazada, ni mezclar una acción del sistema con la sesión de una persona.
// Caso: dos porciones con la carga del día anterior. Un envío del mozo que pide la primera se rechaza y el cierre aparte la deja
// agotada; el barrido cierra la segunda. Las dos filas `marcar_agotado` deben ser indistinguibles salvo el producto, y la del cierre
// aparte debe tener `sesion_id` y `actor_usuario_id` nulos y `actor_sistema` `sistema:cierre-porciones`.
// Hoy falla: la fila del cierre aparte conserva el `sesion_id` del mozo.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearWorker, type WorkerEnvios } from '../../src/crear-worker';
import { EmpresasConsulta } from '../../src/modulos/plataforma';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  asentar,
  cargarOk,
  crearMundo,
  enviarCrudo,
  esperarError,
  SISTEMA_CIERRE,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';
import { simpleDeRonda4 } from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let admin: Client;
let ctx: AppInventario;
let mundo: Mundo;
let worker: WorkerEnvios;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  // Una fecha propia: otros archivos comparten la base y su stock queda fuera del barrido de esta empresa.
  ctx = await arrancarInventario({
    puerto: 'real',
    poolMax: 5,
    inicio: '2026-09-07T10:00:00-05:00',
  });
  mundo = await crearMundo(ctx);
  worker = await crearWorker({
    reloj: ctx.reloj,
    publicadorEventos: ctx.publicador,
    inventario: 'real',
  });
  vi.spyOn(worker.contexto.get(EmpresasConsulta), 'ids').mockResolvedValue([A().empresaId]);
});
afterAll(async () => {
  await worker?.cerrar();
  await ctx?.cerrar();
  await admin?.end();
});

const COLUMNAS_COMPARABLES = [
  'empresa_id',
  'sucursal_id',
  'origen',
  'accion',
  'actor_usuario_id',
  'actor_superadministrador_id',
  'actor_sistema',
  'equipo_id',
  'autorizado_por_id',
  'autorizacion_id',
  'sesion_id',
  'motivo',
  'entidad',
  'detalle',
] as const;

const filaDeMarcarAgotado = async (productoId: string): Promise<Record<string, unknown>> => {
  const { rows } = await admin.query(
    `SELECT * FROM auditoria WHERE accion = 'marcar_agotado' AND entidad_id = $1`,
    [productoId],
  );
  expect(rows, `filas marcar_agotado de ${productoId}`).toHaveLength(1);
  return rows[0] as Record<string, unknown>;
};

describe('falla 2 · el agotado del cierre aparte se audita igual que el del barrido', () => {
  it('la fila marcar_agotado del cierre aparte tiene sesion_id null, actor sistema:cierre-porciones y es indistinguible de la del barrido', async () => {
    const porcionAparte = await simpleDeRonda4(A(), { tipoControlStock: 'PORCIONES' });
    const porcionBarrido = await simpleDeRonda4(A(), { tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [
      { productoId: porcionAparte, cantidad: 4 },
      { productoId: porcionBarrido, cantidad: 4 },
    ]);
    ctx.reloj.fijar('2026-09-08T05:10:00-05:00');
    await A().refrescarSesiones();

    // El envío del mozo se rechaza (con el cierre aplicado vale 0) y el cierre aparte deja la porción agotada.
    const envio = await enviarCrudo(A(), [
      { productoId: porcionAparte, modificadorIds: [], cantidad: 1 },
    ]);
    esperarError(envio, 422, 'STOCK_INSUFICIENTE');
    expect(await agotadoDe(admin, A().S1, porcionAparte)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    // El barrido cierra la otra.
    await worker.cierrePorciones.barrer();
    await asentar();
    expect(await agotadoDe(admin, A().S1, porcionBarrido)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });

    const deLaVenta = await filaDeMarcarAgotado(porcionAparte);
    const delBarrido = await filaDeMarcarAgotado(porcionBarrido);
    expect(deLaVenta).toMatchObject({
      sesion_id: null,
      actor_usuario_id: null,
      actor_sistema: SISTEMA_CIERRE,
    });
    for (const columna of COLUMNAS_COMPARABLES) {
      expect(deLaVenta[columna], columna).toEqual(delBarrido[columna]);
    }
  });
});
