// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 8a, falla F4 (criterios 20 y 54): el pedido por teléfono exime los límites del
// pedido web (horario, mínimo, `recibePedidosWeb`, tope de pendientes) pero NO la modalidad: la lista de exenciones del
// criterio 54 no la nombra. Un `POST /pedidos` con `tipo: 'ENVIO'` en una sucursal sin envío activado, o con `tipo:
// 'RECOJO'` en una sin recojo activado, responde 422 `MODALIDAD_NO_DISPONIBLE`, igual que el pedido web, y no guarda
// nada. Cuando la modalidad sí está activada, el mismo cuerpo se registra (201).
// Hoy falla: el pedido por teléfono responde 201 sin mirar la modalidad.
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  configDeEjemplo,
  cuerpoT1,
  cuerpoW2,
  esperarError,
  exigirEstado,
  guardarDelivery,
  huellaDePedidos,
  prepararMundo,
  registrarPorTelefono,
  s1,
  ventanaNueva,
  type AppInventario,
  type Libre,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let w: MundoDelivery;

beforeAll(async () => {
  ctx = await arrancarDelivery({ poolMax: 5 });
  admin = await abrirCliente('admin');
  w = await prepararMundo(ctx);
});

afterAll(async () => {
  await w?.cierres.cerrarTodo().catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
});

beforeEach(async () => {
  await ventanaNueva(w);
  await normalizar(w.A.base, admin);
});

/** Configura S1 con los cambios dados, corre `hacer` y vuelve a la configuración de ejemplo. */
async function conConfiguracion(cambios: Libre, hacer: () => Promise<void>): Promise<void> {
  const lugar = s1(w.A);
  await guardarDelivery(
    ctx,
    w.A.base.t.admin,
    lugar.sucursalId,
    configDeEjemplo(w.A.delivery, cambios),
  );
  try {
    await hacer();
  } finally {
    await guardarDelivery(ctx, w.A.base.t.admin, lugar.sucursalId, configDeEjemplo(w.A.delivery));
  }
}

describe('F4 · el pedido por teléfono exige que la modalidad esté activada (criterio 54, precisión de la ronda 1)', () => {
  it('ENVIO con el envío apagado es 422 MODALIDAD_NO_DISPONIBLE y no guarda nada; con el envío activado, el mismo cuerpo se registra', async () => {
    const cuerpo = cuerpoT1(w.A);
    await conConfiguracion({ envio: false }, async () => {
      const antes = await huellaDePedidos(admin, w.A.empresaId);
      const res = await registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo);
      esperarError(res, 422, 'MODALIDAD_NO_DISPONIBLE');
      expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    });
    // Con la modalidad activada el mismo pedido sí se registra: lo único que lo frenaba era la modalidad.
    exigirEstado(
      await registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo),
      201,
      'el mismo pedido con el envío activado',
    );
  });

  it('RECOJO con el recojo apagado es 422 MODALIDAD_NO_DISPONIBLE y no guarda nada; con el recojo activado, el mismo cuerpo se registra', async () => {
    const cuerpo = cuerpoW2(w.A);
    await conConfiguracion({ recojo: false }, async () => {
      const antes = await huellaDePedidos(admin, w.A.empresaId);
      const res = await registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo);
      esperarError(res, 422, 'MODALIDAD_NO_DISPONIBLE');
      expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    });
    exigirEstado(
      await registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo),
      201,
      'el mismo pedido con el recojo activado',
    );
  });
});
