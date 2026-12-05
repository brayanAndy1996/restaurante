import { documentoTicketSchema } from '@restaurante/contratos';
import { describe, expect, it } from 'vitest';
import {
  documentoDePedido,
  renderizarTicket,
  type PedidoParaTicket,
} from '../../src/modulos/impresion/escpos';

// Historia 008, T14 (criterio 63) · prueba del desarrollador (no protegida) de la plantilla del ticket del pedido: el
// documento lógico es válido, lleva lo que dice el criterio y los bytes se arman en 58 y 80 mm.

const w1: PedidoParaTicket = {
  numero: 1,
  tipo: 'DELIVERY',
  cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' },
  direccion: 'Av. Larco 345, dpto. 502',
  referencia: 'Frente al parque',
  distrito: 'Miraflores',
  lineas: [
    {
      cantidad: 2,
      nombre: 'Combo hamburguesa',
      modificadores: ['Inca Kola', 'Papas'],
      observacion: 'sin cebolla',
      total: '45.80',
    },
    { cantidad: 1, nombre: 'Gaseosa 1 L', modificadores: [], observacion: null, total: '9.00' },
  ],
  subtotal: '54.80',
  costoEnvio: '5.00',
  total: '59.80',
  formaPago: 'EFECTIVO',
  pagaCon: '100.00',
  vueltoEstimado: '40.20',
  ruc: '20123456789',
  nota: 'Tocar el timbre',
};

const textos = (doc: ReturnType<typeof documentoDePedido>): string[] =>
  doc.bloques.flatMap((b) => {
    if (b.tipo === 'columnas') return [b.izquierda, b.derecha];
    if (b.tipo === 'titulo' || b.tipo === 'linea' || b.tipo === 'marca') return [b.texto];
    return [];
  });

describe('documentoDePedido · el ticket del pedido', () => {
  it('un delivery lleva el número en doble alto, el cliente, la dirección, las líneas, los montos, el pago, el RUC, la nota y la leyenda', () => {
    const doc = documentoDePedido(w1, { sucursal: 'Miraflores', hora: '20:15' });
    expect(documentoTicketSchema.safeParse(doc).success).toBe(true);
    expect(doc.tipo).toBe('PEDIDO');
    expect(doc.bloques.filter((b) => b.tipo === 'titulo').map((b) => b.texto)).toEqual([
      'Miraflores',
      'DELIVERY 1',
    ]);
    const t = textos(doc);
    for (const esperado of [
      'Rosa Quispe',
      '20:15',
      'Tel: 987 111 222',
      'Dirección: Av. Larco 345, dpto. 502',
      'Ref: Frente al parque',
      'Distrito: Miraflores',
      '2 × Combo hamburguesa',
      '45.80',
      'Inca Kola',
      'Obs: sin cebolla',
      '1 × Gaseosa 1 L',
      'Subtotal',
      'S/ 54.80',
      'Envío',
      'S/ 5.00',
      'TOTAL',
      'S/ 59.80',
      'Pago: Efectivo',
      'Paga con: S/ 100.00',
      'Vuelto: S/ 40.20',
      'RUC: 20123456789',
      'Nota: Tocar el timbre',
      'No es un comprobante',
    ]) {
      expect(t, esperado).toContain(esperado);
    }
  });

  it('el envío por coordinar sale "a coordinar"; un pedido para recoger no lleva dirección ni envío', () => {
    const coordinar = documentoDePedido(
      { ...w1, costoEnvio: null, pagaCon: null, vueltoEstimado: null, ruc: null, nota: null },
      { sucursal: 'Miraflores', hora: '20:15' },
    );
    expect(textos(coordinar)).toContain('a coordinar');
    expect(textos(coordinar)).not.toContain('Paga con: S/ 100.00');

    const recojo = documentoDePedido(
      {
        ...w1,
        numero: 2,
        tipo: 'PARA_LLEVAR',
        direccion: null,
        referencia: null,
        distrito: null,
        costoEnvio: '0.00',
        formaPago: 'YAPE',
        pagaCon: null,
        vueltoEstimado: null,
      },
      { sucursal: 'Miraflores', hora: '20:15' },
    );
    expect(documentoTicketSchema.safeParse(recojo).success).toBe(true);
    expect(recojo.bloques.filter((b) => b.tipo === 'titulo').map((b) => b.texto)).toContain(
      'PARA LLEVAR 2',
    );
    const t = textos(recojo);
    expect(t).not.toContain('Envío');
    expect(t.some((x) => x.startsWith('Dirección:'))).toBe(false);
    expect(t).toContain('Pago: Yape');
  });

  it('con un pedido enorme nunca pasa del presupuesto: el total y la leyenda siempre salen', () => {
    const lineas = Array.from({ length: 1500 }, (_, i) => ({
      cantidad: 1,
      nombre: `Plato ${i}`,
      modificadores: ['Sin sal', 'Con ají', 'Extra queso'],
      observacion: 'bien cocido',
      total: '10.00',
    }));
    const doc = documentoDePedido({ ...w1, lineas }, { sucursal: 'Miraflores', hora: '20:15' });
    expect(documentoTicketSchema.safeParse(doc).success).toBe(true);
    expect(textos(doc)).toContain('No es un comprobante');
    expect(textos(doc)).toContain('S/ 59.80');
  });

  it('se arma en 58 y 80 mm sin error', () => {
    const doc = documentoDePedido(w1, { sucursal: 'Miraflores', hora: '20:15' });
    for (const anchoMm of [58, 80] as const) {
      const bytes = renderizarTicket(doc, { anchoMm, juegoCaracteres: 'PC858' });
      expect(bytes.length).toBeGreaterThan(50);
    }
  });
});
