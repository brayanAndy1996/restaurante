// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P4 · Montos del pedido para llevar y delivery (criterios 9, 10 y 11): `normalizarDistrito`, `costoDeEnvio`,
// `totalesDePedido`, `cumplePedidoMinimo`, `faltaParaMinimo` y `vueltoEstimado`.
//
// Cubre: cada ejemplo de los criterios 9 a 11 (distritos con tildes, mayúsculas y espacios; recojo, costo fijo y
// `A_COORDINAR`; los totales de W1 y W2, W1 con envío por coordinar, el tope de `MONTO_MAXIMO`; el mínimo con la
// Gaseosa 1 L, lo que falta, "paga con" exacto, insuficiente y por coordinar) y propiedades con una semilla fija: para
// líneas y costos al azar, `total = subtotal + costo` con 2 decimales, siempre un texto y nunca un número de coma
// flotante, con las cuentas hechas en céntimos enteros.
import { describe, expect, it } from 'vitest';
import {
  MONTO_MAXIMO,
  costoDeEnvio,
  cumplePedidoMinimo,
  faltaParaMinimo,
  normalizarDistrito,
  totalesDePedido,
  vueltoEstimado,
  type CostoEnvioConfigurado,
} from '../../src';

/** La tarifa por distrito de S1 de los datos de ejemplo. */
const POR_DISTRITO: CostoEnvioConfigurado = {
  modo: 'POR_DISTRITO',
  fijo: null,
  distritos: [
    { nombre: 'Miraflores', costo: '5.00' },
    { nombre: 'San Isidro', costo: '7.00' },
    { nombre: 'Surquillo', costo: '6.00' },
  ],
};
const FIJO: CostoEnvioConfigurado = { modo: 'FIJO', fijo: '4.50', distritos: [] };
const A_COORDINAR: CostoEnvioConfigurado = { modo: 'A_COORDINAR', fijo: null, distritos: [] };

describe('normalizarDistrito (criterio 9)', () => {
  it('pasa a minúsculas', () => {
    expect(normalizarDistrito('MIRAFLORES')).toBe('miraflores');
  });

  it('quita tildes y diéresis', () => {
    expect(normalizarDistrito('MIRAFLÓRES')).toBe('miraflores');
    expect(normalizarDistrito('Jesús María')).toBe('jesus maria');
    expect(normalizarDistrito('Pingüino')).toBe('pinguino');
  });

  it('recorta y junta los espacios', () => {
    expect(normalizarDistrito(' MIRAFLÓRES ')).toBe('miraflores');
    expect(normalizarDistrito('san   isidro')).toBe('san isidro');
    expect(normalizarDistrito('  San \t Isidro  ')).toBe('san isidro');
  });

  it('es idempotente', () => {
    const una = normalizarDistrito('  SAN   ISIDRO ');
    expect(normalizarDistrito(una)).toBe(una);
  });
});

describe('costoDeEnvio (criterio 9)', () => {
  it('RECOJO no cuesta nada, sea cual sea el modo y el distrito', () => {
    for (const costo of [POR_DISTRITO, FIJO, A_COORDINAR]) {
      expect(costoDeEnvio(costo, 'RECOJO', null)).toEqual({ monto: '0.00', aCoordinar: false });
    }
    expect(costoDeEnvio(POR_DISTRITO, 'RECOJO', 'Barranco')).toEqual({
      monto: '0.00',
      aCoordinar: false,
    });
  });

  it('ENVIO con FIJO: el monto fijo, sin mirar el distrito', () => {
    expect(costoDeEnvio(FIJO, 'ENVIO', null)).toEqual({ monto: '4.50', aCoordinar: false });
    expect(costoDeEnvio(FIJO, 'ENVIO', 'Barranco')).toEqual({ monto: '4.50', aCoordinar: false });
  });

  it('ENVIO con POR_DISTRITO: la tarifa del distrito', () => {
    expect(costoDeEnvio(POR_DISTRITO, 'ENVIO', 'Miraflores')).toEqual({
      monto: '5.00',
      aCoordinar: false,
    });
    expect(costoDeEnvio(POR_DISTRITO, 'ENVIO', ' MIRAFLÓRES ')).toEqual({
      monto: '5.00',
      aCoordinar: false,
    });
    expect(costoDeEnvio(POR_DISTRITO, 'ENVIO', 'san   isidro')).toEqual({
      monto: '7.00',
      aCoordinar: false,
    });
    expect(costoDeEnvio(POR_DISTRITO, 'ENVIO', 'Surquillo')).toEqual({
      monto: '6.00',
      aCoordinar: false,
    });
  });

  it('ENVIO con POR_DISTRITO y un distrito sin tarifa: DISTRITO_SIN_COBERTURA', () => {
    expect(costoDeEnvio(POR_DISTRITO, 'ENVIO', 'Barranco')).toEqual({
      error: 'DISTRITO_SIN_COBERTURA',
    });
  });

  it('ENVIO con POR_DISTRITO y distrito null: DISTRITO_SIN_COBERTURA', () => {
    expect(costoDeEnvio(POR_DISTRITO, 'ENVIO', null)).toEqual({
      error: 'DISTRITO_SIN_COBERTURA',
    });
  });

  it('ENVIO con A_COORDINAR: el monto es null y queda por coordinar', () => {
    expect(costoDeEnvio(A_COORDINAR, 'ENVIO', null)).toEqual({ monto: null, aCoordinar: true });
    expect(costoDeEnvio(A_COORDINAR, 'ENVIO', 'Miraflores')).toEqual({
      monto: null,
      aCoordinar: true,
    });
  });

  it('no modifica la configuración que recibe', () => {
    const antes = JSON.stringify(POR_DISTRITO);
    costoDeEnvio(POR_DISTRITO, 'ENVIO', 'Miraflores');
    expect(JSON.stringify(POR_DISTRITO)).toBe(antes);
  });
});

describe('totalesDePedido (criterio 10)', () => {
  it('W1 (delivery a Miraflores): subtotal 54.80, envío 5.00, total 59.80', () => {
    expect(totalesDePedido(['45.80', '9.00'], '5.00')).toEqual({
      subtotal: '54.80',
      costoEnvio: '5.00',
      total: '59.80',
      envioPorCoordinar: false,
    });
  });

  it('W2 (recojo): subtotal 28.00, envío 0.00, total 28.00', () => {
    expect(totalesDePedido(['28.00'], '0.00')).toEqual({
      subtotal: '28.00',
      costoEnvio: '0.00',
      total: '28.00',
      envioPorCoordinar: false,
    });
  });

  it('W1 con A_COORDINAR: el total es el subtotal y el envío queda por coordinar', () => {
    expect(totalesDePedido(['45.80', '9.00'], null)).toEqual({
      subtotal: '54.80',
      costoEnvio: null,
      total: '54.80',
      envioPorCoordinar: true,
    });
  });

  it('suma exacta sin errores de coma flotante (0.10 + 0.20)', () => {
    expect(totalesDePedido(['0.10', '0.20'], '0.00')).toEqual({
      subtotal: '0.30',
      costoEnvio: '0.00',
      total: '0.30',
      envioPorCoordinar: false,
    });
    expect(totalesDePedido(['0.07', '0.07', '0.07'], '0.01')).toEqual({
      subtotal: '0.21',
      costoEnvio: '0.01',
      total: '0.22',
      envioPorCoordinar: false,
    });
  });

  it('el total que pasa de MONTO_MAXIMO es MONTO_FUERA_DE_RANGO; exactamente el máximo, no', () => {
    expect(MONTO_MAXIMO).toBe('99999999.99');
    expect(totalesDePedido(['99999999.99'], '0.01')).toEqual({ error: 'MONTO_FUERA_DE_RANGO' });
    expect(totalesDePedido(['99999999.99'], '0.00')).toEqual({
      subtotal: '99999999.99',
      costoEnvio: '0.00',
      total: '99999999.99',
      envioPorCoordinar: false,
    });
  });

  it('no modifica la lista que recibe', () => {
    const lineas = ['45.80', '9.00'];
    totalesDePedido(lineas, '5.00');
    expect(lineas).toEqual(['45.80', '9.00']);
  });
});

describe('cumplePedidoMinimo y faltaParaMinimo (criterio 11)', () => {
  it('W1 (54.80 ≥ 30.00) cumple', () => {
    const e = { tipo: 'ENVIO' as const, subtotal: '54.80', minimo: '30.00' };
    expect(cumplePedidoMinimo(e)).toBe(true);
    expect(faltaParaMinimo(e)).toBe('0.00');
  });

  it('un delivery de Gaseosa 1 L × 2 (18.00) no cumple y le faltan 12.00', () => {
    const e = { tipo: 'ENVIO' as const, subtotal: '18.00', minimo: '30.00' };
    expect(cumplePedidoMinimo(e)).toBe(false);
    expect(faltaParaMinimo(e)).toBe('12.00');
  });

  it('W2 (recojo) cumple', () => {
    expect(cumplePedidoMinimo({ tipo: 'RECOJO', subtotal: '28.00', minimo: '30.00' })).toBe(true);
  });

  it('un recojo de Gaseosa × 1 (9.00) cumple: el recojo no tiene mínimo', () => {
    const e = { tipo: 'RECOJO' as const, subtotal: '9.00', minimo: '30.00' };
    expect(cumplePedidoMinimo(e)).toBe(true);
    expect(faltaParaMinimo(e)).toBe('0.00');
  });

  it('sin mínimo (null) siempre cumple', () => {
    const e = { tipo: 'ENVIO' as const, subtotal: '0.01', minimo: null };
    expect(cumplePedidoMinimo(e)).toBe(true);
    expect(faltaParaMinimo(e)).toBe('0.00');
  });

  it('el borde: subtotal igual al mínimo cumple; un céntimo menos, no', () => {
    expect(cumplePedidoMinimo({ tipo: 'ENVIO', subtotal: '30.00', minimo: '30.00' })).toBe(true);
    expect(cumplePedidoMinimo({ tipo: 'ENVIO', subtotal: '29.99', minimo: '30.00' })).toBe(false);
    expect(faltaParaMinimo({ tipo: 'ENVIO', subtotal: '29.99', minimo: '30.00' })).toBe('0.01');
  });
});

describe('vueltoEstimado (criterio 11)', () => {
  const W1 = { total: '59.80', envioPorCoordinar: false };

  it('sin "paga con" no hay vuelto (null)', () => {
    expect(vueltoEstimado({ ...W1, pagaCon: null })).toBeNull();
  });

  it('W1 con 100.00: 40.20', () => {
    expect(vueltoEstimado({ ...W1, pagaCon: '100.00' })).toBe('40.20');
  });

  it('W1 con 59.80 exactos: 0.00', () => {
    expect(vueltoEstimado({ ...W1, pagaCon: '59.80' })).toBe('0.00');
  });

  it('W1 con 50.00: PAGA_CON_INSUFICIENTE', () => {
    expect(vueltoEstimado({ ...W1, pagaCon: '50.00' })).toEqual({
      error: 'PAGA_CON_INSUFICIENTE',
    });
  });

  it('un céntimo menos que el total es insuficiente', () => {
    expect(vueltoEstimado({ ...W1, pagaCon: '59.79' })).toEqual({
      error: 'PAGA_CON_INSUFICIENTE',
    });
  });

  it('con el envío por coordinar el vuelto aún no se sabe (null) si alcanza para el subtotal', () => {
    expect(
      vueltoEstimado({ total: '54.80', pagaCon: '100.00', envioPorCoordinar: true }),
    ).toBeNull();
  });

  it('con el envío por coordinar, pagar menos que el subtotal sigue siendo insuficiente', () => {
    expect(vueltoEstimado({ total: '54.80', pagaCon: '50.00', envioPorCoordinar: true })).toEqual({
      error: 'PAGA_CON_INSUFICIENTE',
    });
  });
});

// ---------------------------------------------------------------------------------------------------
// Propiedades con una semilla fija: sin números de coma flotante
// ---------------------------------------------------------------------------------------------------

/** Un generador lineal congruente con semilla fija (determinista entre ejecuciones). */
function generador(semilla: number): () => number {
  let estado = semilla >>> 0;
  return () => {
    estado = (Math.imul(estado, 1664525) + 1013904223) >>> 0;
    return estado / 0x1_0000_0000;
  };
}

const centimos = (texto: string): bigint => {
  const [enteros, decimales] = texto.split('.');
  return BigInt(enteros!) * 100n + BigInt(decimales ?? '0');
};
const texto = (c: bigint): string => `${c / 100n}.${(c % 100n).toString().padStart(2, '0')}`;

describe('propiedades de totalesDePedido (criterio 10)', () => {
  it('para líneas y costos al azar: total = subtotal + costo, en 2 decimales exactos, siempre como texto', () => {
    const azar = generador(20261201);
    for (let caso = 0; caso < 500; caso += 1) {
      const cuantas = 1 + Math.floor(azar() * 30);
      const lineas: string[] = [];
      let suma = 0n;
      for (let i = 0; i < cuantas; i += 1) {
        const c = BigInt(1 + Math.floor(azar() * 500_000));
        lineas.push(texto(c));
        suma += c;
      }
      const porCoordinar = azar() < 0.2;
      const costo = porCoordinar ? null : texto(BigInt(Math.floor(azar() * 99_999)));
      const r = totalesDePedido(lineas, costo);
      if ('error' in r) throw new Error(`caso ${caso}: no se esperaba un error (${r.error})`);
      expect(typeof r.subtotal).toBe('string');
      expect(typeof r.total).toBe('string');
      expect(r.subtotal).toBe(texto(suma));
      expect(r.subtotal).toMatch(/^\d+\.\d{2}$/);
      expect(r.total).toMatch(/^\d+\.\d{2}$/);
      if (costo === null) {
        expect(r.costoEnvio).toBeNull();
        expect(r.envioPorCoordinar).toBe(true);
        expect(r.total).toBe(r.subtotal);
      } else {
        expect(r.costoEnvio).toBe(costo);
        expect(r.envioPorCoordinar).toBe(false);
        expect(centimos(r.total)).toBe(suma + centimos(costo));
      }
    }
  });

  it('el vuelto estimado = paga con − total, exacto en céntimos, y nunca negativo', () => {
    const azar = generador(8675309);
    for (let caso = 0; caso < 500; caso += 1) {
      const total = BigInt(1 + Math.floor(azar() * 900_000));
      const pagaCon = BigInt(1 + Math.floor(azar() * 1_200_000));
      const r = vueltoEstimado({
        total: texto(total),
        pagaCon: texto(pagaCon),
        envioPorCoordinar: false,
      });
      if (pagaCon < total) {
        expect(r, `caso ${caso}`).toEqual({ error: 'PAGA_CON_INSUFICIENTE' });
      } else {
        expect(r, `caso ${caso}`).toBe(texto(pagaCon - total));
      }
    }
  });

  it('el mínimo: falta = mínimo − subtotal exacto y cumple si y solo si no falta nada', () => {
    const azar = generador(424242);
    for (let caso = 0; caso < 500; caso += 1) {
      const subtotal = BigInt(1 + Math.floor(azar() * 100_000));
      const minimo = BigInt(1 + Math.floor(azar() * 100_000));
      const e = {
        tipo: 'ENVIO' as const,
        subtotal: texto(subtotal),
        minimo: texto(minimo),
      };
      expect(cumplePedidoMinimo(e), `caso ${caso}`).toBe(subtotal >= minimo);
      expect(faltaParaMinimo(e), `caso ${caso}`).toBe(
        subtotal >= minimo ? '0.00' : texto(minimo - subtotal),
      );
    }
  });
});
