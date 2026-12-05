// Pruebas del desarrollador (no protegidas) · Historia 008, criterios 13 y 67 a 69: textos de WhatsApp.
import { describe, expect, it } from 'vitest';
import {
  PLANTILLAS_POR_DEFECTO,
  enlaceWhatsapp,
  resumenParaWhatsapp,
  textoDePlantilla,
  type PedidoParaResumen,
} from '../../src';

function w1(cambios: Partial<PedidoParaResumen> = {}): PedidoParaResumen {
  return {
    restaurante: 'Sabor Norteño',
    sucursal: 'Miraflores',
    numero: 1,
    tipo: 'ENVIO',
    lineas: [
      {
        nombre: 'Combo hamburguesa',
        modificadores: ['Inca Kola', 'Papas'],
        cantidad: 2,
        observacion: null,
        precioUnitario: '22.90',
        total: '45.80',
      },
      {
        nombre: 'Gaseosa 1 L',
        modificadores: [],
        cantidad: 1,
        observacion: null,
        precioUnitario: '9.00',
        total: '9.00',
      },
    ],
    subtotal: '54.80',
    costoEnvio: '5.00',
    total: '59.80',
    envioPorCoordinar: false,
    pago: { forma: 'EFECTIVO', pagaCon: '100.00', vueltoEstimado: '40.20' },
    cliente: { nombre: 'Rosa Quispe', telefono: '+51987111222' },
    entrega: {
      direccion: 'Av. Larco 345, dpto. 502',
      referencia: 'Frente al parque',
      distrito: 'Miraflores',
    },
    ruc: null,
    nota: null,
    ...cambios,
  };
}

const TEXTO_W1 = [
  'Hola, quiero hacer este pedido en Sabor Norteño · Miraflores.',
  'Pedido 1 · Delivery',
  '2 × Combo hamburguesa (Inca Kola, Papas) · S/ 45.80',
  '1 × Gaseosa 1 L · S/ 9.00',
  'Subtotal: S/ 54.80',
  'Envío: S/ 5.00',
  'Total: S/ 59.80',
  'Pago: efectivo, pago con S/ 100.00 (vuelto S/ 40.20)',
  'Nombre: Rosa Quispe · 987 111 222',
  'Dirección: Av. Larco 345, dpto. 502, Miraflores',
  'Referencia: Frente al parque',
].join('\n');

describe('enlaceWhatsapp (criterio 13)', () => {
  it('abre el chat del número sin el + con el texto codificado', () => {
    expect(enlaceWhatsapp('+51987654321', 'Hola')).toBe('https://wa.me/51987654321?text=Hola');
    expect(enlaceWhatsapp('+51987654321', 'Hola, ¿qué tal? & más')).toBe(
      `https://wa.me/51987654321?text=${encodeURIComponent('Hola, ¿qué tal? & más')}`,
    );
  });

  it('un número que no es +dígitos es un RangeError', () => {
    expect(() => enlaceWhatsapp('987654321', 'Hola')).toThrow(RangeError);
    expect(() => enlaceWhatsapp('+51 987654321', 'Hola')).toThrow(RangeError);
  });
});

describe('resumenParaWhatsapp (criterio 13)', () => {
  it('W1 da exactamente el texto de la especificación', () => {
    expect(resumenParaWhatsapp(w1())).toBe(TEXTO_W1);
  });

  it('con recojo dice "Para recoger" y no lleva envío ni dirección', () => {
    const texto = resumenParaWhatsapp(
      w1({
        numero: 2,
        tipo: 'RECOJO',
        entrega: null,
        costoEnvio: '0.00',
        subtotal: '28.00',
        total: '28.00',
        lineas: [
          {
            nombre: 'Lomo saltado (3/4)',
            modificadores: [],
            cantidad: 1,
            observacion: null,
            precioUnitario: '28.00',
            total: '28.00',
          },
        ],
        pago: { forma: 'YAPE', pagaCon: null, vueltoEstimado: null },
      }),
    );
    expect(texto).toContain('Pedido 2 · Para recoger');
    expect(texto).toContain('Pago: Yape');
    expect(texto).not.toContain('Envío');
    expect(texto).not.toContain('Dirección');
    expect(texto).not.toContain('Referencia');
  });

  it('con el envío a coordinar dice "Envío: a coordinar" y "Total: S/ 54.80 + envío"', () => {
    const texto = resumenParaWhatsapp(
      w1({
        costoEnvio: null,
        total: '54.80',
        envioPorCoordinar: true,
        pago: { forma: 'EFECTIVO', pagaCon: '100.00', vueltoEstimado: null },
      }),
    );
    expect(texto).toContain('Envío: a coordinar');
    expect(texto).toContain('Total: S/ 54.80 + envío');
    expect(texto).toContain('Pago: efectivo, pago con S/ 100.00\n');
  });

  it('la observación va en su propia línea con dos espacios; el RUC y la nota tienen su línea', () => {
    const base = w1();
    const texto = resumenParaWhatsapp(
      w1({
        lineas: [{ ...base.lineas[0]!, observacion: 'sin cebolla' }, base.lineas[1]!],
        ruc: '20123456789',
        nota: 'Sin ají',
      }),
    );
    expect(texto).toContain(
      '2 × Combo hamburguesa (Inca Kola, Papas) · S/ 45.80\n  Obs: sin cebolla\n1 × Gaseosa',
    );
    expect(texto).toContain('Factura con RUC 20123456789');
    expect(texto).toContain('Nota: Sin ají');
  });

  it('efectivo sin "paga con", Plin y tarjeta', () => {
    expect(
      resumenParaWhatsapp(w1({ pago: { forma: 'EFECTIVO', pagaCon: null, vueltoEstimado: null } })),
    ).toContain('Pago: efectivo\n');
    expect(
      resumenParaWhatsapp(w1({ pago: { forma: 'PLIN', pagaCon: null, vueltoEstimado: null } })),
    ).toContain('Pago: Plin\n');
    expect(
      resumenParaWhatsapp(w1({ pago: { forma: 'TARJETA', pagaCon: null, vueltoEstimado: null } })),
    ).toContain('Pago: tarjeta\n');
  });

  it('el distrito ausente no deja una coma colgada', () => {
    const base = w1();
    const texto = resumenParaWhatsapp(w1({ entrega: { ...base.entrega!, distrito: null } }));
    expect(texto).toContain('Dirección: Av. Larco 345, dpto. 502\n');
  });

  it('un pedido enorme no pasa de 1500 caracteres y dice cuántos productos faltan', () => {
    const linea = {
      nombre: 'Lomo saltado (3/4)',
      modificadores: ['Bien cocido'],
      cantidad: 1,
      observacion: 'con mucho cuidado y una nota larga para ocupar espacio en el resumen',
      precioUnitario: '28.00',
      total: '28.00',
    };
    const texto = resumenParaWhatsapp(w1({ lineas: Array.from({ length: 30 }, () => linea) }));
    expect(texto.length).toBeLessThanOrEqual(1500);
    expect(texto).toMatch(/… y \d+ productos más/);
    // El resto del pedido sigue entero.
    expect(texto.startsWith('Hola, quiero hacer este pedido')).toBe(true);
    expect(texto).toContain('Total: S/ 59.80');
    expect(texto).toContain('Referencia: Frente al parque');
    const mostradas = (texto.match(/ × Lomo saltado/g) ?? []).length;
    const omitidas = Number(/… y (\d+) productos más/.exec(texto)![1]);
    expect(mostradas + omitidas).toBe(30);
  });

  it('un pedido que cabe no se toca', () => {
    expect(resumenParaWhatsapp(w1()).length).toBeLessThanOrEqual(1500);
    expect(resumenParaWhatsapp(w1())).not.toContain('productos más');
  });
});

describe('textoDePlantilla (criterios 13 y 69)', () => {
  const datos = {
    nombre: 'Rosa',
    numero: 7,
    total: '59.80',
    tiempo: '40 minutos',
    motivo: 'Se agotó',
    restaurante: 'Sabor Norteño',
    sucursal: 'Miraflores',
  };

  it('reemplaza cada marcador de las cuatro plantillas por defecto', () => {
    expect(textoDePlantilla(PLANTILLAS_POR_DEFECTO.CONFIRMADO, datos)).toBe(
      'Hola Rosa, confirmamos tu pedido 7 de Sabor Norteño. Total: S/ 59.80. Estará listo en 40 minutos. ¡Gracias!',
    );
    expect(textoDePlantilla(PLANTILLAS_POR_DEFECTO.RECHAZADO, datos)).toBe(
      'Hola Rosa, lo sentimos: no podemos atender tu pedido 7 de Sabor Norteño. Motivo: Se agotó.',
    );
    expect(textoDePlantilla(PLANTILLAS_POR_DEFECTO.LISTO_PARA_RECOGER, datos)).toBe(
      'Hola Rosa, tu pedido 7 ya está listo para recoger en Sabor Norteño · Miraflores.',
    );
    expect(textoDePlantilla(PLANTILLAS_POR_DEFECTO.EN_CAMINO, datos)).toBe(
      'Hola Rosa, tu pedido 7 ya va en camino. Total a pagar: S/ 59.80.',
    );
  });

  it('{tiempo} sin valor dice "unos minutos" y {motivo} sin valor "sin detalle"', () => {
    const sinNada = { ...datos, tiempo: null, motivo: undefined };
    expect(textoDePlantilla('En {tiempo}. Motivo: {motivo}.', sinNada)).toBe(
      'En unos minutos. Motivo: sin detalle.',
    );
    expect(textoDePlantilla('{tiempo}', { ...datos, tiempo: '  ' })).toBe('unos minutos');
  });

  it('reemplaza un marcador repetido y no vuelve a reemplazar el valor', () => {
    expect(textoDePlantilla('{nombre} {nombre}', { ...datos, nombre: '{total}' })).toBe(
      '{total} {total}',
    );
  });

  it('un marcador desconocido se deja como está', () => {
    expect(textoDePlantilla('Hola {apodo}', datos)).toBe('Hola {apodo}');
  });
});
