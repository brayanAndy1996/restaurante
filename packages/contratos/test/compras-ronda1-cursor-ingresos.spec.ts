// spec: 007-inventario (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 7b, falla F2 (criterio 75): el cursor de la lista de ingresos
// (`cursorDeIngresosSchema`, `antesDe` y `siguiente`) solo acepta instantes que existen en el calendario. Un 30 de
// febrero, un 31 de abril o el año 0000 se rechazan en el contrato, para que la API responda 400 y no 500.
import { describe, expect, it } from 'vitest';
import { cursorDeIngresosSchema, ingresosConsultaSchema } from '../src';

const ID = '11111111-1111-1111-1111-111111111111';

const INEXISTENTES = [
  '2026-02-30T00:00:00Z',
  '2026-02-29T00:00:00Z',
  '2026-04-31T10:00:00.000Z',
  '2026-06-31T23:59:59Z',
  '2026-09-31T00:00:00.123456Z',
  '0000-01-01T00:00:00Z',
];

const REALES = [
  '2026-02-28T23:59:59Z',
  '2028-02-29T00:00:00.000Z',
  '2026-04-30T10:00:00.123Z',
  '2026-12-31T23:59:59Z',
];

describe('cursorDeIngresosSchema (criterio 75)', () => {
  for (const instante of INEXISTENTES) {
    it(`rechaza ${instante}`, () => {
      expect(cursorDeIngresosSchema.safeParse(instante).success).toBe(false);
    });
    it(`rechaza ${instante}_<id>`, () => {
      expect(cursorDeIngresosSchema.safeParse(`${instante}_${ID}`).success).toBe(false);
    });
  }

  for (const instante of REALES) {
    it(`acepta ${instante} solo y con el id`, () => {
      expect(cursorDeIngresosSchema.safeParse(instante).success).toBe(true);
      expect(cursorDeIngresosSchema.safeParse(`${instante}_${ID}`).success).toBe(true);
    });
  }

  it('ingresosConsultaSchema rechaza un antesDe con fecha inexistente y acepta uno real', () => {
    expect(ingresosConsultaSchema.safeParse({ antesDe: '2026-02-30T00:00:00Z' }).success).toBe(
      false,
    );
    expect(ingresosConsultaSchema.safeParse({ antesDe: '2026-02-28T00:00:00Z' }).success).toBe(
      true,
    );
  });
});
