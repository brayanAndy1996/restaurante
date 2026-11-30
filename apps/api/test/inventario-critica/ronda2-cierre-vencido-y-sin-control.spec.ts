// spec: 007-inventario (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 7a (ruta crítica P2 y P4). Plan, "Decisiones tras la ronda 2 de ataque adversarial":
// - Falla 2 (criterios 35 y 36): un `PATCH` que saca a un producto de PORCIONES registra primero el cierre pendiente (su
//   movimiento `MERMA` de `CIERRE_DIA` con la fecha real de la hora de corte) y solo entonces limpia el día del saldo. Un cierre
//   que ya correspondía no puede desaparecer porque alguien cambió el tipo antes de que alguien tocara el producto.
// - Falla 3 (criterios 39, 40 y 42): un ajuste y una merma aceptan un producto `SIN_CONTROL` que tiene fila de stock (tuvo
//   control antes), para poder llevar su saldo a 0; uno que nunca tuvo control sigue dando 422 `REFERENCIA_INVALIDA`.
// Hoy fallan: el `PATCH` borra el cierre vencido sin registrarlo (el saldo reaparece completo) y el ajuste y la merma rechazan
// con 422 a un `SIN_CONTROL` que quedó con saldo.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  ajustarCrudo,
  ajustarOk,
  arrancarInventario,
  cargarOk,
  crearMundo,
  disponibles,
  esperarError,
  fallasDelKardex,
  fijarSaldos,
  filaDeStock,
  kardexDe,
  mermarCrudo,
  mermarOk,
  saldoDe,
  SISTEMA_CIERRE,
  type AppInventario,
  type FilaKardex,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

const cuadra = async () => expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

async function irA(iso: string): Promise<void> {
  ctx.reloj.fijar(iso);
  await A().refrescarSesiones();
}

async function productoNuevo(extra: Record<string, unknown>) {
  return crearEnCarta(
    ctx,
    A().t.admin,
    '/carta/productos',
    simpleNuevo(c(), { nombre: `Vencido ${randomUUID().slice(0, 8)}`, precio: '3.00', ...extra }),
  );
}

const cambiarTipo = (productoId: string, tipo: 'UNIDADES' | 'PORCIONES' | 'SIN_CONTROL') =>
  modificarEnCarta(ctx, A().t.admin, `/carta/productos/${productoId}`, {
    tipoControlStock: tipo,
  });

const forma = (f: FilaKardex) => [f.tipo, f.cantidad, f.saldo, f.origen, f.dia_operativo] as const;

// ===================================================================================================
// Falla 2 · el PATCH registra el cierre que ya correspondía
// ===================================================================================================

describe('falla 2 · un PATCH que saca al producto de PORCIONES no borra un cierre ya vencido sin registrarlo', () => {
  it.each([
    { tipo: 'UNIDADES' as const, dia3: '2026-11-03', dia4: '2026-11-04' },
    { tipo: 'SIN_CONTROL' as const, dia3: '2026-11-05', dia4: '2026-11-06' },
  ])(
    'carga de 5 el día $dia3 y PATCH a $tipo a las 05:02 del día $dia4, sin que nadie toque el producto: el kardex muestra el MERMA del cierre a la hora de corte y el saldo queda en 0',
    async ({ tipo, dia3, dia4 }) => {
      await irA(`${dia3}T10:00:00-05:00`);
      const p = await productoNuevo({ tipoControlStock: 'PORCIONES' });
      await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 5 }]);

      await irA(`${dia4}T05:02:00-05:00`);
      await cambiarTipo(p.id, tipo);

      const kardex = await kardexDe(admin, A().S1, p.id);
      expect(kardex.map(forma)).toEqual([
        ['CARGA', 5, 5, 'CARGA', dia3],
        ['MERMA', -5, 0, 'CIERRE_DIA', dia3],
      ]);
      expect(kardex[1]).toMatchObject({
        dia_cerrado: dia3,
        motivo: `Sobrantes del día ${dia3}`,
        creado_por_usuario_id: null,
        creado_por_sistema: SISTEMA_CIERRE,
      });
      // La hora de corte por defecto es las 05:00: el cierre lleva esa fecha y no la del PATCH.
      expect(kardex[1]!.fecha.toISOString()).toBe(new Date(`${dia4}T05:00:00-05:00`).toISOString());
      expect(await saldoDe(admin, A().S1, p.id)).toBe(0);
      expect((await filaDeStock(admin, A().S1, p.id))?.dia_saldo).toBeNull();
      // Ya no es una porción: el cierre no la deja agotada por el sistema.
      expect(await agotadoDe(admin, A().S1, p.id)).toBeNull();
      await cuadra();
    },
  );

  it('con destino DIA_SIGUIENTE el cierre no es una merma: el saldo pasa al día nuevo y se conserva al cambiar de tipo', async () => {
    await irA('2026-11-07T10:00:00-05:00');
    const p = await productoNuevo({
      tipoControlStock: 'PORCIONES',
      destinoSobrantes: 'DIA_SIGUIENTE',
    });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 5 }]);
    await irA('2026-11-08T05:02:00-05:00');
    await cambiarTipo(p.id, 'UNIDADES');
    const kardex = await kardexDe(admin, A().S1, p.id);
    expect(kardex.map(forma)).toEqual([['CARGA', 5, 5, 'CARGA', '2026-11-07']]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(5);
    expect((await filaDeStock(admin, A().S1, p.id))?.dia_saldo).toBeNull();
    await cuadra();
  });

  it('antes de la hora de corte no hay cierre que registrar: el PATCH no mermea nada', async () => {
    await irA('2026-11-09T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'PORCIONES' });
    await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 5 }]);
    await irA('2026-11-10T04:55:00-05:00');
    await cambiarTipo(p.id, 'UNIDADES');
    expect((await kardexDe(admin, A().S1, p.id)).map(forma)).toEqual([
      ['CARGA', 5, 5, 'CARGA', '2026-11-09'],
    ]);
    expect(await saldoDe(admin, A().S1, p.id)).toBe(5);
    expect(await disponibles(A(), [p.id])).toEqual({ [p.id]: 5 });
    await cuadra();
  });
});

// ===================================================================================================
// Falla 3 · SIN_CONTROL con saldo: una vía para llevarlo a 0
// ===================================================================================================

describe('falla 3 · un producto SIN_CONTROL con saldo se puede contar o mermar hasta 0', () => {
  it('un ajuste por conteo lo lleva a 0 y queda en el kardex con el saldo en 0', async () => {
    await irA('2026-11-11T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p.id]: 5 });
    await cambiarTipo(p.id, 'SIN_CONTROL');

    const operacion = await ajustarOk(
      ctx,
      A().t.supervisor,
      [{ productoId: p.id, cantidadContada: 0 }],
      'Se deja de controlar',
    );
    expect(operacion.lineas).toEqual([
      { productoId: p.id, nombre: p.nombre, cantidad: -5, saldoAntes: 5, saldoDespues: 0 },
    ]);
    expect((await kardexDe(admin, A().S1, p.id)).at(-1)).toMatchObject({
      tipo: 'AJUSTE',
      cantidad: -5,
      saldo: 0,
      motivo: 'Se deja de controlar',
    });
    expect(await saldoDe(admin, A().S1, p.id)).toBe(0);
    await cuadra();
  });

  it('una merma por todo el saldo lo lleva a 0', async () => {
    await irA('2026-11-12T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'UNIDADES' });
    await fijarSaldos(A(), { [p.id]: 4 });
    await cambiarTipo(p.id, 'SIN_CONTROL');

    const operacion = await mermarOk(
      ctx,
      A().t.supervisor,
      [{ productoId: p.id, cantidad: 4 }],
      'Se deja de controlar',
    );
    expect(operacion.lineas).toEqual([
      { productoId: p.id, nombre: p.nombre, cantidad: -4, saldoAntes: 4, saldoDespues: 0 },
    ]);
    expect((await kardexDe(admin, A().S1, p.id)).at(-1)).toMatchObject({
      tipo: 'MERMA',
      cantidad: -4,
      saldo: 0,
    });
    expect(await saldoDe(admin, A().S1, p.id)).toBe(0);
    await cuadra();
  });

  it('un producto que nunca tuvo control (sin fila de stock) sigue dando 422 REFERENCIA_INVALIDA en el ajuste y en la merma, sin dejar nada', async () => {
    await irA('2026-11-13T10:00:00-05:00');
    const p = await productoNuevo({ tipoControlStock: 'SIN_CONTROL' });
    const ajuste = await ajustarCrudo(ctx, A().t.supervisor, [
      { productoId: p.id, cantidadContada: 0 },
    ]);
    esperarError(ajuste, 422, 'REFERENCIA_INVALIDA');
    expect(ajuste.body.campos).toEqual([expect.objectContaining({ campo: 'lineas.0.productoId' })]);
    const merma = await mermarCrudo(ctx, A().t.supervisor, [{ productoId: p.id, cantidad: 1 }]);
    esperarError(merma, 422, 'REFERENCIA_INVALIDA');
    expect(merma.body.campos).toEqual([expect.objectContaining({ campo: 'lineas.0.productoId' })]);
    expect(await kardexDe(admin, A().S1, p.id)).toEqual([]);
    expect(await filaDeStock(admin, A().S1, p.id)).toBeNull();
  });
});
