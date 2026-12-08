import type { EventoDeControl, TurnoDeReporte } from '@restaurante/contratos';
import { describe, expect, it } from 'vitest';
import {
  conCambios,
  erroresDeRango,
  etiquetaDeDia,
  filtrosDeLaDireccion,
  largosDeBarras,
  periodoDe,
  porcentajeDe,
  rangoDePeriodo,
  seccionPedida,
  sumaDeMontos,
  textoDeAutorizador,
  textoDeCantidad,
  textoDePorcentaje,
  textoDeQueEs,
  textoDeSolicitante,
  turnoConDiferencias,
} from '../src/modulos/reportes/reportes';

// spec: 009-reportes, criterios 47 a 51 (filtros y textos de los reportes en la PWA; pruebas no protegidas, no son ruta crítica).

const HOY = '2026-12-07'; // lunes
const S1 = '33333333-3333-4333-8333-333333333333';
const S2 = '44444444-4444-4444-8444-444444444444';

describe('filtros en la dirección (criterio 47)', () => {
  it('sin parámetros, el rango es el día operativo de hoy y el reporte es el consolidado', () => {
    expect(filtrosDeLaDireccion(new URLSearchParams(), HOY, [S1, S2])).toEqual({
      desde: HOY,
      hasta: HOY,
      sucursalId: null,
    });
  });

  it('lee desde, hasta y sucursal; una sucursal que la persona no puede elegir se descarta (el Supervisor no elige)', () => {
    const p = new URLSearchParams({ desde: '2026-12-01', hasta: '2026-12-05', sucursal: S2 });
    expect(filtrosDeLaDireccion(p, HOY, [S1, S2])).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-05',
      sucursalId: S2,
    });
    expect(filtrosDeLaDireccion(p, HOY, []).sucursalId).toBeNull();
    expect(
      filtrosDeLaDireccion(new URLSearchParams({ sucursal: 'otra' }), HOY, [S1]).sucursalId,
    ).toBeNull();
  });

  it('con una sola fecha, el rango es ese día; una fecha sin forma de día se descarta', () => {
    expect(
      filtrosDeLaDireccion(new URLSearchParams({ desde: '2026-12-03' }), HOY, []),
    ).toMatchObject({ desde: '2026-12-03', hasta: '2026-12-03' });
    expect(
      filtrosDeLaDireccion(new URLSearchParams({ hasta: '2026-12-04' }), HOY, []),
    ).toMatchObject({ desde: '2026-12-04', hasta: '2026-12-04' });
    expect(
      filtrosDeLaDireccion(new URLSearchParams({ desde: 'ayer', hasta: '3/12' }), HOY, []),
    ).toMatchObject({ desde: HOY, hasta: HOY });
  });

  it('conCambios pone, quita y repite parámetros sin tocar los demás', () => {
    const base = new URLSearchParams('ver=control&desde=2026-12-01&tipo=DESCUENTO');
    expect(conCambios(base, { desde: null }).toString()).toBe('ver=control&tipo=DESCUENTO');
    expect(conCambios(base, { tipo: ['ANULACION_ITEM', 'CORTESIA'] }).getAll('tipo')).toEqual([
      'ANULACION_ITEM',
      'CORTESIA',
    ]);
    expect(conCambios(base, { tipo: [] }).has('tipo')).toBe(false);
    expect(conCambios(base, { sucursal: S1 }).get('sucursal')).toBe(S1);
    expect(base.get('desde')).toBe('2026-12-01'); // no muta lo recibido
  });

  it('la sección pedida cae en "resumen" si no existe', () => {
    expect(seccionPedida('control')).toBe('control');
    expect(seccionPedida('mozos')).toBe('mozos');
    expect(seccionPedida('otra')).toBe('resumen');
    expect(seccionPedida(null)).toBe('resumen');
  });
});

describe('periodos rápidos (criterio 47)', () => {
  it('cada periodo sale de `periodosRapidos` de dominio y se reconoce por su rango', () => {
    expect(rangoDePeriodo('AYER', HOY)).toEqual({ desde: '2026-12-06', hasta: '2026-12-06' });
    expect(rangoDePeriodo('ESTE_MES', HOY)).toEqual({ desde: '2026-12-01', hasta: HOY });
    expect(rangoDePeriodo('MES_ANTERIOR', HOY)).toEqual({
      desde: '2026-11-01',
      hasta: '2026-11-30',
    });
    expect(periodoDe({ desde: HOY, hasta: HOY }, HOY)).toBe('HOY');
    expect(periodoDe({ desde: '2026-12-06', hasta: '2026-12-06' }, HOY)).toBe('AYER');
    expect(periodoDe({ desde: '2026-11-01', hasta: '2026-11-30' }, HOY)).toBe('MES_ANTERIOR');
    expect(periodoDe({ desde: '2026-12-02', hasta: '2026-12-05' }, HOY)).toBe('PERSONALIZADO');
  });

  it('el rango no pasa de 93 días ni se invierte, con las palabras de dominio', () => {
    expect(erroresDeRango('2026-12-01', '2026-12-07')).toEqual({});
    expect(erroresDeRango('2026-09-05', '2026-12-07').hasta).toBe(
      'El rango no puede pasar de 93 días',
    );
    expect(erroresDeRango('2026-12-07', '2026-12-01').hasta).toBe(
      'No puede ser anterior a la fecha inicial',
    );
    expect(erroresDeRango('2026-02-30', '2026-12-01').desde).toBe('La fecha no existe');
  });
});

describe('porcentajes y barras (criterio 48)', () => {
  it('el porcentaje se saca con decimales exactos y se redondea al entero', () => {
    expect(porcentajeDe('102.50', '310.10')).toBe(33);
    expect(porcentajeDe('69.20', '310.10')).toBe(22);
    expect(porcentajeDe('0.00', '310.10')).toBe(0);
    expect(porcentajeDe('10.00', '0.00')).toBeNull();
    expect(textoDePorcentaje('102.50', '310.10')).toBe('33 %');
    expect(textoDePorcentaje('0.50', '310.10')).toBe('menos de 1 %');
    expect(textoDePorcentaje('0.00', '310.10')).toBe('0 %');
    expect(textoDePorcentaje('5.00', '0.00')).toBe('0 %');
  });

  it('la suma de montos no usa coma flotante', () => {
    expect(sumaDeMontos(['0.10', '0.20'])).toBe('0.30');
    expect(sumaDeMontos(['102.50', '69.20', '40.00', '29.20', '69.20'])).toBe('310.10');
    expect(sumaDeMontos([])).toBe('0.00');
  });

  it('los largos de barras son relativos al mayor del grupo; todo en cero no dibuja nada', () => {
    expect(largosDeBarras(['100.00', '50.00', '0.00'])).toEqual([100, 50, 0]);
    expect(largosDeBarras(['0.00', '0.00'])).toEqual([0, 0]);
    expect(largosDeBarras([])).toEqual([]);
  });

  it('el día se dice con su día de la semana, sin pasar por la zona horaria', () => {
    expect(etiquetaDeDia('2026-12-03')).toBe('jue 03/12');
    expect(etiquetaDeDia('2026-12-07')).toBe('lun 07/12');
  });
});

describe('textos de control (criterios 35 y 50)', () => {
  const evento = (extra: Partial<EventoDeControl> = {}): EventoDeControl => ({
    id: '55555555-5555-4555-8555-555555555555',
    tipo: 'ANULACION_ITEM',
    ocurridoEn: '2026-12-03T20:00:00.000Z',
    sucursal: { id: S1, nombre: 'Miraflores' },
    solicitante: { tipo: 'PERSONA', id: S2, nombre: 'Ana' },
    autorizadoPor: { id: S1, nombre: 'Carlos' },
    conClave: true,
    motivo: 'Cliente se retiró',
    descripcion: 'Lomo saltado',
    cantidad: 1,
    monto: '28.00',
    destinoStock: 'VUELVE',
    mesas: [],
    ordenId: null,
    equipo: null,
    ...extra,
  });

  it('quién pidió y quién autorizó', () => {
    expect(textoDeSolicitante(evento())).toBe('Ana');
    expect(textoDeSolicitante(evento({ solicitante: { tipo: 'SOPORTE' } }))).toBe(
      'Soporte de la plataforma',
    );
    expect(textoDeSolicitante(evento({ solicitante: { tipo: 'SISTEMA' } }))).toBe('El sistema');
    expect(textoDeAutorizador(evento())).toBe('Carlos');
    expect(textoDeAutorizador(evento({ autorizadoPor: null, conClave: false }))).toBe('Con su rol');
  });

  it('qué es: cantidad y descripción, o solo la descripción', () => {
    expect(textoDeQueEs(evento())).toBe('1 × Lomo saltado');
    expect(textoDeQueEs(evento({ cantidad: null, descripcion: 'Toda la cuenta' }))).toBe(
      'Toda la cuenta',
    );
    expect(textoDeQueEs(evento({ cantidad: null, descripcion: null }))).toBe('');
  });

  it('un turno tiene diferencias si algún medio contado no cuadra', () => {
    const turno = (diferencias: TurnoDeReporte['diferencias']) => ({ diferencias });
    expect(turnoConDiferencias(turno(null))).toBe(false);
    expect(turnoConDiferencias(turno([{ medio: 'EFECTIVO', diferencia: '0.00' }]))).toBe(false);
    expect(
      turnoConDiferencias(
        turno([
          { medio: 'EFECTIVO', diferencia: '0.00' },
          { medio: 'YAPE', diferencia: '-2.00' },
        ]),
      ),
    ).toBe(true);
  });
});

describe('cantidad de un producto en palabras (criterio 49)', () => {
  it('solo vendidos: singular y plural, sin hablar de cortesías', () => {
    expect(textoDeCantidad(1, 0)).toBe('1 vendido');
    expect(textoDeCantidad(4, 0)).toBe('4 vendidos');
    expect(textoDeCantidad(0, 0)).toBe('0 vendidos');
  });

  it('vendidos más cortesías: cada cifra con su palabra, separadas por un punto medio', () => {
    expect(textoDeCantidad(4, 1)).toBe('4 vendidos · 1 cortesía');
    expect(textoDeCantidad(1, 2)).toBe('1 vendido · 2 cortesías');
  });

  it('solo cortesías: no dice "vendidos" ni pone un 0 delante', () => {
    expect(textoDeCantidad(0, 1)).toBe('1 cortesía');
    expect(textoDeCantidad(0, 3)).toBe('3 cortesías');
  });
});
