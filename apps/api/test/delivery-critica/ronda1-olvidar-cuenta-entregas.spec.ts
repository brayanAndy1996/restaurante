// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 8a, falla F3 (criterios 71, 72 y 79; plan, "Decisiones tras la ronda 1"):
// `DELETE /clientes/:id` deja una fila de auditoría `olvidar_cliente` con `{ clienteId, entregas }`, donde `entregas` es
// cuántas entregas quedan con `cliente_id` nulo por ese borrado (la base las deja huérfanas con `ON DELETE SET NULL`). Si
// el borrado se cruza con una confirmación que está por asignarle otra entrega a ese mismo cliente, la cuenta no puede
// ser menor que lo que el borrado deja huérfano: el conteo se tomaba con una lectura libre antes del `DELETE`, y la
// confirmación se colaba entre la cuenta y el borrado.
//
// Reproducción determinista: un cliente aparte retiene `FOR UPDATE` la fila del cliente. La confirmación (que reconoce o
// actualiza la ficha del cliente de ese teléfono y le asigna la entrega) llega primero y espera esa fila; después entra
// el `DELETE`, que cuenta y espera la misma fila detrás de ella. Al soltar el cliente aparte, la confirmación asigna su
// entrega y el `DELETE` borra al cliente con las dos entregas asignadas: la auditoría debe decir 2.
//
// Lo que se afirma no depende de quién obtenga primero la fila (los dos órdenes son legítimos): la auditoría dice
// exactamente cuántas de las dos entregas quedaron con `cliente_id` nulo por el borrado. Con la confirmación primero, ese
// número es 2; con el borrado primero, la confirmación crea otra ficha y es 1.
// Hoy falla: la auditoría dice 1 y el borrado dejó huérfanas 2.
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  auditoriaDe,
  buscarCliente,
  celularNuevo,
  confirmar,
  crearOk,
  cuerpoT1,
  cuerpoW1,
  exigirEstado,
  llamar,
  lineasTalCual,
  prepararMundo,
  registrarPorTelefono,
  s1,
  ventanaNueva,
  type AppInventario,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let externo: Client;
let w: MundoDelivery;

const dormir = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

beforeAll(async () => {
  admin = await abrirCliente('admin');
  externo = await abrirCliente('admin');
  // Varias conexiones: la confirmación y el borrado deben estar a la vez dentro de sus transacciones.
  ctx = await arrancarDelivery({ poolMax: 6 });
  w = await prepararMundo(ctx);
});

afterAll(async () => {
  await externo?.query('ROLLBACK').catch(() => undefined);
  await w?.cierres.cerrarTodo().catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await externo?.end();
});

beforeEach(async () => {
  await ventanaNueva(w);
  await normalizar(w.A.base, admin);
});

describe('F3 · olvidar a un cliente cuenta todas las entregas que deja huérfanas, también si se cruza con una confirmación', () => {
  it('una ficha con una entrega, una confirmación que le asigna otra y el DELETE a la vez: la auditoría cuenta las entregas que quedaron con cliente_id nulo', async () => {
    const telefono = celularNuevo();
    // La primera entrega: un pedido por teléfono con consentimiento (crea la ficha y le asigna la entrega).
    const primero = cuerpoT1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono } });
    exigirEstado(
      await registrarPorTelefono(ctx, w.A.base.t.cajero, primero),
      201,
      'el primer pedido',
    );
    const ficha = await buscarCliente(ctx, w.A.base.t.cajero, telefono);
    exigirEstado(ficha, 200, 'la ficha del cliente');
    const clienteId = ficha.body.id as string;

    // La segunda: un pedido web del mismo teléfono, pendiente (crear no toca la ficha).
    await ventanaNueva(w);
    const segundoCuerpo = cuerpoW1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono } });
    const segundo = await crearOk(ctx, s1(w.A), segundoCuerpo);

    const t = w.A.base.t;
    const antes = (await auditoriaDe(admin, w.A.empresaId, 'olvidar_cliente')).length;

    await externo.query('BEGIN');
    await externo.query('SELECT id FROM cliente WHERE id = $1 FOR UPDATE', [clienteId]);
    try {
      // La confirmación llega primero y espera la ficha (la reconoce y le asigna la entrega).
      const confirmacion = confirmar(ctx, t.cajero, segundo.id, {
        lineas: lineasTalCual(segundoCuerpo),
      }).then((r) => r);
      await dormir(2000);
      // El borrado llega después: cuenta y espera la misma fila detrás de la confirmación.
      const borrado = llamar(ctx, t.admin, {
        metodo: 'delete',
        ruta: `/clientes/${clienteId}`,
      }).then((r) => r);
      await dormir(2000);
      await externo.query('ROLLBACK');

      const [rc, rb] = await Promise.all([confirmacion, borrado]);
      expect(rc.status, `confirmar: ${rc.text}`).toBe(200);
      expect(rb.status, `borrar: ${rb.text}`).toBe(204);
    } finally {
      await externo.query('ROLLBACK').catch(() => undefined);
    }

    // El cliente de la ficha ya no existe y las entregas que tenían su id quedaron con `cliente_id` nulo.
    expect((await admin.query('SELECT 1 FROM cliente WHERE id = $1', [clienteId])).rows).toEqual(
      [],
    );
    const { rows } = await admin.query<{ orden_id: string; cliente_id: string | null }>(
      'SELECT orden_id, cliente_id FROM entrega WHERE orden_id = ANY($1::uuid[])',
      [[primero.id, segundo.id]],
    );
    expect(rows).toHaveLength(2);
    const huerfanas = rows.filter((f) => f.cliente_id === null).length;
    expect(huerfanas, 'entregas que el borrado dejó con cliente_id nulo').toBeGreaterThanOrEqual(1);

    const filas = await auditoriaDe(admin, w.A.empresaId, 'olvidar_cliente');
    expect(filas).toHaveLength(antes + 1);
    expect(filas.at(-1)!.detalle).toEqual({ clienteId, entregas: huerfanas });
  });
});
