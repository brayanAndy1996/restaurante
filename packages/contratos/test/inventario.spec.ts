import { describe, expect, it } from 'vitest';
import {
  CODIGOS_ERROR,
  ajusteEntradaSchema,
  cargaEntradaSchema,
  cursorDeIngresosSchema,
  ingresosConsultaSchema,
  errorRespuestaSchema,
  eventoInventarioStockSchema,
  kardexConsultaSchema,
  kardexRespuestaSchema,
  mermaEntradaSchema,
  movimientoKardexSchema,
  operacionStockRespuestaSchema,
  porcionesRespuestaSchema,
  productoCrearEntradaSchema,
  productoModificarEntradaSchema,
  productoRespuestaSchema,
  reglasComanderoRespuestaSchema,
  reglasInventarioEntradaSchema,
  reglasInventarioRespuestaSchema,
  stockConsultaSchema,
  stockProductoSchema,
  stockSucursalRespuestaSchema,
} from '../src';

// Esquemas del inventario, entrega 7a (historia 007, criterios 1 a 3, 30, 31, 39, 40, 46, 47 y 53): formato de los
// datos, no reglas de negocio.

const ID_1 = '11111111-1111-1111-1111-111111111111';
const ID_2 = '22222222-2222-2222-2222-222222222222';
const ID_3 = '33333333-3333-3333-3333-333333333333';
const AHORA = '2026-11-03T12:00:00.000Z';

function campos(resultado: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) {
  return (resultado.error?.issues ?? []).map((i) => i.path.join('.'));
}

describe('reglas de la sucursal (criterios 1 y 2)', () => {
  it('la entrada pide un booleano y rechaza campos desconocidos', () => {
    expect(
      reglasInventarioEntradaSchema.safeParse({ bloquearUnidadesSinStock: true }).success,
    ).toBe(true);
    expect(reglasInventarioEntradaSchema.safeParse({}).success).toBe(false);
    expect(
      reglasInventarioEntradaSchema.safeParse({ bloquearUnidadesSinStock: 'si' }).success,
    ).toBe(false);
    expect(
      reglasInventarioEntradaSchema.safeParse({ bloquearUnidadesSinStock: true, sucursalId: ID_1 })
        .success,
    ).toBe(false);
  });

  it('las respuestas traen la sucursal y las reglas', () => {
    const reglas = { sucursalId: ID_1, bloquearUnidadesSinStock: false };
    expect(reglasInventarioRespuestaSchema.safeParse(reglas).success).toBe(true);
    expect(
      reglasComanderoRespuestaSchema.safeParse({ ...reglas, controlActivo: true }).success,
    ).toBe(true);
    expect(reglasComanderoRespuestaSchema.safeParse(reglas).success).toBe(false);
  });
});

describe('destino de los sobrantes en la carta (criterio 3)', () => {
  const crear = {
    tipo: 'SIMPLE',
    nombre: 'Ají de gallina',
    familiaId: ID_1,
    precio: '18.00',
    estacionId: null,
    tipoControlStock: 'PORCIONES',
  };

  it('es opcional en el alta y la edición, y solo admite MERMA o DIA_SIGUIENTE', () => {
    expect(productoCrearEntradaSchema.safeParse(crear).success).toBe(true);
    expect(
      productoCrearEntradaSchema.safeParse({ ...crear, destinoSobrantes: 'DIA_SIGUIENTE' }).success,
    ).toBe(true);
    expect(
      campos(productoCrearEntradaSchema.safeParse({ ...crear, destinoSobrantes: 'TIRAR' })),
    ).toEqual(['destinoSobrantes']);
    expect(productoModificarEntradaSchema.safeParse({ destinoSobrantes: 'MERMA' }).success).toBe(
      true,
    );
    expect(productoModificarEntradaSchema.safeParse({ destinoSobrantes: null }).success).toBe(
      false,
    );
  });

  it('cuenta como un campo enviado en la edición', () => {
    expect(productoModificarEntradaSchema.safeParse({}).success).toBe(false);
    expect(
      productoModificarEntradaSchema.safeParse({ destinoSobrantes: 'DIA_SIGUIENTE' }).success,
    ).toBe(true);
  });

  it('la respuesta lo valida cuando viene', () => {
    const base = {
      id: ID_1,
      tipo: 'SIMPLE',
      nombre: 'Ají de gallina',
      familiaId: ID_2,
      precio: '18.00',
      seVendeSolo: true,
      estacionId: null,
      tipoControlStock: 'PORCIONES',
      fotoUrl: null,
      activo: true,
      orden: 1,
      descripcion: null,
      afectacionIgv: 'GRAVADO',
      aplicaIcbper: false,
      grupos: [],
      componentes: [],
      usadoEn: { combos: [], modificadores: [] },
      creadoEn: AHORA,
      actualizadoEn: AHORA,
    };
    expect(productoRespuestaSchema.safeParse({ ...base, destinoSobrantes: 'MERMA' }).success).toBe(
      true,
    );
    expect(productoRespuestaSchema.safeParse({ ...base, destinoSobrantes: 'OTRO' }).success).toBe(
      false,
    );
  });
});

describe('errores de stock (criterios 6, 12 y 29)', () => {
  it('los códigos están en el catálogo', () => {
    expect(CODIGOS_ERROR).toContain('STOCK_INSUFICIENTE');
    expect(CODIGOS_ERROR).toContain('CANTIDAD_FUERA_DE_RANGO');
  });

  it('faltantes lleva producto, nombre, disponible y pedido', () => {
    const ok = errorRespuestaSchema.safeParse({
      codigo: 'STOCK_INSUFICIENTE',
      mensaje: 'No alcanza: Hamburguesa clásica (quedan 2)',
      faltantes: [{ productoId: ID_1, nombre: 'Hamburguesa clásica', disponible: 2, pedido: 3 }],
    });
    expect(ok.success).toBe(true);
    const sinNombre = errorRespuestaSchema.safeParse({
      codigo: 'STOCK_INSUFICIENTE',
      mensaje: 'x',
      faltantes: [{ productoId: ID_1, disponible: 2, pedido: 3 }],
    });
    expect(sinNombre.success).toBe(false);
    const negativo = errorRespuestaSchema.safeParse({
      codigo: 'STOCK_INSUFICIENTE',
      mensaje: 'x',
      faltantes: [{ productoId: ID_1, nombre: 'A', disponible: -1, pedido: 3 }],
    });
    expect(negativo.success).toBe(false);
  });
});

describe('porciones del día y cargas (criterios 30 y 31)', () => {
  const producto = {
    productoId: ID_1,
    nombre: 'Ají de gallina',
    familia: { id: ID_2, nombre: 'Platos de fondo' },
    disponible: 8,
    cargadasHoy: 8,
    vendidasHoy: 0,
    destinoSobrantes: 'DIA_SIGUIENTE',
    agotado: false,
  };

  it('la lista trae la sucursal, el día operativo y los productos', () => {
    const lista = { sucursalId: ID_1, diaOperativo: '2026-11-03', productos: [producto] };
    expect(porcionesRespuestaSchema.safeParse(lista).success).toBe(true);
    expect(
      porcionesRespuestaSchema.safeParse({ ...lista, diaOperativo: '2026-02-31' }).success,
    ).toBe(false);
    expect(
      porcionesRespuestaSchema.safeParse({
        ...lista,
        productos: [{ ...producto, destinoSobrantes: null }],
      }).success,
    ).toBe(false);
  });

  it('la carga acepta de 1 a 50 líneas con cantidades de 1 a 9999', () => {
    const linea = (productoId: string, cantidad: number) => ({ productoId, cantidad });
    expect(cargaEntradaSchema.safeParse({ id: ID_3, lineas: [linea(ID_1, 20)] }).success).toBe(
      true,
    );
    expect(cargaEntradaSchema.safeParse({ id: ID_3, lineas: [linea(ID_1, 9999)] }).success).toBe(
      true,
    );
    expect(cargaEntradaSchema.safeParse({ id: ID_3, lineas: [] }).success).toBe(false);
    expect(cargaEntradaSchema.safeParse({ id: ID_3, lineas: [linea(ID_1, 0)] }).success).toBe(
      false,
    );
    expect(cargaEntradaSchema.safeParse({ id: ID_3, lineas: [linea(ID_1, 10000)] }).success).toBe(
      false,
    );
    expect(cargaEntradaSchema.safeParse({ id: ID_3, lineas: [linea(ID_1, 1.5)] }).success).toBe(
      false,
    );
    expect(
      cargaEntradaSchema.safeParse({ id: 'no-es-uuid', lineas: [linea(ID_1, 1)] }).success,
    ).toBe(false);
  });

  it('la carga rechaza 51 líneas y los productos repetidos (sin distinguir mayúsculas)', () => {
    const cincuenta = Array.from({ length: 50 }, (_, i) => ({
      productoId: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
      cantidad: 1,
    }));
    expect(cargaEntradaSchema.safeParse({ id: ID_3, lineas: cincuenta }).success).toBe(true);
    expect(
      cargaEntradaSchema.safeParse({
        id: ID_3,
        lineas: [...cincuenta, { productoId: ID_1, cantidad: 1 }],
      }).success,
    ).toBe(false);
    const repetido = cargaEntradaSchema.safeParse({
      id: ID_3,
      lineas: [
        { productoId: 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA', cantidad: 1 },
        { productoId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', cantidad: 2 },
      ],
    });
    expect(campos(repetido)).toEqual(['lineas.1.productoId']);
  });

  it('la carga es estricta: ni el id de la empresa ni campos ajenos', () => {
    const lineas = [{ productoId: ID_1, cantidad: 1 }];
    expect(cargaEntradaSchema.safeParse({ id: ID_3, lineas, empresaId: ID_2 }).success).toBe(false);
    expect(cargaEntradaSchema.safeParse({ id: ID_3, lineas, sucursalId: ID_2 }).success).toBe(
      false,
    );
    expect(
      cargaEntradaSchema.safeParse({
        id: ID_3,
        lineas: [{ productoId: ID_1, cantidad: 1, motivo: 'x' }],
      }).success,
    ).toBe(false);
  });
});

describe('ajustes y mermas (criterios 39 y 40)', () => {
  it('el ajuste pide motivo de 1 a 300 y la cantidad contada de 0 a 9999999', () => {
    const ajuste = (motivo: string, cantidadContada: number) => ({
      id: ID_3,
      motivo,
      lineas: [{ productoId: ID_1, cantidadContada }],
    });
    expect(ajusteEntradaSchema.safeParse(ajuste('Conteo', 7)).success).toBe(true);
    expect(ajusteEntradaSchema.safeParse(ajuste('Conteo', 0)).success).toBe(true);
    expect(ajusteEntradaSchema.safeParse(ajuste('Conteo', 9999999)).success).toBe(true);
    expect(ajusteEntradaSchema.safeParse(ajuste('Conteo', 10000000)).success).toBe(false);
    expect(ajusteEntradaSchema.safeParse(ajuste('Conteo', -1)).success).toBe(false);
    expect(ajusteEntradaSchema.safeParse(ajuste('Conteo', 2.5)).success).toBe(false);
    expect(ajusteEntradaSchema.safeParse(ajuste('', 7)).success).toBe(false);
    expect(ajusteEntradaSchema.safeParse(ajuste('   ', 7)).success).toBe(false);
    expect(ajusteEntradaSchema.safeParse(ajuste('a'.repeat(300), 7)).success).toBe(true);
    expect(ajusteEntradaSchema.safeParse(ajuste('a'.repeat(301), 7)).success).toBe(false);
  });

  it('el ajuste acepta hasta 200 líneas, sin repetidos, y es estricto', () => {
    const lineas = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        productoId: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
        cantidadContada: 1,
      }));
    expect(
      ajusteEntradaSchema.safeParse({ id: ID_3, motivo: 'm', lineas: lineas(200) }).success,
    ).toBe(true);
    expect(
      ajusteEntradaSchema.safeParse({ id: ID_3, motivo: 'm', lineas: lineas(201) }).success,
    ).toBe(false);
    expect(ajusteEntradaSchema.safeParse({ id: ID_3, motivo: 'm', lineas: [] }).success).toBe(
      false,
    );
    const repetido = ajusteEntradaSchema.safeParse({
      id: ID_3,
      motivo: 'm',
      lineas: [
        { productoId: ID_1, cantidadContada: 1 },
        { productoId: ID_2, cantidadContada: 1 },
        { productoId: ID_1, cantidadContada: 2 },
      ],
    });
    expect(campos(repetido)).toEqual(['lineas.2.productoId']);
    expect(
      ajusteEntradaSchema.safeParse({ id: ID_3, motivo: 'm', lineas: lineas(1), empresaId: ID_1 })
        .success,
    ).toBe(false);
  });

  it('la merma pide motivo y cantidad de 1 a 9999999', () => {
    const merma = (cantidad: number, motivo = 'Vencido') => ({
      id: ID_3,
      motivo,
      lineas: [{ productoId: ID_1, cantidad }],
    });
    expect(mermaEntradaSchema.safeParse(merma(3)).success).toBe(true);
    expect(mermaEntradaSchema.safeParse(merma(9999999)).success).toBe(true);
    expect(mermaEntradaSchema.safeParse(merma(0)).success).toBe(false);
    expect(mermaEntradaSchema.safeParse(merma(10000000)).success).toBe(false);
    expect(mermaEntradaSchema.safeParse(merma(1.2)).success).toBe(false);
    expect(mermaEntradaSchema.safeParse(merma(1, '')).success).toBe(false);
    expect(mermaEntradaSchema.safeParse({ id: ID_3, lineas: merma(1).lineas }).success).toBe(false);
  });

  it('la respuesta de una operación admite carga (sin motivo), ajuste y merma', () => {
    const operacion = {
      id: ID_3,
      tipo: 'CARGA',
      motivo: null,
      lineas: [
        {
          productoId: ID_1,
          nombre: 'Ají de gallina',
          cantidad: 20,
          saldoAntes: 8,
          saldoDespues: 28,
        },
      ],
      registradaPor: { id: ID_2, nombre: 'Rosa' },
      registradaEn: AHORA,
    };
    expect(operacionStockRespuestaSchema.safeParse(operacion).success).toBe(true);
    expect(
      operacionStockRespuestaSchema.safeParse({
        ...operacion,
        tipo: 'AJUSTE',
        motivo: 'Conteo',
        lineas: [{ ...operacion.lineas[0], cantidad: -3, saldoAntes: 10, saldoDespues: 7 }],
      }).success,
    ).toBe(true);
    expect(operacionStockRespuestaSchema.safeParse({ ...operacion, tipo: 'INGRESO' }).success).toBe(
      false,
    );
  });
});

describe('stock y kardex (criterios 46 y 47)', () => {
  const producto = {
    productoId: ID_1,
    nombre: 'Gaseosa 1 L',
    familia: { id: ID_2, nombre: 'Bebidas' },
    tipoControlStock: 'UNIDADES',
    activo: true,
    saldo: -2,
    costoPromedio: null,
    valorizado: null,
    stockMinimo: null,
    bajoMinimo: false,
    ultimoMovimientoEn: AHORA,
  };

  it('la consulta de stock filtra por control y busca por texto', () => {
    expect(stockConsultaSchema.safeParse({}).success).toBe(true);
    expect(stockConsultaSchema.safeParse({ control: 'PORCIONES', buscar: 'ají' }).success).toBe(
      true,
    );
    expect(stockConsultaSchema.safeParse({ control: 'SIN_CONTROL' }).success).toBe(false);
    expect(stockConsultaSchema.safeParse({ otro: 'x' }).success).toBe(false);
  });

  it('el stock de un producto admite saldo negativo, costos nulos y SIN_CONTROL con historia', () => {
    expect(stockProductoSchema.safeParse(producto).success).toBe(true);
    // Un producto con historia de stock que pasa a SIN_CONTROL sigue en la lista (007, ronda 1, decisión 6).
    expect(
      stockProductoSchema.safeParse({ ...producto, tipoControlStock: 'SIN_CONTROL' }).success,
    ).toBe(true);
    expect(stockProductoSchema.safeParse({ ...producto, saldo: 10000000 }).success).toBe(false);
    expect(stockProductoSchema.safeParse({ ...producto, saldo: 1.5 }).success).toBe(false);
    expect(
      stockSucursalRespuestaSchema.safeParse({
        sucursalId: ID_1,
        diaOperativo: '2026-11-03',
        productos: [producto],
        totalValorizado: '0.00',
      }).success,
    ).toBe(true);
  });

  it('la consulta del kardex convierte los números del URL y aplica el límite por defecto', () => {
    expect(kardexConsultaSchema.parse({})).toEqual({ limite: 50 });
    expect(
      kardexConsultaSchema.parse({
        desde: '2026-11-01',
        hasta: '2026-11-03',
        antesDe: '12',
        limite: '200',
      }),
    ).toEqual({ desde: '2026-11-01', hasta: '2026-11-03', antesDe: 12, limite: 200 });
  });

  it('la consulta del kardex rechaza límites, páginas y días inválidos', () => {
    expect(kardexConsultaSchema.safeParse({ limite: '0' }).success).toBe(false);
    expect(kardexConsultaSchema.safeParse({ limite: '201' }).success).toBe(false);
    expect(kardexConsultaSchema.safeParse({ limite: '1.5' }).success).toBe(false);
    expect(kardexConsultaSchema.safeParse({ limite: 'mucho' }).success).toBe(false);
    expect(kardexConsultaSchema.safeParse({ antesDe: '0' }).success).toBe(false);
    expect(kardexConsultaSchema.safeParse({ antesDe: '-3' }).success).toBe(false);
    expect(kardexConsultaSchema.safeParse({ desde: '03/11/2026' }).success).toBe(false);
    expect(kardexConsultaSchema.safeParse({ hasta: '2026-13-01' }).success).toBe(false);
    expect(kardexConsultaSchema.safeParse({ productoId: ID_1 }).success).toBe(false);
  });

  const movimiento = {
    numero: 3,
    pendiente: false,
    fecha: AHORA,
    diaOperativo: '2026-11-03',
    tipo: 'VENTA',
    origen: { tipo: 'ENVIO', id: ID_3 },
    cantidad: -2,
    saldo: 10,
    costoUnitario: null,
    costoTotal: null,
    costoPromedio: null,
    motivo: null,
    autor: { tipo: 'PERSONA', id: ID_2, nombre: 'Rosa' },
  };

  it('un movimiento del kardex distingue a la persona del sistema', () => {
    expect(movimientoKardexSchema.safeParse(movimiento).success).toBe(true);
    expect(
      movimientoKardexSchema.safeParse({ ...movimiento, autor: { tipo: 'SISTEMA' } }).success,
    ).toBe(true);
    expect(
      movimientoKardexSchema.safeParse({ ...movimiento, autor: { tipo: 'PERSONA' } }).success,
    ).toBe(false);
    expect(movimientoKardexSchema.safeParse({ ...movimiento, tipo: 'OTRO' }).success).toBe(false);
    expect(
      movimientoKardexSchema.safeParse({ ...movimiento, origen: { tipo: 'ENVIO' } }).success,
    ).toBe(false);
  });

  it('el cierre pendiente va sin número, como pendiente y con el sistema de autor', () => {
    const cierre = {
      ...movimiento,
      numero: null,
      pendiente: true,
      tipo: 'MERMA',
      origen: { tipo: 'CIERRE_DIA', id: null },
      cantidad: -13,
      saldo: 0,
      motivo: 'Sobrantes del día 2026-11-03',
      autor: { tipo: 'SISTEMA' },
    };
    expect(movimientoKardexSchema.safeParse(cierre).success).toBe(true);
    expect(movimientoKardexSchema.safeParse({ ...movimiento, numero: 0 }).success).toBe(false);
  });

  it('la respuesta del kardex trae el producto, el saldo, los movimientos y la página siguiente', () => {
    const respuesta = {
      producto: { id: ID_1, nombre: 'Gaseosa 1 L', tipoControlStock: 'UNIDADES' },
      sucursalId: ID_2,
      saldo: 10,
      costoPromedio: null,
      valorizado: null,
      movimientos: [movimiento],
      siguiente: null,
    };
    expect(kardexRespuestaSchema.safeParse(respuesta).success).toBe(true);
    expect(kardexRespuestaSchema.safeParse({ ...respuesta, siguiente: 2 }).success).toBe(true);
    expect(kardexRespuestaSchema.safeParse({ ...respuesta, siguiente: 0 }).success).toBe(false);
    expect(kardexRespuestaSchema.safeParse({ ...respuesta, movimientos: undefined }).success).toBe(
      false,
    );
  });
});

describe('evento inventario.stock (criterio 53)', () => {
  const evento = (productoIds: string[] | null) => ({
    empresaId: ID_1,
    sala: { tipo: 'sucursal', sucursalId: ID_2 },
    nombre: 'inventario.stock',
    datos: { sucursalId: ID_2, productoIds },
  });

  it('lleva solo ids a la sala de la sucursal; null significa "vuelve a pedir todo"', () => {
    expect(eventoInventarioStockSchema.safeParse(evento([ID_3])).success).toBe(true);
    expect(eventoInventarioStockSchema.safeParse(evento(null)).success).toBe(true);
    const cien = Array.from(
      { length: 100 },
      (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
    );
    expect(eventoInventarioStockSchema.safeParse(evento(cien)).success).toBe(true);
    expect(eventoInventarioStockSchema.safeParse(evento([...cien, ID_3])).success).toBe(false);
  });

  it('rechaza otro nombre o una sala de empresa', () => {
    expect(
      eventoInventarioStockSchema.safeParse({ ...evento([ID_3]), nombre: 'inventario.otro' })
        .success,
    ).toBe(false);
    expect(
      eventoInventarioStockSchema.safeParse({ ...evento([ID_3]), sala: { tipo: 'empresa' } })
        .success,
    ).toBe(false);
  });
});

describe('el cursor de la lista de ingresos (7b, criterio 75)', () => {
  it('acepta un instante o un instante con el id del último ingreso, y se usa en la consulta', () => {
    const instante = '2026-11-03T15:00:00.000Z';
    expect(cursorDeIngresosSchema.safeParse(instante).success).toBe(true);
    expect(cursorDeIngresosSchema.safeParse(`${instante}_${ID_1}`).success).toBe(true);
    expect(ingresosConsultaSchema.parse({ antesDe: `${instante}_${ID_1}` })).toEqual({
      antesDe: `${instante}_${ID_1}`,
      limite: 50,
    });
  });

  it.each([
    'ayer',
    '2026-11-03',
    '2026-13-45T10:00:00.000Z',
    '2026-11-03T15:00:00.000Z_abc',
    '',
    // Horas que no existen y fechas que `Date.parse` "corrige" (ronda 1, falla F2).
    '2026-11-03T24:00:00Z',
    '2026-11-03T12:60:00Z',
    '2026-11-03T12:00:60Z',
    '1900-02-29T00:00:00Z',
    '2026-00-10T00:00:00Z',
    '2026-11-00T00:00:00Z',
  ])('rechaza %j', (cursor) => {
    expect(cursorDeIngresosSchema.safeParse(cursor).success).toBe(false);
  });

  it.each(['2000-02-29T00:00:00Z', '0001-01-01T00:00:00Z', '9999-12-31T23:59:59.999999Z'])(
    'acepta el extremo real %j',
    (cursor) => {
      expect(cursorDeIngresosSchema.safeParse(cursor).success).toBe(true);
      expect(cursorDeIngresosSchema.safeParse(`${cursor}_${ID_1}`).success).toBe(true);
    },
  );
});
