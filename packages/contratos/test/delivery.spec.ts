import { describe, expect, it } from 'vitest';
import {
  CODIGOS_ERROR,
  bandejaRespuestaSchema,
  clienteConsultaSchema,
  comandaKdsSchema,
  condicionesPedidoSchema,
  confirmacionEntradaSchema,
  costoEnvioEntradaSchema,
  deliverySucursalEntradaSchema,
  errorRespuestaSchema,
  estadoOrdenSchema,
  estadoPedidoPublicoSchema,
  eventoPedidoCambioSchema,
  eventoPedidoNuevoSchema,
  pedidoPublicoSchema,
  pedidoTelefonicoEntradaSchema,
  pedidoWebEntradaSchema,
  plantillasEntradaSchema,
  rechazoEntradaSchema,
} from '../src';

// Esquemas de "Para llevar y delivery" (historia 008, criterios 1 a 4, 15, 16, 18, 32 a 34, 36, 47, 52, 53, 60, 64):
// formato de los datos y límites, no reglas de negocio (esas las comprueba el servicio).

const ID_1 = '11111111-1111-1111-1111-111111111111';
const ID_2 = '22222222-2222-2222-2222-222222222222';
const ID_3 = '33333333-3333-3333-3333-333333333333';
const INSTANTE = '2026-12-01T20:00:00.000Z';
const VENCE = '2026-12-01T20:30:00.000Z';

function campos(resultado: {
  success: boolean;
  error?: { issues: { path: PropertyKey[] }[] };
}): string[] {
  return (resultado.error?.issues ?? []).map((i) => i.path.join('.'));
}

const lineaWeb = { productoId: ID_1, modificadorIds: [ID_2], cantidad: 2 };

const pedidoWebRecojo = {
  id: ID_1,
  tipo: 'RECOJO',
  lineas: [lineaWeb],
  cliente: { nombre: 'Juan Pérez', telefono: '912 345 678' },
  pago: { forma: 'YAPE' },
  consentimiento: true,
};

const pedidoWebEnvio = {
  id: ID_1,
  tipo: 'ENVIO',
  lineas: [
    lineaWeb,
    { productoId: ID_3, modificadorIds: [], cantidad: 1, observacion: 'sin hielo' },
  ],
  cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' },
  entrega: {
    direccion: 'Av. Larco 345, dpto. 502',
    referencia: 'Frente al parque',
    distrito: 'Miraflores',
  },
  pago: { forma: 'EFECTIVO', pagaCon: '100.00' },
  consentimiento: true,
};

const entradaConfig = {
  recibePedidosWeb: true,
  recojo: true,
  envio: true,
  costoEnvio: {
    modo: 'POR_DISTRITO',
    fijo: null,
    distritos: [
      { nombre: 'Miraflores', costo: '5.00' },
      { nombre: 'San Isidro', costo: '7.00' },
    ],
  },
  pedidoMinimo: '30.00',
  formasPago: ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'],
  productoEnvioId: ID_1,
  tiempoEstimadoMinutos: 40,
};

describe('códigos de error nuevos (criterio 36 de contratos y tabla de errores de 008)', () => {
  it('trae los trece códigos nuevos sin repetir', () => {
    for (const codigo of [
      'PEDIDOS_NO_DISPONIBLES',
      'PEDIDO_PENDIENTE',
      'DEMASIADOS_PEDIDOS',
      'CONSENTIMIENTO_REQUERIDO',
      'MODALIDAD_NO_DISPONIBLE',
      'DISTRITO_SIN_COBERTURA',
      'PEDIDO_MINIMO',
      'PAGA_CON_INSUFICIENTE',
      'COSTO_ENVIO_REQUERIDO',
      'PEDIDO_VENCIDO',
      'PEDIDO_CERRADO',
      'PRODUCTO_ENVIO_NO_CONFIGURADO',
      'ORDEN_SIN_MESA',
    ]) {
      expect(CODIGOS_ERROR as readonly string[], codigo).toContain(codigo);
    }
    expect(new Set(CODIGOS_ERROR).size).toBe(CODIGOS_ERROR.length);
  });

  it('el cuerpo de error admite `faltante`, `confirmadoPor` y los estados de la orden', () => {
    const cuerpo = {
      codigo: 'PEDIDO_CERRADO',
      mensaje: 'Otra persona ya confirmó este pedido',
      estado: 'ABIERTA',
      confirmadoPor: { id: ID_1, nombre: 'Ana' },
    };
    expect(errorRespuestaSchema.safeParse(cuerpo).success).toBe(true);
    expect(
      errorRespuestaSchema.safeParse({ codigo: 'PEDIDO_MINIMO', mensaje: 'x', faltante: '12.00' })
        .success,
    ).toBe(true);
    // El estado de un llamado (005) sigue valiendo.
    expect(
      errorRespuestaSchema.safeParse({ codigo: 'LLAMADO_CERRADO', mensaje: 'x', estado: 'VENCIDO' })
        .success,
    ).toBe(true);
    expect(
      errorRespuestaSchema.safeParse({ codigo: 'PEDIDO_CERRADO', mensaje: 'x', estado: 'otro' })
        .success,
    ).toBe(false);
  });
});

describe('estadoOrdenSchema (criterio 21)', () => {
  it('acepta los tres estados nuevos', () => {
    for (const estado of ['PENDIENTE', 'RECHAZADA', 'VENCIDA']) {
      expect(estadoOrdenSchema.safeParse(estado).success, estado).toBe(true);
    }
    expect(estadoOrdenSchema.safeParse('CONFIRMADA').success).toBe(false);
  });
});

describe('deliverySucursalEntradaSchema (criterio 2)', () => {
  it('acepta la configuración de ejemplo de S1', () => {
    expect(deliverySucursalEntradaSchema.safeParse(entradaConfig).success).toBe(true);
  });

  it('FIJO exige el costo fijo y ninguna tarifa', () => {
    const base = { ...entradaConfig, productoEnvioId: null };
    expect(
      deliverySucursalEntradaSchema.safeParse({
        ...base,
        costoEnvio: { modo: 'FIJO', fijo: '6.00', distritos: [] },
      }).success,
    ).toBe(true);
    const sinFijo = deliverySucursalEntradaSchema.safeParse({
      ...base,
      costoEnvio: { modo: 'FIJO', fijo: null, distritos: [] },
    });
    expect(campos(sinFijo)).toContain('costoEnvio.fijo');
    const conTarifas = deliverySucursalEntradaSchema.safeParse({
      ...base,
      costoEnvio: { modo: 'FIJO', fijo: '6.00', distritos: [{ nombre: 'Lince', costo: '4.00' }] },
    });
    expect(campos(conTarifas)).toContain('costoEnvio.distritos');
  });

  it('POR_DISTRITO exige de 1 a 60 distritos únicos (sin distinguir tildes ni mayúsculas) y fijo null', () => {
    const con = (costoEnvio: unknown) =>
      deliverySucursalEntradaSchema.safeParse({ ...entradaConfig, costoEnvio });
    expect(campos(con({ modo: 'POR_DISTRITO', fijo: null, distritos: [] }))).toContain(
      'costoEnvio.distritos',
    );
    expect(
      campos(
        con({
          modo: 'POR_DISTRITO',
          fijo: null,
          distritos: [
            { nombre: 'Miraflores', costo: '5.00' },
            { nombre: ' MIRAFLÓRES ', costo: '6.00' },
          ],
        }),
      ),
    ).toContain('costoEnvio.distritos.1.nombre');
    expect(
      campos(
        con({
          modo: 'POR_DISTRITO',
          fijo: '5.00',
          distritos: [{ nombre: 'Lince', costo: '4.00' }],
        }),
      ),
    ).toContain('costoEnvio.fijo');
    const sesentaYUno = Array.from({ length: 61 }, (_, i) => ({ nombre: `D${i}`, costo: '1.00' }));
    expect(con({ modo: 'POR_DISTRITO', fijo: null, distritos: sesentaYUno }).success).toBe(false);
    const sesenta = sesentaYUno.slice(0, 60);
    expect(con({ modo: 'POR_DISTRITO', fijo: null, distritos: sesenta }).success).toBe(true);
  });

  it('A_COORDINAR exige fijo null y ninguna tarifa', () => {
    const con = (costoEnvio: unknown) =>
      deliverySucursalEntradaSchema.safeParse({ ...entradaConfig, costoEnvio });
    expect(con({ modo: 'A_COORDINAR', fijo: null, distritos: [] }).success).toBe(true);
    expect(con({ modo: 'A_COORDINAR', fijo: '1.00', distritos: [] }).success).toBe(false);
    expect(
      con({ modo: 'A_COORDINAR', fijo: null, distritos: [{ nombre: 'Lince', costo: '1.00' }] })
        .success,
    ).toBe(false);
  });

  it('los costos van de 0.00 a 999.99', () => {
    const con = (fijo: string) =>
      deliverySucursalEntradaSchema.safeParse({
        ...entradaConfig,
        costoEnvio: { modo: 'FIJO', fijo, distritos: [] },
      }).success;
    expect(con('0.00')).toBe(true);
    expect(con('999.99')).toBe(true);
    expect(con('1000.00')).toBe(false);
    expect(con('-1.00')).toBe(false);
    expect(con('5.001')).toBe(false);
  });

  it('el pedido mínimo es null o de 0.01 a 9999.99', () => {
    const con = (pedidoMinimo: string | null) =>
      deliverySucursalEntradaSchema.safeParse({ ...entradaConfig, pedidoMinimo }).success;
    expect(con(null)).toBe(true);
    expect(con('0.01')).toBe(true);
    expect(con('9999.99')).toBe(true);
    expect(con('0.00')).toBe(false);
    expect(con('10000.00')).toBe(false);
  });

  it('las formas de pago son de 1 a 4, del catálogo y sin repetir', () => {
    const con = (formasPago: string[]) =>
      deliverySucursalEntradaSchema.safeParse({ ...entradaConfig, formasPago }).success;
    expect(con(['YAPE'])).toBe(true);
    expect(con([])).toBe(false);
    expect(con(['YAPE', 'YAPE'])).toBe(false);
    expect(con(['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA', 'EFECTIVO'])).toBe(false);
    expect(con(['CHEQUE'])).toBe(false);
  });

  it('el tiempo estimado es null o un entero de 5 a 240', () => {
    const con = (tiempoEstimadoMinutos: number | null) =>
      deliverySucursalEntradaSchema.safeParse({ ...entradaConfig, tiempoEstimadoMinutos }).success;
    expect(con(null)).toBe(true);
    expect(con(5)).toBe(true);
    expect(con(240)).toBe(true);
    expect(con(4)).toBe(false);
    expect(con(241)).toBe(false);
    expect(con(40.5)).toBe(false);
  });

  it('es estricta: no acepta `faltantes`, `empresaId` ni `sucursalId`', () => {
    for (const extra of [{ faltantes: [] }, { empresaId: ID_1 }, { sucursalId: ID_1 }]) {
      expect(deliverySucursalEntradaSchema.safeParse({ ...entradaConfig, ...extra }).success).toBe(
        false,
      );
    }
  });
});

describe('plantillasEntradaSchema (criterio 3)', () => {
  it('acepta de 1 a 4 plantillas con marcadores conocidos o null', () => {
    expect(
      plantillasEntradaSchema.safeParse({
        plantillas: [
          { tipo: 'CONFIRMADO', texto: 'Hola {nombre}, tu pedido {numero} de {restaurante}' },
          { tipo: 'RECHAZADO', texto: null },
        ],
      }).success,
    ).toBe(true);
  });

  it('rechaza un marcador desconocido, un tipo repetido, un texto vacío o más de 500 caracteres', () => {
    const con = (plantillas: unknown[]) => plantillasEntradaSchema.safeParse({ plantillas });
    expect(con([{ tipo: 'CONFIRMADO', texto: 'Hola {apellido}' }]).success).toBe(false);
    expect(
      con([
        { tipo: 'CONFIRMADO', texto: 'a' },
        { tipo: 'CONFIRMADO', texto: 'b' },
      ]).success,
    ).toBe(false);
    expect(con([{ tipo: 'CONFIRMADO', texto: '' }]).success).toBe(false);
    expect(con([{ tipo: 'CONFIRMADO', texto: 'a'.repeat(501) }]).success).toBe(false);
    expect(con([{ tipo: 'CONFIRMADO', texto: 'a'.repeat(500) }]).success).toBe(true);
    expect(con([]).success).toBe(false);
    expect(con([{ tipo: 'OTRO', texto: 'a' }]).success).toBe(false);
  });
});

describe('condicionesPedidoSchema (criterios 15 y 31)', () => {
  const condiciones = {
    recibePedidos: true,
    motivo: null,
    recojo: true,
    envio: true,
    costoEnvio: { modo: 'FIJO', fijo: '5.00', distritos: [] },
    pedidoMinimo: null,
    formasPago: ['EFECTIVO'],
    tiempoEstimadoMinutos: 40,
  };

  it('acepta la forma exacta y rechaza claves de más (WhatsApp, producto de envío, ids)', () => {
    expect(condicionesPedidoSchema.safeParse(condiciones).success).toBe(true);
    for (const extra of [
      { whatsapp: '+51987654321' },
      { productoEnvioId: ID_1 },
      { sucursalId: ID_1 },
    ]) {
      expect(condicionesPedidoSchema.safeParse({ ...condiciones, ...extra }).success).toBe(false);
    }
    expect(
      condicionesPedidoSchema.safeParse({
        ...condiciones,
        costoEnvio: { modo: 'FIJO', fijo: null, distritos: [], id: ID_1 },
      }).success,
    ).toBe(false);
  });

  it('el motivo es uno de los dos del catálogo o null', () => {
    for (const motivo of ['NO_RECIBE_PEDIDOS', 'FUERA_DE_HORARIO']) {
      expect(
        condicionesPedidoSchema.safeParse({ ...condiciones, recibePedidos: false, motivo }).success,
      ).toBe(true);
    }
    expect(condicionesPedidoSchema.safeParse({ ...condiciones, motivo: 'CERRADO' }).success).toBe(
      false,
    );
  });
});

describe('pedidoWebEntradaSchema (criterios 16 y 18)', () => {
  it('acepta el pedido con recojo y el de envío (W2 y W1)', () => {
    expect(pedidoWebEntradaSchema.safeParse(pedidoWebRecojo).success).toBe(true);
    expect(pedidoWebEntradaSchema.safeParse(pedidoWebEnvio).success).toBe(true);
  });

  it('un recojo no acepta `entrega` y un envío la exige', () => {
    const conEntrega = pedidoWebEntradaSchema.safeParse({
      ...pedidoWebRecojo,
      entrega: pedidoWebEnvio.entrega,
    });
    expect(conEntrega.success).toBe(false);
    const { entrega: _entrega, ...sinEntrega } = pedidoWebEnvio;
    expect(pedidoWebEntradaSchema.safeParse(sinEntrega).success).toBe(false);
    expect(pedidoWebEntradaSchema.safeParse({ ...pedidoWebEnvio, tipo: 'OTRO' }).success).toBe(
      false,
    );
  });

  it('la dirección y la referencia van de 1 a 200 y el distrito de 1 a 60', () => {
    const con = (entrega: Record<string, unknown>) =>
      pedidoWebEntradaSchema.safeParse({
        ...pedidoWebEnvio,
        entrega: { ...pedidoWebEnvio.entrega, ...entrega },
      });
    expect(con({ direccion: 'a'.repeat(200) }).success).toBe(true);
    expect(campos(con({ direccion: 'a'.repeat(201) }))).toContain('entrega.direccion');
    expect(campos(con({ referencia: '   ' }))).toContain('entrega.referencia');
    expect(campos(con({ distrito: 'd'.repeat(61) }))).toContain('entrega.distrito');
    expect(
      pedidoWebEntradaSchema.safeParse({
        ...pedidoWebEnvio,
        entrega: { direccion: 'Av. 1', referencia: 'Cerca' },
      }).success,
    ).toBe(true);
  });

  it('las líneas son de 1 a 30, la cantidad de 1 a 20 y la observación de 1 a 140', () => {
    const con = (lineas: unknown[]) =>
      pedidoWebEntradaSchema.safeParse({ ...pedidoWebRecojo, lineas });
    expect(con([]).success).toBe(false);
    expect(con(Array.from({ length: 30 }, () => lineaWeb)).success).toBe(true);
    expect(con(Array.from({ length: 31 }, () => lineaWeb)).success).toBe(false);
    expect(con([{ ...lineaWeb, cantidad: 20 }]).success).toBe(true);
    expect(con([{ ...lineaWeb, cantidad: 21 }]).success).toBe(false);
    expect(con([{ ...lineaWeb, cantidad: 0 }]).success).toBe(false);
    expect(con([{ ...lineaWeb, cantidad: 1.5 }]).success).toBe(false);
    expect(con([{ ...lineaWeb, observacion: 'o'.repeat(140) }]).success).toBe(true);
    expect(con([{ ...lineaWeb, observacion: 'o'.repeat(141) }]).success).toBe(false);
    expect(con([{ ...lineaWeb, observacion: '' }]).success).toBe(false);
    // `modificadorIds` es obligatorio.
    expect(con([{ productoId: ID_1, cantidad: 1 }]).success).toBe(false);
  });

  it('los modificadores son hasta 30 y sin repetir (también con otras mayúsculas)', () => {
    const con = (modificadorIds: string[]) =>
      pedidoWebEntradaSchema.safeParse({
        ...pedidoWebRecojo,
        lineas: [{ ...lineaWeb, modificadorIds }],
      });
    const treinta = Array.from(
      { length: 30 },
      (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
    );
    expect(con(treinta).success).toBe(true);
    expect(con([...treinta, ID_1]).success).toBe(false);
    expect(campos(con([ID_2, ID_2]))).toContain('lineas.0.modificadorIds.1');
    expect(
      con(['AAAAAAAA-1111-1111-1111-111111111111', 'aaaaaaaa-1111-1111-1111-111111111111']).success,
    ).toBe(false);
  });

  it('el nombre es de 1 a 80 sin espacios al borde y el teléfono no puede estar vacío', () => {
    const con = (cliente: Record<string, unknown>) =>
      pedidoWebEntradaSchema.safeParse({
        ...pedidoWebRecojo,
        cliente: { ...pedidoWebRecojo.cliente, ...cliente },
      });
    expect(con({ nombre: 'n'.repeat(80) }).success).toBe(true);
    expect(campos(con({ nombre: 'n'.repeat(81) }))).toContain('cliente.nombre');
    expect(campos(con({ nombre: '   ' }))).toContain('cliente.nombre');
    expect(campos(con({ telefono: '' }))).toContain('cliente.telefono');
    expect(con({ extra: 1 }).success).toBe(false);
  });

  it('"paga con" solo con efectivo y de 0.01 a 99999999.99', () => {
    const con = (pago: Record<string, unknown>) =>
      pedidoWebEntradaSchema.safeParse({ ...pedidoWebRecojo, pago });
    expect(con({ forma: 'EFECTIVO', pagaCon: '100.00' }).success).toBe(true);
    expect(con({ forma: 'EFECTIVO' }).success).toBe(true);
    expect(campos(con({ forma: 'YAPE', pagaCon: '100.00' }))).toContain('pago.pagaCon');
    expect(con({ forma: 'EFECTIVO', pagaCon: '0.00' }).success).toBe(false);
    expect(con({ forma: 'EFECTIVO', pagaCon: '99999999.99' }).success).toBe(true);
    expect(con({ forma: 'EFECTIVO', pagaCon: '100000000.00' }).success).toBe(false);
    expect(con({ forma: 'CHEQUE' }).success).toBe(false);
  });

  it('el RUC es opcional pero, si viene, válido; la nota va de 1 a 140', () => {
    const con = (extra: Record<string, unknown>) =>
      pedidoWebEntradaSchema.safeParse({ ...pedidoWebRecojo, ...extra });
    expect(con({ ruc: '20100000009' }).success).toBe(true);
    expect(campos(con({ ruc: '20100000000' }))).toContain('ruc');
    expect(campos(con({ ruc: '123' }))).toContain('ruc');
    expect(con({ nota: 'n'.repeat(140) }).success).toBe(true);
    expect(con({ nota: 'n'.repeat(141) }).success).toBe(false);
  });

  it('el consentimiento ausente o falso pasa el esquema (lo rechaza el servicio con 422)', () => {
    const { consentimiento: _c, ...sin } = pedidoWebRecojo;
    expect(pedidoWebEntradaSchema.safeParse(sin).success).toBe(true);
    expect(pedidoWebEntradaSchema.safeParse({ ...sin, consentimiento: false }).success).toBe(true);
    expect(pedidoWebEntradaSchema.safeParse({ ...sin, consentimiento: 'si' }).success).toBe(false);
  });

  it('es estricta: no acepta `empresaId`, `sucursalId` ni `estado`, y el `id` debe ser un UUID', () => {
    for (const extra of [{ empresaId: ID_1 }, { sucursalId: ID_1 }, { estado: 'ABIERTA' }]) {
      expect(pedidoWebEntradaSchema.safeParse({ ...pedidoWebRecojo, ...extra }).success).toBe(
        false,
      );
    }
    expect(pedidoWebEntradaSchema.safeParse({ ...pedidoWebRecojo, id: 'no-es-uuid' }).success).toBe(
      false,
    );
  });
});

describe('pedidoTelefonicoEntradaSchema (criterios 53 y 54)', () => {
  const telefonico = {
    ...pedidoWebEnvio,
    lineas: [{ ...lineaWeb, cantidad: 999 }],
    consentimiento: false,
    costoEnvio: '5.00',
    tiempoEstimadoMinutos: 40,
  };

  it('acepta cantidades hasta 999, el costo de envío, el tiempo y el consentimiento falso', () => {
    expect(pedidoTelefonicoEntradaSchema.safeParse(telefonico).success).toBe(true);
  });

  it('exige el consentimiento (puede ser falso) y admite hasta 50 líneas', () => {
    const { consentimiento: _c, ...sin } = telefonico;
    expect(pedidoTelefonicoEntradaSchema.safeParse(sin).success).toBe(false);
    expect(
      pedidoTelefonicoEntradaSchema.safeParse({
        ...telefonico,
        lineas: Array.from({ length: 50 }, () => lineaWeb),
      }).success,
    ).toBe(true);
    expect(
      pedidoTelefonicoEntradaSchema.safeParse({
        ...telefonico,
        lineas: Array.from({ length: 51 }, () => lineaWeb),
      }).success,
    ).toBe(false);
    expect(
      pedidoTelefonicoEntradaSchema.safeParse({
        ...telefonico,
        lineas: [{ ...lineaWeb, cantidad: 1000 }],
      }).success,
    ).toBe(false);
  });

  it('el tiempo estimado va de 5 a 240 y el costo de envío de 0.00 a 999.99', () => {
    for (const malo of [{ tiempoEstimadoMinutos: 4 }, { costoEnvio: '1000.00' }]) {
      expect(pedidoTelefonicoEntradaSchema.safeParse({ ...telefonico, ...malo }).success).toBe(
        false,
      );
    }
  });

  it('un recojo no acepta `entrega`', () => {
    expect(
      pedidoTelefonicoEntradaSchema.safeParse({
        ...telefonico,
        tipo: 'RECOJO',
      }).success,
    ).toBe(false);
  });
});

describe('pedidoPublicoSchema y estadoPedidoPublicoSchema (criterios 16, 31 y 32)', () => {
  const pedido = {
    id: ID_1,
    numero: 1,
    tipo: 'ENVIO',
    estado: 'PENDIENTE',
    creadoEn: INSTANTE,
    venceEn: VENCE,
    lineas: [
      {
        nombre: 'Combo hamburguesa',
        modificadores: ['Inca Kola', 'Papas'],
        cantidad: 2,
        observacion: null,
        precioUnitario: '22.90',
        total: '45.80',
      },
    ],
    subtotal: '54.80',
    costoEnvio: '5.00',
    envioPorCoordinar: false,
    total: '59.80',
    vueltoEstimado: '40.20',
    whatsapp: { url: 'https://wa.me/51987654321?text=Hola' },
  };

  it('acepta la respuesta de W1 y rechaza claves de más', () => {
    expect(pedidoPublicoSchema.safeParse(pedido).success).toBe(true);
    for (const extra of [{ empresaId: ID_1 }, { huella: 'x' }, { clienteId: ID_2 }]) {
      expect(pedidoPublicoSchema.safeParse({ ...pedido, ...extra }).success).toBe(false);
    }
    expect(
      pedidoPublicoSchema.safeParse({
        ...pedido,
        lineas: [{ ...pedido.lineas[0], productoId: ID_1 }],
      }).success,
    ).toBe(false);
    expect(pedidoPublicoSchema.safeParse({ ...pedido, estado: 'ABIERTA' }).success).toBe(false);
  });

  it('el estado público tiene exactamente sus claves y los cinco estados', () => {
    const estado = {
      id: ID_1,
      numero: 1,
      tipo: 'ENVIO',
      estado: 'CONFIRMADO',
      venceEn: VENCE,
      total: '59.80',
      tiempoEstimadoMinutos: 40,
      whatsapp: { url: 'https://wa.me/51987654321?text=Hola' },
    };
    for (const e of ['PENDIENTE', 'CONFIRMADO', 'RECHAZADO', 'VENCIDO', 'ANULADO']) {
      expect(estadoPedidoPublicoSchema.safeParse({ ...estado, estado: e }).success, e).toBe(true);
    }
    expect(estadoPedidoPublicoSchema.safeParse({ ...estado, estado: 'ABIERTA' }).success).toBe(
      false,
    );
    for (const extra of [{ motivo: 'x' }, { rechazadoPor: 'Ana' }, { sucursalId: ID_1 }]) {
      expect(estadoPedidoPublicoSchema.safeParse({ ...estado, ...extra }).success).toBe(false);
    }
  });
});

describe('bandejaRespuestaSchema (criterio 33)', () => {
  const fila = {
    ordenId: ID_1,
    numero: 1,
    tipo: 'DELIVERY',
    canal: 'WEB',
    estado: 'PENDIENTE',
    cliente: { nombre: 'Rosa Quispe', telefono: '+51987111222' },
    distrito: 'Miraflores',
    total: '59.80',
    saldo: null,
    creadoEn: INSTANTE,
    venceEn: VENCE,
    confirmadoEn: null,
  };

  it('acepta las tres listas', () => {
    expect(
      bandejaRespuestaSchema.safeParse({
        ahora: INSTANTE,
        porConfirmar: [fila],
        enCurso: [{ ...fila, estado: 'ABIERTA', saldo: '59.80', confirmadoEn: INSTANTE }],
        recientes: [{ ...fila, estado: 'VENCIDA' }],
      }).success,
    ).toBe(true);
  });

  it('rechaza un estado, tipo o canal fuera del catálogo', () => {
    for (const malo of [{ estado: 'X' }, { tipo: 'MESA2' }, { canal: 'APP' }]) {
      expect(
        bandejaRespuestaSchema.safeParse({
          ahora: INSTANTE,
          porConfirmar: [{ ...fila, ...malo }],
          enCurso: [],
          recientes: [],
        }).success,
      ).toBe(false);
    }
  });
});

describe('confirmacionEntradaSchema y rechazoEntradaSchema (criterios 36 y 47)', () => {
  it('confirmar acepta de 1 a 30 líneas {posicion, cantidad 1 a 999}, costo y tiempo', () => {
    expect(
      confirmacionEntradaSchema.safeParse({
        lineas: [
          { posicion: 0, cantidad: 2 },
          { posicion: 1, cantidad: 999 },
        ],
        costoEnvio: '5.00',
        tiempoEstimadoMinutos: 40,
      }).success,
    ).toBe(true);
    const con = (lineas: unknown[]) => confirmacionEntradaSchema.safeParse({ lineas });
    expect(con([]).success).toBe(false);
    expect(con(Array.from({ length: 31 }, (_, i) => ({ posicion: i, cantidad: 1 }))).success).toBe(
      false,
    );
    expect(con([{ posicion: 0, cantidad: 0 }]).success).toBe(false);
    expect(con([{ posicion: 0, cantidad: 1000 }]).success).toBe(false);
    expect(con([{ posicion: -1, cantidad: 1 }]).success).toBe(false);
  });

  it('confirmar no acepta producto, modificadores ni observación', () => {
    for (const extra of [{ productoId: ID_1 }, { modificadorIds: [] }, { observacion: 'x' }]) {
      expect(
        confirmacionEntradaSchema.safeParse({ lineas: [{ posicion: 0, cantidad: 1, ...extra }] })
          .success,
      ).toBe(false);
    }
    expect(
      confirmacionEntradaSchema.safeParse({
        lineas: [{ posicion: 0, cantidad: 1 }],
        tiempoEstimadoMinutos: 241,
      }).success,
    ).toBe(false);
  });

  it('rechazar exige el motivo de 1 a 140', () => {
    expect(rechazoEntradaSchema.safeParse({ motivo: 'Se agotó' }).success).toBe(true);
    expect(rechazoEntradaSchema.safeParse({ motivo: 'm'.repeat(140) }).success).toBe(true);
    expect(rechazoEntradaSchema.safeParse({ motivo: 'm'.repeat(141) }).success).toBe(false);
    expect(rechazoEntradaSchema.safeParse({}).success).toBe(false);
    expect(rechazoEntradaSchema.safeParse({ motivo: '  ' }).success).toBe(false);
  });
});

describe('costoEnvioEntradaSchema (criterio 60)', () => {
  it('va de 0.01 a 999.99', () => {
    expect(costoEnvioEntradaSchema.safeParse({ costoEnvio: '0.01' }).success).toBe(true);
    expect(costoEnvioEntradaSchema.safeParse({ costoEnvio: '999.99' }).success).toBe(true);
    expect(costoEnvioEntradaSchema.safeParse({ costoEnvio: '0.00' }).success).toBe(false);
    expect(costoEnvioEntradaSchema.safeParse({ costoEnvio: '1000.00' }).success).toBe(false);
    expect(costoEnvioEntradaSchema.safeParse({}).success).toBe(false);
  });
});

describe('clienteConsultaSchema (criterio 52)', () => {
  it('pide el teléfono y nada más', () => {
    expect(clienteConsultaSchema.safeParse({ telefono: '987 111 222' }).success).toBe(true);
    expect(clienteConsultaSchema.safeParse({}).success).toBe(false);
    expect(clienteConsultaSchema.safeParse({ telefono: '987111222', nombre: 'Rosa' }).success).toBe(
      false,
    );
  });
});

describe('comandaKdsSchema (criterio 64)', () => {
  const comanda = {
    id: ID_1,
    tipo: 'COMANDA',
    creadaEn: INSTANTE,
    vistaEn: null,
    motivo: null,
    estacion: { id: ID_2, nombre: 'Cocina' },
    orden: { id: ID_3, mesas: [], mozo: null, comensales: 1 },
    lineas: [],
  };

  it('acepta una comanda de mesa sin los campos nuevos y una de delivery con ellos', () => {
    expect(comandaKdsSchema.safeParse(comanda).success).toBe(true);
    expect(
      comandaKdsSchema.safeParse({
        ...comanda,
        orden: { ...comanda.orden, tipo: 'DELIVERY', numeroPedido: 1, cliente: 'Rosa Quispe' },
      }).success,
    ).toBe(true);
    expect(
      comandaKdsSchema.safeParse({
        ...comanda,
        orden: { ...comanda.orden, tipo: 'PARA_LLEVAR', numeroPedido: null, cliente: null },
      }).success,
    ).toBe(true);
    expect(
      comandaKdsSchema.safeParse({ ...comanda, orden: { ...comanda.orden, tipo: 'OTRO' } }).success,
    ).toBe(false);
  });
});

describe('eventos pedido.nuevo y pedido.cambio (criterio 75)', () => {
  const base = { empresaId: ID_1, sala: { tipo: 'sucursal', sucursalId: ID_2 } };

  it('pedido.nuevo lleva ordenId, numero y tipo', () => {
    expect(
      eventoPedidoNuevoSchema.safeParse({
        ...base,
        nombre: 'pedido.nuevo',
        datos: { ordenId: ID_3, numero: 1, tipo: 'DELIVERY' },
      }).success,
    ).toBe(true);
    expect(
      eventoPedidoNuevoSchema.safeParse({
        ...base,
        nombre: 'pedido.cambio',
        datos: { ordenId: ID_3, numero: 1, tipo: 'DELIVERY' },
      }).success,
    ).toBe(false);
  });

  it('pedido.cambio lleva ordenId y estado', () => {
    expect(
      eventoPedidoCambioSchema.safeParse({
        ...base,
        nombre: 'pedido.cambio',
        datos: { ordenId: ID_3, estado: 'RECHAZADA' },
      }).success,
    ).toBe(true);
    expect(
      eventoPedidoCambioSchema.safeParse({
        ...base,
        nombre: 'pedido.cambio',
        datos: { ordenId: ID_3, estado: 'CONFIRMADO' },
      }).success,
    ).toBe(false);
  });
});
