// Pruebas del desarrollador (no protegidas) · Historia 008, criterio 14: catálogos, constantes y textos de delivery.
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
  TIPOS_ORDEN,
  TIPOS_PEDIDO,
  TIPOS_PLANTILLA,
  VERSION_CONSENTIMIENTO,
} from '../../src';

describe('catálogos de delivery (criterio 14)', () => {
  it('fijan los límites del contrato', () => {
    expect(MINUTOS_VENCIMIENTO_PEDIDO).toBe(30);
    expect(MAXIMO_LINEAS_PEDIDO_WEB).toBe(30);
    expect(CANTIDAD_MAXIMA_PEDIDO_WEB).toBe(20);
    expect(LARGO_NOTA_PEDIDO).toBe(140);
    expect(COSTO_ENVIO_MAXIMO).toBe('999.99');
    expect(LIMITE_PEDIDOS_IP).toEqual({ maximo: 5, ventanaMinutos: 30 });
    expect(MAXIMO_PENDIENTES_SUCURSAL).toBe(30);
  });

  it('coinciden con los CHECK del modelo de datos', () => {
    expect(FORMAS_PAGO_PEDIDO).toEqual(['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA']);
    expect(MODOS_COSTO_ENVIO).toEqual(['FIJO', 'POR_DISTRITO', 'A_COORDINAR']);
    expect(TIPOS_PLANTILLA).toEqual(['CONFIRMADO', 'RECHAZADO', 'LISTO_PARA_RECOGER', 'EN_CAMINO']);
  });

  it('el recojo es una orden PARA_LLEVAR y el envío una DELIVERY, ambos tipos de orden válidos', () => {
    expect(TIPOS_PEDIDO).toEqual({ RECOJO: 'PARA_LLEVAR', ENVIO: 'DELIVERY' });
    for (const tipoOrden of Object.values(TIPOS_PEDIDO)) {
      expect(TIPOS_ORDEN as readonly string[]).toContain(tipoOrden);
    }
  });

  it('cada plantilla por defecto solo usa marcadores conocidos (criterio 69)', () => {
    expect(Object.keys(PLANTILLAS_POR_DEFECTO)).toEqual([...TIPOS_PLANTILLA]);
    for (const [tipo, texto] of Object.entries(PLANTILLAS_POR_DEFECTO)) {
      expect(texto.length, tipo).toBeLessThanOrEqual(500);
      for (const [marcador] of texto.matchAll(/\{[^{}]*\}/g)) {
        expect(MARCADORES_PLANTILLA as readonly string[], `${tipo}: ${marcador}`).toContain(
          marcador,
        );
      }
    }
    expect(PLANTILLAS_POR_DEFECTO.CONFIRMADO).toBe(
      'Hola {nombre}, confirmamos tu pedido {numero} de {restaurante}. Total: S/ {total}. Estará listo en {tiempo}. ¡Gracias!',
    );
  });

  it('el texto del consentimiento lleva el nombre del restaurante y tiene versión (criterio 70)', () => {
    expect(TEXTO_CONSENTIMIENTO).toContain('{restaurante}');
    expect(TEXTO_CONSENTIMIENTO).toBe(
      'Acepto que {restaurante} use mis datos para atender este pedido y recordarlos en mis próximos pedidos, según su política de privacidad.',
    );
    expect(VERSION_CONSENTIMIENTO.length).toBeGreaterThan(0);
  });
});
