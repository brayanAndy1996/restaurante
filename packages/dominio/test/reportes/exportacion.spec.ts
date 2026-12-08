// Historia 009, entrega 9b (T29, no protegida): reglas puras de la exportación a Excel (criterios 67 y 69). El signo de las
// notas de crédito y el resumen por tipo y por estado, con montos exactos (nunca coma flotante).
import { describe, expect, it } from 'vitest';
import { ESTADOS_COMPROBANTE, TIPOS_DOCUMENTO_ELECTRONICO } from '../../src';
import {
  CAMPOS_DE_MONTO_DE_EXPORTACION,
  ResumenDeExportacion,
  esNotaDeCredito,
  montoDeExportacion,
  type MontosDeExportacion,
} from '../../src/reportes';

const montos = (total: string, resto: Partial<MontosDeExportacion> = {}): MontosDeExportacion => ({
  opGravadas: null,
  opExoneradas: null,
  opInafectas: null,
  opGratuitas: null,
  descuentos: '0.00',
  igv: '0.00',
  icbper: '0.00',
  total,
  ...resto,
});

describe('montoDeExportacion', () => {
  it('deja el monto guardado en boletas y facturas y lo vuelve negativo en las notas de crédito', () => {
    expect(montoDeExportacion('BOLETA', '28.00')).toBe('28.00');
    expect(montoDeExportacion('FACTURA', '99999.99')).toBe('99999.99');
    expect(montoDeExportacion('NOTA_CREDITO_BOLETA', '28.00')).toBe('-28.00');
    expect(montoDeExportacion('NOTA_CREDITO_FACTURA', '0.01')).toBe('-0.01');
  });

  it('un cero nunca lleva signo y un monto ausente sigue ausente', () => {
    expect(montoDeExportacion('NOTA_CREDITO_BOLETA', '0.00')).toBe('0.00');
    expect(montoDeExportacion('NOTA_CREDITO_BOLETA', null)).toBeNull();
    expect(montoDeExportacion('BOLETA', null)).toBeNull();
  });

  it('esNotaDeCredito reconoce solo los dos tipos de nota', () => {
    expect(TIPOS_DOCUMENTO_ELECTRONICO.filter(esNotaDeCredito)).toEqual([
      'NOTA_CREDITO_BOLETA',
      'NOTA_CREDITO_FACTURA',
    ]);
  });
});

describe('ResumenDeExportacion', () => {
  it('sin comprobantes devuelve todos los tipos y estados en cero, en el orden de los catálogos', () => {
    const resumen = new ResumenDeExportacion();
    expect(resumen.porTipo().map((f) => f.clave)).toEqual([...TIPOS_DOCUMENTO_ELECTRONICO]);
    expect(resumen.porEstado().map((f) => f.clave)).toEqual([...ESTADOS_COMPROBANTE]);
    for (const f of [...resumen.porTipo(), ...resumen.porEstado()]) {
      expect(f.cantidad).toBe(0);
      for (const campo of CAMPOS_DE_MONTO_DE_EXPORTACION) expect(f.sumas[campo]).toBe('0.00');
    }
  });

  it('suma por tipo y por estado con las notas en negativo y sin errores de coma flotante', () => {
    const resumen = new ResumenDeExportacion();
    // 0.1 + 0.2 daría 0.30000000000000004 con números de coma flotante.
    resumen.agregar({ tipo: 'BOLETA', estado: 'ACEPTADO' }, montos('0.10', { igv: '0.10' }));
    resumen.agregar({ tipo: 'BOLETA', estado: 'ACEPTADO' }, montos('0.20', { igv: '0.20' }));
    resumen.agregar(
      { tipo: 'NOTA_CREDITO_BOLETA', estado: 'ACEPTADO' },
      montos('0.05', { igv: '0.05' }),
    );
    resumen.agregar(
      { tipo: 'FACTURA', estado: 'RECHAZADO' },
      montos('118.00', { opGravadas: '100.00', igv: '18.00' }),
    );

    const porTipo = new Map(resumen.porTipo().map((f) => [f.clave, f]));
    expect(porTipo.get('BOLETA')).toMatchObject({ cantidad: 2 });
    expect(porTipo.get('BOLETA')!.sumas.total).toBe('0.30');
    expect(porTipo.get('NOTA_CREDITO_BOLETA')!.sumas.total).toBe('-0.05');
    expect(porTipo.get('FACTURA')!.sumas.opGravadas).toBe('100.00');
    expect(porTipo.get('NOTA_CREDITO_FACTURA')!.cantidad).toBe(0);

    const porEstado = new Map(resumen.porEstado().map((f) => [f.clave, f]));
    expect(porEstado.get('ACEPTADO')).toMatchObject({ cantidad: 3 });
    expect(porEstado.get('ACEPTADO')!.sumas.total).toBe('0.25');
    expect(porEstado.get('ACEPTADO')!.sumas.igv).toBe('0.25');
    expect(porEstado.get('RECHAZADO')!.sumas.total).toBe('118.00');
    expect(porEstado.get('POR_ENVIAR')!.cantidad).toBe(0);
  });

  it('los montos ausentes (Nuevo RUS) suman cero y la suma de los tipos es la de los estados', () => {
    const resumen = new ResumenDeExportacion();
    resumen.agregar({ tipo: 'BOLETA', estado: 'ENVIADO' }, montos('10.50'));
    resumen.agregar({ tipo: 'NOTA_CREDITO_BOLETA', estado: 'ANULADO' }, montos('10.50'));
    resumen.agregar({ tipo: 'FACTURA', estado: 'ENVIADO' }, montos('2.25'));
    const porTipo = resumen.porTipo();
    expect(porTipo.find((f) => f.clave === 'BOLETA')!.sumas.opGravadas).toBe('0.00');
    const suma = (filas: typeof porTipo) =>
      filas.reduce((s, f) => s + BigInt(f.sumas.total.replace('.', '')), 0n);
    expect(suma(porTipo)).toBe(suma(resumen.porEstado() as unknown as typeof porTipo));
    expect(suma(porTipo)).toBe(225n);
  });
});
