// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P2 · Constantes y entradas de las reglas puras de delivery (criterio 14, con 6, 8 y 69): los números y los catálogos
// que fija la especificación, los textos por defecto de las plantillas, y la regla común de que toda función rechaza
// con `RangeError` montos con más de 2 decimales, negativos o fuera de rango, fechas inválidas, y estados, modos,
// tipos o acciones desconocidos (una regla de negocio incumplida se devuelve como resultado, no se lanza).
import { describe, expect, it } from 'vitest';
import {
  CANTIDAD_MAXIMA_PEDIDO_WEB,
  COSTO_ENVIO_MAXIMO,
  FORMAS_PAGO_PEDIDO,
  LARGO_NOTA_PEDIDO,
  LIMITE_PEDIDOS_IP,
  MARCADORES_PLANTILLA,
  MAXIMO_LINEAS_PEDIDO_WEB,
  MAXIMO_PENDIENTES_SUCURSAL,
  MINUTOS_VENCIMIENTO_PEDIDO,
  MODOS_COSTO_ENVIO,
  PLANTILLAS_POR_DEFECTO,
  TEXTO_CONSENTIMIENTO,
  TIPOS_PEDIDO,
  TIPOS_PLANTILLA,
  VERSION_CONSENTIMIENTO,
  aceptaPedidosWeb,
  costoDeEnvio,
  cumplePedidoMinimo,
  estadoVigentePedido,
  faltaParaMinimo,
  modalidadesDisponibles,
  normalizarDistrito,
  siguienteEstadoPedido,
  totalesDePedido,
  venceEnPedido,
  vueltoEstimado,
  type AccionPedido,
  type EstadoOrden,
  type ModoCostoEnvio,
  type TipoPedido,
} from '../../src';

describe('constantes (criterio 14)', () => {
  it('los números de la especificación', () => {
    expect(MINUTOS_VENCIMIENTO_PEDIDO).toBe(30);
    expect(MAXIMO_LINEAS_PEDIDO_WEB).toBe(30);
    expect(CANTIDAD_MAXIMA_PEDIDO_WEB).toBe(20);
    expect(LARGO_NOTA_PEDIDO).toBe(140);
    expect(COSTO_ENVIO_MAXIMO).toBe('999.99');
    expect(LIMITE_PEDIDOS_IP).toEqual({ maximo: 5, ventanaMinutos: 30 });
    expect(MAXIMO_PENDIENTES_SUCURSAL).toBe(30);
  });

  it('formas de pago, modos de costo y tipos de plantilla, en su orden', () => {
    expect([...FORMAS_PAGO_PEDIDO]).toEqual(['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA']);
    expect([...MODOS_COSTO_ENVIO]).toEqual(['FIJO', 'POR_DISTRITO', 'A_COORDINAR']);
    expect([...TIPOS_PLANTILLA]).toEqual([
      'CONFIRMADO',
      'RECHAZADO',
      'LISTO_PARA_RECOGER',
      'EN_CAMINO',
    ]);
  });

  it('el recojo es una orden PARA_LLEVAR y el envío una DELIVERY', () => {
    expect(TIPOS_PEDIDO).toEqual({ RECOJO: 'PARA_LLEVAR', ENVIO: 'DELIVERY' });
  });

  it('los marcadores de plantilla son los siete del criterio 3, con sus llaves', () => {
    expect([...MARCADORES_PLANTILLA].sort()).toEqual(
      [
        '{nombre}',
        '{numero}',
        '{total}',
        '{tiempo}',
        '{motivo}',
        '{restaurante}',
        '{sucursal}',
      ].sort(),
    );
  });

  it('los textos por defecto de las plantillas son los del criterio 69', () => {
    expect(PLANTILLAS_POR_DEFECTO.CONFIRMADO).toBe(
      'Hola {nombre}, confirmamos tu pedido {numero} de {restaurante}. Total: S/ {total}. Estará listo en {tiempo}. ¡Gracias!',
    );
    expect(PLANTILLAS_POR_DEFECTO.RECHAZADO).toBe(
      'Hola {nombre}, lo sentimos: no podemos atender tu pedido {numero} de {restaurante}. Motivo: {motivo}.',
    );
    expect(PLANTILLAS_POR_DEFECTO.LISTO_PARA_RECOGER).toBe(
      'Hola {nombre}, tu pedido {numero} ya está listo para recoger en {restaurante} · {sucursal}.',
    );
    expect(PLANTILLAS_POR_DEFECTO.EN_CAMINO).toBe(
      'Hola {nombre}, tu pedido {numero} ya va en camino. Total a pagar: S/ {total}.',
    );
    for (const tipo of TIPOS_PLANTILLA) {
      expect(PLANTILLAS_POR_DEFECTO[tipo].length, tipo).toBeLessThanOrEqual(500);
    }
  });

  it('cada plantilla por defecto usa solo marcadores conocidos', () => {
    const conocidos: readonly string[] = MARCADORES_PLANTILLA;
    for (const tipo of TIPOS_PLANTILLA) {
      for (const [marcador] of PLANTILLAS_POR_DEFECTO[tipo].matchAll(/\{[^{}]*\}/g)) {
        expect(conocidos, `${tipo}: ${marcador}`).toContain(marcador);
      }
    }
  });

  it('el texto del consentimiento es el del criterio 70 y trae su versión', () => {
    expect(TEXTO_CONSENTIMIENTO).toBe(
      'Acepto que {restaurante} use mis datos para atender este pedido y recordarlos en mis próximos pedidos, según su política de privacidad.',
    );
    expect(VERSION_CONSENTIMIENTO).toBe('1');
  });
});

describe('RangeError en toda función (criterio 14)', () => {
  it('fechas inválidas', () => {
    const mala = new Date('x');
    expect(() => venceEnPedido(mala)).toThrow(RangeError);
    expect(() => estadoVigentePedido({ estado: 'ABIERTA', venceEn: mala }, mala)).toThrow(
      RangeError,
    );
    expect(() =>
      aceptaPedidosWeb({ config: null, whatsapp: null, horario: [], ahora: mala }),
    ).toThrow(RangeError);
  });

  it('estados y acciones desconocidos', () => {
    expect(() => siguienteEstadoPedido('X' as unknown as EstadoOrden, 'CONFIRMAR')).toThrow(
      RangeError,
    );
    expect(() => siguienteEstadoPedido('PENDIENTE', 'X' as unknown as AccionPedido)).toThrow(
      RangeError,
    );
    expect(() =>
      estadoVigentePedido({ estado: 'X' as unknown as EstadoOrden, venceEn: null }, new Date()),
    ).toThrow(RangeError);
  });

  it('modos y tipos desconocidos en el costo de envío', () => {
    const fijo = { modo: 'FIJO' as ModoCostoEnvio, fijo: '5.00', distritos: [] };
    expect(() => costoDeEnvio(fijo, 'RECOGER' as unknown as TipoPedido, null)).toThrow(RangeError);
    expect(() =>
      costoDeEnvio(
        { modo: 'GRATIS' as unknown as ModoCostoEnvio, fijo: null, distritos: [] },
        'ENVIO',
        null,
      ),
    ).toThrow(RangeError);
    expect(() =>
      cumplePedidoMinimo({
        tipo: 'X' as unknown as TipoPedido,
        subtotal: '10.00',
        minimo: '30.00',
      }),
    ).toThrow(RangeError);
  });

  it('montos con más de 2 decimales', () => {
    expect(() => totalesDePedido(['1.234'], '5.00')).toThrow(RangeError);
    expect(() => totalesDePedido(['10.00'], '5.001')).toThrow(RangeError);
    expect(() =>
      cumplePedidoMinimo({ tipo: 'ENVIO', subtotal: '10.005', minimo: '30.00' }),
    ).toThrow(RangeError);
    expect(() => faltaParaMinimo({ tipo: 'ENVIO', subtotal: '10.00', minimo: '30.001' })).toThrow(
      RangeError,
    );
    expect(() =>
      vueltoEstimado({ total: '10.001', pagaCon: '20.00', envioPorCoordinar: false }),
    ).toThrow(RangeError);
    expect(() =>
      vueltoEstimado({ total: '10.00', pagaCon: '20.005', envioPorCoordinar: false }),
    ).toThrow(RangeError);
  });

  it('montos negativos o que no son números', () => {
    expect(() => totalesDePedido(['-1.00'], '5.00')).toThrow(RangeError);
    expect(() => totalesDePedido(['10.00'], '-5.00')).toThrow(RangeError);
    expect(() => totalesDePedido(['abc'], '5.00')).toThrow(RangeError);
    expect(() =>
      vueltoEstimado({ total: '-10.00', pagaCon: '20.00', envioPorCoordinar: false }),
    ).toThrow(RangeError);
    expect(() =>
      cumplePedidoMinimo({ tipo: 'ENVIO', subtotal: '-10.00', minimo: '30.00' }),
    ).toThrow(RangeError);
  });

  it('una regla de negocio incumplida se devuelve como resultado, no se lanza', () => {
    expect(() =>
      vueltoEstimado({ total: '59.80', pagaCon: '50.00', envioPorCoordinar: false }),
    ).not.toThrow();
    expect(() =>
      costoDeEnvio({ modo: 'POR_DISTRITO', fijo: null, distritos: [] }, 'ENVIO', 'Barranco'),
    ).not.toThrow();
    expect(() => totalesDePedido(['99999999.99'], '1.00')).not.toThrow();
    expect(() => normalizarDistrito('  Miraflores ')).not.toThrow();
    expect(() =>
      modalidadesDisponibles({
        recibePedidosWeb: true,
        recojo: false,
        envio: false,
        costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
        productoEnvioId: null,
      }),
    ).not.toThrow();
  });
});
