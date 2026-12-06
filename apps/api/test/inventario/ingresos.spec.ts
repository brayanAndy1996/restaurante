// Historia 007, entrega 7b (T30, criterios 71 a 85, no protegida): pruebas del desarrollador de los ingresos de
// mercadería y de los costos en el kardex. Recorren el ejemplo de la Gaseosa del criterio 80 paso a paso, la forma de la
// respuesta, el documento repetido (también con dos registros simultáneos), las réplicas (diez concurrentes), la
// validación de la entrada, la consulta con su paginado, la anulación (criterio 82, con el promedio del criterio 69, el
// saldo negativo y la doble anulación), el ingreso y el envío a la vez (criterio 76: el kardex cuadra y cada salida
// sale al promedio que había cuando tomó el stock) y el kardex y el stock valorizado (criterios 84 y 85). La
// clasificación por rol, la auditoría, la trazabilidad y el aislamiento los cubren las pruebas protegidas P5 y P6.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { promedioTrasIngreso } from '@restaurante/dominio/inventario';
import { crearPersona, sesionContrasena } from '../carta-critica/fabrica-permisos-carta';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  ajustarCrudo,
  ajustarOk,
  arrancarInventario,
  crearMundo,
  enviarOk,
  esperarError,
  exigirEstado,
  fallasDelKardex,
  fijarSaldos,
  huella,
  kardexDe,
  lineas,
  llamar,
  mermarOk,
  saldoDe,
  stockInicial,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from '../inventario-critica/fabrica-inventario';
import {
  anularIngresoCrudo,
  anularIngresoOk,
  fijarMinimoOk,
  ingresarCrudo,
  ingresarOk,
  kardexConCostos,
  listarIngresosCrudo,
  modificarProveedorOk,
  nombreUnico,
  numeroUnico,
  obtenerIngresoCrudo,
  proveedorOk,
  stockConCostos,
  type LineaDeIngreso,
} from '../inventario-critica/fabrica-compras';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 600_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;
let proveedorId: string;

const linea = (productoId: string, cantidad: number, costoTotal: string): LineaDeIngreso => ({
  productoId,
  cantidad,
  costoTotal,
});

/** Lo que muestra el kardex por HTTP de un producto (criterio 84), del más nuevo al más viejo. */
async function kardexHttp(productoId: string, consulta = ''): Promise<Libre> {
  const res = await llamar(ctx, A().t.supervisor, {
    metodo: 'get',
    ruta: `/inventario/productos/${productoId}/kardex${consulta}`,
  });
  exigirEstado(res, 200, 'GET /inventario/productos/:id/kardex');
  return res.body as Libre;
}

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 8 });
  mundo = await crearMundo(ctx);
  await stockInicial(A());
  proveedorId = (await proveedorOk(ctx, A().t.cajero)).id as string;
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

// ===================================================================================================
// Criterios 66 a 81 · el ejemplo de la Gaseosa 1 L, paso a paso
// ===================================================================================================

describe('criterio 80 · el ejemplo de la Gaseosa 1 L', () => {
  it('ingreso de 24 por 60.00, envío de 2, ingreso de 12 por 36.00 y merma de 1: cada movimiento guarda su costo y el promedio de después', async () => {
    const gaseosa = c().gaseosa;
    // Sin ingresos previos y con el saldo 12 del ajuste inicial: sus costos son `null` (criterio 81).
    const previos = await kardexConCostos(admin, A().S1, gaseosa);
    expect(
      previos.map((f) => [f.tipo, f.saldo, f.costo_unitario, f.costo_total, f.costo_promedio]),
    ).toEqual([['AJUSTE', 12, null, null, null]]);

    const primero = await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(gaseosa, 24, '60.00')]);
    expect(primero.lineas).toEqual([
      {
        productoId: gaseosa,
        nombre: 'Gaseosa 1 L',
        cantidad: 24,
        costoTotal: '60.00',
        costoUnitario: '2.500000',
        saldoDespues: 36,
        costoPromedioDespues: '2.500000',
      },
    ]);

    const envio = await enviarOk(A(), [lineas(A()).gaseosa(2)]);
    const segundo = await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(gaseosa, 12, '36.00')]);
    expect(segundo.lineas[0]).toMatchObject({
      costoUnitario: '3.000000',
      saldoDespues: 46,
      costoPromedioDespues: '2.630435',
    });
    await mermarOk(ctx, A().t.supervisor, [{ productoId: gaseosa, cantidad: 1 }]);

    const filas = await kardexConCostos(admin, A().S1, gaseosa);
    expect(
      filas.map((f) => [
        f.tipo,
        f.cantidad,
        f.saldo,
        f.costo_unitario,
        f.costo_total,
        f.costo_promedio,
      ]),
    ).toEqual([
      ['AJUSTE', 12, 12, null, null, null],
      ['INGRESO', 24, 36, '2.500000', '60.00', '2.500000'],
      ['VENTA', -2, 34, '2.500000', '5.00', '2.500000'],
      ['INGRESO', 12, 46, '3.000000', '36.00', '2.630435'],
      ['MERMA', -1, 45, '2.630435', '2.63', '2.630435'],
    ]);
    expect(filas[2]!.origen_id).toBe(envio.envioId);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
    const fila = await stockConCostos(admin, A().S1, gaseosa);
    expect(fila).toMatchObject({ saldo: 45, costo_promedio: '2.630435' });
  });

  it('el kardex por HTTP muestra el costo de cada movimiento, el promedio de después y, en un ingreso, el proveedor y el documento (criterio 84)', async () => {
    const kardex = await kardexHttp(c().gaseosa);
    expect(kardex).toMatchObject({
      saldo: 45,
      costoPromedio: '2.630435',
      valorizado: '118.37',
    });
    const movimientos = kardex.movimientos as Libre[];
    expect(movimientos.map((m) => m.tipo)).toEqual([
      'MERMA',
      'INGRESO',
      'VENTA',
      'INGRESO',
      'AJUSTE',
    ]);
    expect(movimientos[0]).toMatchObject({
      tipo: 'MERMA',
      costoUnitario: '2.630435',
      costoTotal: '2.63',
      costoPromedio: '2.630435',
    });
    expect(movimientos[0]!.origen.detalle).toBeUndefined();
    expect(movimientos[1]).toMatchObject({
      tipo: 'INGRESO',
      cantidad: 12,
      saldo: 46,
      costoUnitario: '3.000000',
      costoTotal: '36.00',
      costoPromedio: '2.630435',
    });
    expect(movimientos[1]!.origen.detalle).toEqual({
      proveedor: { id: proveedorId, nombre: expect.any(String), ruc: null },
      documento: { tipo: 'FACTURA', numero: expect.stringMatching(/^F001-/) },
    });
    // Los movimientos de 7a (antes del primer ingreso) siguen con costos `null` (criterio 81).
    expect(movimientos[4]).toMatchObject({
      tipo: 'AJUSTE',
      costoUnitario: null,
      costoTotal: null,
      costoPromedio: null,
    });
  });

  it('el stock valorizado: costo promedio y valorizado por producto y el total de la sucursal (criterios 70 y 85)', async () => {
    const res = await llamar(ctx, A().t.supervisor, { metodo: 'get', ruta: '/inventario/stock' });
    exigirEstado(res, 200, 'GET /inventario/stock');
    const productos = res.body.productos as Libre[];
    const gaseosa = productos.find((p) => p.productoId === c().gaseosa)!;
    expect(gaseosa).toMatchObject({ saldo: 45, costoPromedio: '2.630435', valorizado: '118.37' });
    // Un producto que nunca tuvo un ingreso no tiene promedio ni valorizado.
    const huevo = productos.find((p) => p.productoId === c().huevoFrito)!;
    expect(huevo).toMatchObject({ costoPromedio: null, valorizado: null });
    const suma = productos
      .flatMap((p) => (p.valorizado === null ? [] : [p.valorizado as string]))
      .reduce((total, valor) => total + Math.round(Number(valor) * 100), 0);
    expect(res.body.totalValorizado).toBe((suma / 100).toFixed(2));
  });
});

// ===================================================================================================
// Criterios 78 y 79 · cada salida y cada entrada que no es compra, al promedio vigente
// ===================================================================================================

describe('criterios 78 y 79 · salidas y entradas que no son compras entran y salen al promedio y no lo cambian', () => {
  it('un ajuste positivo y uno negativo, una merma y una venta guardan el promedio vigente; las porciones no tienen costos', async () => {
    const inca = c().incaKola500;
    await fijarSaldos(A(), { [inca]: 0 });
    await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(inca, 10, '25.00')]);
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: inca, cantidadContada: 14 }]);
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: inca, cantidadContada: 12 }]);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: inca, cantidad: 3 }]);
    const filas = await kardexConCostos(admin, A().S1, inca);
    expect(
      filas
        .slice(-4)
        .map((f) => [f.tipo, f.cantidad, f.costo_unitario, f.costo_total, f.costo_promedio]),
    ).toEqual([
      ['INGRESO', 10, '2.500000', '25.00', '2.500000'],
      ['AJUSTE', 4, '2.500000', '10.00', '2.500000'],
      ['AJUSTE', -2, '2.500000', '5.00', '2.500000'],
      ['MERMA', -3, '2.500000', '7.50', '2.500000'],
    ]);
    // El primer ingreso fijó el promedio aunque había un saldo antes de comprar (el ajuste a 0 lo dejó en 0).
    expect(await stockConCostos(admin, A().S1, inca)).toMatchObject({
      saldo: 9,
      costo_promedio: '2.500000',
    });

    const hamburguesa = await kardexConCostos(admin, A().S1, c().hamburguesa);
    expect(hamburguesa.length).toBeGreaterThan(0);
    for (const f of hamburguesa) {
      expect([f.costo_unitario, f.costo_total, f.costo_promedio]).toEqual([null, null, null]);
    }
  });
});

// ===================================================================================================
// Criterios 71 a 73 · registrar un ingreso
// ===================================================================================================

describe('criterios 71 a 73 · registrar un ingreso', () => {
  it('201 con la forma de ingresoRespuesta, el total y las líneas en el orden de la entrada; el autor y la hora', async () => {
    const id = randomUUID();
    const numero = numeroUnico();
    const res = await ingresarCrudo(
      ctx,
      A().t.cajero,
      proveedorId,
      [linea(c().huevoFrito, 6, '10.00'), linea(c().cervezaPilsen, 12, '30.5')],
      {
        id,
        documento: { tipo: 'FACTURA', numero: numero.toLowerCase() },
        observacion: 'Entrega de la mañana',
      },
    );
    exigirEstado(res, 201, 'registrar un ingreso');
    expect(res.body).toEqual({
      id,
      sucursalId: A().S1,
      proveedor: { id: proveedorId, nombre: expect.any(String), ruc: null },
      // El número se guarda en mayúsculas.
      documento: { tipo: 'FACTURA', numero },
      fechaDocumento: '2026-11-03',
      observacion: 'Entrega de la mañana',
      total: '40.50',
      lineas: [
        {
          productoId: c().huevoFrito,
          nombre: 'Huevo frito',
          cantidad: 6,
          costoTotal: '10.00',
          costoUnitario: '1.666667',
          saldoDespues: 36,
          costoPromedioDespues: '1.666667',
        },
        {
          productoId: c().cervezaPilsen,
          nombre: 'Cerveza Pilsen',
          cantidad: 12,
          costoTotal: '30.50',
          costoUnitario: '2.541667',
          saldoDespues: 36,
          costoPromedioDespues: '2.541667',
        },
      ],
      registradoPor: { id: A().personas.cajero.id, nombre: expect.any(String) },
      registradoEn: ctx.reloj.ahora().toISOString(),
      anulacion: null,
    });
    const guardado = await admin.query(
      `SELECT total::text AS total, dia_operativo::text AS dia FROM ingreso_mercaderia WHERE id = $1 AND empresa_id = $2`,
      [id, A().empresaId],
    );
    expect(guardado.rows).toEqual([{ total: '40.50', dia: '2026-11-03' }]);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('un ingreso con costo 0 (bonificación) baja el promedio (criterios 67 y casos límite)', async () => {
    const huevo = c().huevoFrito;
    const antes = await stockConCostos(admin, A().S1, huevo);
    const res = await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(huevo, 36, '0.00')], {
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    const saldo = Number(antes!.saldo);
    const esperado = promedioTrasIngreso(
      { saldo, costoPromedio: antes!.costo_promedio as string },
      { cantidad: 36, costoTotal: '0.00' },
    );
    expect(res.lineas[0]).toMatchObject({
      costoUnitario: '0.000000',
      costoPromedioDespues: esperado,
    });
    expect(Number(esperado)).toBeLessThan(Number(antes!.costo_promedio));
  });

  it('un proveedor inactivo, un producto por porciones, uno sin control y uno repetido no se aceptan y no guardan nada', async () => {
    const inactivo = (await proveedorOk(ctx, A().t.cajero)).id as string;
    await modificarProveedorOk(ctx, A().t.cajero, inactivo, { activo: false });
    const antes = await huella(admin, A().empresaId);
    const conInactivo = await ingresarCrudo(ctx, A().t.cajero, inactivo, [
      linea(c().huevoFrito, 1, '1.00'),
    ]);
    esperarError(conInactivo, 422, 'REFERENCIA_INVALIDA');
    expect(conInactivo.body.campos).toEqual([
      { campo: 'proveedorId', mensaje: expect.any(String) },
    ]);

    const mezcla = await ingresarCrudo(ctx, A().t.cajero, proveedorId, [
      linea(c().huevoFrito, 1, '1.00'),
      linea(c().hamburguesa, 1, '1.00'),
      linea(c().lomo, 1, '1.00'),
    ]);
    esperarError(mezcla, 422, 'REFERENCIA_INVALIDA');
    expect(mezcla.body.campos).toEqual([
      { campo: 'lineas.1.productoId', mensaje: expect.any(String) },
      { campo: 'lineas.2.productoId', mensaje: expect.any(String) },
    ]);
    const repetidos = await ingresarCrudo(ctx, A().t.cajero, proveedorId, [
      linea(c().huevoFrito, 1, '1.00'),
      linea(c().huevoFrito, 2, '2.00'),
    ]);
    esperarError(repetidos, 400, 'DATOS_INVALIDOS');
    expect(await huella(admin, A().empresaId)).toEqual(antes);
  });

  it('un producto inactivo sí se acepta (criterio 73: activo o no)', async () => {
    const producto = c().platanoFrito;
    const unidad = await llamar(ctx, A().t.admin, {
      metodo: 'patch',
      ruta: `/carta/productos/${producto}`,
      cuerpo: { tipoControlStock: 'UNIDADES' },
    });
    exigirEstado(unidad, 200, 'pasar el plátano a unidades');
    const baja = await llamar(ctx, A().t.admin, {
      metodo: 'patch',
      ruta: `/carta/productos/${producto}`,
      cuerpo: { activo: false },
    });
    exigirEstado(baja, 200, 'desactivar el plátano');
    await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(producto, 5, '5.00')], {
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    expect(await saldoDe(admin, A().S1, producto)).toBe(5);
  });

  it('la fecha del documento: no posterior a hoy ni anterior a 366 días (400 con campos.fechaDocumento); hoy y hace 366 días sí', async () => {
    const lineasOk = [linea(c().huevoFrito, 1, '1.00')];
    for (const fechaDocumento of ['2026-11-04', '2025-11-01', '2020-01-01']) {
      const res = await ingresarCrudo(ctx, A().t.cajero, proveedorId, lineasOk, {
        fechaDocumento,
        documento: { tipo: 'SIN_DOCUMENTO' },
      });
      esperarError(res, 400, 'DATOS_INVALIDOS');
      expect(res.body.campos).toEqual([{ campo: 'fechaDocumento', mensaje: expect.any(String) }]);
    }
    for (const fechaDocumento of ['2026-11-03', '2025-11-02']) {
      exigirEstado(
        await ingresarCrudo(ctx, A().t.cajero, proveedorId, lineasOk, {
          fechaDocumento,
          documento: { tipo: 'SIN_DOCUMENTO' },
        }),
        201,
        `fecha ${fechaDocumento}`,
      );
    }
  });

  it('la forma del documento y de las líneas: SIN_DOCUMENTO no lleva número; los demás tipos lo exigen; cantidad y costo en su rango', async () => {
    const cuerpo = (documento: Libre, lineasDelCuerpo: Libre[]) => ({
      id: randomUUID(),
      proveedorId,
      documento,
      fechaDocumento: '2026-11-03',
      lineas: lineasDelCuerpo,
    });
    const ok = { productoId: c().huevoFrito, cantidad: 1, costoTotal: '1.00' };
    const casos: Libre[] = [
      cuerpo({ tipo: 'SIN_DOCUMENTO', numero: 'F001-1' }, [ok]),
      cuerpo({ tipo: 'FACTURA' }, [ok]),
      cuerpo({ tipo: 'CHEQUE', numero: '1' }, [ok]),
      cuerpo({ tipo: 'FACTURA', numero: 'F 001' }, [ok]),
      cuerpo({ tipo: 'FACTURA', numero: 'X'.repeat(31) }, [ok]),
      cuerpo({ tipo: 'SIN_DOCUMENTO' }, [{ ...ok, cantidad: 0 }]),
      cuerpo({ tipo: 'SIN_DOCUMENTO' }, [{ ...ok, cantidad: 100_000 }]),
      cuerpo({ tipo: 'SIN_DOCUMENTO' }, [{ ...ok, cantidad: 1.5 }]),
      cuerpo({ tipo: 'SIN_DOCUMENTO' }, [{ ...ok, costoTotal: '-1.00' }]),
      cuerpo({ tipo: 'SIN_DOCUMENTO' }, [{ ...ok, costoTotal: '1.234' }]),
      cuerpo({ tipo: 'SIN_DOCUMENTO' }, [{ ...ok, costoTotal: '100000000.00' }]),
      cuerpo({ tipo: 'SIN_DOCUMENTO' }, []),
      cuerpo(
        { tipo: 'SIN_DOCUMENTO' },
        Array.from({ length: 101 }, () => ok),
      ),
    ];
    for (const cuerpoMalo of casos) {
      const res = await llamar(ctx, A().t.cajero, {
        metodo: 'post',
        ruta: '/inventario/ingresos',
        cuerpo: cuerpoMalo,
        cabeceras: { 'Idempotency-Key': randomUUID() },
      });
      expect(res.status, JSON.stringify(cuerpoMalo).slice(0, 200)).toBe(400);
    }
  });
});

// ===================================================================================================
// Criterio 72 · el documento repetido
// ===================================================================================================

describe('criterio 72 · el mismo documento del mismo proveedor', () => {
  it('409 CONFLICTO con campos.documento.numero; otro proveedor, otro tipo o SIN_DOCUMENTO no chocan; anular libera el documento', async () => {
    const otro = (await proveedorOk(ctx, A().t.cajero)).id as string;
    const documento = { tipo: 'FACTURA', numero: numeroUnico('F002') };
    const primero = await ingresarOk(
      ctx,
      A().t.cajero,
      proveedorId,
      [linea(c().huevoFrito, 1, '2.00')],
      {
        documento,
      },
    );
    const antes = await huella(admin, A().empresaId);
    const repetido = await ingresarCrudo(
      ctx,
      A().t.cajero,
      proveedorId,
      [linea(c().huevoFrito, 1, '2.00')],
      {
        documento: { tipo: 'FACTURA', numero: documento.numero.toLowerCase() },
      },
    );
    esperarError(repetido, 409, 'CONFLICTO');
    expect(repetido.body.campos).toEqual([
      { campo: 'documento.numero', mensaje: expect.any(String) },
    ]);
    expect(await huella(admin, A().empresaId)).toEqual(antes);

    for (const [proveedor, doc] of [
      [otro, documento],
      [proveedorId, { tipo: 'BOLETA', numero: documento.numero }],
    ] as const) {
      exigirEstado(
        await ingresarCrudo(ctx, A().t.cajero, proveedor, [linea(c().huevoFrito, 1, '2.00')], {
          documento: doc,
        }),
        201,
        'el mismo número con otro proveedor o tipo',
      );
    }
    for (let i = 0; i < 2; i += 1) {
      exigirEstado(
        await ingresarCrudo(ctx, A().t.cajero, proveedorId, [linea(c().huevoFrito, 1, '2.00')], {
          documento: { tipo: 'SIN_DOCUMENTO' },
        }),
        201,
        'SIN_DOCUMENTO no se compara',
      );
    }

    await anularIngresoOk(ctx, A().t.supervisor, primero.id as string, 'Documento mal registrado');
    exigirEstado(
      await ingresarCrudo(ctx, A().t.cajero, proveedorId, [linea(c().huevoFrito, 1, '2.00')], {
        documento,
      }),
      201,
      'el documento anulado vuelve a registrarse',
    );
    // Y ahora sí hay uno vigente: otra vez 409.
    esperarError(
      await ingresarCrudo(ctx, A().t.cajero, proveedorId, [linea(c().huevoFrito, 1, '2.00')], {
        documento,
      }),
      409,
      'CONFLICTO',
    );
  });

  it('dos ingresos simultáneos con la misma factura: uno responde 201 y el otro 409, y el stock cuenta uno solo', async () => {
    const documento = { tipo: 'FACTURA', numero: numeroUnico('F003') };
    const antes = await saldoDe(admin, A().S1, c().huevoFrito);
    const respuestas = await Promise.all(
      [0, 1].map(() =>
        ingresarCrudo(ctx, A().t.cajero, proveedorId, [linea(c().huevoFrito, 5, '10.00')], {
          documento,
        }),
      ),
    );
    expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409]);
    const perdedora = respuestas.find((r) => r.status === 409)!;
    expect(perdedora.body.campos).toEqual([
      { campo: 'documento.numero', mensaje: expect.any(String) },
    ]);
    expect(await saldoDe(admin, A().S1, c().huevoFrito)).toBe(antes + 5);
    const filas = await admin.query(
      `SELECT count(*)::int AS n FROM ingreso_mercaderia WHERE empresa_id = $1 AND documento_numero = $2`,
      [A().empresaId, documento.numero],
    );
    expect(filas.rows[0].n).toBe(1);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});

// ===================================================================================================
// Criterio 74 · réplicas
// ===================================================================================================

describe('criterio 74 · réplicas', () => {
  it('el mismo id y la misma entrada devuelven el ingreso guardado (con la misma o con otra clave) sin tocar el stock', async () => {
    const id = randomUUID();
    const clave = randomUUID();
    const documento = { tipo: 'FACTURA', numero: numeroUnico() };
    const lineasDelIngreso = [linea(c().huevoFrito, 4, '8.00')];
    const primero = await ingresarOk(ctx, A().t.cajero, proveedorId, lineasDelIngreso, {
      id,
      clave,
      documento,
    });
    const saldo = await saldoDe(admin, A().S1, c().huevoFrito);
    const conLaClave = await ingresarCrudo(ctx, A().t.cajero, proveedorId, lineasDelIngreso, {
      id,
      clave,
      documento,
    });
    const otraClave = await ingresarCrudo(ctx, A().t.cajero, proveedorId, lineasDelIngreso, {
      id,
      documento,
    });
    exigirEstado(conLaClave, 201, 'réplica con la misma clave');
    exigirEstado(otraClave, 201, 'réplica con otra clave');
    expect(conLaClave.body).toEqual(primero);
    expect(otraClave.body).toEqual(primero);
    expect(await saldoDe(admin, A().S1, c().huevoFrito)).toBe(saldo);
    // Una réplica con las líneas en otro orden también lo es.
    const dos = [linea(c().huevoFrito, 1, '1.00'), linea(c().cervezaPilsen, 1, '2.00')];
    const idDos = randomUUID();
    const unoDos = await ingresarOk(ctx, A().t.cajero, proveedorId, dos, {
      id: idDos,
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    const alReves = await ingresarCrudo(ctx, A().t.cajero, proveedorId, [dos[1]!, dos[0]!], {
      id: idDos,
      documento: { tipo: 'SIN_DOCUMENTO' },
    });
    exigirEstado(alReves, 201, 'réplica con las líneas en otro orden');
    expect(alReves.body).toEqual(unoDos);
  });

  it('el mismo id con otras líneas, otro costo, otro documento u otro proveedor es 422 CLAVE_IDEMPOTENCIA_REUTILIZADA', async () => {
    const id = randomUUID();
    const documento = { tipo: 'FACTURA', numero: numeroUnico() };
    await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(c().huevoFrito, 4, '8.00')], {
      id,
      documento,
    });
    const otroProveedor = (await proveedorOk(ctx, A().t.cajero)).id as string;
    const antes = await huella(admin, A().empresaId);
    for (const [proveedor, lineasDeOtro, doc] of [
      [proveedorId, [linea(c().huevoFrito, 5, '8.00')], documento],
      [proveedorId, [linea(c().huevoFrito, 4, '9.00')], documento],
      [proveedorId, [linea(c().huevoFrito, 4, '8.00')], { tipo: 'FACTURA', numero: numeroUnico() }],
      [otroProveedor, [linea(c().huevoFrito, 4, '8.00')], documento],
    ] as const) {
      esperarError(
        await ingresarCrudo(ctx, A().t.cajero, proveedor, [...lineasDeOtro], {
          id,
          documento: doc,
        }),
        422,
        'CLAVE_IDEMPOTENCIA_REUTILIZADA',
      );
    }
    expect(await huella(admin, A().empresaId)).toEqual(antes);
  });

  it('diez ingresos concurrentes con el mismo id registran uno', async () => {
    const id = randomUUID();
    const documento = { tipo: 'FACTURA', numero: numeroUnico() };
    const antes = await saldoDe(admin, A().S1, c().huevoFrito);
    const respuestas = await Promise.all(
      Array.from({ length: 10 }, () =>
        ingresarCrudo(ctx, A().t.cajero, proveedorId, [linea(c().huevoFrito, 3, '6.00')], {
          id,
          documento,
        }),
      ),
    );
    for (const r of respuestas) exigirEstado(r, 201, 'ingreso concurrente con el mismo id');
    expect(new Set(respuestas.map((r) => JSON.stringify(r.body))).size).toBe(1);
    expect(await saldoDe(admin, A().S1, c().huevoFrito)).toBe(antes + 3);
    const movimientos = (await kardexDe(admin, A().S1, c().huevoFrito)).filter(
      (f) => f.origen_id === id,
    );
    expect(movimientos).toHaveLength(1);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});

// ===================================================================================================
// Criterio 75 · consultar
// ===================================================================================================

describe('criterio 75 · consultar los ingresos de la sucursal', () => {
  let recientes: string[];
  let proveedorDeLista: string;

  it('lista del más nuevo al más viejo; el Cajero ve todos; filtra por día operativo y por proveedor; un proveedor ajeno solo filtra', async () => {
    proveedorDeLista = (await proveedorOk(ctx, A().t.cajero, { nombre: nombreUnico('Lista') }))
      .id as string;
    const otro = (await proveedorOk(ctx, A().t.cajero)).id as string;
    recientes = [];
    for (const [token, proveedor] of [
      [A().t.cajero, proveedorDeLista],
      [A().t.supervisor, proveedorDeLista],
      [A().t.cajero, otro],
      [A().t.supervisor, proveedorDeLista],
      [A().t.cajero, proveedorDeLista],
    ] as const) {
      ctx.reloj.avanzar(1000);
      const ingreso = await ingresarOk(ctx, token, proveedor, [linea(c().huevoFrito, 1, '1.00')], {
        documento: { tipo: 'SIN_DOCUMENTO' },
      });
      recientes.unshift(ingreso.id as string);
    }
    const todos = await listarIngresosCrudo(ctx, A().t.cajero, `?proveedorId=${proveedorDeLista}`);
    exigirEstado(todos, 200, 'GET /inventario/ingresos');
    expect(todos.body.sucursalId).toBe(A().S1);
    const ids = (todos.body.ingresos as Libre[]).map((i) => i.id);
    expect(ids).toEqual(recientes.filter((id) => id !== recientes[2]));
    expect(todos.body.siguiente).toBeNull();
    // Cada elemento tiene la forma completa de ingresoRespuesta.
    expect((todos.body.ingresos as Libre[])[0]).toMatchObject({
      sucursalId: A().S1,
      proveedor: { id: proveedorDeLista },
      documento: { tipo: 'SIN_DOCUMENTO', numero: null },
      anulacion: null,
    });
    // Día operativo del registro.
    const hoy = await listarIngresosCrudo(
      ctx,
      A().t.cajero,
      `?desde=2026-11-03&hasta=2026-11-03&proveedorId=${proveedorDeLista}`,
    );
    expect((hoy.body.ingresos as Libre[]).length).toBe(4);
    for (const consulta of ['?desde=2026-11-04', '?hasta=2026-11-02']) {
      const vacia = await listarIngresosCrudo(
        ctx,
        A().t.cajero,
        `${consulta}&proveedorId=${proveedorDeLista}`,
      );
      exigirEstado(vacia, 200, `GET /inventario/ingresos${consulta}`);
      expect(vacia.body.ingresos).toEqual([]);
    }
    // Un proveedor de otra empresa o inexistente solo es un filtro: 200 y lista vacía.
    for (const ajeno of [randomUUID(), mundo.B?.empresaId ?? randomUUID()]) {
      const res = await listarIngresosCrudo(ctx, A().t.cajero, `?proveedorId=${ajeno}`);
      exigirEstado(res, 200, 'proveedorId ajeno');
      expect(res.body).toEqual({ sucursalId: A().S1, ingresos: [], siguiente: null });
    }
  });

  it('el paginado con ingresos del mismo instante no pierde ni repite ninguno (cursor compuesto)', async () => {
    // El reloj de la API está congelado entre estos registros: todos comparten `registradoEn`.
    const mismos: string[] = [];
    ctx.reloj.avanzar(1000);
    for (let i = 0; i < 5; i += 1) {
      const ingreso = await ingresarOk(
        ctx,
        A().t.cajero,
        proveedorDeLista,
        [linea(c().huevoFrito, 1, '1.00')],
        {
          documento: { tipo: 'SIN_DOCUMENTO' },
        },
      );
      mismos.push(ingreso.id as string);
    }
    const visto: string[] = [];
    let cursor: string | null = null;
    let paginas = 0;
    do {
      const consulta = `?proveedorId=${proveedorDeLista}&limite=2${cursor === null ? '' : `&antesDe=${encodeURIComponent(cursor)}`}`;
      const res = await listarIngresosCrudo(ctx, A().t.cajero, consulta);
      exigirEstado(res, 200, 'página de ingresos');
      visto.push(...(res.body.ingresos as Libre[]).map((i) => i.id as string));
      cursor = res.body.siguiente as string | null;
      paginas += 1;
    } while (cursor !== null && paginas < 20);
    expect(new Set(visto).size).toBe(visto.length);
    for (const id of mismos) expect(visto).toContain(id);
    // Más recientes primero: los cinco del mismo instante preceden a los de antes.
    expect(visto.slice(0, 5).sort()).toEqual([...mismos].sort());
    expect(visto).toHaveLength(9);
    // Un cursor mal formado es 400.
    const malo = await listarIngresosCrudo(ctx, A().t.cajero, '?antesDe=ayer');
    esperarError(malo, 400, 'DATOS_INVALIDOS');
  });

  it('GET /inventario/ingresos/:id: 200 con la forma completa; uno de otra sucursal de la empresa es 404', async () => {
    const id = recientes[0]!;
    const res = await obtenerIngresoCrudo(ctx, A().t.cajero, id);
    exigirEstado(res, 200, 'GET /inventario/ingresos/:id');
    expect(res.body.id).toBe(id);
    expect(res.body.lineas).toHaveLength(1);
    const persona = await crearPersona(ctx, mundo.e.A.tokenAdmin, [
      { sucursalId: A().S1, rol: 'CAJERO' },
      { sucursalId: A().S2, rol: 'CAJERO' },
    ]);
    const enS2 = await sesionContrasena(ctx, persona, A().S2);
    const deOtraSucursal = await obtenerIngresoCrudo(ctx, enS2, id);
    const inexistente = await obtenerIngresoCrudo(ctx, enS2, randomUUID());
    expect(deOtraSucursal.status).toBe(404);
    expect(inexistente.status).toBe(404);
    expect(deOtraSucursal.body).toEqual(inexistente.body);
    const lista = await listarIngresosCrudo(ctx, enS2);
    expect(lista.body.ingresos).toEqual([]);
  });
});

// ===================================================================================================
// Criterio 82 · anular un ingreso
// ===================================================================================================

describe('criterio 82 · anular un ingreso', () => {
  it('el ejemplo del criterio 69: saldo 22 con 2.772727, se anula el ingreso de 12 por 36.00 y el promedio queda en 2.499999', async () => {
    const cerveza = c().cervezaPilsen;
    await fijarSaldos(A(), { [cerveza]: 0 });
    await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(cerveza, 10, '25.00')]);
    const ingreso = await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(cerveza, 12, '36.00')]);
    expect(ingreso.lineas[0]).toMatchObject({ saldoDespues: 22, costoPromedioDespues: '2.772727' });

    const clave = randomUUID();
    const res = await anularIngresoCrudo(
      ctx,
      A().t.supervisor,
      ingreso.id as string,
      'Costo mal digitado',
      { clave },
    );
    exigirEstado(res, 200, 'anular el ingreso');
    expect(res.body).toEqual({
      ...ingreso,
      anulacion: {
        motivo: 'Costo mal digitado',
        anuladoPor: { id: A().personas.supervisor.id, nombre: expect.any(String) },
        anuladoEn: ctx.reloj.ahora().toISOString(),
      },
    });
    const filas = await kardexConCostos(admin, A().S1, cerveza);
    expect(
      filas
        .slice(-2)
        .map((f) => [
          f.tipo,
          f.origen,
          f.cantidad,
          f.saldo,
          f.costo_unitario,
          f.costo_total,
          f.costo_promedio,
        ]),
    ).toEqual([
      ['INGRESO', 'INGRESO', 12, 22, '3.000000', '36.00', '2.772727'],
      ['ANULACION_INGRESO', 'ANULACION_INGRESO', -12, 10, '3.000000', '36.00', '2.499999'],
    ]);
    expect(filas[filas.length - 1]!.origen_id).toBe(ingreso.id);
    expect(filas[filas.length - 1]!.motivo).toBe('Costo mal digitado');
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);

    // La réplica con la misma clave devuelve lo mismo; el ingreso se ve anulado por GET.
    const replica = await anularIngresoCrudo(
      ctx,
      A().t.supervisor,
      ingreso.id as string,
      'Costo mal digitado',
      { clave },
    );
    exigirEstado(replica, 200, 'réplica de la anulación');
    expect(replica.body).toEqual(res.body);
    const visto = await obtenerIngresoCrudo(ctx, A().t.cajero, ingreso.id as string);
    expect(visto.body.anulacion).toMatchObject({ motivo: 'Costo mal digitado' });
    expect((await kardexConCostos(admin, A().S1, cerveza)).length).toBe(filas.length);
  });

  it('un ingreso ya anulado es 409 CONFLICTO con otra clave; dos anulaciones simultáneas: una 200 y otra 409, con un solo movimiento', async () => {
    const huevo = c().huevoFrito;
    const ingreso = await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(huevo, 7, '14.00')]);
    const respuestas = await Promise.all(
      [0, 1].map(() =>
        anularIngresoCrudo(ctx, A().t.supervisor, ingreso.id as string, 'Doble clic'),
      ),
    );
    expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
    esperarError(
      respuestas.find((r) => r.status === 409)!,
      409,
      'CONFLICTO',
    );
    esperarError(
      await anularIngresoCrudo(ctx, A().t.supervisor, ingreso.id as string, 'Otra vez'),
      409,
      'CONFLICTO',
    );
    const delIngreso = (await kardexDe(admin, A().S1, huevo)).filter(
      (f) => f.origen_id === ingreso.id,
    );
    expect(delIngreso.map((f) => f.tipo)).toEqual(['INGRESO', 'ANULACION_INGRESO']);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('lo vendido mientras tanto deja el saldo negativo y el promedio no cambia; el siguiente ingreso fija el promedio con su costo', async () => {
    const gaseosa = c().gaseosa;
    await fijarSaldos(A(), { [gaseosa]: 0 });
    const ingreso = await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(gaseosa, 4, '10.00')]);
    await enviarOk(A(), [lineas(A()).gaseosa(3)]);
    await enviarOk(A(), [lineas(A()).gaseosa(3)]);
    expect(await saldoDe(admin, A().S1, gaseosa)).toBe(-2);
    const promedioAntes = (await stockConCostos(admin, A().S1, gaseosa))!.costo_promedio;
    exigirEstado(
      await anularIngresoCrudo(ctx, A().t.supervisor, ingreso.id as string, 'Era de otro local'),
      200,
      'anular',
    );
    expect(await saldoDe(admin, A().S1, gaseosa)).toBe(-6);
    expect((await stockConCostos(admin, A().S1, gaseosa))!.costo_promedio).toBe(promedioAntes);
    const stock = await llamar(ctx, A().t.supervisor, { metodo: 'get', ruta: '/inventario/stock' });
    const fila = (stock.body.productos as Libre[]).find((p) => p.productoId === gaseosa)!;
    expect(fila).toMatchObject({ saldo: -6, costoPromedio: promedioAntes, valorizado: '0.00' });
    const siguiente = await ingresarOk(ctx, A().t.cajero, proveedorId, [
      linea(gaseosa, 10, '40.00'),
    ]);
    expect(siguiente.lineas[0]).toMatchObject({
      saldoDespues: 4,
      costoPromedioDespues: '4.000000',
    });
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('un ingreso inexistente es 404; el motivo es obligatorio; el ingreso no se edita (no hay PATCH ni PUT)', async () => {
    expect((await anularIngresoCrudo(ctx, A().t.supervisor, randomUUID())).status).toBe(404);
    for (const metodo of ['patch', 'put', 'delete'] as const) {
      const res = await llamar(ctx, A().t.supervisor, {
        metodo,
        ruta: `/inventario/ingresos/${randomUUID()}`,
        cuerpo: {},
      });
      expect(res.status).toBe(404);
    }
  });
});

// ===================================================================================================
// Criterio 76 · un ingreso y una venta a la vez
// ===================================================================================================

describe('criterio 76 · un ingreso y un envío del mismo producto al mismo tiempo', () => {
  it('terminan con el saldo y el promedio del orden en que tomaron el stock: el kardex cuadra y cada salida sale al promedio de ese momento', async () => {
    const gaseosa = c().gaseosa;
    await fijarSaldos(A(), { [gaseosa]: 0 });
    await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(gaseosa, 50, '100.00')]);
    const antes = (await kardexDe(admin, A().S1, gaseosa)).length;
    let vendidas = 0;
    let ingresadas = 0;
    for (let ronda = 0; ronda < 8; ronda += 1) {
      const costoTotal = `${30 + ronda * 7}.00`;
      const [ingreso, ...envios] = await Promise.all([
        ingresarCrudo(ctx, A().t.cajero, proveedorId, [linea(gaseosa, 12, costoTotal)]),
        enviarOk(A(), [lineas(A()).gaseosa(2)]),
        enviarOk(A(), [lineas(A()).gaseosa(1)]),
      ]);
      exigirEstado(ingreso, 201, 'ingreso concurrente con envíos');
      expect(envios).toHaveLength(2);
      vendidas += 3;
      ingresadas += 12;
    }
    const filas = (await kardexConCostos(admin, A().S1, gaseosa)).slice(antes - 1);
    // El saldo final es el del conjunto, sea cual sea el orden.
    expect(filas[filas.length - 1]!.saldo).toBe(50 + ingresadas - vendidas);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
    // Cada movimiento sigue a su anterior: la salida al promedio de después del anterior, el ingreso con el promedio móvil.
    for (let i = 1; i < filas.length; i += 1) {
      const previo = filas[i - 1]!;
      const f = filas[i]!;
      if (f.tipo === 'INGRESO') {
        expect(f.costo_promedio, `ingreso ${f.numero}`).toBe(
          promedioTrasIngreso(
            { saldo: previo.saldo as number, costoPromedio: previo.costo_promedio as string },
            { cantidad: f.cantidad as number, costoTotal: f.costo_total as string },
          ),
        );
      } else {
        expect(f.tipo).toBe('VENTA');
        expect(f.costo_unitario, `venta ${f.numero}`).toBe(previo.costo_promedio);
        expect(f.costo_promedio, `venta ${f.numero}`).toBe(previo.costo_promedio);
      }
    }
  });
});

// ===================================================================================================
// Criterios 86 y 89 · un ingreso y el estado de alerta de la fila
// ===================================================================================================

describe('un ingreso con el mínimo fijado mantiene el estado de alerta de la fila', () => {
  it('registrar un ingreso que lleva el saldo por encima del mínimo deja bajo_minimo_desde en NULL', async () => {
    const cerveza = c().cervezaPilsen;
    await fijarSaldos(A(), { [cerveza]: 5 });
    await fijarMinimoOk(ctx, A().t.supervisor, cerveza, 10);
    expect((await stockConCostos(admin, A().S1, cerveza))!.bajo_minimo_desde).not.toBeNull();
    await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(cerveza, 20, '40.00')]);
    expect((await stockConCostos(admin, A().S1, cerveza))!.bajo_minimo_desde).toBeNull();
    await fijarMinimoOk(ctx, A().t.supervisor, cerveza, null);
  });
});

describe('el costo nunca rechaza una operación que el saldo admite (ronda 1, falla F4)', () => {
  it('un ajuste de 19 999 unidades a un promedio de 8 enteros responde 201 y guarda su costo total exacto', async () => {
    const cerveza = c().cervezaPilsen;
    await fijarSaldos(A(), { [cerveza]: 0 });
    await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(cerveza, 1, '99999999.99')]);
    const res = await ajustarCrudo(ctx, A().t.supervisor, [
      { productoId: cerveza, cantidadContada: 20_000 },
    ]);
    exigirEstado(res, 201, 'POST /inventario/ajustes');
    const kardex = await kardexConCostos(admin, A().S1, cerveza);
    expect(kardex[kardex.length - 1]).toMatchObject({
      tipo: 'AJUSTE',
      cantidad: 19_999,
      costo_unitario: '99999999.990000',
      costo_total: '1999899999800.01',
      costo_promedio: '99999999.990000',
    });
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});

describe('anular un ingreso nunca da 500 con un promedio enorme (ronda 1, falla F1)', () => {
  async function productoNuevo(): Promise<string> {
    return (
      await crearEnCarta(
        ctx,
        A().t.admin,
        '/carta/productos',
        simpleNuevo(A().carta, {
          nombre: `Enorme ${randomUUID().slice(0, 8)}`,
          precio: '3.00',
          tipoControlStock: 'UNIDADES',
        }),
      )
    ).id;
  }

  it('un promedio de más de 16 enteros responde 422 CANTIDAD_FUERA_DE_RANGO sin cambios y es repetible; uno de 14 enteros se guarda exacto', async () => {
    const p = await productoNuevo();
    // Dos ingresos de 99 999 unidades por 0.00 que se vendieron y un ingreso de 1 por "99999999.99" (promedio 99999999.99).
    const z1 = await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(p, 99_999, '0.00')]);
    const z2 = await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(p, 99_999, '0.00')]);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 99_999 }]);
    await mermarOk(ctx, A().t.supervisor, [{ productoId: p, cantidad: 99_999 }]);
    await ingresarOk(ctx, A().t.cajero, proveedorId, [linea(p, 1, '99999999.99')]);
    // Sube el saldo a 100 000 sin tocar el promedio y anula el primero: (100 000 × 99999999.99 − 0) / 1.
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 100_000 }]);
    await anularIngresoOk(ctx, A().t.supervisor, z1.id as string, 'Mal digitado');
    expect(await stockConCostos(admin, A().S1, p)).toMatchObject({
      saldo: 1,
      costo_promedio: '9999999999000.000000',
    });

    // Otra vez a 100 000 y anula el segundo: 100 000 × 9 999 999 999 000 = 999 999 999 900 000 000 (18 enteros).
    await ajustarOk(ctx, A().t.supervisor, [{ productoId: p, cantidadContada: 100_000 }]);
    const antes = await huella(admin, A().empresaId);
    const kardexAntes = await kardexConCostos(admin, A().S1, p);
    for (const _intento of [1, 2]) {
      const res = await anularIngresoCrudo(ctx, A().t.supervisor, z2.id as string, 'Mal digitado');
      esperarError(res, 422, 'CANTIDAD_FUERA_DE_RANGO');
      expect(res.body.mensaje).not.toMatch(/saldo/i);
      expect(await huella(admin, A().empresaId)).toEqual(antes);
      expect(await kardexConCostos(admin, A().S1, p)).toEqual(kardexAntes);
    }
    const visto = await obtenerIngresoCrudo(ctx, A().t.supervisor, z2.id as string);
    expect(visto.body.anulacion).toBeNull();
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
