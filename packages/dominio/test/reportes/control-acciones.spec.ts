import { describe, expect, it } from 'vitest';
import {
  ACCIONES_DE_CONTROL,
  TIPOS_EVENTO_CONTROL,
  accionDeTipo,
  accionesDeTipos,
  esAccionDeControl,
  tipoDeAccion,
} from '../../src/reportes';

// Correspondencia acción de auditoría <-> tipo de evento (historia 009, criterios 33 y 34): soporte, no protegido.
// Las pruebas protegidas de `montoDeDetalle`, `cantidadDeDetalle` y `descripcionDeDetalle` van en `control.spec.ts`.

describe('correspondencia de acciones de control', () => {
  it('son siete tipos, en el orden de los totales', () => {
    expect([...TIPOS_EVENTO_CONTROL]).toEqual([
      'ANULACION_ITEM',
      'ANULACION_ORDEN',
      'DESCUENTO',
      'DESCUENTO_QUITADO',
      'CORTESIA',
      'CORTESIA_QUITADA',
      'NOTA_CREDITO',
    ]);
    expect(ACCIONES_DE_CONTROL).toHaveLength(TIPOS_EVENTO_CONTROL.length);
  });

  it('cada acción tiene su tipo y cada tipo su acción (biyección)', () => {
    for (const [i, accion] of ACCIONES_DE_CONTROL.entries()) {
      expect(tipoDeAccion(accion)).toBe(TIPOS_EVENTO_CONTROL[i]);
      expect(accionDeTipo(TIPOS_EVENTO_CONTROL[i]!)).toBe(accion);
    }
    expect(tipoDeAccion('anular_item')).toBe('ANULACION_ITEM');
    expect(tipoDeAccion('emitir_nota_credito')).toBe('NOTA_CREDITO');
  });

  it('una acción que no es de control no tiene tipo', () => {
    for (const otra of ['abrir_turno', 'exportar_comprobantes', '', 'toString', '__proto__']) {
      expect(esAccionDeControl(otra), otra).toBe(false);
      expect(tipoDeAccion(otra), otra).toBeNull();
    }
  });

  it('accionesDeTipos devuelve las acciones sin repetir y en el orden de los tipos', () => {
    expect(accionesDeTipos(['NOTA_CREDITO', 'DESCUENTO', 'NOTA_CREDITO'])).toEqual([
      'aplicar_descuento',
      'emitir_nota_credito',
    ]);
    expect(accionesDeTipos([])).toEqual([]);
    expect(accionesDeTipos(TIPOS_EVENTO_CONTROL)).toEqual([...ACCIONES_DE_CONTROL]);
  });
});
