// Historia 007, grupo C1 (criterios 1 y 2): pruebas del desarrollador (no protegidas) de las reglas de inventario de la
// sucursal. Los rechazos por rol de toda la sección, la clasificación de rutas y la auditoría exacta las cubren las
// pruebas protegidas de `inventario-critica/permisos-inventario.spec.ts`; aquí, la forma de las respuestas, el valor
// por defecto, el 404 de otra empresa, el no-op, la concurrencia y el comandero con y sin el módulo.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  arrancarCarta,
  asentar,
  esperarError,
  exigirEstado,
  INICIO_POR_DEFECTO,
} from '../carta-critica/fabrica-permisos-carta';
import {
  crearEscenarioCarta,
  llamar,
  sesionContrasena,
  type AppCarta,
  type EscenarioCarta,
} from '../carta/ayudas';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

let ctx: AppCarta;
let admin: Client;
let e: EscenarioCarta;
let adminA: string;
let adminB: string;

beforeAll(async () => {
  ctx = await arrancarCarta();
  admin = await abrirCliente('admin');
  e = await crearEscenarioCarta(ctx);
  adminA = await sesionContrasena(ctx, e.A.base.admin, null);
  adminB = await sesionContrasena(ctx, e.B.base.admin, null);
});

beforeEach(() => {
  ctx.reloj.fijar(INICIO_POR_DEFECTO);
  ctx.publicador.limpiar();
});

afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

const ruta = (sucursalId: string) => `/sucursales/${sucursalId}/inventario`;
const leer = (token: string, sucursalId: string) =>
  llamar(ctx, token, { metodo: 'get', ruta: ruta(sucursalId) });
const cambiar = (token: string, sucursalId: string, cuerpo: unknown) =>
  llamar(ctx, token, { metodo: 'patch', ruta: ruta(sucursalId), cuerpo });
const filasDeReglas = async (sucursalId: string) =>
  (
    await admin.query(
      `SELECT bloquear_unidades_sin_stock AS bloquear, creado_por_usuario_id
         FROM inventario_sucursal WHERE sucursal_id = $1`,
      [sucursalId],
    )
  ).rows;
const auditoria = async (sucursalId: string) =>
  (
    await admin.query(
      `SELECT * FROM auditoria
        WHERE empresa_id = $1 AND accion = 'configurar_inventario_sucursal' AND entidad_id = $2
        ORDER BY ocurrido_en, id`,
      [e.A.empresaId, sucursalId],
    )
  ).rows;

describe('criterio 1 · reglas de la sucursal', () => {
  it('sin fila guardada responde bloquearUnidadesSinStock false y GET no crea la fila', async () => {
    const res = await leer(adminA, e.A.S2);
    exigirEstado(res, 200, 'GET sin fila');
    expect(res.body).toEqual({ sucursalId: e.A.S2, bloquearUnidadesSinStock: false });
    expect(await filasDeReglas(e.A.S2)).toEqual([]);
  });

  it('PATCH guarda el valor, responde lo mismo y el siguiente GET lo ve', async () => {
    const res = await cambiar(adminA, e.A.S1, { bloquearUnidadesSinStock: true });
    exigirEstado(res, 200, 'PATCH');
    expect(res.body).toEqual({ sucursalId: e.A.S1, bloquearUnidadesSinStock: true });
    expect((await leer(adminA, e.A.S1)).body).toEqual({
      sucursalId: e.A.S1,
      bloquearUnidadesSinStock: true,
    });
    expect(await filasDeReglas(e.A.S1)).toEqual([
      { bloquear: true, creado_por_usuario_id: e.A.base.admin.id },
    ]);
    // La otra sucursal no cambia.
    expect((await leer(adminA, e.A.S2)).body.bloquearUnidadesSinStock).toBe(false);
  });

  it('deja una fila configurar_inventario_sucursal con el antes y el después; repetir no deja otra', async () => {
    const antes = (await auditoria(e.A.S1)).length;
    exigirEstado(await cambiar(adminA, e.A.S1, { bloquearUnidadesSinStock: false }), 200, 'apagar');
    exigirEstado(
      await cambiar(adminA, e.A.S1, { bloquearUnidadesSinStock: false }),
      200,
      'repetir',
    );
    // El reloj de la prueba está quieto: el orden por hora no distingue las filas, se busca por contenido.
    const filas = await auditoria(e.A.S1);
    expect(filas).toHaveLength(antes + 1);
    const fila = filas.find(
      (f) =>
        (f.detalle as { despues: { bloquearUnidadesSinStock: boolean } }).despues
          .bloquearUnidadesSinStock === false,
    );
    expect(fila).toMatchObject({
      entidad: 'sucursal',
      entidad_id: e.A.S1,
      sucursal_id: e.A.S1,
      actor_usuario_id: e.A.base.admin.id,
    });
    expect(fila!.detalle).toEqual({
      antes: { bloquearUnidadesSinStock: true },
      despues: { bloquearUnidadesSinStock: false },
    });
  });

  it('un PATCH sin cambios sobre una sucursal sin fila (false) responde 200 y no audita', async () => {
    const antes = (await auditoria(e.A.S3!)).length;
    const res = await cambiar(adminA, e.A.S3!, { bloquearUnidadesSinStock: false });
    exigirEstado(res, 200, 'sin cambios');
    expect(res.body).toEqual({ sucursalId: e.A.S3, bloquearUnidadesSinStock: false });
    expect(await auditoria(e.A.S3!)).toHaveLength(antes);
  });

  it('diez cambios simultáneos al mismo valor dejan una sola fila de auditoría', async () => {
    const antes = (await auditoria(e.A.S2)).length;
    const respuestas = await Promise.all(
      Array.from({ length: 10 }, () => cambiar(adminA, e.A.S2, { bloquearUnidadesSinStock: true })),
    );
    for (const r of respuestas) exigirEstado(r, 200, 'concurrente');
    expect(await auditoria(e.A.S2)).toHaveLength(antes + 1);
    expect(await filasDeReglas(e.A.S2)).toHaveLength(1);
    exigirEstado(await cambiar(adminA, e.A.S2, { bloquearUnidadesSinStock: false }), 200, 'volver');
  });

  it('la entrada es estricta: booleano obligatorio, sin campos desconocidos ni empresaId', async () => {
    for (const cuerpo of [
      {},
      { bloquearUnidadesSinStock: 'sí' },
      { bloquearUnidadesSinStock: null },
      { bloquearUnidadesSinStock: true, sucursalId: e.A.S1 },
      { bloquearUnidadesSinStock: true, empresaId: e.A.empresaId },
    ]) {
      esperarError(await cambiar(adminA, e.A.S1, cuerpo), 400, 'DATOS_INVALIDOS');
    }
  });

  it('una sucursal de otra empresa o inexistente responde 404 con el mismo cuerpo, sin cambios', async () => {
    const antesDeB = await filasDeReglas(e.B.S1);
    const deB = await cambiar(adminA, e.B.S1, { bloquearUnidadesSinStock: true });
    const inexistente = await cambiar(adminA, randomUUID(), { bloquearUnidadesSinStock: true });
    expect(deB.status).toBe(404);
    expect(inexistente.status).toBe(404);
    expect(deB.body).toEqual(inexistente.body);
    expect((await leer(adminA, e.B.S1)).status).toBe(404);
    expect(await filasDeReglas(e.B.S1)).toEqual(antesDeB);
    // B puede configurar la suya sin ver la de A.
    exigirEstado(await cambiar(adminB, e.B.S1, { bloquearUnidadesSinStock: true }), 200, 'B');
    expect((await leer(adminA, e.A.S1)).body.bloquearUnidadesSinStock).toBe(false);
  });

  it('solo el Administrador: Supervisor, Cajero, Mozo y Cocina reciben 403 PROHIBIDO sin cambios ni auditoría', async () => {
    const antes = (await auditoria(e.A.S1)).length;
    for (const persona of [e.A.supervisor, e.A.cajero, e.A.mozo, e.A.cocina]) {
      const token = await sesionContrasena(ctx, persona, e.A.S1);
      esperarError(await leer(token, e.A.S1), 403, 'PROHIBIDO');
      esperarError(
        await cambiar(token, e.A.S1, { bloquearUnidadesSinStock: true }),
        403,
        'PROHIBIDO',
      );
    }
    expect((await leer(adminA, e.A.S1)).body.bloquearUnidadesSinStock).toBe(false);
    expect(await auditoria(e.A.S1)).toHaveLength(antes);
  });
});

describe('criterio 2 · reglas para el comandero', () => {
  const reglas = (token: string) =>
    llamar(ctx, token, { metodo: 'get', ruta: '/inventario/reglas' });

  async function cambiarPlanDeS1(modulos: readonly string[]): Promise<void> {
    const plan = await llamar(ctx, e.sa.token, {
      metodo: 'post',
      ruta: '/plataforma/planes',
      cuerpo: {
        codigo: `R-${randomUUID().slice(0, 8)}`,
        nombre: 'Plan de prueba de reglas',
        diasGracia: 7,
        modulos,
        porDefecto: false,
        activo: true,
        motivo: 'Plan de prueba de reglas de inventario',
      },
    });
    exigirEstado(plan, 201, 'crear el plan');
    const suscripcion = e.A.base.suscripciones[e.A.S1];
    const cambio = await llamar(ctx, e.sa.token, {
      metodo: 'patch',
      ruta: `/plataforma/suscripciones/${suscripcion!.id}`,
      cuerpo: { planId: plan.body.id, motivo: 'Cambio de plan de prueba de reglas' },
    });
    exigirEstado(cambio, 200, 'cambiar el plan');
  }

  it('responde la sucursal activa con controlActivo según el plan y la regla guardada', async () => {
    const mozo = await sesionContrasena(ctx, e.A.mozo, e.A.S1);
    exigirEstado(
      await cambiar(adminA, e.A.S1, { bloquearUnidadesSinStock: true }),
      200,
      'bloquear',
    );
    const conModulo = await reglas(mozo);
    exigirEstado(conModulo, 200, 'con módulo');
    expect(conModulo.body).toEqual({
      sucursalId: e.A.S1,
      controlActivo: true,
      bloquearUnidadesSinStock: true,
    });

    await cambiarPlanDeS1(['SALON', 'COCINA', 'CAJA']);
    const sinModulo = await reglas(mozo);
    exigirEstado(sinModulo, 200, 'sin módulo: sigue respondiendo');
    expect(sinModulo.body).toEqual({
      sucursalId: e.A.S1,
      controlActivo: false,
      bloquearUnidadesSinStock: true,
    });

    await cambiarPlanDeS1(['SALON', 'COCINA', 'CAJA', 'INVENTARIO']);
    expect((await reglas(mozo)).body.controlActivo).toBe(true);
    exigirEstado(
      await cambiar(adminA, e.A.S1, { bloquearUnidadesSinStock: false }),
      200,
      'desbloquear',
    );
    expect((await reglas(mozo)).body.bloquearUnidadesSinStock).toBe(false);
  });

  it('sin sucursal activa responde 409 SUCURSAL_NO_ELEGIDA', async () => {
    esperarError(await reglas(adminA), 409, 'SUCURSAL_NO_ELEGIDA');
  });

  it('Mozo, Cajero, Supervisor y Administrador lo leen; Cocina/Barra, 403 PROHIBIDO', async () => {
    for (const persona of [e.A.mozo, e.A.cajero, e.A.supervisor]) {
      exigirEstado(await reglas(await sesionContrasena(ctx, persona, e.A.S1)), 200, 'lectura');
    }
    exigirEstado(await reglas(await sesionContrasena(ctx, e.A.base.admin, e.A.S1)), 200, 'admin');
    esperarError(await reglas(await sesionContrasena(ctx, e.A.cocina, e.A.S1)), 403, 'PROHIBIDO');
    await asentar();
  });
});
