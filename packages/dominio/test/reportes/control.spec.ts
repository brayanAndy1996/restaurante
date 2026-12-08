// spec: 009-reportes (pruebas protegidas)
//
// P4a · Lectura del `detalle` de la auditoría en el reporte de control (reglas puras), criterio 36 de `spec.md`, con los
// `detalle` que guardan las secciones 004 (criterios 41 y 43) y 006 (criterios 46 y 154) para cada acción:
// - `montoDeDetalle`: `totalAnulado` (anulaciones), `monto` (descuentos, aplicado o quitado), `valorReferencial`
//   (cortesías) y `total` (notas de crédito), tal como quedó guardado, sin recalcular;
// - `cantidadDeDetalle`: `cantidadAnulada` (anular ítem) y `cantidad` (cortesías); `null` en descuentos, anulación de una
//   orden y notas de crédito;
// - `descripcionDeDetalle`: el nombre del producto, "Toda la cuenta" en un descuento por cuenta, "Orden de Mesa 4" o "Venta
//   de mostrador" en la anulación de una orden y el número de la nota (`BC01-00000003`);
// - una fila vieja con un `detalle` incompleto (o una acción que no es de control) da `null` y nunca lanza.
// Lecturas de la especificación que no dice todo: en `anular_orden`, `mesas` es `[{ id, nombre }]` con el nombre a secas de
// la mesa (`"4"`) como lo guarda 004, y la descripción antepone "Mesa" ("Orden de Mesa 4"); en un descuento por cuenta
// `itemId` es `null`. Los montos del `detalle` son texto con 2 decimales (así los guardan 004 y 006).
// Hoy falla por "No implementado": las tres funciones lanzan `Error('No implementado')`.
import { describe, expect, it } from 'vitest';
import {
  ACCIONES_DE_CONTROL,
  cantidadDeDetalle,
  descripcionDeDetalle,
  montoDeDetalle,
} from '../../src/reportes';

const ORDEN = '11111111-1111-4111-8111-111111111111';
const ITEM = '22222222-2222-4222-8222-222222222222';
const PRODUCTO = '33333333-3333-4333-8333-333333333333';
const MESA = '44444444-4444-4444-8444-444444444444';
const NOTA = '55555555-5555-4555-8555-555555555555';
const MOZO = '66666666-6666-4666-8666-666666666666';

// Los `detalle` de las siete acciones, con la forma de la especificación de cada sección.
const ANULAR_ITEM = {
  ordenId: ORDEN,
  productoId: PRODUCTO,
  nombre: 'Lomo saltado',
  cantidadAnulada: 1,
  vigenteAntes: 2,
  vigenteDespues: 1,
  precioUnitario: '28.00',
  totalAnulado: '28.00',
  destinoStock: 'MERMA',
};

const ANULAR_ORDEN = {
  mesas: [{ id: MESA, nombre: '4' }],
  mozoId: MOZO,
  items: [
    { itemId: ITEM, nombre: 'Lomo saltado', cantidadAnulada: 2, totalAnulado: '61.00' },
    { itemId: ORDEN, nombre: 'Combo hamburguesa', cantidadAnulada: 2, totalAnulado: '54.80' },
  ],
  totalAnulado: '115.80',
  destinoStock: 'VUELVE',
};

const DESCUENTO_ITEM = {
  ordenId: ORDEN,
  itemId: ITEM,
  nombre: 'Lomo saltado',
  tipo: 'PORCENTAJE',
  valor: '10.00',
  monto: '5.60',
};

const DESCUENTO_CUENTA = {
  ordenId: ORDEN,
  itemId: null,
  nombre: null,
  tipo: 'MONTO',
  valor: '5.00',
  monto: '5.00',
};

const CORTESIA = {
  ordenId: ORDEN,
  itemId: ITEM,
  nombre: 'Gaseosa 1 L',
  cantidad: 2,
  valorReferencial: '18.00',
};

const NOTA_CREDITO = {
  notaId: NOTA,
  numero: 'BC01-00000003',
  tipoNota: 'DEVOLUCION',
  original: { id: ORDEN, numero: 'B001-00000001' },
  total: '28.00',
  lineas: [{ posicionOrigen: 1, cantidad: 1, neto: '28.00' }],
  devolucion: { turnoId: ORDEN, pagos: [{ medio: 'EFECTIVO', monto: '28.00' }], redondeo: '0.00' },
  factura: null,
};

describe('montoDeDetalle', () => {
  it('anulación de ítem y de orden: `totalAnulado` tal como se guardó', () => {
    expect(montoDeDetalle('anular_item', ANULAR_ITEM)).toBe('28.00');
    expect(montoDeDetalle('anular_orden', ANULAR_ORDEN)).toBe('115.80');
  });

  it('descuentos: `monto` del momento en que se aplicó o se quitó', () => {
    expect(montoDeDetalle('aplicar_descuento', DESCUENTO_ITEM)).toBe('5.60');
    expect(montoDeDetalle('quitar_descuento', DESCUENTO_ITEM)).toBe('5.60');
    expect(montoDeDetalle('aplicar_descuento', DESCUENTO_CUENTA)).toBe('5.00');
  });

  it('cortesías: `valorReferencial` (no el precio ni la cantidad)', () => {
    expect(montoDeDetalle('aplicar_cortesia', CORTESIA)).toBe('18.00');
    expect(montoDeDetalle('quitar_cortesia', CORTESIA)).toBe('18.00');
  });

  it('nota de crédito: `total`', () => {
    expect(montoDeDetalle('emitir_nota_credito', NOTA_CREDITO)).toBe('28.00');
  });

  it('no recalcula: devuelve el texto guardado aunque no coincida con otros campos del detalle', () => {
    // Un descuento por porcentaje cuyo monto cambió después: el reporte muestra el monto que guardó la auditoría.
    expect(montoDeDetalle('aplicar_descuento', { ...DESCUENTO_ITEM, valor: '50.00' })).toBe('5.60');
    expect(montoDeDetalle('anular_item', { ...ANULAR_ITEM, precioUnitario: '1.00' })).toBe('28.00');
    expect(montoDeDetalle('anular_item', { ...ANULAR_ITEM, totalAnulado: '0.10' })).toBe('0.10');
    expect(montoDeDetalle('emitir_nota_credito', { ...NOTA_CREDITO, total: '1234567.89' })).toBe(
      '1234567.89',
    );
  });

  it('un `detalle` sin el monto (filas viejas) da `null`', () => {
    const casos: Array<[string, unknown]> = [
      ['anular_item', { ...ANULAR_ITEM, totalAnulado: undefined }],
      ['anular_orden', { mesas: [], mozoId: MOZO, items: [] }],
      [
        'aplicar_descuento',
        { ordenId: ORDEN, itemId: ITEM, nombre: 'Lomo saltado', tipo: 'MONTO', valor: '5.00' },
      ],
      ['quitar_descuento', { ordenId: ORDEN, itemId: null }],
      ['aplicar_cortesia', { ordenId: ORDEN, itemId: ITEM, nombre: 'Gaseosa 1 L', cantidad: 1 }],
      ['quitar_cortesia', {}],
      ['emitir_nota_credito', { notaId: NOTA, numero: 'BC01-00000003' }],
    ];
    for (const [accion, detalle] of casos)
      expect(montoDeDetalle(accion, detalle), accion).toBeNull();
  });

  it('un monto de otro campo no se toma por el de la acción (el `monto` de un descuento no es el de una cortesía)', () => {
    expect(
      montoDeDetalle('aplicar_cortesia', {
        ...CORTESIA,
        valorReferencial: undefined,
        monto: '9.99',
      }),
    ).toBeNull();
    expect(
      montoDeDetalle('anular_item', { ...ANULAR_ITEM, totalAnulado: undefined, monto: '9.99' }),
    ).toBeNull();
    expect(
      montoDeDetalle('aplicar_descuento', { ...DESCUENTO_ITEM, monto: undefined, total: '9.99' }),
    ).toBeNull();
  });

  it('tolera cualquier `detalle` raro sin lanzar: `null`, texto, número, arreglo o un campo de otro tipo', () => {
    for (const accion of ACCIONES_DE_CONTROL) {
      for (const detalle of [null, undefined, 'texto', 42, [], [ANULAR_ITEM]]) {
        expect(montoDeDetalle(accion, detalle), `${accion} ${JSON.stringify(detalle)}`).toBeNull();
      }
    }
  });

  it('una acción que no es de control da `null`', () => {
    for (const accion of [
      'abrir_turno',
      'exportar_comprobantes',
      'ANULAR_ITEM_ENVIADO',
      '',
      'toString',
    ]) {
      expect(montoDeDetalle(accion, ANULAR_ITEM), accion).toBeNull();
    }
  });
});

describe('cantidadDeDetalle', () => {
  it('anular ítem: `cantidadAnulada`', () => {
    expect(cantidadDeDetalle('anular_item', ANULAR_ITEM)).toBe(1);
    expect(cantidadDeDetalle('anular_item', { ...ANULAR_ITEM, cantidadAnulada: 3 })).toBe(3);
  });

  it('cortesías (aplicada y quitada): `cantidad`', () => {
    expect(cantidadDeDetalle('aplicar_cortesia', CORTESIA)).toBe(2);
    expect(cantidadDeDetalle('quitar_cortesia', CORTESIA)).toBe(2);
  });

  it('descuentos, anulación de una orden y notas de crédito no tienen cantidad (`null`)', () => {
    expect(cantidadDeDetalle('aplicar_descuento', DESCUENTO_ITEM)).toBeNull();
    expect(cantidadDeDetalle('quitar_descuento', DESCUENTO_CUENTA)).toBeNull();
    // Aunque el detalle traiga un campo `cantidad`, el descuento y la nota no tienen cantidad.
    expect(cantidadDeDetalle('aplicar_descuento', { ...DESCUENTO_ITEM, cantidad: 4 })).toBeNull();
    expect(cantidadDeDetalle('anular_orden', ANULAR_ORDEN)).toBeNull();
    expect(
      cantidadDeDetalle('anular_orden', { ...ANULAR_ORDEN, cantidad: 2, cantidadAnulada: 2 }),
    ).toBeNull();
    expect(cantidadDeDetalle('emitir_nota_credito', NOTA_CREDITO)).toBeNull();
    expect(cantidadDeDetalle('emitir_nota_credito', { ...NOTA_CREDITO, cantidad: 1 })).toBeNull();
  });

  it('un `detalle` incompleto o raro da `null`', () => {
    expect(
      cantidadDeDetalle('anular_item', { ...ANULAR_ITEM, cantidadAnulada: undefined }),
    ).toBeNull();
    expect(cantidadDeDetalle('aplicar_cortesia', { ...CORTESIA, cantidad: undefined })).toBeNull();
    for (const accion of ACCIONES_DE_CONTROL) {
      for (const detalle of [null, undefined, 'texto', 42, [], {}]) {
        expect(
          cantidadDeDetalle(accion, detalle),
          `${accion} ${JSON.stringify(detalle)}`,
        ).toBeNull();
      }
    }
  });

  it('una acción que no es de control da `null`', () => {
    expect(cantidadDeDetalle('abrir_turno', ANULAR_ITEM)).toBeNull();
    expect(cantidadDeDetalle('', CORTESIA)).toBeNull();
  });
});

describe('descripcionDeDetalle', () => {
  it('anular ítem, descuento por ítem y cortesías: el nombre del producto', () => {
    expect(descripcionDeDetalle('anular_item', ANULAR_ITEM)).toBe('Lomo saltado');
    expect(descripcionDeDetalle('aplicar_descuento', DESCUENTO_ITEM)).toBe('Lomo saltado');
    expect(descripcionDeDetalle('quitar_descuento', DESCUENTO_ITEM)).toBe('Lomo saltado');
    expect(descripcionDeDetalle('aplicar_cortesia', CORTESIA)).toBe('Gaseosa 1 L');
    expect(descripcionDeDetalle('quitar_cortesia', CORTESIA)).toBe('Gaseosa 1 L');
  });

  it('descuento por cuenta: "Toda la cuenta" (aplicado o quitado)', () => {
    expect(descripcionDeDetalle('aplicar_descuento', DESCUENTO_CUENTA)).toBe('Toda la cuenta');
    expect(descripcionDeDetalle('quitar_descuento', DESCUENTO_CUENTA)).toBe('Toda la cuenta');
  });

  it('anulación de una orden: "Orden de Mesa 4" con su mesa o "Venta de mostrador" sin mesas', () => {
    expect(descripcionDeDetalle('anular_orden', ANULAR_ORDEN)).toBe('Orden de Mesa 4');
    expect(descripcionDeDetalle('anular_orden', { ...ANULAR_ORDEN, mesas: [] })).toBe(
      'Venta de mostrador',
    );
  });

  it('nota de crédito: el número de la nota', () => {
    expect(descripcionDeDetalle('emitir_nota_credito', NOTA_CREDITO)).toBe('BC01-00000003');
    expect(
      descripcionDeDetalle('emitir_nota_credito', { ...NOTA_CREDITO, numero: 'FC02-00000120' }),
    ).toBe('FC02-00000120');
  });

  it('un `detalle` incompleto da `null` y nunca lanza', () => {
    expect(descripcionDeDetalle('anular_item', { ...ANULAR_ITEM, nombre: undefined })).toBeNull();
    expect(
      descripcionDeDetalle('aplicar_descuento', { ...DESCUENTO_ITEM, nombre: undefined }),
    ).toBeNull();
    expect(descripcionDeDetalle('aplicar_cortesia', { ...CORTESIA, nombre: undefined })).toBeNull();
    expect(
      descripcionDeDetalle('emitir_nota_credito', { ...NOTA_CREDITO, numero: undefined }),
    ).toBeNull();
    for (const accion of ACCIONES_DE_CONTROL) {
      for (const detalle of [null, undefined, 'texto', 42, []]) {
        expect(
          descripcionDeDetalle(accion, detalle),
          `${accion} ${JSON.stringify(detalle)}`,
        ).toBeNull();
      }
    }
  });

  it('una acción que no es de control da `null`', () => {
    expect(descripcionDeDetalle('abrir_turno', ANULAR_ITEM)).toBeNull();
    expect(descripcionDeDetalle('exportar_comprobantes', NOTA_CREDITO)).toBeNull();
  });
});

describe('las tres funciones juntas, una fila por acción', () => {
  it('cada acción de control da su monto, su cantidad y su descripción', () => {
    const filas: Array<[string, unknown, string, number | null, string]> = [
      ['anular_item', ANULAR_ITEM, '28.00', 1, 'Lomo saltado'],
      ['anular_orden', ANULAR_ORDEN, '115.80', null, 'Orden de Mesa 4'],
      ['aplicar_descuento', DESCUENTO_ITEM, '5.60', null, 'Lomo saltado'],
      ['quitar_descuento', DESCUENTO_CUENTA, '5.00', null, 'Toda la cuenta'],
      ['aplicar_cortesia', CORTESIA, '18.00', 2, 'Gaseosa 1 L'],
      ['quitar_cortesia', CORTESIA, '18.00', 2, 'Gaseosa 1 L'],
      ['emitir_nota_credito', NOTA_CREDITO, '28.00', null, 'BC01-00000003'],
    ];
    expect(filas.map(([accion]) => accion)).toEqual([...ACCIONES_DE_CONTROL]);
    for (const [accion, detalle, monto, cantidad, descripcion] of filas) {
      expect(montoDeDetalle(accion, detalle), `${accion}: monto`).toBe(monto);
      expect(cantidadDeDetalle(accion, detalle), `${accion}: cantidad`).toBe(cantidad);
      expect(descripcionDeDetalle(accion, detalle), `${accion}: descripción`).toBe(descripcion);
    }
  });

  it('no modifica el `detalle` que lee', () => {
    const detalle = structuredClone(ANULAR_ORDEN);
    montoDeDetalle('anular_orden', detalle);
    cantidadDeDetalle('anular_orden', detalle);
    descripcionDeDetalle('anular_orden', detalle);
    expect(detalle).toEqual(ANULAR_ORDEN);
  });
});
