// Historia 009, entrega 9a (T7, no protegida) · el cursor firmado de las listas de reportes: solo vale para la misma
// consulta, y uno alterado, de otro filtro o de otra empresa responde 400 `DATOS_INVALIDOS`.
import { describe, expect, it } from 'vitest';
import type { ErrorAplicacion } from '../../src/nucleo/errores/error-aplicacion';
import { PIN_PEPPER_LOCAL, type Entorno } from '../../src/config/entorno';
import {
  CursorDeReportes,
  huellaDeFiltro,
  type FiltroDeCursor,
} from '../../src/modulos/reportes/cursor';

const EMPRESA_A = '11111111-1111-4111-8111-111111111111';
const EMPRESA_B = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333333';
const S2 = '44444444-4444-4444-8444-444444444444';
const ID = '55555555-5555-4555-8555-555555555555';

const entorno = (pepper: string | undefined) => ({ PIN_PEPPER: pepper }) as unknown as Entorno;
const cursores = new CursorDeReportes(entorno(PIN_PEPPER_LOCAL));

const filtro: FiltroDeCursor = {
  lista: 'control',
  empresaId: EMPRESA_A,
  sucursalIds: [S1, S2],
  desde: '2026-12-01',
  hasta: '2026-12-03',
};
const posicion = { instante: '2026-12-03T07:00:00.000Z', id: ID };

function rechazado(f: () => unknown): { status: number; campos: unknown } {
  try {
    f();
  } catch (e) {
    const error = e as ErrorAplicacion;
    expect(error.codigo).toBe('DATOS_INVALIDOS');
    return { status: error.getStatus(), campos: error.campos };
  }
  throw new Error('Se esperaba un rechazo');
}

describe('cursor firmado de reportes', () => {
  it('devuelve la posición que firmó, para el mismo filtro', () => {
    const cursor = cursores.firmar(filtro, posicion);
    expect(cursores.verificar(cursor, filtro)).toEqual(posicion);
  });

  it('el orden de las sucursales y de los tipos no cambia la huella', () => {
    expect(huellaDeFiltro({ ...filtro, sucursalIds: [S2, S1] })).toBe(huellaDeFiltro(filtro));
    expect(huellaDeFiltro({ ...filtro, tipos: ['DESCUENTO', 'CORTESIA'] })).toBe(
      huellaDeFiltro({ ...filtro, tipos: ['CORTESIA', 'DESCUENTO'] }),
    );
  });

  it('un cursor de otro filtro, de otra lista o de otra empresa responde 400 con campos.cursor', () => {
    const cursor = cursores.firmar(filtro, posicion);
    const otros: FiltroDeCursor[] = [
      { ...filtro, desde: '2026-12-02' },
      { ...filtro, hasta: '2026-12-04' },
      { ...filtro, sucursalIds: [S1] },
      { ...filtro, usuarioId: ID },
      { ...filtro, tipos: ['DESCUENTO'] },
      { ...filtro, lista: 'turnos' },
      { ...filtro, empresaId: EMPRESA_B },
    ];
    for (const otro of otros) {
      const r = rechazado(() => cursores.verificar(cursor, otro));
      expect(r.status).toBe(400);
      expect(r.campos).toEqual([{ campo: 'cursor', mensaje: expect.any(String) }]);
    }
  });

  it('un cursor alterado, truncado o inventado responde 400', () => {
    const cursor = cursores.firmar(filtro, posicion);
    const [carga, firma] = cursor.split('.') as [string, string];
    const otraCarga = Buffer.from(
      JSON.stringify({ h: huellaDeFiltro(filtro), i: '2000-01-01T00:00:00.000Z', d: ID }),
    ).toString('base64url');
    const malos = [
      `${otraCarga}.${firma}`,
      `${carga}.${firma.slice(0, -2)}AA`,
      carga,
      `${carga}.`,
      `.${firma}`,
      `${carga}.${firma}.x`,
      '',
      'basura',
      `${Buffer.from('no es json').toString('base64url')}.${firma}`,
    ];
    for (const malo of malos)
      expect(rechazado(() => cursores.verificar(malo, filtro)).status).toBe(400);
  });

  it('un cursor firmado con otra clave responde 400', () => {
    const otraClave = new CursorDeReportes(
      entorno(Buffer.from('otra-clave-de-pruebas-de-32-bytes!').toString('base64')),
    );
    const cursor = otraClave.firmar(filtro, posicion);
    expect(rechazado(() => cursores.verificar(cursor, filtro)).status).toBe(400);
  });

  it('sin PIN_PEPPER no arranca (no hay clave con la que firmar)', () => {
    expect(() => new CursorDeReportes(entorno(undefined))).toThrow(/PIN_PEPPER/);
  });
});
