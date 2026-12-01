// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P2 · Reglas puras de estados del pedido para llevar y delivery (criterios 6 y 7, con 14): `venceEnPedido`,
// `estadoVigentePedido` y `siguienteEstadoPedido`. Todas las horas son de Lima (UTC-5); el martes 3 de noviembre de
// 2026 es martes.
//
// Cubre: cada ejemplo del criterio 6 (los bordes 29:59.999 y 30:00.000, una `ABIERTA` que sigue `ABIERTA` a las
// 23:00, un `PENDIENTE` sin `venceEn` como `RangeError`); la tabla completa de transiciones del criterio 7 (todos los
// estados contra las tres acciones); y los `RangeError` del criterio 14 (fechas inválidas, estados y acciones
// desconocidos).
import { describe, expect, it } from 'vitest';
import {
  ESTADOS_ORDEN,
  MINUTOS_VENCIMIENTO_PEDIDO,
  estadoVigentePedido,
  siguienteEstadoPedido,
  venceEnPedido,
  type AccionPedido,
  type EstadoOrden,
} from '../../src';

const MIN = 60_000;

/** Un instante de Lima del martes 3 de noviembre de 2026. */
const lima = (hora: string): Date => new Date(`2026-11-03T${hora}-05:00`);

describe('venceEnPedido (criterio 6)', () => {
  it('la constante es de 30 minutos', () => {
    expect(MINUTOS_VENCIMIENTO_PEDIDO).toBe(30);
  });

  it('suma 30 minutos exactos: creado 20:00:00.000 vence 20:30:00.000', () => {
    expect(venceEnPedido(lima('20:00:00.000')).getTime()).toBe(lima('20:30:00.000').getTime());
  });

  it('conserva los milisegundos', () => {
    expect(venceEnPedido(lima('20:00:00.123')).getTime()).toBe(lima('20:30:00.123').getTime());
  });

  it('cruza la medianoche y el cambio de día sin perder minutos', () => {
    const creado = new Date('2026-11-03T23:45:00-05:00');
    expect(venceEnPedido(creado).getTime()).toBe(new Date('2026-11-04T00:15:00-05:00').getTime());
  });

  it('no modifica la fecha que recibe y devuelve otra instancia', () => {
    const creado = lima('20:00:00.000');
    const antes = creado.getTime();
    const vence = venceEnPedido(creado);
    expect(creado.getTime()).toBe(antes);
    expect(vence).not.toBe(creado);
    expect(vence.getTime() - antes).toBe(30 * MIN);
  });

  it('una fecha inválida es un RangeError', () => {
    expect(() => venceEnPedido(new Date('no es una fecha'))).toThrow(RangeError);
  });
});

describe('estadoVigentePedido (criterio 6)', () => {
  const venceEn = lima('20:30:00.000');

  it('un PENDIENTE sigue PENDIENTE a las 20:29:59.999', () => {
    expect(estadoVigentePedido({ estado: 'PENDIENTE', venceEn }, lima('20:29:59.999'))).toBe(
      'PENDIENTE',
    );
  });

  it('un PENDIENTE es VENCIDA a las 20:30:00.000 (el instante exacto ya vence)', () => {
    expect(estadoVigentePedido({ estado: 'PENDIENTE', venceEn }, lima('20:30:00.000'))).toBe(
      'VENCIDA',
    );
  });

  it('un PENDIENTE sigue VENCIDA mucho después', () => {
    expect(estadoVigentePedido({ estado: 'PENDIENTE', venceEn }, lima('23:59:59.999'))).toBe(
      'VENCIDA',
    );
  });

  it('un PENDIENTE recién creado sigue PENDIENTE', () => {
    expect(estadoVigentePedido({ estado: 'PENDIENTE', venceEn }, lima('20:00:00.000'))).toBe(
      'PENDIENTE',
    );
  });

  it('una ABIERTA sigue ABIERTA a las 23:00, también con un venceEn pasado o nulo', () => {
    expect(estadoVigentePedido({ estado: 'ABIERTA', venceEn }, lima('23:00:00.000'))).toBe(
      'ABIERTA',
    );
    expect(estadoVigentePedido({ estado: 'ABIERTA', venceEn: null }, lima('23:00:00.000'))).toBe(
      'ABIERTA',
    );
  });

  it('solo un PENDIENTE puede pasar a VENCIDA: los demás estados no cambian aunque venceEn ya pasó', () => {
    for (const estado of ESTADOS_ORDEN) {
      if (estado === 'PENDIENTE') continue;
      expect(estadoVigentePedido({ estado, venceEn }, lima('23:00:00.000')), estado).toBe(estado);
    }
  });

  it('un PENDIENTE con venceEn null es un RangeError', () => {
    expect(() =>
      estadoVigentePedido({ estado: 'PENDIENTE', venceEn: null }, lima('20:00:00.000')),
    ).toThrow(RangeError);
  });

  it('una fecha inválida (ahora o venceEn) es un RangeError', () => {
    expect(() => estadoVigentePedido({ estado: 'PENDIENTE', venceEn }, new Date('x'))).toThrow(
      RangeError,
    );
    expect(() =>
      estadoVigentePedido({ estado: 'PENDIENTE', venceEn: new Date('x') }, lima('20:00:00.000')),
    ).toThrow(RangeError);
  });

  it('un estado desconocido es un RangeError', () => {
    expect(() =>
      estadoVigentePedido(
        { estado: 'INVENTADA' as unknown as EstadoOrden, venceEn },
        lima('20:00:00.000'),
      ),
    ).toThrow(RangeError);
  });

  it('no modifica lo que recibe', () => {
    const pedido = { estado: 'PENDIENTE' as EstadoOrden, venceEn };
    const antes = JSON.stringify(pedido);
    estadoVigentePedido(pedido, lima('21:00:00.000'));
    expect(JSON.stringify(pedido)).toBe(antes);
  });
});

describe('siguienteEstadoPedido (criterio 7)', () => {
  const ACCIONES: AccionPedido[] = ['CONFIRMAR', 'RECHAZAR', 'VENCER'];

  it('desde PENDIENTE: CONFIRMAR → ABIERTA, RECHAZAR → RECHAZADA, VENCER → VENCIDA', () => {
    expect(siguienteEstadoPedido('PENDIENTE', 'CONFIRMAR')).toBe('ABIERTA');
    expect(siguienteEstadoPedido('PENDIENTE', 'RECHAZAR')).toBe('RECHAZADA');
    expect(siguienteEstadoPedido('PENDIENTE', 'VENCER')).toBe('VENCIDA');
  });

  it('desde cualquier otro estado, cualquier acción da null (tabla completa)', () => {
    const otros = ESTADOS_ORDEN.filter((e) => e !== 'PENDIENTE');
    // La tabla del criterio 7 nombra: RECHAZADA, VENCIDA, ABIERTA, EN_PRECUENTA, CERRADA, ANULADA y UNIDA.
    expect(otros).toEqual(
      expect.arrayContaining([
        'RECHAZADA',
        'VENCIDA',
        'ABIERTA',
        'EN_PRECUENTA',
        'CERRADA',
        'ANULADA',
        'UNIDA',
      ]),
    );
    for (const estado of otros) {
      for (const accion of ACCIONES) {
        expect(siguienteEstadoPedido(estado, accion), `${estado} + ${accion}`).toBeNull();
      }
    }
  });

  it('es una función pura: la misma entrada da siempre la misma salida', () => {
    for (const accion of ACCIONES) {
      expect(siguienteEstadoPedido('PENDIENTE', accion)).toBe(
        siguienteEstadoPedido('PENDIENTE', accion),
      );
    }
  });

  it('un estado o una acción desconocidos son un RangeError', () => {
    expect(() => siguienteEstadoPedido('INVENTADA' as unknown as EstadoOrden, 'CONFIRMAR')).toThrow(
      RangeError,
    );
    expect(() =>
      siguienteEstadoPedido('PENDIENTE', 'DESPACHAR' as unknown as AccionPedido),
    ).toThrow(RangeError);
  });
});
