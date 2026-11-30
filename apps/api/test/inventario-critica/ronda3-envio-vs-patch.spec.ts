// spec: 007-inventario (pruebas protegidas)
//
// Ronda 3 de ataque adversarial contra 7a (ruta crítica P2), falla 1 (criterios 12, 13, 21 y 27): el envío tiene la misma carrera
// con el `PATCH` de `tipoControlStock` que la ronda 2 cerró para las operaciones y el barrido. Plan, "Decisiones tras la ronda 3":
// el envío determina todos los productos que la comanda puede tocar (líneas, componentes, ligados y el propio combo) y toma el
// candado `FOR KEY SHARE` ascendente por id ANTES de leer el `tipoControlStock` de cada parte; así usa el tipo que tiene la carta
// cuando el candado se obtiene y no el que tenía cuando el envío arrancó.
//
// Reproducción determinista (como la de las rondas 1 y 2): un cliente aparte retiene `FOR UPDATE` la fila de un producto Z que el
// envío va a tocar, con un id menor que el del producto W cuyo tipo cambia. El envío queda esperando el candado de Z (que se toma
// primero por ser el de id menor); mientras espera llega el `PATCH` que cambia el tipo de W, que no tiene a nadie encima y
// confirma; se suelta Z y el envío sigue. Debe comportarse con el tipo NUEVO de W:
// - SIN_CONTROL -> PORCIONES: W tiene saldo 0 y el envío ya no puede venderlo (422 STOCK_INSUFICIENTE, nada se guarda);
// - PORCIONES -> UNIDADES: con la sucursal sin bloqueo de unidades, el envío avisa y vende aunque no alcance (201) y el saldo
//   queda negativo;
// - lo mismo cuando W es un componente de un combo (que además es el producto de id menor).
// Hoy falla: el envío leyó el tipo viejo antes de esperar el candado y vende (o rechaza) con él.
import { randomBytes, randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  cargarOk,
  crearMundo,
  enviarCrudo,
  esperarError,
  fallasDelKardex,
  huella,
  kardexDe,
  llamar,
  ordenNueva,
  saldoDe,
  type AppInventario,
  type LineaCuerpo,
  type Mundo,
  type MundoEmpresa,
  type Res,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let externo: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

/** Cuántas filas de auditoría de inventario y de agotados hay: lo que un envío rechazado no debe dejar. */
async function auditoriaDeInventario(): Promise<Record<string, number>> {
  const { rows } = await admin.query(
    `SELECT accion, count(*)::int AS n FROM auditoria
      WHERE empresa_id = $1
        AND accion IN ('ajustar_stock', 'registrar_merma', 'marcar_agotado', 'reactivar_agotado')
      GROUP BY accion`,
    [A().empresaId],
  );
  return Object.fromEntries((rows as { accion: string; n: number }[]).map((f) => [f.accion, f.n]));
}

const dormir = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

beforeAll(async () => {
  admin = await abrirCliente('admin');
  externo = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 6 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await externo?.query('ROLLBACK').catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await externo?.end();
});

async function simpleDe(tipoControlStock: string): Promise<string> {
  const p = await crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(c(), {
      nombre: `Envío ${randomBytes(4).toString('hex')}`,
      precio: '3.00',
      tipoControlStock,
    }),
  );
  return p.id;
}

/** Tres simples con el tipo dado, ordenados por id. Se usa el de id menor como Z y el de id mayor como W. */
async function dosOrdenados(tipoDeW: string): Promise<{ z: string; w: string }> {
  const candidatos = [
    await simpleDe('SIN_CONTROL'),
    await simpleDe('SIN_CONTROL'),
    await simpleDe('SIN_CONTROL'),
  ].sort();
  const z = candidatos[0]!;
  const w = candidatos[2]!;
  if (tipoDeW !== 'SIN_CONTROL') await cambiarTipo(w, tipoDeW);
  return { z, w };
}

const cambiarTipo = async (id: string, tipoControlStock: string): Promise<void> => {
  const res = await llamar(ctx, A().t.admin, {
    metodo: 'patch',
    ruta: `/carta/productos/${id}`,
    cuerpo: { tipoControlStock },
  });
  expect(res.status, res.text).toBe(200);
};

/**
 * Envía `lineas` con el producto `bloqueado` retenido `FOR UPDATE` por otro cliente; mientras el envío espera, cambia el tipo
 * de `productoACambiar` (que no está retenido) y suelta el producto. Devuelve la respuesta del envío y la del `PATCH`.
 */
async function envioContraPatch(
  lineas: LineaCuerpo[],
  bloqueado: string,
  productoACambiar: string,
  tipoNuevo: string,
): Promise<{ envio: Res & { ordenId: string }; patch: Res }> {
  const ordenId = await ordenNueva(A());
  await externo.query('BEGIN');
  await externo.query('SELECT id FROM producto WHERE id = $1 FOR UPDATE', [bloqueado]);
  try {
    const deElEnvio = enviarCrudo(A(), lineas, { ordenId });
    await dormir(1500);
    const deElPatch = llamar(ctx, A().t.admin, {
      metodo: 'patch',
      ruta: `/carta/productos/${productoACambiar}`,
      cuerpo: { tipoControlStock: tipoNuevo },
    }).then((r) => r);
    await dormir(1500);
    await externo.query('ROLLBACK');
    const [envio, patch] = await Promise.all([deElEnvio, deElPatch]);
    return { envio, patch };
  } finally {
    await externo.query('ROLLBACK').catch(() => undefined);
  }
}

const linea = (productoId: string, cantidad: number): LineaCuerpo => ({
  productoId,
  modificadorIds: [],
  cantidad,
});

describe('falla 1 · el envío usa el tipo de control que tiene la carta cuando toma el candado, no el de cuando arrancó', () => {
  it('SIN_CONTROL -> PORCIONES: el producto ya no se puede vender con saldo 0; responde 422 STOCK_INSUFICIENTE y no se guarda nada', async () => {
    const { z, w } = await dosOrdenados('SIN_CONTROL');
    const antes = await huella(admin, A().empresaId);
    const auditoriaAntes = await auditoriaDeInventario();
    const { envio, patch } = await envioContraPatch([linea(z, 1), linea(w, 1)], z, w, 'PORCIONES');
    expect(patch.status, `PATCH: ${patch.text}`).toBe(200);
    esperarError(envio, 422, 'STOCK_INSUFICIENTE');
    expect(envio.body.faltantes).toEqual([
      expect.objectContaining({ productoId: w, disponible: 0, pedido: 1 }),
    ]);
    // Se rechazó entero: ningún movimiento de ninguno de los dos productos y la huella de la empresa solo cambió por la orden
    // que abrió la prueba.
    expect(await kardexDe(admin, A().S1, w)).toEqual([]);
    expect(await kardexDe(admin, A().S1, z)).toEqual([]);
    const despues = await huella(admin, A().empresaId);
    // La auditoría en bruto no sirve: el montaje deja las suyas (el PATCH de la carrera y crear_mesa/crear_zona del helper
    // de la orden). Se compara todo lo demás y que el envío rechazado no dejó ninguna fila de inventario ni de agotados.
    const { orden: _o1, auditoria: _a1, ...sinRuido } = antes;
    const { orden: _o2, auditoria: _a2, ...sinRuidoDespues } = despues;
    expect(sinRuidoDespues).toEqual(sinRuido);
    expect(await auditoriaDeInventario()).toEqual(auditoriaAntes);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('PORCIONES -> UNIDADES: con la sucursal sin bloqueo de unidades el envío avisa y vende (201) aunque no alcance, y el saldo queda negativo', async () => {
    const { z, w } = await dosOrdenados('PORCIONES');
    await cargarOk(ctx, A().t.cocina, [{ productoId: w, cantidad: 2 }]);
    const { envio, patch } = await envioContraPatch([linea(z, 1), linea(w, 5)], z, w, 'UNIDADES');
    expect(patch.status, `PATCH: ${patch.text}`).toBe(200);
    expect(envio.status, `envío: ${envio.text}`).toBe(201);
    expect(await saldoDe(admin, A().S1, w)).toBe(-3);
    const ventas = (await kardexDe(admin, A().S1, w)).filter((f) => f.tipo === 'VENTA');
    expect(ventas.map((f) => [f.cantidad, f.saldo])).toEqual([[-5, -3]]);
    // Las unidades no se agotan solas (criterio 16).
    expect(await agotadoDe(admin, A().S1, w)).toBeNull();
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('SIN_CONTROL -> PORCIONES de un componente de combo (el combo es el producto retenido): el envío del combo responde 422 STOCK_INSUFICIENTE por el componente', async () => {
    // El componente W con el id mayor y un combo con un id menor que W: el combo es el primero en el orden de candados.
    const candidatos = [
      await simpleDe('SIN_CONTROL'),
      await simpleDe('SIN_CONTROL'),
      await simpleDe('SIN_CONTROL'),
    ].sort();
    const w = candidatos[2]!;
    let combo: string | null = null;
    for (let intento = 0; intento < 30 && combo === null; intento++) {
      const creado = await crearEnCarta(ctx, A().t.admin, '/carta/productos', {
        tipo: 'COMBO',
        nombre: `Combo envío ${randomUUID().slice(0, 8)}`,
        familiaId: c().familiaId,
        precio: '20.00',
        tipoControlStock: 'SIN_CONTROL',
        componentes: [{ productoId: w, cantidad: 1 }],
      });
      if (creado.id < w) combo = creado.id;
    }
    if (combo === null)
      throw new Error('No se logró un combo con id menor que el de su componente');

    const antes = await huella(admin, A().empresaId);
    const auditoriaAntes = await auditoriaDeInventario();
    const { envio, patch } = await envioContraPatch([linea(combo, 2)], combo, w, 'PORCIONES');
    expect(patch.status, `PATCH: ${patch.text}`).toBe(200);
    esperarError(envio, 422, 'STOCK_INSUFICIENTE');
    expect(envio.body.faltantes).toEqual([
      expect.objectContaining({ productoId: w, disponible: 0, pedido: 2 }),
    ]);
    expect(await kardexDe(admin, A().S1, w)).toEqual([]);
    const despues = await huella(admin, A().empresaId);
    // La auditoría en bruto no sirve: el montaje deja las suyas (el PATCH de la carrera y crear_mesa/crear_zona del helper
    // de la orden). Se compara todo lo demás y que el envío rechazado no dejó ninguna fila de inventario ni de agotados.
    const { orden: _o1, auditoria: _a1, ...sinRuido } = antes;
    const { orden: _o2, auditoria: _a2, ...sinRuidoDespues } = despues;
    expect(sinRuidoDespues).toEqual(sinRuido);
    expect(await auditoriaDeInventario()).toEqual(auditoriaAntes);
  });
});
