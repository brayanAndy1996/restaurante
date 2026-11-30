// Historia 007, grupo C1 (criterios 3, 15 y 17 en lo que le toca a carta): pruebas del desarrollador (no protegidas).
// `destinoSobrantes` en el alta, la edición, la respuesta y la auditoría de un producto; lo que inventario lee de la
// carta (`controlDeStock`, `productosConControl`) y el agotado automático (`agotarPorStock`, `reactivarPorStock`),
// que nunca pisa un agotado manual.
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextoEmpresa } from '../../src/nucleo/contexto-empresa';
import { CartaConsultaService, CartaDisponibilidadService } from '../../src/modulos/carta';
import { abrirCliente } from '../utilidades';
import {
  arrancarCarta,
  asentar,
  auditoriaCarta,
  exigirEstado,
  esperarError,
  INICIO_POR_DEFECTO,
} from '../carta-critica/fabrica-permisos-carta';
import {
  crearEscenarioCarta,
  sembrarBase,
  sesionContrasena,
  unico,
  type AppCarta,
  type EscenarioCarta,
} from '../carta/ayudas';
import { crearSimple, pedir, type Base } from '../carta/ayudas-combos';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

let ctx: AppCarta;
let admin: Client;
let e: EscenarioCarta;
let tokenA: string;
let cocinaS1: string;
let base: Base;
let baseB: Base;

beforeAll(async () => {
  ctx = await arrancarCarta();
  admin = await abrirCliente('admin');
  e = await crearEscenarioCarta(ctx);
  tokenA = await sesionContrasena(ctx, e.A.base.admin, null);
  cocinaS1 = await sesionContrasena(ctx, e.A.cocina, e.A.S1);
  const tokenB = await sesionContrasena(ctx, e.B.base.admin, null);
  base = await sembrarBase(ctx, tokenA);
  baseB = await sembrarBase(ctx, tokenB);
  productoDeB = await crearSimple(ctx, tokenB, baseB, { tipoControlStock: 'PORCIONES' });
});

let productoDeB: { id: string };

beforeEach(() => {
  ctx.reloj.fijar(INICIO_POR_DEFECTO);
  ctx.publicador.limpiar();
});

afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

const auditoriaDe = (productoId: string, accion: string) =>
  auditoriaCarta(admin, e.A.empresaId, { accion, entidadId: productoId });
const eventos = (nombre: string) => ctx.publicador.eventos().filter((x) => x.nombre === nombre);
const comoSistema = <T>(fn: () => Promise<T>): Promise<T> =>
  ctx.app.get(ContextoEmpresa).ejecutar(e.A.empresaId, fn, { actor: { sistema: 'inventario' } });
const disponibilidad = () => ctx.app.get(CartaDisponibilidadService, { strict: false });
const consulta = () => ctx.app.get(CartaConsultaService, { strict: false });
const filasAgotado = async (productoId: string, sucursalId: string) =>
  (
    await admin.query(
      `SELECT origen, hasta, dia_operativo::text AS dia FROM producto_agotado
        WHERE producto_id = $1 AND sucursal_id = $2`,
      [productoId, sucursalId],
    )
  ).rows;

describe('criterio 3 · destinoSobrantes en el producto', () => {
  it('sin enviarlo, el producto nace con MERMA y la respuesta lo trae siempre', async () => {
    const creado = await pedir(ctx, tokenA, 'post', '/carta/productos', {
      tipo: 'SIMPLE',
      nombre: unico('Sopa'),
      familiaId: base.familiaId,
      precio: '12.00',
      estacionId: base.estacionId,
      tipoControlStock: 'PORCIONES',
    });
    exigirEstado(creado, 201, 'crear');
    expect(creado.body.destinoSobrantes).toBe('MERMA');
    const leido = await pedir(ctx, tokenA, 'get', `/carta/productos/${creado.body.id as string}`);
    expect(leido.body.destinoSobrantes).toBe('MERMA');
    const [fila] = await auditoriaDe(creado.body.id as string, 'crear_producto');
    expect(fila!.detalle).toMatchObject({ destinoSobrantes: 'MERMA' });
  });

  it('se puede dar de alta con DIA_SIGUIENTE y se guarda para cualquier tipo de control', async () => {
    for (const tipoControlStock of ['PORCIONES', 'UNIDADES', 'SIN_CONTROL']) {
      const creado = await crearSimple(ctx, tokenA, base, {
        tipoControlStock,
        destinoSobrantes: 'DIA_SIGUIENTE',
      });
      expect((creado as unknown as { destinoSobrantes: string }).destinoSobrantes).toBe(
        'DIA_SIGUIENTE',
      );
    }
  });

  it('un valor desconocido es 400 DATOS_INVALIDOS en el alta y en la edición', async () => {
    esperarError(
      await pedir(ctx, tokenA, 'post', '/carta/productos', {
        tipo: 'SIMPLE',
        nombre: unico('Raro'),
        familiaId: base.familiaId,
        precio: '1.00',
        estacionId: base.estacionId,
        tipoControlStock: 'PORCIONES',
        destinoSobrantes: 'TIRAR',
      }),
      400,
      'DATOS_INVALIDOS',
    );
    const producto = await crearSimple(ctx, tokenA, base);
    esperarError(
      await pedir(ctx, tokenA, 'patch', `/carta/productos/${producto.id}`, {
        destinoSobrantes: 'TIRAR',
      }),
      400,
      'DATOS_INVALIDOS',
    );
  });

  it('cambiarlo deja modificar_producto con el antes y el después y publica carta.actualizada; repetirlo no deja nada', async () => {
    const producto = await crearSimple(ctx, tokenA, base, { tipoControlStock: 'PORCIONES' });
    ctx.publicador.limpiar();
    const res = await pedir(ctx, tokenA, 'patch', `/carta/productos/${producto.id}`, {
      destinoSobrantes: 'DIA_SIGUIENTE',
    });
    exigirEstado(res, 200, 'cambiar el destino');
    expect(res.body.destinoSobrantes).toBe('DIA_SIGUIENTE');
    const filas = await auditoriaDe(producto.id, 'modificar_producto');
    expect(filas).toHaveLength(1);
    expect(filas[0]!.detalle).toEqual({
      destinoSobrantes: { antes: 'MERMA', despues: 'DIA_SIGUIENTE' },
    });
    await asentar();
    expect(eventos('carta.actualizada')).toHaveLength(1);

    ctx.publicador.limpiar();
    exigirEstado(
      await pedir(ctx, tokenA, 'patch', `/carta/productos/${producto.id}`, {
        destinoSobrantes: 'DIA_SIGUIENTE',
      }),
      200,
      'repetir',
    );
    expect(await auditoriaDe(producto.id, 'modificar_producto')).toHaveLength(1);
    await asentar();
    expect(eventos('carta.actualizada')).toEqual([]);
  });

  it('no entra en la vista de la carta de la sucursal ni en el resumen de la lista', async () => {
    const producto = await crearSimple(ctx, tokenA, base, { destinoSobrantes: 'DIA_SIGUIENTE' });
    const vista = await pedir(ctx, cocinaS1, 'get', '/carta/sucursal');
    exigirEstado(vista, 200, 'la vista');
    expect(JSON.stringify(vista.body)).not.toContain('destinoSobrantes');
    const lista = await pedir(ctx, tokenA, 'get', '/carta/productos');
    const enLista = (lista.body as { id: string }[]).find((p) => p.id === producto.id);
    expect(enLista).toBeDefined();
    expect(enLista).not.toHaveProperty('destinoSobrantes');
  });
});

describe('CartaConsultaService.controlDeStock', () => {
  it('devuelve tipo, destino, nombre, activo y familia de cada producto de la empresa, en una consulta', async () => {
    const porciones = await crearSimple(ctx, tokenA, base, {
      tipoControlStock: 'PORCIONES',
      destinoSobrantes: 'DIA_SIGUIENTE',
    });
    const sinControl = await crearSimple(ctx, tokenA, base, { tipoControlStock: 'SIN_CONTROL' });
    const mapa = await comoSistema(() =>
      consulta().controlDeStock([
        porciones.id.toUpperCase(),
        sinControl.id,
        porciones.id,
        productoDeB.id,
        '00000000-0000-4000-8000-000000000000',
      ]),
    );
    expect([...mapa.keys()].sort()).toEqual([porciones.id, sinControl.id].sort());
    expect(mapa.get(porciones.id)).toEqual({
      tipoControlStock: 'PORCIONES',
      destinoSobrantes: 'DIA_SIGUIENTE',
      nombre: porciones.nombre,
      activo: true,
      familia: { id: base.familiaId, nombre: expect.any(String) },
    });
    expect(mapa.get(sinControl.id)?.tipoControlStock).toBe('SIN_CONTROL');
  });

  it('sin ids devuelve un mapa vacío', async () => {
    expect((await comoSistema(() => consulta().controlDeStock([]))).size).toBe(0);
  });
});

describe('CartaConsultaService.productosConControl', () => {
  it('lista solo los productos con control activos y disponibles en la sucursal, sin los de otra empresa', async () => {
    const familia = await pedir(ctx, tokenA, 'post', '/carta/familias', {
      nombre: unico('Familia de stock'),
    });
    const propia = { ...base, familiaId: familia.body.id as string };
    const porcion = await crearSimple(ctx, tokenA, propia, { tipoControlStock: 'PORCIONES' });
    const unidad = await crearSimple(ctx, tokenA, propia, { tipoControlStock: 'UNIDADES' });
    await crearSimple(ctx, tokenA, propia, { tipoControlStock: 'SIN_CONTROL' });
    const inactivo = await crearSimple(ctx, tokenA, propia, { tipoControlStock: 'UNIDADES' });
    exigirEstado(
      await pedir(ctx, tokenA, 'patch', `/carta/productos/${inactivo.id}`, { activo: false }),
      200,
      'desactivar',
    );
    const noDisponible = await crearSimple(ctx, tokenA, propia, { tipoControlStock: 'PORCIONES' });
    exigirEstado(
      await pedir(ctx, tokenA, 'put', `/carta/productos/${noDisponible.id}/sucursales/${e.A.S1}`, {
        precio: null,
        disponible: false,
      }),
      200,
      'no disponible en S1',
    );

    const todos = await comoSistema(() => consulta().productosConControl(e.A.S1));
    const delGrupo = todos.filter((p) => p.familia.id === propia.familiaId);
    expect(delGrupo.map((p) => p.productoId)).toEqual([porcion.id, unidad.id]);
    expect(delGrupo[0]).toMatchObject({
      productoId: porcion.id,
      nombre: porcion.nombre,
      tipoControlStock: 'PORCIONES',
      destinoSobrantes: 'MERMA',
      activo: true,
    });
    expect(todos.some((p) => p.productoId === productoDeB.id)).toBe(false);

    // En S2 sí está disponible el que se ocultó en S1.
    const enS2 = await comoSistema(() => consulta().productosConControl(e.A.S2));
    expect(enS2.some((p) => p.productoId === noDisponible.id)).toBe(true);

    // `incluirIds` agrega los inactivos con saldo; `control` filtra por tipo.
    const conInactivo = await comoSistema(() =>
      consulta().productosConControl(e.A.S1, { incluirIds: [inactivo.id.toUpperCase()] }),
    );
    expect(conInactivo.find((p) => p.productoId === inactivo.id)).toMatchObject({ activo: false });
    const soloPorciones = await comoSistema(() =>
      consulta().productosConControl(e.A.S1, { control: 'PORCIONES' }),
    );
    expect(soloPorciones.every((p) => p.tipoControlStock === 'PORCIONES')).toBe(true);
    expect(soloPorciones.some((p) => p.productoId === unidad.id)).toBe(false);
  });

  it('buscar no distingue mayúsculas ni tildes', async () => {
    const aji = await crearSimple(ctx, tokenA, base, {
      nombre: unico('Ají de gallina'),
      tipoControlStock: 'PORCIONES',
    });
    for (const buscar of ['aji de', 'AJÍ DE', 'Aji', '  ají ']) {
      const lista = await comoSistema(() => consulta().productosConControl(e.A.S1, { buscar }));
      expect(
        lista.some((p) => p.productoId === aji.id),
        `buscar "${buscar}"`,
      ).toBe(true);
    }
    const ninguno = await comoSistema(() =>
      consulta().productosConControl(e.A.S1, { buscar: 'zzz-no-existe' }),
    );
    expect(ninguno).toEqual([]);
  });

  it('buscar también limpia la cedilla, la virgulilla y el anillo (ç, ã, õ, å) en el nombre y en el término', async () => {
    const acai = await crearSimple(ctx, tokenA, base, {
      nombre: unico('Açaí bowl'),
      tipoControlStock: 'PORCIONES',
    });
    const pao = await crearSimple(ctx, tokenA, base, {
      nombre: unico('Pão de queijo'),
      tipoControlStock: 'PORCIONES',
    });
    const mayusculas = await crearSimple(ctx, tokenA, base, {
      nombre: unico('ÇÃÕÅ MIXTO'),
      tipoControlStock: 'PORCIONES',
    });
    const buscar = async (texto: string) =>
      (await comoSistema(() => consulta().productosConControl(e.A.S1, { buscar: texto }))).map(
        (p) => p.productoId,
      );
    for (const texto of ['acai', 'Açaí', 'açai', 'AÇAÍ BOWL', 'acai bowl']) {
      expect(await buscar(texto), `buscar "${texto}"`).toContain(acai.id);
    }
    for (const texto of ['pao', 'Pão', 'PÃO DE', 'pão de queijo']) {
      expect(await buscar(texto), `buscar "${texto}"`).toContain(pao.id);
    }
    for (const texto of ['caoa mixto', 'ÇÃÕÅ', 'çãõå', 'caoa']) {
      expect(await buscar(texto), `buscar "${texto}"`).toContain(mayusculas.id);
    }
    expect(await buscar('pao')).not.toContain(acai.id);
  });

  it('buscar limpia cualquier diacrítico, también en el nombre guardado en forma descompuesta (NFD)', async () => {
    const descompuesto = await crearSimple(ctx, tokenA, base, {
      nombre: unico('Cafe\u0301 con leche'),
      tipoControlStock: 'PORCIONES',
    });
    const raros = await crearSimple(ctx, tokenA, base, {
      nombre: unico('Žatec ãy Łódź Ǿ Ñandú'),
      tipoControlStock: 'PORCIONES',
    });
    const mayusculas = await crearSimple(ctx, tokenA, base, {
      nombre: unico('ŽĂŞĘ ÃÝ ÉÑE'),
      tipoControlStock: 'PORCIONES',
    });
    const buscar = async (texto: string) =>
      (await comoSistema(() => consulta().productosConControl(e.A.S1, { buscar: texto }))).map(
        (p) => p.productoId,
      );
    // El nombre guardado en NFD (con la marca combinante suelta) se encuentra por su propio nombre exacto, en NFD o NFC.
    const nombreNfd = descompuesto.nombre as string;
    expect(nombreNfd).toBe(nombreNfd.normalize('NFD'));
    for (const texto of [
      nombreNfd,
      nombreNfd.normalize('NFC'),
      'cafe con leche',
      'CAFÉ CON',
      'Café',
    ]) {
      expect(await buscar(texto), `buscar "${texto}"`).toContain(descompuesto.id);
    }
    // Diacríticos fuera de la lista fija anterior.
    for (const texto of ['zatec', 'Žatec', 'ZATEC ay', 'ãy', 'łodz', 'Łódź', 'nandu', 'Ñandú']) {
      expect(await buscar(texto), `buscar "${texto}"`).toContain(raros.id);
    }
    // Mayúsculas con diacríticos, buscadas en mayúscula, en minúscula y sin diacrítico.
    for (const texto of ['ŽĂŞĘ', 'žăşę', 'zase', 'ZASE AY', 'ÃÝ ÉÑE', 'ay ene']) {
      expect(await buscar(texto), `buscar "${texto}"`).toContain(mayusculas.id);
    }
    expect(await buscar('zatec')).not.toContain(mayusculas.id);
  });

  it('ordena por el orden de la carta o, con orden NOMBRE, por nombre dentro de cada familia', async () => {
    const familia = await pedir(ctx, tokenA, 'post', '/carta/familias', {
      nombre: unico('Familia de orden'),
    });
    const propia = { ...base, familiaId: familia.body.id as string };
    const zeta = await crearSimple(ctx, tokenA, propia, {
      nombre: unico('Zeta'),
      tipoControlStock: 'UNIDADES',
    });
    const alfa = await crearSimple(ctx, tokenA, propia, {
      nombre: unico('Alfa'),
      tipoControlStock: 'UNIDADES',
    });
    const dela = (lista: { productoId: string; familia: { id: string } }[]) =>
      lista.filter((p) => p.familia.id === propia.familiaId).map((p) => p.productoId);
    expect(dela(await comoSistema(() => consulta().productosConControl(e.A.S1)))).toEqual([
      zeta.id,
      alfa.id,
    ]);
    expect(
      dela(await comoSistema(() => consulta().productosConControl(e.A.S1, { orden: 'NOMBRE' }))),
    ).toEqual([alfa.id, zeta.id]);
  });
});

describe('criterio 15 · agotarPorStock', () => {
  it('agota con origen SIN_STOCK y hasta REACTIVAR, audita marcar_agotado con el sistema y publica carta.disponibilidad', async () => {
    const producto = await crearSimple(ctx, tokenA, base, { tipoControlStock: 'PORCIONES' });
    const agotó = await comoSistema(() =>
      disponibilidad().agotarPorStock({ sucursalId: e.A.S1, productoId: producto.id }),
    );
    expect(agotó).toBe(true);
    expect(await filasAgotado(producto.id, e.A.S1)).toEqual([
      { origen: 'SIN_STOCK', hasta: 'REACTIVAR', dia: '2026-11-02' },
    ]);
    const [fila] = await auditoriaDe(producto.id, 'marcar_agotado');
    expect(fila).toMatchObject({
      actor_sistema: 'inventario',
      sucursal_id: e.A.S1,
      entidad: 'producto',
    });
    expect(fila!.detalle).toMatchObject({
      antes: null,
      despues: { origen: 'SIN_STOCK', hasta: 'REACTIVAR' },
    });
    await asentar();
    expect(eventos('carta.disponibilidad')).toMatchObject([
      {
        sala: { tipo: 'sucursal', sucursalId: e.A.S1 },
        datos: { productoId: producto.id, agotado: true, hasta: 'REACTIVAR', origen: 'SIN_STOCK' },
      },
    ]);
  });

  it('con un agotado vigente (del sistema o manual) devuelve false y lo deja como estaba, sin auditoría ni evento', async () => {
    const delSistema = await crearSimple(ctx, tokenA, base);
    const manual = await crearSimple(ctx, tokenA, base);
    await comoSistema(() =>
      disponibilidad().agotarPorStock({ sucursalId: e.A.S1, productoId: delSistema.id }),
    );
    exigirEstado(
      await pedir(ctx, cocinaS1, 'put', `/carta/sucursal/agotados/${manual.id}`, {
        hasta: 'REACTIVAR',
      }),
      200,
      'agotado manual',
    );
    const antes = await filasAgotado(manual.id, e.A.S1);
    ctx.publicador.limpiar();

    for (const producto of [delSistema, manual]) {
      expect(
        await comoSistema(() =>
          disponibilidad().agotarPorStock({ sucursalId: e.A.S1, productoId: producto.id }),
        ),
      ).toBe(false);
    }
    expect(await filasAgotado(manual.id, e.A.S1)).toEqual(antes);
    expect(antes).toEqual([{ origen: 'MANUAL', hasta: 'REACTIVAR', dia: '2026-11-02' }]);
    expect(await auditoriaDe(delSistema.id, 'marcar_agotado')).toHaveLength(1);
    expect(await auditoriaDe(manual.id, 'marcar_agotado')).toHaveLength(1);
    await asentar();
    expect(eventos('carta.disponibilidad')).toEqual([]);
  });

  it('un agotado manual de hoy que ya venció (FIN_DEL_DIA de ayer) se reemplaza por el del sistema', async () => {
    const producto = await crearSimple(ctx, tokenA, base);
    exigirEstado(
      await pedir(ctx, cocinaS1, 'put', `/carta/sucursal/agotados/${producto.id}`, {}),
      200,
      'marcar',
    );
    ctx.reloj.fijar('2026-11-03T10:00:00-05:00');
    const cocinaDeMañana = await sesionContrasena(ctx, e.A.cocina, e.A.S1);
    expect(cocinaDeMañana).toBeTruthy();
    expect(
      await comoSistema(() =>
        disponibilidad().agotarPorStock({ sucursalId: e.A.S1, productoId: producto.id }),
      ),
    ).toBe(true);
    expect(await filasAgotado(producto.id, e.A.S1)).toEqual([
      { origen: 'SIN_STOCK', hasta: 'REACTIVAR', dia: '2026-11-03' },
    ]);
  });

  it('un producto o una sucursal de otra empresa responde 404 y no escribe nada', async () => {
    await expect(
      comoSistema(() =>
        disponibilidad().agotarPorStock({ sucursalId: e.A.S1, productoId: productoDeB.id }),
      ),
    ).rejects.toMatchObject({ status: 404, codigo: 'NO_ENCONTRADO' });
    expect(await filasAgotado(productoDeB.id, e.A.S1)).toEqual([]);
  });

  it('si la transacción se revierte no queda agotado, auditoría ni evento', async () => {
    const producto = await crearSimple(ctx, tokenA, base);
    await expect(
      comoSistema(async () => {
        await disponibilidad().agotarPorStock({ sucursalId: e.A.S1, productoId: producto.id });
        throw new Error('falla posterior');
      }),
    ).rejects.toThrow('falla posterior');
    expect(await filasAgotado(producto.id, e.A.S1)).toEqual([]);
    expect(await auditoriaDe(producto.id, 'marcar_agotado')).toEqual([]);
    await asentar();
    expect(eventos('carta.disponibilidad')).toEqual([]);
  });
});

describe('criterio 17 · reactivarPorStock', () => {
  it('quita un agotado SIN_STOCK, audita reactivar_agotado y publica carta.disponibilidad con agotado false', async () => {
    const producto = await crearSimple(ctx, tokenA, base, { tipoControlStock: 'PORCIONES' });
    await comoSistema(() =>
      disponibilidad().agotarPorStock({ sucursalId: e.A.S1, productoId: producto.id }),
    );
    ctx.publicador.limpiar();
    expect(
      await comoSistema(() =>
        disponibilidad().reactivarPorStock({ sucursalId: e.A.S1, productoId: producto.id }),
      ),
    ).toBe(true);
    expect(await filasAgotado(producto.id, e.A.S1)).toEqual([]);
    const [fila] = await auditoriaDe(producto.id, 'reactivar_agotado');
    expect(fila).toMatchObject({ actor_sistema: 'inventario', sucursal_id: e.A.S1 });
    expect(fila!.detalle).toMatchObject({ antes: { origen: 'SIN_STOCK' }, despues: null });
    await asentar();
    expect(eventos('carta.disponibilidad')).toMatchObject([
      { datos: { productoId: producto.id, agotado: false } },
    ]);
  });

  it('un agotado MANUAL no se toca nunca; sin agotado devuelve false sin escribir', async () => {
    const manual = await crearSimple(ctx, tokenA, base);
    const libre = await crearSimple(ctx, tokenA, base);
    exigirEstado(
      await pedir(ctx, cocinaS1, 'put', `/carta/sucursal/agotados/${manual.id}`, {
        hasta: 'REACTIVAR',
      }),
      200,
      'agotado manual',
    );
    ctx.publicador.limpiar();
    expect(
      await comoSistema(() =>
        disponibilidad().reactivarPorStock({ sucursalId: e.A.S1, productoId: manual.id }),
      ),
    ).toBe(false);
    expect(
      await comoSistema(() =>
        disponibilidad().reactivarPorStock({ sucursalId: e.A.S1, productoId: libre.id }),
      ),
    ).toBe(false);
    expect(await filasAgotado(manual.id, e.A.S1)).toHaveLength(1);
    expect(await auditoriaDe(manual.id, 'reactivar_agotado')).toEqual([]);
    expect(await auditoriaDe(libre.id, 'reactivar_agotado')).toEqual([]);
    await asentar();
    expect(eventos('carta.disponibilidad')).toEqual([]);
  });

  it('solo toca la sucursal indicada', async () => {
    const producto = await crearSimple(ctx, tokenA, base);
    for (const sucursalId of [e.A.S1, e.A.S2]) {
      await comoSistema(() =>
        disponibilidad().agotarPorStock({ sucursalId, productoId: producto.id }),
      );
    }
    await comoSistema(() =>
      disponibilidad().reactivarPorStock({ sucursalId: e.A.S1, productoId: producto.id }),
    );
    expect(await filasAgotado(producto.id, e.A.S1)).toEqual([]);
    expect(await filasAgotado(producto.id, e.A.S2)).toHaveLength(1);
  });
});
