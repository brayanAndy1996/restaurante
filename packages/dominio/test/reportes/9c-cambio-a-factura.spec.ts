// spec: 009-reportes (pruebas protegidas)
//
// P4c · El cambio de boleta por factura en el reporte de control (reglas puras), 009 criterio 83 (entrega 9c):
// - `esCambioAFactura(accion, detalle)`: `true` solo si la acción es `emitir_nota_credito` y `detalle.tipoNota` es
//   `CAMBIO_A_FACTURA` (`TIPO_NOTA_CAMBIO_A_FACTURA`); `false` con `ANULACION`, `DEVOLUCION`, otra acción o un `detalle` que no
//   es un objeto, y nunca lanza;
// - `montoDeDetalle` da `null` para un cambio aunque el `detalle` traiga `total` (no es una pérdida);
// - `descripcionDeDetalle` de un cambio: `«numero» · Cambio a factura de «original.numero» por «factura.numero»`; si falta el
//   número del original o el de la factura, `«numero» · Cambio a factura`; si falta el de la nota, `Cambio a factura`;
// - `cantidadDeDetalle` sigue `null` (las notas no tienen cantidad);
// - las notas `ANULACION` y `DEVOLUCION` no cambian: monto = `total`, descripción = número de la nota.
// Lectura de la especificación: el `detalle` de la fila `emitir_nota_credito` tiene la forma de 006 (`numero`, `tipoNota`,
// `original: { id, numero }`, `total`, `factura: { id, numero } | null`), la misma de `control.spec.ts`.
// Hoy falla por "No implementado": `esCambioAFactura` lanza `Error('No implementado')` y `montoDeDetalle` y
// `descripcionDeDetalle` todavía tratan al cambio como cualquier otra nota.
import { describe, expect, it } from 'vitest';
import {
  ACCIONES_DE_CONTROL,
  TIPO_NOTA_CAMBIO_A_FACTURA,
  cantidadDeDetalle,
  descripcionDeDetalle,
  esCambioAFactura,
  montoDeDetalle,
} from '../../src/reportes';

const ORIGINAL = '11111111-1111-4111-8111-111111111111';
const NOTA = '55555555-5555-4555-8555-555555555555';
const FACTURA = '77777777-7777-4777-8777-777777777777';

/** El `detalle` de la nota que emitió el cambio de la boleta B001-00000124 por la factura F001-00000010 (ejemplo del criterio 83). */
const CAMBIO = {
  notaId: NOTA,
  numero: 'BC01-00000003',
  tipoNota: 'CAMBIO_A_FACTURA',
  original: { id: ORIGINAL, numero: 'B001-00000124' },
  total: '69.20',
  lineas: [{ posicionOrigen: 1, cantidad: 2, neto: '56.00' }],
  devolucion: null,
  factura: { id: FACTURA, numero: 'F001-00000010' },
};

const ANULACION = { ...CAMBIO, tipoNota: 'ANULACION', factura: null };
const DEVOLUCION = {
  ...CAMBIO,
  numero: 'BC01-00000004',
  tipoNota: 'DEVOLUCION',
  total: '28.00',
  factura: null,
  devolucion: {
    turnoId: ORIGINAL,
    pagos: [{ medio: 'EFECTIVO', monto: '28.00' }],
    redondeo: '0.00',
  },
};

const CAMBIO_ACCION = 'emitir_nota_credito';

describe('TIPO_NOTA_CAMBIO_A_FACTURA', () => {
  it('es el tipo de nota que guarda 006: CAMBIO_A_FACTURA', () => {
    expect(TIPO_NOTA_CAMBIO_A_FACTURA).toBe('CAMBIO_A_FACTURA');
  });
});

describe('esCambioAFactura', () => {
  it('sí para emitir_nota_credito con tipoNota CAMBIO_A_FACTURA', () => {
    expect(esCambioAFactura(CAMBIO_ACCION, CAMBIO)).toBe(true);
    expect(esCambioAFactura(CAMBIO_ACCION, { tipoNota: 'CAMBIO_A_FACTURA' })).toBe(true);
  });

  it('no para una anulación ni para una devolución', () => {
    expect(esCambioAFactura(CAMBIO_ACCION, ANULACION)).toBe(false);
    expect(esCambioAFactura(CAMBIO_ACCION, DEVOLUCION)).toBe(false);
    expect(esCambioAFactura(CAMBIO_ACCION, { tipoNota: 'ANULACION' })).toBe(false);
    expect(esCambioAFactura(CAMBIO_ACCION, { tipoNota: 'DEVOLUCION' })).toBe(false);
  });

  it('no para otra acción, aunque su detalle diga CAMBIO_A_FACTURA', () => {
    for (const accion of ACCIONES_DE_CONTROL.filter((a) => a !== CAMBIO_ACCION)) {
      expect(esCambioAFactura(accion, CAMBIO), accion).toBe(false);
    }
    expect(esCambioAFactura('otra_accion', CAMBIO)).toBe(false);
    expect(esCambioAFactura('', CAMBIO)).toBe(false);
  });

  it('no para un tipoNota ausente, vacío, de otra capitalización o que no es texto', () => {
    for (const tipoNota of [
      undefined,
      null,
      '',
      'cambio_a_factura',
      'Cambio_A_Factura',
      'CAMBIO',
      1,
      true,
      {},
      [],
    ]) {
      expect(esCambioAFactura(CAMBIO_ACCION, { ...CAMBIO, tipoNota }), String(tipoNota)).toBe(
        false,
      );
    }
    expect(esCambioAFactura(CAMBIO_ACCION, {})).toBe(false);
  });

  it('un detalle que no es un objeto da false y nunca lanza', () => {
    for (const detalle of [
      null,
      undefined,
      'CAMBIO_A_FACTURA',
      'texto',
      42,
      true,
      [],
      ['CAMBIO_A_FACTURA'],
    ]) {
      expect(() => esCambioAFactura(CAMBIO_ACCION, detalle)).not.toThrow();
      expect(esCambioAFactura(CAMBIO_ACCION, detalle), JSON.stringify(detalle)).toBe(false);
    }
  });
});

describe('montoDeDetalle · el cambio no es una pérdida', () => {
  it('un cambio da null aunque el detalle traiga el total', () => {
    expect(CAMBIO.total).toBe('69.20');
    expect(montoDeDetalle(CAMBIO_ACCION, CAMBIO)).toBeNull();
    expect(montoDeDetalle(CAMBIO_ACCION, { ...CAMBIO, total: '1234567.89' })).toBeNull();
    expect(
      montoDeDetalle(CAMBIO_ACCION, { tipoNota: 'CAMBIO_A_FACTURA', total: '28.00' }),
    ).toBeNull();
  });

  it('las anulaciones y las devoluciones siguen dando su total', () => {
    expect(montoDeDetalle(CAMBIO_ACCION, ANULACION)).toBe('69.20');
    expect(montoDeDetalle(CAMBIO_ACCION, DEVOLUCION)).toBe('28.00');
  });

  it('con otra acción, el tipoNota del detalle no cambia nada', () => {
    expect(
      montoDeDetalle('anular_item', { totalAnulado: '28.00', tipoNota: 'CAMBIO_A_FACTURA' }),
    ).toBe('28.00');
  });
});

describe('cantidadDeDetalle · una nota no tiene cantidad', () => {
  it('el cambio, la anulación y la devolución dan null', () => {
    expect(cantidadDeDetalle(CAMBIO_ACCION, CAMBIO)).toBeNull();
    expect(cantidadDeDetalle(CAMBIO_ACCION, ANULACION)).toBeNull();
    expect(cantidadDeDetalle(CAMBIO_ACCION, DEVOLUCION)).toBeNull();
  });
});

describe('descripcionDeDetalle · los tres formatos del cambio (criterio 83)', () => {
  it('con los tres números: «nota · Cambio a factura de «original» por «factura»»', () => {
    expect(descripcionDeDetalle(CAMBIO_ACCION, CAMBIO)).toBe(
      'BC01-00000003 · Cambio a factura de B001-00000124 por F001-00000010',
    );
    expect(
      descripcionDeDetalle(CAMBIO_ACCION, {
        ...CAMBIO,
        numero: 'FC02-00000120',
        original: { id: ORIGINAL, numero: 'B002-00000005' },
        factura: { id: FACTURA, numero: 'F002-00000007' },
      }),
    ).toBe('FC02-00000120 · Cambio a factura de B002-00000005 por F002-00000007');
  });

  it('si falta el número del original o el de la factura: «nota · Cambio a factura»', () => {
    const sinNumero = (parte: object) => ({ ...CAMBIO, ...parte });
    const casos: Array<[string, object]> = [
      ['original sin número', { original: { id: ORIGINAL } }],
      ['original null', { original: null }],
      ['sin original', { original: undefined }],
      ['factura sin número', { factura: { id: FACTURA } }],
      ['factura null', { factura: null }],
      ['sin factura', { factura: undefined }],
      ['ninguno de los dos', { original: undefined, factura: undefined }],
    ];
    for (const [nombre, parte] of casos) {
      expect(descripcionDeDetalle(CAMBIO_ACCION, sinNumero(parte)), nombre).toBe(
        'BC01-00000003 · Cambio a factura',
      );
    }
  });

  it('si falta el número de la nota: «Cambio a factura»', () => {
    expect(descripcionDeDetalle(CAMBIO_ACCION, { ...CAMBIO, numero: undefined })).toBe(
      'Cambio a factura',
    );
    expect(
      descripcionDeDetalle(CAMBIO_ACCION, {
        ...CAMBIO,
        numero: undefined,
        original: undefined,
        factura: null,
      }),
    ).toBe('Cambio a factura');
    expect(descripcionDeDetalle(CAMBIO_ACCION, { tipoNota: 'CAMBIO_A_FACTURA' })).toBe(
      'Cambio a factura',
    );
  });

  it('nunca lanza con un detalle raro de un cambio', () => {
    for (const parte of [{ original: 'texto' }, { factura: 42 }, { original: [] }, { numero: 7 }]) {
      expect(() => descripcionDeDetalle(CAMBIO_ACCION, { ...CAMBIO, ...parte })).not.toThrow();
    }
  });
});

describe('descripcionDeDetalle · las demás notas no cambian', () => {
  it('una anulación y una devolución siguen mostrando solo el número de la nota', () => {
    expect(descripcionDeDetalle(CAMBIO_ACCION, ANULACION)).toBe('BC01-00000003');
    expect(descripcionDeDetalle(CAMBIO_ACCION, DEVOLUCION)).toBe('BC01-00000004');
  });

  it('una anulación sin número sigue dando null (no «Cambio a factura»)', () => {
    expect(descripcionDeDetalle(CAMBIO_ACCION, { ...ANULACION, numero: undefined })).toBeNull();
    expect(descripcionDeDetalle(CAMBIO_ACCION, { ...DEVOLUCION, numero: undefined })).toBeNull();
  });

  it('con otra acción, el tipoNota del detalle no cambia la descripción', () => {
    expect(
      descripcionDeDetalle('anular_item', { nombre: 'Lomo saltado', tipoNota: 'CAMBIO_A_FACTURA' }),
    ).toBe('Lomo saltado');
  });
});
