// Pruebas del desarrollador (no protegidas) · Historia 008, criterio 12: teléfonos del cliente.
import { describe, expect, it } from 'vitest';
import { normalizarTelefono, telefonoLegible } from '../../src';

describe('normalizarTelefono (criterio 12)', () => {
  it('un celular de 9 dígitos con espacios', () => {
    expect(normalizarTelefono('987 111 222')).toEqual({ e164: '+51987111222', celular: true });
  });

  it('con prefijo +51, 0051 o 51, con guiones, puntos y paréntesis', () => {
    for (const texto of [
      '+51 987-111-222',
      '51987111222',
      '+51987111222',
      '0051 987 111 222',
      '(987) 111.222',
      '  987111222  ',
    ]) {
      expect(normalizarTelefono(texto), texto).toEqual({ e164: '+51987111222', celular: true });
    }
  });

  it('un fijo de Lima, con o sin 0', () => {
    expect(normalizarTelefono('(01) 444-5555')).toEqual({ e164: '+5114445555', celular: false });
    expect(normalizarTelefono('4445555')).toBeNull();
    expect(normalizarTelefono('14445555')).toEqual({ e164: '+5114445555', celular: false });
    expect(normalizarTelefono('+51 1 444 5555')).toEqual({ e164: '+5114445555', celular: false });
  });

  it('un fijo de provincias (código de 2 cifras)', () => {
    expect(normalizarTelefono('054 123456')).toEqual({ e164: '+5154123456', celular: false });
    expect(normalizarTelefono('(074) 234567')).toEqual({ e164: '+5174234567', celular: false });
    expect(normalizarTelefono('44 123456')).toEqual({ e164: '+5144123456', celular: false });
  });

  it('lo que no es un teléfono peruano da null', () => {
    for (const texto of [
      '',
      '12345',
      '887654321',
      '98711122',
      '9871112222',
      'abcdefghi',
      '987 111 22x',
      '+34 987 111 222',
      '0987111222',
      // Un `51` inicial sin `+` solo se quita si quedan 9 dígitos que empiezan con 9.
      '5114445555',
    ]) {
      expect(normalizarTelefono(texto), texto).toBeNull();
    }
  });

  it('una entrada que no es un texto es un RangeError', () => {
    expect(() => normalizarTelefono(987111222 as unknown as string)).toThrow(RangeError);
  });
});

describe('telefonoLegible (criterio 12)', () => {
  it('un celular en grupos de tres', () => {
    expect(telefonoLegible('+51987111222')).toBe('987 111 222');
  });

  it('un fijo de Lima y uno de provincias', () => {
    expect(telefonoLegible('+5114445555')).toBe('(01) 444 5555');
    expect(telefonoLegible('+5154123456')).toBe('(054) 123 456');
  });

  it('lo normalizado se puede leer y volver a normalizar', () => {
    for (const texto of ['987 111 222', '(01) 444-5555', '054 123456']) {
      const n = normalizarTelefono(texto);
      expect(n).not.toBeNull();
      expect(normalizarTelefono(telefonoLegible(n!.e164))).toEqual(n);
    }
  });

  it('algo que no es +51… es un RangeError', () => {
    expect(() => telefonoLegible('987111222')).toThrow(RangeError);
    expect(() => telefonoLegible('+34987111222')).toThrow(RangeError);
  });
});
