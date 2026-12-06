import { describe, expect, it } from 'vitest';
import { ErrorApi } from '../lib/api';
import {
  FORMULARIO_VACIO,
  celularConMascara,
  cuerpoDelPedido,
  digitosDeCelular,
  digitosDeRuc,
  firmaDelPedido,
  modalidadesDe,
  montoEscrito,
  motivoDeBloqueo,
  traducirRechazo,
  type DatosFormulario,
} from '../lib/formulario-pedido';
import { validarFormulario } from '../lib/validar-formulario';

// El formulario de datos del pedido web (historia 008, 8b, criterios 97 y 98): las máscaras, las reglas de cada
// campo (las de `packages/dominio`), el cuerpo que viaja a la API y lo que se le dice a cada código de rechazo.

const COSTO_POR_DISTRITO = {
  modo: 'POR_DISTRITO' as const,
  fijo: null,
  distritos: [
    { nombre: 'Miraflores', costo: '5.00' },
    { nombre: 'San Isidro', costo: '7.00' },
  ],
};
const CONDICIONES = {
  costoEnvio: COSTO_POR_DISTRITO,
  formasPago: ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'] as (
    'EFECTIVO' | 'YAPE' | 'PLIN' | 'TARJETA'
  )[],
};

/** Rosa Quispe, el pedido W1 de `spec.md`: delivery a Miraflores, efectivo con S/ 100.00. */
const ROSA: DatosFormulario = {
  ...FORMULARIO_VACIO,
  modalidad: 'ENVIO',
  nombre: 'Rosa Quispe',
  celular: '987111222',
  direccion: 'Av. Larco 345, dpto. 502',
  referencia: 'Frente al parque',
  distrito: 'Miraflores',
  formaPago: 'EFECTIVO',
  pagaCon: '100',
  nota: '',
  consentimiento: true,
};

const LINEAS = [
  { clave: 'a', productoId: 'p1', modificadorIds: ['m1'], cantidad: 2, observacion: '  sin ají ' },
  { clave: 'b', productoId: 'p2', modificadorIds: [], cantidad: 1, observacion: '' },
];

describe('máscaras', () => {
  it('el celular se reduce a sus 9 dígitos, venga como venga', () => {
    expect(digitosDeCelular('987 111 222')).toBe('987111222');
    expect(digitosDeCelular('+51 987-111-222')).toBe('987111222');
    expect(digitosDeCelular('51987111222')).toBe('987111222');
    expect(digitosDeCelular('0051987111222')).toBe('987111222');
    expect(digitosDeCelular('98711122233344')).toBe('987111222');
    expect(digitosDeCelular('9a8')).toBe('98');
  });

  it('se ve en grupos de tres, también a medio escribir, sin cambiar lo que se envía', () => {
    expect(celularConMascara('987111222')).toBe('987 111 222');
    expect(celularConMascara('9871')).toBe('987 1');
    expect(celularConMascara('98')).toBe('98');
    expect(celularConMascara('')).toBe('');
  });

  it('el RUC son solo dígitos, hasta 11', () => {
    expect(digitosDeRuc('20 1234-56789 99')).toBe('20123456789');
  });

  it('"con cuánto pagas" acepta soles con punto o coma y rechaza lo demás', () => {
    expect(montoEscrito('100')).toBe('100.00');
    expect(montoEscrito(' 100,5 ')).toBe('100.50');
    expect(montoEscrito('0050.25')).toBe('50.25');
    expect(montoEscrito('0')).toBeNull();
    expect(montoEscrito('0.00')).toBeNull();
    expect(montoEscrito('cien')).toBeNull();
    expect(montoEscrito('1.234')).toBeNull();
    expect(montoEscrito('-5')).toBeNull();
    expect(montoEscrito('')).toBeNull();
  });
});

describe('modalidadesDe', () => {
  it('solo las que la sucursal tiene', () => {
    expect(modalidadesDe({ recojo: true, envio: true })).toEqual(['RECOJO', 'ENVIO']);
    expect(modalidadesDe({ recojo: false, envio: true })).toEqual(['ENVIO']);
    expect(modalidadesDe({ recojo: true, envio: false })).toEqual(['RECOJO']);
  });
});

describe('validarFormulario', () => {
  const sinAlcance = { condiciones: CONDICIONES, pagaConAlcanza: null };

  it('un pedido completo no tiene errores', () => {
    expect(validarFormulario(ROSA, sinAlcance)).toEqual({});
  });

  it('un formulario vacío dice qué falta, en palabras y sin pedir lo que no corresponde', () => {
    const errores = validarFormulario(FORMULARIO_VACIO, sinAlcance);
    expect(errores).toEqual({
      modalidad: 'Elige cómo quieres tu pedido',
      nombre: 'Escribe tu nombre',
      celular: 'Escribe un celular de 9 dígitos',
      formaPago: 'Elige cómo vas a pagar',
      consentimiento: 'Acepta el uso de tus datos para enviar tu pedido',
    });
  });

  it('el celular tiene que ser un celular de 9 dígitos que empieza con 9 (un fijo no sirve)', () => {
    expect(validarFormulario({ ...ROSA, celular: '98711122' }, sinAlcance).celular).toBeDefined();
    expect(validarFormulario({ ...ROSA, celular: '187111222' }, sinAlcance).celular).toBeDefined();
    expect(validarFormulario({ ...ROSA, celular: '014445555' }, sinAlcance).celular).toBeDefined();
  });

  it('la dirección, la referencia y el distrito solo se piden en delivery', () => {
    const recojo = {
      ...ROSA,
      modalidad: 'RECOJO' as const,
      direccion: '',
      referencia: '',
      distrito: '',
    };
    expect(validarFormulario(recojo, sinAlcance)).toEqual({});
    const delivery = { ...ROSA, direccion: ' ', referencia: '', distrito: '' };
    expect(validarFormulario(delivery, sinAlcance)).toEqual({
      direccion: 'Escribe tu dirección',
      referencia: 'Escribe una referencia para encontrarte',
      distrito: 'Elige tu distrito',
    });
  });

  it('el distrito tiene que ser uno de la lista de la sucursal, no un texto cualquiera', () => {
    expect(validarFormulario({ ...ROSA, distrito: 'Barranco' }, sinAlcance).distrito).toBe(
      'Elige tu distrito',
    );
  });

  it('con el envío fijo no se pide distrito', () => {
    const fijo = {
      ...CONDICIONES,
      costoEnvio: { modo: 'FIJO' as const, fijo: '4.00', distritos: [] },
    };
    expect(
      validarFormulario({ ...ROSA, distrito: '' }, { condiciones: fijo, pagaConAlcanza: null }),
    ).toEqual({});
  });

  it('la forma de pago tiene que ser una de las de la sucursal', () => {
    const soloYape = { ...CONDICIONES, formasPago: ['YAPE' as const] };
    expect(
      validarFormulario(
        { ...ROSA, formaPago: 'EFECTIVO' },
        { condiciones: soloYape, pagaConAlcanza: null },
      ).formaPago,
    ).toBe('Elige cómo vas a pagar');
  });

  it('"con cuánto pagas" es opcional, solo cuenta con efectivo y tiene que alcanzar', () => {
    const alcanza = (pagaCon: string) => Number(pagaCon) >= 59.8;
    const ctx = { condiciones: CONDICIONES, pagaConAlcanza: alcanza };
    expect(validarFormulario({ ...ROSA, pagaCon: '' }, ctx)).toEqual({});
    expect(validarFormulario({ ...ROSA, pagaCon: '100' }, ctx)).toEqual({});
    expect(validarFormulario({ ...ROSA, pagaCon: '50' }, ctx).pagaCon).toBe(
      'Lo que escribiste no alcanza para pagar el pedido.',
    );
    expect(validarFormulario({ ...ROSA, pagaCon: 'cien' }, ctx).pagaCon).toBe(
      'Escribe un monto en soles, por ejemplo 100',
    );
    // Con Yape no se mira "con cuánto pagas" aunque haya quedado escrito.
    expect(validarFormulario({ ...ROSA, formaPago: 'YAPE', pagaCon: '1' }, ctx)).toEqual({});
  });

  it('la factura pide un RUC válido (prefijo y dígito verificador de packages/dominio)', () => {
    expect(validarFormulario({ ...ROSA, conFactura: true, ruc: '' }, sinAlcance).ruc).toBe(
      'Escribe un RUC válido de 11 dígitos',
    );
    expect(
      validarFormulario({ ...ROSA, conFactura: true, ruc: '20123456789' }, sinAlcance).ruc,
    ).toBeDefined();
    expect(
      validarFormulario({ ...ROSA, conFactura: true, ruc: '20100070970' }, sinAlcance),
    ).toEqual({});
    // Sin factura, un RUC escrito a medias no estorba.
    expect(validarFormulario({ ...ROSA, conFactura: false, ruc: '123' }, sinAlcance)).toEqual({});
  });

  it('sin consentimiento no hay pedido', () => {
    expect(validarFormulario({ ...ROSA, consentimiento: false }, sinAlcance)).toEqual({
      consentimiento: 'Acepta el uso de tus datos para enviar tu pedido',
    });
  });
});

describe('motivoDeBloqueo', () => {
  const sin = { hayProblemasEnLineas: false, faltaElMinimo: false };

  it('sin nada pendiente, no hay motivo', () => {
    expect(motivoDeBloqueo({}, sin)).toBeNull();
  });

  it('dice qué revisar, en el orden de la pantalla', () => {
    expect(
      motivoDeBloqueo({ formaPago: 'x', nombre: 'x', celular: 'x', consentimiento: 'x' }, sin),
    ).toBe('Revisa tu nombre, tu celular y cómo pagas.');
    expect(motivoDeBloqueo({ nombre: 'x' }, sin)).toBe('Revisa tu nombre.');
  });

  it('el consentimiento solo se nombra cuando es lo único que falta', () => {
    expect(motivoDeBloqueo({ consentimiento: 'x' }, sin)).toBe(
      'Acepta el uso de tus datos para enviar tu pedido.',
    );
  });

  it('una línea que ya no se vende y el mínimo también tienen su frase', () => {
    expect(motivoDeBloqueo({}, { ...sin, hayProblemasEnLineas: true })).toContain(
      'quita lo que ya no está disponible',
    );
    expect(motivoDeBloqueo({}, { ...sin, faltaElMinimo: true })).toContain('pedido mínimo');
  });
});

describe('cuerpoDelPedido', () => {
  it('un delivery lleva la entrega, el distrito (con POR_DISTRITO) y "paga con" en efectivo', () => {
    const cuerpo = cuerpoDelPedido({ ...ROSA, nota: ' sin cebolla ' }, LINEAS, CONDICIONES);
    expect(cuerpo).toEqual({
      tipo: 'ENVIO',
      lineas: [
        { productoId: 'p1', modificadorIds: ['m1'], cantidad: 2, observacion: 'sin ají' },
        { productoId: 'p2', modificadorIds: [], cantidad: 1 },
      ],
      cliente: { nombre: 'Rosa Quispe', telefono: '987111222' },
      entrega: {
        direccion: 'Av. Larco 345, dpto. 502',
        referencia: 'Frente al parque',
        distrito: 'Miraflores',
      },
      pago: { forma: 'EFECTIVO', pagaCon: '100.00' },
      nota: 'sin cebolla',
      consentimiento: true,
    });
  });

  it('un recojo no lleva entrega, ni distrito, ni "paga con" si no es efectivo, ni RUC sin factura', () => {
    const cuerpo = cuerpoDelPedido(
      {
        ...ROSA,
        modalidad: 'RECOJO',
        formaPago: 'YAPE',
        pagaCon: '100',
        ruc: '20100070970',
        conFactura: false,
      },
      LINEAS,
      CONDICIONES,
    );
    expect(cuerpo.tipo).toBe('RECOJO');
    expect(cuerpo).not.toHaveProperty('entrega');
    expect(cuerpo).not.toHaveProperty('ruc');
    expect(cuerpo.pago).toEqual({ forma: 'YAPE' });
    expect(cuerpo).not.toHaveProperty('nota');
  });

  it('con factura viaja el RUC; sin POR_DISTRITO no viaja el distrito', () => {
    const fijo = {
      ...CONDICIONES,
      costoEnvio: { modo: 'FIJO' as const, fijo: '4.00', distritos: [] },
    };
    const cuerpo = cuerpoDelPedido({ ...ROSA, conFactura: true, ruc: '20100070970' }, LINEAS, fijo);
    expect(cuerpo).toMatchObject({
      ruc: '20100070970',
      entrega: { direccion: 'Av. Larco 345, dpto. 502' },
    });
    expect((cuerpo as { entrega: object }).entrega).not.toHaveProperty('distrito');
  });

  it('la firma cambia si cambia el pedido y no si es el mismo: de ahí sale el `id` del reintento', async () => {
    const a = cuerpoDelPedido(ROSA, LINEAS, CONDICIONES);
    expect(await firmaDelPedido(cuerpoDelPedido(ROSA, LINEAS, CONDICIONES))).toBe(
      await firmaDelPedido(a),
    );
    expect(
      await firmaDelPedido(cuerpoDelPedido({ ...ROSA, nombre: 'Rosa' }, LINEAS, CONDICIONES)),
    ).not.toBe(await firmaDelPedido(a));
  });

  it('la firma es un hash, no el pedido en claro: no debe poder leerse la dirección o el celular de ella', async () => {
    const firma = await firmaDelPedido(cuerpoDelPedido(ROSA, LINEAS, CONDICIONES));
    expect(firma).toMatch(/^[0-9a-f]{64}$/);
    expect(firma).not.toContain(ROSA.celular);
    expect(firma).not.toContain(ROSA.direccion);
  });
});

describe('traducirRechazo: cada código dicho en palabras (criterio 98)', () => {
  const sinOpcion = () => undefined;
  const rechazo = (estado: number, codigo: string, extra: Record<string, unknown> = {}) =>
    traducirRechazo(
      new ErrorApi(estado, 'mensaje de la API', { codigo, cuerpo: { codigo, ...extra }, ...extra }),
      sinOpcion,
    );

  it.each([
    ['FUERA_DE_HORARIO', 409, 'El local acaba de cerrar. Vuelve a pedir en su horario.'],
    [
      'PEDIDOS_NO_DISPONIBLES',
      409,
      'El local dejó de recibir pedidos por la web. Escríbele por WhatsApp.',
    ],
    [
      'PEDIDO_PENDIENTE',
      409,
      'Ya tienes un pedido esperando confirmación con este celular. Escríbenos por WhatsApp si quieres cambiarlo.',
    ],
  ])('%s va arriba del formulario', (codigo, estado, texto) => {
    const r = rechazo(estado, codigo);
    expect(r.aviso?.texto).toBe(texto);
    expect(r.aviso?.rol).toBe('alert');
    expect(r.campos).toEqual({});
  });

  it('PEDIDO_PENDIENTE invita a ver el pedido que ya está esperando', () => {
    expect(rechazo(409, 'PEDIDO_PENDIENTE').aviso?.conEnlaceAlPedido).toBe(true);
  });

  it('DEMASIADOS_PEDIDOS dice la espera en minutos, como 005', () => {
    expect(rechazo(429, 'DEMASIADOS_PEDIDOS', { reintentarEnSegundos: 127 }).aviso?.texto).toBe(
      'Enviaste varios pedidos seguidos. Espera 3 minutos y vuelve a intentarlo.',
    );
    expect(rechazo(429, 'DEMASIADOS_PEDIDOS', { reintentarEnSegundos: 45 }).aviso?.texto).toContain(
      'Espera 45 segundos',
    );
  });

  it('CONSENTIMIENTO_REQUERIDO no es un aviso: es la casilla', () => {
    const r = rechazo(422, 'CONSENTIMIENTO_REQUERIDO');
    expect(r.aviso).toBeNull();
    expect(r.campos).toEqual({
      consentimiento: 'Acepta el uso de tus datos para enviar tu pedido',
    });
  });

  it('MODALIDAD_NO_DISPONIBLE, DISTRITO_SIN_COBERTURA y PAGA_CON_INSUFICIENTE van junto a su campo', () => {
    expect(rechazo(422, 'MODALIDAD_NO_DISPONIBLE').campos.modalidad).toBe(
      'Ese local ya no ofrece esa opción. Elige «Para recoger» o «Delivery».',
    );
    expect(rechazo(422, 'DISTRITO_SIN_COBERTURA').campos.distrito).toBe(
      'No llegamos a ese distrito. Elige otro o escríbele por WhatsApp.',
    );
    expect(rechazo(422, 'PAGA_CON_INSUFICIENTE').campos.pagaCon).toBe(
      'Lo que escribiste no alcanza para pagar el pedido.',
    );
  });

  it('PEDIDO_MINIMO deja la frase de la API junto al resumen', () => {
    const r = traducirRechazo(
      new ErrorApi(422, 'El pedido mínimo para delivery es S/ 30.00. Te faltan S/ 12.00', {
        codigo: 'PEDIDO_MINIMO',
      }),
      sinOpcion,
    );
    expect(r.minimo).toBe('El pedido mínimo para delivery es S/ 30.00. Te faltan S/ 12.00');
    expect(r.aviso).toBeNull();
  });

  it('una línea rechazada queda marcada con su motivo y el aviso manda a la carta', () => {
    const cuerpo = {
      codigo: 'PRODUCTO_NO_VENDIBLE',
      campos: [{ campo: 'lineas.1', mensaje: 'AGOTADO' }],
    };
    const r = traducirRechazo(
      new ErrorApi(422, 'x', { codigo: 'PRODUCTO_NO_VENDIBLE', cuerpo }),
      sinOpcion,
    );
    expect(r.lineas.get(1)).toBe('Se agotó');
    expect(r.aviso?.conEnlaceALaCarta).toBe(true);
  });

  it('un 400 con campos pone el mensaje de la API junto a su campo', () => {
    const cuerpo = {
      codigo: 'DATOS_INVALIDOS',
      campos: [{ campo: 'cliente.telefono', mensaje: 'Escribe un celular de 9 dígitos' }],
    };
    const r = traducirRechazo(
      new ErrorApi(400, 'x', { codigo: 'DATOS_INVALIDOS', cuerpo }),
      sinOpcion,
    );
    expect(r.campos.celular).toBe('Escribe un celular de 9 dígitos');
  });

  it('lo que no se conoce nunca muestra un código: dice qué hacer', () => {
    const r = rechazo(418, 'CODIGO_RARO');
    expect(r.aviso?.texto).toBe('No pudimos enviar tu pedido. Escríbele por WhatsApp al local.');
    expect(JSON.stringify(r.aviso)).not.toContain('CODIGO_RARO');
  });
});
