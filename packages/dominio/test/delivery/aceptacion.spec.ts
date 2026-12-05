// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P2 · ¿Recibe pedidos web ahora? (criterio 8, con 14): `modalidadesDisponibles` y `aceptaPedidosWeb`. Todas las
// horas son de Lima (UTC-5); el martes 3 de noviembre de 2026 es martes. La sucursal S1 de los datos de ejemplo
// atiende de lunes a domingo de 12:00 a 23:00, con WhatsApp `+51987654321`.
//
// Cubre: cada ejemplo del criterio 8 (martes 12:00 acepta; martes 23:00 es `FUERA_DE_HORARIO`; sin WhatsApp, sin
// horario o sin modalidad es `NO_RECIBE_PEDIDOS`); la regla de qué modalidades hay (el envío que puede costar más que
// cero necesita el producto de envío); y el orden de los motivos (`NO_RECIBE_PEDIDOS` antes que `FUERA_DE_HORARIO`).
import { describe, expect, it } from 'vitest';
import {
  aceptaPedidosWeb,
  modalidadesDisponibles,
  type ConfigDeliveryParaAceptar,
  type TramoHorario,
} from '../../src';

const lima = (hora: string, dia = '2026-11-03'): Date => new Date(`${dia}T${hora}-05:00`);

const HORARIO: TramoHorario[] = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({
  dia,
  desde: '12:00',
  hasta: '23:00',
}));
const WHATSAPP = '+51987654321';
const PRODUCTO = '8c0f8f1e-4d6e-4a52-9d1b-2d4f6a7b9c10';

/** La configuración de S1: recojo y envío por distrito, con el producto de envío. */
function config(cambios: Partial<ConfigDeliveryParaAceptar> = {}): ConfigDeliveryParaAceptar {
  return {
    recibePedidosWeb: true,
    recojo: true,
    envio: true,
    costoEnvio: {
      modo: 'POR_DISTRITO',
      fijo: null,
      distritos: [
        { nombre: 'Miraflores', costo: '5.00' },
        { nombre: 'San Isidro', costo: '7.00' },
        { nombre: 'Surquillo', costo: '6.00' },
      ],
    },
    productoEnvioId: PRODUCTO,
    ...cambios,
  };
}

describe('modalidadesDisponibles (criterio 8)', () => {
  it('S1 completa: recojo y envío', () => {
    expect(modalidadesDisponibles(config())).toEqual({ recojo: true, envio: true });
  });

  it('el recojo y el envío siguen lo que está encendido', () => {
    expect(modalidadesDisponibles(config({ recojo: false }))).toEqual({
      recojo: false,
      envio: true,
    });
    expect(modalidadesDisponibles(config({ envio: false }))).toEqual({
      recojo: true,
      envio: false,
    });
    expect(modalidadesDisponibles(config({ recojo: false, envio: false }))).toEqual({
      recojo: false,
      envio: false,
    });
  });

  it('un envío que puede costar más que cero sin producto de envío no está disponible', () => {
    expect(modalidadesDisponibles(config({ productoEnvioId: null }))).toEqual({
      recojo: true,
      envio: false,
    });
    expect(
      modalidadesDisponibles(
        config({
          productoEnvioId: null,
          costoEnvio: { modo: 'FIJO', fijo: '3.50', distritos: [] },
        }),
      ),
    ).toEqual({ recojo: true, envio: false });
    expect(
      modalidadesDisponibles(
        config({
          productoEnvioId: null,
          costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
        }),
      ),
    ).toEqual({ recojo: true, envio: false });
  });

  it('un envío que no puede costar más que cero no necesita producto de envío', () => {
    expect(
      modalidadesDisponibles(
        config({
          productoEnvioId: null,
          costoEnvio: { modo: 'FIJO', fijo: '0.00', distritos: [] },
        }),
      ),
    ).toEqual({ recojo: true, envio: true });
    expect(
      modalidadesDisponibles(
        config({
          productoEnvioId: null,
          costoEnvio: {
            modo: 'POR_DISTRITO',
            fijo: null,
            distritos: [
              { nombre: 'Miraflores', costo: '0.00' },
              { nombre: 'Surquillo', costo: '0.00' },
            ],
          },
        }),
      ),
    ).toEqual({ recojo: true, envio: true });
  });

  it('un solo distrito con costo mayor que cero ya exige el producto de envío', () => {
    expect(
      modalidadesDisponibles(
        config({
          productoEnvioId: null,
          costoEnvio: {
            modo: 'POR_DISTRITO',
            fijo: null,
            distritos: [
              { nombre: 'Miraflores', costo: '0.00' },
              { nombre: 'Surquillo', costo: '0.01' },
            ],
          },
        }),
      ),
    ).toEqual({ recojo: true, envio: false });
  });

  it('con el envío apagado no hay envío aunque haya producto', () => {
    expect(modalidadesDisponibles(config({ envio: false, productoEnvioId: PRODUCTO })).envio).toBe(
      false,
    );
  });
});

describe('aceptaPedidosWeb (criterio 8)', () => {
  const base = { config: config(), whatsapp: WHATSAPP, horario: HORARIO };

  it('martes 12:00 acepta (el borde de apertura incluido)', () => {
    expect(aceptaPedidosWeb({ ...base, ahora: lima('12:00:00.000') })).toEqual({ acepta: true });
  });

  it('martes 22:59:59.999 acepta', () => {
    expect(aceptaPedidosWeb({ ...base, ahora: lima('22:59:59.999') })).toEqual({ acepta: true });
  });

  it('martes 23:00 es FUERA_DE_HORARIO (como el dentroDeHorario de 005)', () => {
    expect(aceptaPedidosWeb({ ...base, ahora: lima('23:00:00.000') })).toEqual({
      acepta: false,
      motivo: 'FUERA_DE_HORARIO',
    });
  });

  it('martes 11:59:59.999 es FUERA_DE_HORARIO', () => {
    expect(aceptaPedidosWeb({ ...base, ahora: lima('11:59:59.999') })).toEqual({
      acepta: false,
      motivo: 'FUERA_DE_HORARIO',
    });
  });

  it('sin WhatsApp: NO_RECIBE_PEDIDOS', () => {
    expect(aceptaPedidosWeb({ ...base, whatsapp: null, ahora: lima('12:00:00.000') })).toEqual({
      acepta: false,
      motivo: 'NO_RECIBE_PEDIDOS',
    });
  });

  it('sin horario (lista vacía): NO_RECIBE_PEDIDOS, no FUERA_DE_HORARIO', () => {
    expect(aceptaPedidosWeb({ ...base, horario: [], ahora: lima('12:00:00.000') })).toEqual({
      acepta: false,
      motivo: 'NO_RECIBE_PEDIDOS',
    });
  });

  it('sin configuración guardada (null): NO_RECIBE_PEDIDOS', () => {
    expect(aceptaPedidosWeb({ ...base, config: null, ahora: lima('12:00:00.000') })).toEqual({
      acepta: false,
      motivo: 'NO_RECIBE_PEDIDOS',
    });
  });

  it('recibePedidosWeb en false: NO_RECIBE_PEDIDOS', () => {
    expect(
      aceptaPedidosWeb({
        ...base,
        config: config({ recibePedidosWeb: false }),
        ahora: lima('12:00:00.000'),
      }),
    ).toEqual({ acepta: false, motivo: 'NO_RECIBE_PEDIDOS' });
  });

  it('envío con A_COORDINAR sin producto de envío y recojo apagado: NO_RECIBE_PEDIDOS', () => {
    expect(
      aceptaPedidosWeb({
        ...base,
        config: config({
          recojo: false,
          envio: true,
          productoEnvioId: null,
          costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
        }),
        ahora: lima('12:00:00.000'),
      }),
    ).toEqual({ acepta: false, motivo: 'NO_RECIBE_PEDIDOS' });
  });

  it('con recojo encendido, un envío sin producto no impide aceptar', () => {
    expect(
      aceptaPedidosWeb({
        ...base,
        config: config({ productoEnvioId: null }),
        ahora: lima('12:00:00.000'),
      }),
    ).toEqual({ acepta: true });
  });

  it('ni recojo ni envío: NO_RECIBE_PEDIDOS', () => {
    expect(
      aceptaPedidosWeb({
        ...base,
        config: config({ recojo: false, envio: false }),
        ahora: lima('12:00:00.000'),
      }),
    ).toEqual({ acepta: false, motivo: 'NO_RECIBE_PEDIDOS' });
  });

  it('NO_RECIBE_PEDIDOS gana a FUERA_DE_HORARIO: sin WhatsApp y fuera de horario', () => {
    expect(aceptaPedidosWeb({ ...base, whatsapp: null, ahora: lima('23:30:00.000') })).toEqual({
      acepta: false,
      motivo: 'NO_RECIBE_PEDIDOS',
    });
  });

  it('un horario que cruza la medianoche acepta después de las 00:00 del día siguiente', () => {
    const noche: TramoHorario[] = [{ dia: 2, desde: '20:00', hasta: '02:00' }];
    // El martes 20:00 abre y el miércoles 01:00 todavía es ese turno.
    expect(
      aceptaPedidosWeb({
        ...base,
        horario: noche,
        ahora: new Date('2026-11-04T01:00:00-05:00'),
      }),
    ).toEqual({ acepta: true });
    expect(
      aceptaPedidosWeb({
        ...base,
        horario: noche,
        ahora: new Date('2026-11-04T02:00:00-05:00'),
      }),
    ).toEqual({ acepta: false, motivo: 'FUERA_DE_HORARIO' });
  });

  it('no modifica lo que recibe', () => {
    const entrada = { ...base, ahora: lima('12:00:00.000') };
    const antes = JSON.stringify(entrada);
    aceptaPedidosWeb(entrada);
    expect(JSON.stringify(entrada)).toBe(antes);
  });

  it('una fecha inválida es un RangeError', () => {
    expect(() => aceptaPedidosWeb({ ...base, ahora: new Date('x') })).toThrow(RangeError);
  });
});
