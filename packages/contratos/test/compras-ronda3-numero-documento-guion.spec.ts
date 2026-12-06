// spec: 007-inventario (pruebas protegidas)
//
// Ronda 3 de ataque adversarial contra 7b, observación R3-C4 (criterio 72): el `numero` del documento de un ingreso debe
// tener al menos una letra o un dígito. Solo guiones (`"-"`, `"---"`) se rechaza; `"F-1"`, `"001"` y `"A"` se aceptan.
import { describe, expect, it } from 'vitest';
import { documentoIngresoEntradaSchema } from '../src';

describe('documentoIngresoEntradaSchema: el número necesita una letra o un dígito (criterio 72)', () => {
  for (const numero of ['-', '---', '-'.repeat(30), ' - ']) {
    it(`rechaza "${numero}" con el error en numero`, () => {
      const r = documentoIngresoEntradaSchema.safeParse({ tipo: 'FACTURA', numero });
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues.map((i) => i.path.join('.'))).toContain('numero');
    });
  }

  it('rechaza solo guiones con cualquier tipo de documento que lleva número', () => {
    for (const tipo of ['FACTURA', 'BOLETA', 'GUIA_REMISION', 'NOTA_VENTA']) {
      expect(documentoIngresoEntradaSchema.safeParse({ tipo, numero: '-' }).success, tipo).toBe(
        false,
      );
    }
  });

  for (const numero of ['F-1', '001', 'A', '-1', '1-', 'f-a']) {
    it(`acepta "${numero}"`, () => {
      const r = documentoIngresoEntradaSchema.safeParse({ tipo: 'FACTURA', numero });
      expect(r.success, numero).toBe(true);
      if (r.success) expect(r.data.numero).toBe(numero.toUpperCase());
    });
  }
});
