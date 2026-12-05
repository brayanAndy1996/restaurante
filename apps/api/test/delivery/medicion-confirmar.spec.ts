// Historia 008, grupo C3 (T12) · medición del desarrollador (no protegida) de `plan.md` "Riesgos": confirmar un pedido web de
// 30 líneas contra la cota del envío de 004 (menos de 1 s en local, con el puerto real de inventario). Confirmar = el envío
// de 004 con 30 líneas distintas (15 `PORCIONES` y 15 `UNIDADES`, 500 de stock cada una) + el cargo de envío + el ticket del
// pedido en la impresora de caja + las escrituras de `pedido_web` y `entrega`. 10 medidas tras 3 de calentamiento. Escribe
// el resultado en la salida de la prueba; la medición de la fecha va anotada en `plan.md`.
import { appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fijarSaldos } from '../inventario-critica/fabrica-inventario';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { contarConsultas } from '../pedidos/ayudas-pedidos';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  celularNuevo,
  comoCaja,
  confirmar,
  contar,
  crearOk,
  exigirEstado,
  ponerImpresoraDeCaja,
  prepararMundo,
  s1,
  ventanaNueva,
  type AppInventario,
  type MundoDelivery,
} from '../delivery-critica/fabrica-delivery';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

const LINEAS = 30;
const CALENTAMIENTO = 3;
const MEDIDAS = 10;
/** La cota local del envío de 004 (medida en 007, T10: promedio 182,5 ms con 50 líneas). */
const COTA_MS = 1000;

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

describe('confirmar un pedido web de 30 líneas con el puerto real de inventario', () => {
  it('cumple la cota local del envío de 004 (menos de 1 s)', async () => {
    const carta = w.A.base.carta;
    const productos: string[] = [];
    for (let i = 0; i < LINEAS; i += 1) {
      const p = await crearEnCarta(
        w.A.base.ctx,
        w.A.base.t.admin,
        '/carta/productos',
        simpleNuevo(carta, {
          nombre: `Plato de medición ${i} ${randomUUID().slice(0, 6)}`,
          precio: '3.00',
          tipoControlStock: i % 2 === 0 ? 'PORCIONES' : 'UNIDADES',
          ...(i % 2 === 0 ? { destinoSobrantes: 'MERMA' } : {}),
        }),
      );
      productos.push(p.id);
    }
    await fijarSaldos(
      w.A.base,
      Object.fromEntries(productos.map((id) => [id, 500])),
      'Stock de la medición',
    );
    await ponerImpresoraDeCaja(w, w.A, s1(w.A));

    const tiempos: number[] = [];
    for (let n = 0; n < CALENTAMIENTO + MEDIDAS; n += 1) {
      const cuerpo = {
        id: randomUUID(),
        tipo: 'ENVIO',
        lineas: productos.map((productoId) => ({ productoId, modificadorIds: [], cantidad: 1 })),
        cliente: { nombre: 'Rosa Quispe', telefono: celularNuevo() },
        entrega: {
          direccion: 'Av. Larco 345, dpto. 502',
          referencia: 'Frente al parque',
          distrito: 'Miraflores',
        },
        pago: { forma: 'EFECTIVO', pagaCon: '200.00' },
        consentimiento: true,
      };
      const p = await crearOk(ctx, s1(w.A), cuerpo);
      const inicio = performance.now();
      const res = await confirmar(ctx, w.A.base.t.cajero, p.id, {
        lineas: productos.map((_, posicion) => ({ posicion, cantidad: 1 })),
      });
      const ms = performance.now() - inicio;
      exigirEstado(res, 200, `confirmar el pedido de ${LINEAS} líneas (medida ${n})`);
      expect(res.body.envio.items).toHaveLength(LINEAS);
      expect(res.body.pedido.cuenta.total).toBe('95.00'); // 30 × 3.00 + el envío de 5.00
      if (n >= CALENTAMIENTO) tiempos.push(ms);
      // Cada medida parte de un pedido pendiente nuevo; el reloj no avanza, así que nada vence.
      if ((n + 1) % 4 === 0) await ventanaNueva(w);
    }
    // Cuántas consultas hace una confirmación de 30 líneas (el envío de 004 lee la carta línea por línea: `plan.md` de 007).
    const ultimo = await crearOk(ctx, s1(w.A), {
      id: randomUUID(),
      tipo: 'ENVIO',
      lineas: productos.map((productoId) => ({ productoId, modificadorIds: [], cantidad: 1 })),
      cliente: { nombre: 'Rosa Quispe', telefono: celularNuevo() },
      entrega: {
        direccion: 'Av. Larco 345',
        referencia: 'Frente al parque',
        distrito: 'Miraflores',
      },
      pago: { forma: 'EFECTIVO', pagaCon: '200.00' },
      consentimiento: true,
    });
    const { consultas } = await contarConsultas(comoCaja(ctx) as never, () =>
      confirmar(ctx, w.A.base.t.cajero, ultimo.id, {
        lineas: productos.map((_, posicion) => ({ posicion, cantidad: 1 })),
      }),
    );
    const promedio = tiempos.reduce((a, b) => a + b, 0) / tiempos.length;
    const peor = Math.max(...tiempos);
    const resultado =
      `MEDICIÓN confirmar ${LINEAS} líneas (inventario real): promedio ${promedio.toFixed(1)} ms, peor caso ${peor.toFixed(1)} ms, ` +
      `${MEDIDAS} medidas tras ${CALENTAMIENTO} de calentamiento, ${consultas} consultas SQL\n`;
    // La salida de consola de las pruebas se silencia: con `MEDICION_SALIDA=/ruta` el resultado queda en ese archivo.
    if (process.env.MEDICION_SALIDA) appendFileSync(process.env.MEDICION_SALIDA, resultado);
    expect(promedio).toBeLessThan(COTA_MS);
    // Un envío por pedido, con su cargo de envío aparte, y el descuento de stock de las 30 líneas por pedido.
    const envios = await contar(admin, `SELECT 1 FROM envio WHERE empresa_id = $1`, [
      w.A.empresaId,
    ]);
    expect(envios).toBeGreaterThanOrEqual((CALENTAMIENTO + MEDIDAS) * 2);
  });
});
