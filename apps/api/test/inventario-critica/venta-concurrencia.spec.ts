// spec: 007-inventario (pruebas protegidas)
//
// P2 · Criterios 20, 21 y 23 (ruta crítica): concurrencia del descuento de stock, con el invariante del kardex
// (criterio 22) comprobado después de cada escenario con una consulta de solo lectura.
// - 20: las últimas cinco porciones (Hamburguesa en 5, diez envíos de Combo × 1 a diez órdenes distintas): cinco 201 y
//   cinco 422 (`STOCK_INSUFICIENTE`, o `PRODUCTO_NO_VENDIBLE` si llegaron después del agotado), la Hamburguesa en 0, cinco
//   VENTA consecutivos, un solo agotado y una sola fila `marcar_agotado`; igual con unidades y bloqueo;
// - 21: cincuenta pares de envíos simultáneos a órdenes distintas, uno con [Gaseosa, Inca Kola] y otro con
//   [Inca Kola, Gaseosa] (y más combinaciones con productos que se agotan): todos terminan en 201 o en 422 de stock; ninguno
//   en 500 ni en un 409 que no se resuelva repitiendo (sin abrazos mortales);
// - 23: envío y carga a la vez: o el envío responde 422 (llegó antes) y el saldo queda en 12, o responde 201 (llegó después)
//   y queda en 9; nunca otra cosa.
// Hoy falla: el puerto real lanza "No implementado" y las tablas de inventario no existen.
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  auditoriaDe,
  bloquearUnidades,
  cargarCrudo,
  conEventos,
  crearMundo,
  enviarCrudo,
  fallasDelKardex,
  fijarSaldos,
  kardexDesde,
  lineas,
  normalizar,
  ordenNueva,
  saldoDe,
  stockInicial,
  ultimoNumero,
  type AppInventario,
  type LineaCuerpo,
  type Mundo,
  type MundoEmpresa,
  type Res,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;
const L = () => lineas(A());

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  await stockInicial(A());
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

beforeEach(async () => normalizar(A(), admin));

const cuadra = async () => expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

/** Abre `n` órdenes en mesas nuevas (en serie: el salón de pruebas crea una mesa por llamada). */
async function ordenes(n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++)
    ids.push(await ordenNueva(A(), i % 2 === 0 ? A().t.mozo : A().t.mozo2));
  return ids;
}

const tokenDe = (i: number) => (i % 2 === 0 ? A().t.mozo : A().t.mozo2);

// ===================================================================================================
// Criterio 20 · las últimas porciones
// ===================================================================================================

describe('criterio 20 · diez envíos concurrentes por las últimas cinco porciones', () => {
  it('con la Hamburguesa en 5: cinco 201 y cinco 422, saldo 0, cinco VENTA consecutivos, un agotado y una fila marcar_agotado', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 5 });
    const antesNumero = await ultimoNumero(admin, A().S1, c().hamburguesa);
    const antesFilas = (await auditoriaDe(admin, A().empresaId, 'marcar_agotado')).length;
    const ids = await ordenes(10);
    const { resultado: respuestas, eventos } = await conEventos(ctx, () =>
      Promise.all(
        ids.map((ordenId, i) =>
          enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 1)], { ordenId, token: tokenDe(i) }),
        ),
      ),
    );
    const exitos = respuestas.filter((r) => r.status === 201);
    const rechazos = respuestas.filter((r) => r.status === 422);
    expect(
      { exitos: exitos.length, rechazos: rechazos.length },
      respuestas.map((r) => `${r.status} ${r.body?.codigo ?? ''}`).join(', '),
    ).toEqual({ exitos: 5, rechazos: 5 });
    for (const r of rechazos) {
      expect(['STOCK_INSUFICIENTE', 'PRODUCTO_NO_VENDIBLE']).toContain(r.body.codigo);
    }
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(0);
    const ventas = await kardexDesde(admin, A().S1, c().hamburguesa, antesNumero);
    expect(ventas.map((f) => [f.numero, f.tipo, f.cantidad, f.saldo])).toEqual([
      [antesNumero + 1, 'VENTA', -1, 4],
      [antesNumero + 2, 'VENTA', -1, 3],
      [antesNumero + 3, 'VENTA', -1, 2],
      [antesNumero + 4, 'VENTA', -1, 1],
      [antesNumero + 5, 'VENTA', -1, 0],
    ]);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    const nuevas = (await auditoriaDe(admin, A().empresaId, 'marcar_agotado')).slice(antesFilas);
    expect(nuevas.filter((f) => f.entidad_id === c().hamburguesa)).toHaveLength(1);
    expect(
      eventos.filter(
        (ev) => ev.nombre === 'carta.disponibilidad' && ev.datos.productoId === c().hamburguesa,
      ),
    ).toHaveLength(1);
    await cuadra();
  });

  it('con unidades y bloqueo: la Gaseosa en 5 y diez envíos de Gaseosa × 1 dejan cinco 201, cinco 422 STOCK_INSUFICIENTE y saldo 0', async () => {
    await fijarSaldos(A(), { [c().gaseosa]: 5 });
    await bloquearUnidades(A(), true);
    const antesNumero = await ultimoNumero(admin, A().S1, c().gaseosa);
    const ids = await ordenes(10);
    const respuestas = await Promise.all(
      ids.map((ordenId, i) => enviarCrudo(A(), [L().gaseosa(1)], { ordenId, token: tokenDe(i) })),
    );
    const resumen = respuestas.map((r) => `${r.status} ${r.body?.codigo ?? ''}`).join(', ');
    expect(
      respuestas.filter((r) => r.status === 201),
      resumen,
    ).toHaveLength(5);
    const rechazos = respuestas.filter((r) => r.status === 422);
    expect(rechazos, resumen).toHaveLength(5);
    for (const r of rechazos) {
      expect(r.body.codigo).toBe('STOCK_INSUFICIENTE');
      expect(r.body.faltantes).toEqual([
        { productoId: c().gaseosa, nombre: 'Gaseosa 1 L', disponible: 0, pedido: 1 },
      ]);
    }
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(0);
    const ventas = await kardexDesde(admin, A().S1, c().gaseosa, antesNumero);
    expect(ventas.map((f) => [f.numero, f.cantidad, f.saldo])).toEqual([
      [antesNumero + 1, -1, 4],
      [antesNumero + 2, -1, 3],
      [antesNumero + 3, -1, 2],
      [antesNumero + 4, -1, 1],
      [antesNumero + 5, -1, 0],
    ]);
    expect(await agotadoDe(admin, A().S1, c().gaseosa)).toBeNull();
    await cuadra();
  });
});

// ===================================================================================================
// Criterio 21 · sin abrazos mortales
// ===================================================================================================

/** Una respuesta es válida si es 201 o un 422 de stock; un 409 se repite y debe terminar en uno de los dos. */
async function resolver(
  respuesta: Res & { ordenId: string; envioId: string },
  lineasDelEnvio: LineaCuerpo[],
  token: string,
): Promise<{ estado: number; codigo: string | null }> {
  let actual: Res = respuesta;
  for (let intento = 0; actual.status === 409 && intento < 5; intento++) {
    actual = await enviarCrudo(A(), lineasDelEnvio, {
      ordenId: respuesta.ordenId,
      id: respuesta.envioId,
      token,
    });
  }
  return { estado: actual.status, codigo: (actual.body?.codigo as string | undefined) ?? null };
}

describe('criterio 21 · pares de envíos simultáneos que toman los mismos productos en otro orden', () => {
  it('cincuenta pares [Gaseosa, Inca Kola] / [Inca Kola, Gaseosa] terminan todos en 201 y descuentan exactamente lo vendido', async () => {
    await fijarSaldos(A(), {
      [c().gaseosa]: 400,
      [c().incaKola500]: 400,
      [c().hamburguesa]: 400,
    });
    const aNumero = await ultimoNumero(admin, A().S1, c().gaseosa);
    const ids = await ordenes(100);
    const gaseosaPrimero = (): LineaCuerpo[] => [
      L().gaseosa(1),
      L().combo(['Inca Kola', 'Papas'], 1),
    ];
    const incaPrimero = (): LineaCuerpo[] => [L().combo(['Inca Kola', 'Papas'], 1), L().gaseosa(1)];
    const resultados: { estado: number; codigo: string | null }[] = [];
    for (let par = 0; par < 50; par++) {
      const [o1, o2] = [ids[par * 2]!, ids[par * 2 + 1]!];
      const [a, b] = await Promise.all([
        enviarCrudo(A(), gaseosaPrimero(), { ordenId: o1, token: A().t.mozo }).then((r) =>
          resolver(r, gaseosaPrimero(), A().t.mozo),
        ),
        enviarCrudo(A(), incaPrimero(), { ordenId: o2, token: A().t.mozo2 }).then((r) =>
          resolver(r, incaPrimero(), A().t.mozo2),
        ),
      ]);
      resultados.push(a, b);
    }
    const invalidos = resultados.filter(
      (r) => r.estado !== 201 && !(r.estado === 422 && r.codigo === 'STOCK_INSUFICIENTE'),
    );
    expect(invalidos, JSON.stringify(invalidos)).toEqual([]);
    const exitosos = resultados.filter((r) => r.estado === 201).length;
    expect(exitosos).toBe(100); // hay stock de sobra: todos salen
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(400 - 100);
    expect(await saldoDe(admin, A().S1, c().incaKola500)).toBe(400 - 100);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(400 - 100);
    const movimientos = await kardexDesde(admin, A().S1, c().gaseosa, aNumero);
    expect(movimientos).toHaveLength(100);
    await cuadra();
  });

  it('veinte pares más con porciones que se agotan a mitad de camino: 201 o 422 de stock, el stock nunca baja de 0 y el kardex cuadra', async () => {
    await fijarSaldos(A(), {
      [c().gaseosa]: 100,
      [c().incaKola500]: 100,
      [c().hamburguesa]: 20,
    });
    await bloquearUnidades(A(), true);
    const ids = await ordenes(40);
    const gaseosaPrimero = (): LineaCuerpo[] => [
      L().gaseosa(1),
      L().combo(['Inca Kola', 'Papas'], 1),
    ];
    const incaPrimero = (): LineaCuerpo[] => [L().combo(['Inca Kola', 'Papas'], 1), L().gaseosa(1)];
    const resultados: { estado: number; codigo: string | null }[] = [];
    for (let par = 0; par < 20; par++) {
      const [o1, o2] = [ids[par * 2]!, ids[par * 2 + 1]!];
      const [a, b] = await Promise.all([
        enviarCrudo(A(), gaseosaPrimero(), { ordenId: o1, token: A().t.mozo }).then((r) =>
          resolver(r, gaseosaPrimero(), A().t.mozo),
        ),
        enviarCrudo(A(), incaPrimero(), { ordenId: o2, token: A().t.mozo2 }).then((r) =>
          resolver(r, incaPrimero(), A().t.mozo2),
        ),
      ]);
      resultados.push(a, b);
    }
    // Cada envío usa una Hamburguesa: con 20 y 40 envíos, salen 20 y 20 se rechazan (por stock o por el agotado).
    const invalidos = resultados.filter(
      (r) =>
        r.estado !== 201 &&
        !(
          r.estado === 422 &&
          (r.codigo === 'STOCK_INSUFICIENTE' || r.codigo === 'PRODUCTO_NO_VENDIBLE')
        ),
    );
    expect(invalidos, JSON.stringify(invalidos)).toEqual([]);
    const exitosos = resultados.filter((r) => r.estado === 201).length;
    expect(exitosos).toBe(20);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(0);
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(100 - 20);
    expect(await saldoDe(admin, A().S1, c().incaKola500)).toBe(100 - 20);
    expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    await cuadra();
  });

  it('envíos y cargas de los mismos productos en distinto orden, a la vez, salen todos (sin 500 ni 409)', async () => {
    await fijarSaldos(A(), { [c().hamburguesa]: 50, [c().chichaMorada]: 50, [c().gaseosa]: 50 });
    const ids = await ordenes(20);
    const peticiones: Promise<Res>[] = [];
    ids.forEach((ordenId, i) => {
      const lineasDelEnvio =
        i % 2 === 0
          ? [L().gaseosa(1), L().combo(['Chicha', 'Papas'], 1)]
          : [L().combo(['Chicha', 'Papas'], 1), L().gaseosa(1)];
      peticiones.push(enviarCrudo(A(), lineasDelEnvio, { ordenId, token: tokenDe(i) }));
      if (i % 5 === 0) {
        peticiones.push(
          cargarCrudo(A().ctx, A().t.cocina, [
            { productoId: c().hamburguesa, cantidad: 1 },
            { productoId: c().chichaMorada, cantidad: 1 },
          ]),
        );
      }
    });
    const respuestas = await Promise.all(peticiones);
    const resumen = respuestas.map((r) => `${r.status} ${r.body?.codigo ?? ''}`).join(', ');
    for (const r of respuestas) {
      expect(r.status, resumen).toBe(201);
    }
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(50 - 20);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(50 - 20 + 4);
    expect(await saldoDe(admin, A().S1, c().chichaMorada)).toBe(50 - 20 + 4);
    await cuadra();
  });
});

// ===================================================================================================
// Criterio 23 · envío y carga a la vez
// ===================================================================================================

describe('criterio 23 · un envío y una carga al mismo tiempo', () => {
  it('con la Hamburguesa en 2, Combo × 3 y una carga de 10: o 422 y saldo 12 (el envío llegó antes) o 201 y saldo 9 (llegó después)', async () => {
    const resultados: string[] = [];
    for (let ronda = 0; ronda < 12; ronda++) {
      await fijarSaldos(A(), { [c().hamburguesa]: 2 });
      const ordenId = await ordenNueva(A());
      const [envio, carga] = await Promise.all([
        enviarCrudo(A(), [L().combo(['Inca Kola', 'Papas'], 3)], { ordenId }),
        cargarCrudo(A().ctx, A().t.cocina, [{ productoId: c().hamburguesa, cantidad: 10 }]),
      ]);
      expect(carga.status, carga.text).toBe(201);
      const saldo = await saldoDe(admin, A().S1, c().hamburguesa);
      if (envio.status === 422) {
        expect(envio.body.codigo).toBe('STOCK_INSUFICIENTE');
        expect(saldo, `ronda ${ronda}: envío 422`).toBe(12);
        resultados.push('422/12');
      } else {
        expect(envio.status, envio.text).toBe(201);
        expect(saldo, `ronda ${ronda}: envío 201`).toBe(9);
        resultados.push('201/9');
      }
      // La porción cargada la deja vendible: ninguna ronda arrastra un agotado a la siguiente.
      expect(await agotadoDe(admin, A().S1, c().hamburguesa)).toBeNull();
    }
    expect(resultados).toHaveLength(12);
    await cuadra();
  });
});
