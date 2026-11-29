import { describe, expect, it } from 'vitest';
import { DESTINOS_SOBRANTES as destinosDeCarta } from '../src';
import * as entradaInventario from '../src/inventario';
import {
  ACTOR_CIERRE,
  DESTINOS_SOBRANTES,
  LIMITE_SALDO,
  ORIGENES_MOVIMIENTO,
  TIPOS_MOVIMIENTO,
  TIPOS_OPERACION_STOCK,
} from '../src/inventario';

// Catálogos del inventario (historia 007, entrega 7a, fase A). Las reglas puras llevan sus propias pruebas
// protegidas (fase B, `test/inventario/`).
describe('catálogos del inventario (007)', () => {
  it('los tipos y orígenes de movimiento son los del glosario', () => {
    expect(TIPOS_MOVIMIENTO).toEqual([
      'VENTA',
      'DEVOLUCION',
      'CARGA',
      'AJUSTE',
      'MERMA',
      'INGRESO',
      'ANULACION_INGRESO',
    ]);
    expect(ORIGENES_MOVIMIENTO).toEqual([
      'ENVIO',
      'ANULACION',
      'CARGA',
      'AJUSTE',
      'MERMA',
      'CIERRE_DIA',
      'INGRESO',
      'ANULACION_INGRESO',
    ]);
  });

  it('el destino de los sobrantes es MERMA o DIA_SIGUIENTE y la carta lo reexporta', () => {
    expect(DESTINOS_SOBRANTES).toEqual(['MERMA', 'DIA_SIGUIENTE']);
    expect(destinosDeCarta).toBe(DESTINOS_SOBRANTES);
  });

  it('las operaciones de stock de 7a son carga, ajuste y merma', () => {
    expect(TIPOS_OPERACION_STOCK).toEqual(['CARGA', 'AJUSTE', 'MERMA']);
  });

  it('el límite del saldo y el actor del cierre', () => {
    expect(LIMITE_SALDO).toBe(9999999);
    expect(ACTOR_CIERRE).toBe('sistema:cierre-porciones');
  });

  it('la entrada propia expone las firmas de las reglas (fase A: aún sin implementar)', () => {
    expect(typeof entradaInventario.cierrePendiente).toBe('function');
    expect(typeof entradaInventario.saldoVigente).toBe('function');
    expect(typeof entradaInventario.instanteDeCierre).toBe('function');
    expect(typeof entradaInventario.evaluarSalida).toBe('function');
    expect(typeof entradaInventario.evaluarEntrada).toBe('function');
    expect(typeof entradaInventario.diferenciaDeConteo).toBe('function');
  });
});
