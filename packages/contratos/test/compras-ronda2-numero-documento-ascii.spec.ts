// spec: 007-inventario (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 7b, observación R2-C3 (criterio 72): el `numero` del documento de un ingreso solo
// admite letras ASCII, dígitos y guiones (se acepta en minúsculas y se guarda en mayúsculas). Los caracteres que
// `toUpperCase` convertiría en ASCII (`ß`, `ı`, `ﬁ`, `ſ`) se rechazan en el contrato, no se transliteran.
import { describe, expect, it } from 'vitest';
import { documentoIngresoEntradaSchema } from '../src';

const RECHAZADOS = [
  'ß123',
  'ı1',
  'ﬁ1',
  'ſ1',
  'ﬆ1',
  'É-1',
  'ñ1',
  'F001-１２３',
  'F001-ß1',
  'F001-1ß',
  'F 001',
  'F001_1',
  'F001/1',
];

describe('documentoIngresoEntradaSchema: número solo ASCII (criterio 72)', () => {
  for (const numero of RECHAZADOS) {
    it(`rechaza "${numero}" con el error en numero`, () => {
      const r = documentoIngresoEntradaSchema.safeParse({ tipo: 'FACTURA', numero });
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues.map((i) => i.path.join('.'))).toContain('numero');
    });
  }

  it('acepta minúsculas y las deja en mayúsculas', () => {
    const r = documentoIngresoEntradaSchema.safeParse({ tipo: 'FACTURA', numero: 'f001-123' });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.numero).toBe('F001-123');
  });

  it('acepta mayúsculas, dígitos y guiones, y 30 caracteres', () => {
    for (const numero of ['F001-123', 'B-0-9', 'A'.repeat(30), '1']) {
      const r = documentoIngresoEntradaSchema.safeParse({ tipo: 'BOLETA', numero });
      expect(r.success, numero).toBe(true);
      if (r.success) expect(r.data.numero).toBe(numero);
    }
  });

  it('rechaza 31 caracteres', () => {
    expect(
      documentoIngresoEntradaSchema.safeParse({ tipo: 'FACTURA', numero: 'A'.repeat(31) }).success,
    ).toBe(false);
  });
});
