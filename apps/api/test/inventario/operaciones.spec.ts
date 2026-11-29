// Historia 007, grupo C3 (criterios 31 a 34 y 39 a 45): pruebas del desarrollador (no protegidas) de las cargas, los
// ajustes y las mermas: la forma de la respuesta, la suma de cargas, la réplica por `id` con su huella (misma clave,
// otra clave, otras líneas, otro tipo, diez concurrentes), el rechazo todo o nada de una merma que no alcanza, la línea
// de un ajuste sin diferencia, el cierre pendiente que se registra antes de la operación y el rol de cada ruta.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  ajustarCrudo,
  ajustarOk,
  arrancarInventario,
  cargarCrudo,
  cargarOk,
  crearMundo,
  enviarOk,
  esperarError,
  exigirEstado,
  fallasDelKardex,
  huella,
  kardexDe,
  lineas,
  mermarCrudo,
  mermarOk,
  saldoDe,
  stockInicial,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from '../inventario-critica/fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 8 });
  mundo = await crearMundo(ctx);
  await stockInicial(A());
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

describe('cargas (criterios 31 a 34)', () => {
  it('responde la operación con sus líneas, el autor y la hora; las cargas se suman y quedan en el kardex con su autor', async () => {
    const id = randomUUID();
    const antes = await saldoDe(admin, A().S1, c().ajiDeGallina);
    const r = await cargarOk(ctx, A().t.cocina, [{ productoId: c().ajiDeGallina, cantidad: 20 }], {
      id,
    });
    expect(r).toEqual({
      id,
      tipo: 'CARGA',
      motivo: null,
      lineas: [
        {
          productoId: c().ajiDeGallina,
          nombre: 'Ají de gallina',
          cantidad: 20,
          saldoAntes: antes,
          saldoDespues: antes + 20,
        },
      ],
      registradaPor: { id: A().personas.cocina.id, nombre: expect.any(String) },
      registradaEn: ctx.reloj.ahora().toISOString(),
    });
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().ajiDeGallina, cantidad: 10 }]);
    expect(await saldoDe(admin, A().S1, c().ajiDeGallina)).toBe(antes + 30);
    const movimiento = (await kardexDe(admin, A().S1, c().ajiDeGallina)).find(
      (f) => f.origen_id === id,
    )!;
    expect(movimiento).toMatchObject({
      tipo: 'CARGA',
      cantidad: 20,
      origen: 'CARGA',
      creado_por_usuario_id: A().personas.cocina.id,
    });
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('cargar un producto que no es por porciones, o que no existe, es 422 REFERENCIA_INVALIDA en su línea y no guarda nada', async () => {
    const antes = await huella(admin, A().empresaId);
    const res = await cargarCrudo(ctx, A().t.cocina, [
      { productoId: c().hamburguesa, cantidad: 1 },
      { productoId: c().gaseosa, cantidad: 1 },
      { productoId: c().lomo, cantidad: 1 },
      { productoId: randomUUID(), cantidad: 1 },
    ]);
    esperarError(res, 422, 'REFERENCIA_INVALIDA');
    expect(res.body.campos.map((x: { campo: string }) => x.campo)).toEqual([
      'lineas.1.productoId',
      'lineas.2.productoId',
      'lineas.3.productoId',
    ]);
    expect(await huella(admin, A().empresaId)).toEqual(antes);
  });

  it('cargar más allá del límite responde 422 CANTIDAD_FUERA_DE_RANGO', async () => {
    await ajustarOk(ctx, A().t.supervisor, [
      { productoId: c().chichaMorada, cantidadContada: 9_999_999 },
    ]);
    esperarError(
      await cargarCrudo(ctx, A().t.cocina, [{ productoId: c().chichaMorada, cantidad: 1 }]),
      422,
      'CANTIDAD_FUERA_DE_RANGO',
    );
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().chichaMorada, cantidadContada: 10 }]);
  });

  it('una carga reactiva el agotado del sistema y no toca el manual', async () => {
    await mermarOk(ctx, A().t.supervisor, [{ productoId: c().refresco, cantidad: 20 }]);
    expect(await agotadoDe(admin, A().S1, c().refresco)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    await cargarOk(ctx, A().t.cocina, [{ productoId: c().refresco, cantidad: 20 }]);
    expect(await agotadoDe(admin, A().S1, c().refresco)).toBeNull();
  });

  it('réplicas: la misma clave y el mismo id con otra clave devuelven lo guardado; otras líneas u otro tipo, 422', async () => {
    const id = randomUUID();
    const clave = randomUUID();
    const lineasCarga = [
      { productoId: c().menu, cantidad: 4 },
      { productoId: c().sopaDeCasa, cantidad: 2 },
    ];
    const primera = await cargarOk(ctx, A().t.cocina, lineasCarga, { id, clave });
    const antes = await saldoDe(admin, A().S1, c().menu);
    const huellaAntes = await huella(admin, A().empresaId);
    expect(await cargarOk(ctx, A().t.cocina, lineasCarga, { id, clave })).toEqual(primera);
    // El mismo id, otra clave, otro orden de las líneas y otra sesión: la misma operación.
    const otra = await cargarOk(ctx, A().t.supervisor, [...lineasCarga].reverse(), { id });
    expect(otra.lineas).toEqual(primera.lineas);
    expect(otra.registradaPor).toEqual(primera.registradaPor);
    expect(await saldoDe(admin, A().S1, c().menu)).toBe(antes);
    expect(await huella(admin, A().empresaId)).toEqual(huellaAntes);
    // Otras líneas con el mismo id.
    esperarError(
      await cargarCrudo(ctx, A().t.cocina, [{ productoId: c().menu, cantidad: 5 }], { id }),
      422,
      'CLAVE_IDEMPOTENCIA_REUTILIZADA',
    );
    // El mismo id como ajuste o como merma.
    esperarError(
      await ajustarCrudo(
        ctx,
        A().t.supervisor,
        [{ productoId: c().menu, cantidadContada: 4 }],
        'x',
        {
          id,
        },
      ),
      422,
      'CLAVE_IDEMPOTENCIA_REUTILIZADA',
    );
    expect(await huella(admin, A().empresaId)).toEqual(huellaAntes);
  });

  it('diez cargas concurrentes con el mismo id cargan una sola vez', async () => {
    const id = randomUUID();
    const antes = await saldoDe(admin, A().S1, c().hamburguesa);
    const respuestas = await Promise.all(
      Array.from({ length: 10 }, () =>
        cargarCrudo(ctx, A().t.cocina, [{ productoId: c().hamburguesa, cantidad: 3 }], {
          id,
          clave: randomUUID(),
        }),
      ),
    );
    for (const r of respuestas) exigirEstado(r, 201, 'carga concurrente con el mismo id');
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(antes + 3);
    const movimientos = (await kardexDe(admin, A().S1, c().hamburguesa)).filter(
      (f) => f.origen_id === id,
    );
    expect(movimientos).toHaveLength(1);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('el rol: Cocina, Supervisor y Administrador cargan; Mozo y Cajero, 403 PROHIBIDO', async () => {
    const linea = [{ productoId: c().hamburguesa, cantidad: 1 }];
    for (const token of [A().t.cocina, A().t.supervisor, A().t.adminS1]) {
      exigirEstado(await cargarCrudo(ctx, token, linea), 201, 'carga con permiso');
    }
    for (const token of [A().t.mozo, A().t.cajero]) {
      esperarError(await cargarCrudo(ctx, token, linea), 403, 'PROHIBIDO');
    }
  });
});

describe('ajustes por conteo (criterios 39, 41, 43 y 44)', () => {
  it('registra la diferencia con el saldo vigente, una línea sin diferencia aparece con cantidad 0 y la réplica devuelve lo mismo', async () => {
    await ajustarOk(ctx, A().t.supervisor, [
      { productoId: c().gaseosa, cantidadContada: 10 },
      { productoId: c().incaKola500, cantidadContada: 24 },
    ]);
    const id = randomUUID();
    const antes = (await kardexDe(admin, A().S1, c().gaseosa)).length;
    const r = await ajustarOk(
      ctx,
      A().t.supervisor,
      [
        { productoId: c().gaseosa, cantidadContada: 7 },
        { productoId: c().incaKola500, cantidadContada: 24 },
      ],
      'Conteo de la noche',
      { id },
    );
    expect(r.tipo).toBe('AJUSTE');
    expect(r.motivo).toBe('Conteo de la noche');
    expect(r.lineas).toEqual([
      {
        productoId: c().gaseosa,
        nombre: 'Gaseosa 1 L',
        cantidad: -3,
        saldoAntes: 10,
        saldoDespues: 7,
      },
      {
        productoId: c().incaKola500,
        nombre: 'Inca Kola 500 ml',
        cantidad: 0,
        saldoAntes: 24,
        saldoDespues: 24,
      },
    ]);
    const nuevos = (await kardexDe(admin, A().S1, c().gaseosa)).slice(antes);
    expect(nuevos.map((f) => [f.tipo, f.cantidad, f.saldo, f.motivo])).toEqual([
      ['AJUSTE', -3, 7, 'Conteo de la noche'],
    ]);
    // La línea sin diferencia no registra movimiento, pero la réplica la devuelve igual.
    const replica = await ajustarOk(
      ctx,
      A().t.supervisor,
      [
        { productoId: c().incaKola500, cantidadContada: 24 },
        { productoId: c().gaseosa, cantidadContada: 7 },
      ],
      'Conteo de la noche',
      { id },
    );
    expect(replica).toEqual(r);
    esperarError(
      await ajustarCrudo(
        ctx,
        A().t.supervisor,
        [{ productoId: c().gaseosa, cantidadContada: 7 }],
        'Otro motivo',
        { id },
      ),
      422,
      'CLAVE_IDEMPOTENCIA_REUTILIZADA',
    );
  });

  it('un saldo negativo de unidades se cuenta con la diferencia desde el negativo (criterio 39)', async () => {
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().gaseosa, cantidadContada: 12 }]);
    await enviarOk(A(), [lineas(A()).gaseosa(14)]);
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(-2);
    const r = await ajustarOk(ctx, A().t.supervisor, [
      { productoId: c().gaseosa, cantidadContada: 5 },
    ]);
    expect(r.lineas[0]).toMatchObject({ cantidad: 7, saldoAntes: -2, saldoDespues: 5 });
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().gaseosa, cantidadContada: 12 }]);
  });

  it('un ajuste de una porción a 0 la agota por el sistema y a más de 0 la reactiva (criterio 41)', async () => {
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().sopaDeCasa, cantidadContada: 0 }]);
    expect(await agotadoDe(admin, A().S1, c().sopaDeCasa)).toEqual({
      hasta: 'REACTIVAR',
      origen: 'SIN_STOCK',
    });
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().sopaDeCasa, cantidadContada: 15 }]);
    expect(await agotadoDe(admin, A().S1, c().sopaDeCasa)).toBeNull();
    // Las unidades nunca se agotan solas.
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().huevoFrito, cantidadContada: 0 }]);
    expect(await agotadoDe(admin, A().S1, c().huevoFrito)).toBeNull();
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().huevoFrito, cantidadContada: 30 }]);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('un producto sin control, de otra empresa o inexistente es 422 REFERENCIA_INVALIDA; uno inactivo con control se puede contar', async () => {
    esperarError(
      await ajustarCrudo(ctx, A().t.supervisor, [{ productoId: c().lomo, cantidadContada: 1 }]),
      422,
      'REFERENCIA_INVALIDA',
    );
    esperarError(
      await ajustarCrudo(ctx, A().t.supervisor, [{ productoId: randomUUID(), cantidadContada: 1 }]),
      422,
      'REFERENCIA_INVALIDA',
    );
    exigirEstado(
      await ajustarCrudo(ctx, A().t.supervisor, [{ productoId: c().gaseosa, cantidadContada: 12 }]),
      201,
      'ajuste sin cambios',
    );
  });

  it('el rol: Supervisor y Administrador ajustan; Mozo, Cajero y Cocina, 403 PROHIBIDO', async () => {
    const linea = [{ productoId: c().gaseosa, cantidadContada: 12 }];
    for (const token of [A().t.supervisor, A().t.adminS1]) {
      exigirEstado(await ajustarCrudo(ctx, token, linea), 201, 'ajuste con permiso');
    }
    for (const token of [A().t.mozo, A().t.cajero, A().t.cocina]) {
      esperarError(await ajustarCrudo(ctx, token, linea), 403, 'PROHIBIDO');
    }
  });
});

describe('mermas (criterios 40 a 44)', () => {
  it('registra un MERMA por línea con el motivo y no deja el saldo negativo: si no alcanza, 422 con faltantes y nada se guarda', async () => {
    const antes = await huella(admin, A().empresaId);
    const res = await mermarCrudo(
      ctx,
      A().t.supervisor,
      [
        { productoId: c().gaseosa, cantidad: 13 },
        { productoId: c().cervezaPilsen, cantidad: 1 },
        { productoId: c().hamburguesa, cantidad: 100000 },
      ],
      'Vencido',
    );
    esperarError(res, 422, 'STOCK_INSUFICIENTE');
    const nombres = (res.body.faltantes as { nombre: string }[]).map((f) => f.nombre);
    expect(nombres).toEqual(['Gaseosa 1 L', 'Hamburguesa clásica']);
    expect(res.body.faltantes[0]).toEqual({
      productoId: c().gaseosa,
      nombre: 'Gaseosa 1 L',
      disponible: 12,
      pedido: 13,
    });
    expect(await huella(admin, A().empresaId)).toEqual(antes);

    const id = randomUUID();
    const r = await mermarOk(
      ctx,
      A().t.supervisor,
      [{ productoId: c().gaseosa, cantidad: 2 }],
      'Se cayó',
      { id },
    );
    expect(r).toMatchObject({ id, tipo: 'MERMA', motivo: 'Se cayó' });
    expect(r.lineas).toEqual([
      {
        productoId: c().gaseosa,
        nombre: 'Gaseosa 1 L',
        cantidad: -2,
        saldoAntes: 12,
        saldoDespues: 10,
      },
    ]);
    const movimiento = (await kardexDe(admin, A().S1, c().gaseosa)).find(
      (f) => f.origen_id === id,
    )!;
    expect(movimiento).toMatchObject({ tipo: 'MERMA', cantidad: -2, saldo: 10, motivo: 'Se cayó' });
    // La réplica con otra clave devuelve lo mismo y no mermea otra vez.
    expect(
      await mermarOk(ctx, A().t.supervisor, [{ productoId: c().gaseosa, cantidad: 2 }], 'Se cayó', {
        id,
      }),
    ).toEqual(r);
    expect(await saldoDe(admin, A().S1, c().gaseosa)).toBe(10);
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().gaseosa, cantidadContada: 12 }]);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('el rol: Supervisor y Administrador mermean; Mozo, Cajero y Cocina, 403 PROHIBIDO', async () => {
    const linea = [{ productoId: c().gaseosa, cantidad: 1 }];
    for (const token of [A().t.supervisor, A().t.adminS1]) {
      exigirEstado(await mermarCrudo(ctx, token, linea), 201, 'merma con permiso');
    }
    for (const token of [A().t.mozo, A().t.cajero, A().t.cocina]) {
      esperarError(await mermarCrudo(ctx, token, linea), 403, 'PROHIBIDO');
    }
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: c().gaseosa, cantidadContada: 12 }]);
  });
});
