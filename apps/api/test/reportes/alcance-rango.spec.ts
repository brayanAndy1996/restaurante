// Historia 009, entrega 9a (T7, no protegida) · el rango del alcance de un reporte (criterio 6): sin extremos, el día
// operativo actual de la sucursal activa; con un solo extremo, el que falta toma ese día y se valida el rango completo.
// Un rango en el futuro es válido. Las dependencias son servicios de otros módulos (no la base).
import { describe, expect, it } from 'vitest';
import type { ErrorAplicacion } from '../../src/nucleo/errores/error-aplicacion';
import { AlcanceDeReporteService } from '../../src/modulos/reportes/alcance';

const ACTIVA = '33333333-3333-4333-8333-333333333333';

function servicio(horaCorte: string, ahora: string, llamadas: unknown[][] = []) {
  return new AlcanceDeReporteService(
    { sucursalActiva: () => ACTIVA } as never,
    { horaCorte: async () => horaCorte } as never,
    {
      resolver: async (...args: unknown[]) => {
        llamadas.push(args);
        return { sucursales: [], sinModulo: [], consolidado: false };
      },
    } as never,
    { ahora: () => new Date(ahora) },
  );
}

// 2026-12-04 03:00 en Lima (08:00 UTC) con corte 05:00 todavía es el día operativo 2026-12-03.
const AHORA = '2026-12-04T08:00:00.000Z';

async function campos(promesa: Promise<unknown>): Promise<string[]> {
  try {
    await promesa;
  } catch (e) {
    const error = e as ErrorAplicacion;
    expect(error.codigo).toBe('DATOS_INVALIDOS');
    return (error.campos ?? []).map((c) => c.campo);
  }
  throw new Error('Se esperaba un 400');
}

describe('rango del alcance de un reporte', () => {
  it('sin desde ni hasta, el día operativo actual de la sucursal activa', async () => {
    const r = await servicio('05:00', AHORA).resolver({});
    expect({ desde: r.desde, hasta: r.hasta }).toEqual({
      desde: '2026-12-03',
      hasta: '2026-12-03',
    });
    const despues = await servicio('02:00', AHORA).resolver({});
    expect({ desde: despues.desde, hasta: despues.hasta }).toEqual({
      desde: '2026-12-04',
      hasta: '2026-12-04',
    });
  });

  it('con un solo extremo, el que falta toma el día operativo actual', async () => {
    const soloDesde = await servicio('05:00', AHORA).resolver({ desde: '2026-12-01' });
    expect({ desde: soloDesde.desde, hasta: soloDesde.hasta }).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-03',
    });
    const soloHasta = await servicio('05:00', AHORA).resolver({ hasta: '2026-12-03' });
    expect({ desde: soloHasta.desde, hasta: soloHasta.hasta }).toEqual({
      desde: '2026-12-03',
      hasta: '2026-12-03',
    });
  });

  it('con un solo extremo se valida el rango completo: invertido o de más de 93 días es 400', async () => {
    // `desde` posterior al día actual: el rango queda invertido.
    expect(await campos(servicio('05:00', AHORA).resolver({ desde: '2026-12-10' }))).toEqual([
      'hasta',
    ]);
    // `hasta` anterior al día actual: `desde` toma hoy y el rango queda invertido.
    expect(await campos(servicio('05:00', AHORA).resolver({ hasta: '2026-12-01' }))).toEqual([
      'hasta',
    ]);
    // Más de 93 días hasta hoy.
    expect(await campos(servicio('05:00', AHORA).resolver({ desde: '2026-09-01' }))).toEqual([
      'hasta',
    ]);
    // Exactamente 93 días: válido.
    const r = await servicio('05:00', AHORA).resolver({ desde: '2026-09-02' });
    expect(r.desde).toBe('2026-09-02');
  });

  it('un rango en el futuro es válido y el 400 de rango va antes de resolver la sucursal', async () => {
    const llamadas: unknown[][] = [];
    const futuro = await servicio('05:00', AHORA, llamadas).resolver({
      desde: '2027-02-01',
      hasta: '2027-02-03',
    });
    expect(futuro.desde).toBe('2027-02-01');
    expect(llamadas).toHaveLength(1);

    const sinLlamar: unknown[][] = [];
    await campos(
      servicio('05:00', AHORA, sinLlamar).resolver({
        desde: '2026-12-05',
        hasta: '2026-12-01',
        sucursalId: '99999999-9999-4999-8999-999999999999',
      }),
    );
    expect(sinLlamar).toHaveLength(0);
  });
});
