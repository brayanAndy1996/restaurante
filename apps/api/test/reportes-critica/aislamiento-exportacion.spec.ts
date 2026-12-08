// spec: 009-reportes (pruebas protegidas)
//
// P1b · Aislamiento entre empresas de la exportación a Excel (ruta crítica), 009 criterio 72, y del aislamiento de las rutas
// de 9b (stock, kardex, mermas y estado de los comprobantes), criterios 54 a 56 y 60 en lo que toca a otra empresa.
//
// - 72: ninguna fila, nombre ni RUC de B aparece en el archivo de A (y al revés), también con 20 exportaciones de A y B a la
//   vez con un pool de 2 conexiones; un `sucursalId` de B responde 404 sin archivo, con el mismo cuerpo que una sucursal que no
//   existe.
// - 54, 56, 57 y 60: las lecturas de stock, kardex, mermas y estado de comprobantes de A no traen ids de B; un `sucursalId` de
//   B es 404 con el mismo cuerpo que una sucursal inexistente; el kardex de un producto de B es 404 con el mismo cuerpo que el
//   de uno inexistente.
//
// Lecturas de la especificación:
// - "Fila, nombre ni RUC de B" se detecta por lo que B tiene propio y A no: los nombres de sus sucursales, los RUC de sus
//   emisores, y los clientes con nombre y documento que solo B tiene (un DNI, una razón social y un RUC de cliente). Las
//   series y los números sí se repiten entre empresas (las dos empiezan en `B001-…`), así que no sirven de marca; en cambio,
//   las filas del archivo de A deben ser exactamente las comprobantes de A que hay guardados (por RUC, serie y número).
// - Los comprobantes de A se declaran no simulados con `declararNoSimulados` (única escritura por SQL, con actor fijado; ver
//   `exportacion-montos.spec.ts`); los de B no hacen falta: su emisor no tiene modo de facturación y no son simulados.
// - "A la vez": 20 peticiones lanzadas juntas con `Promise.all`, 10 de cada empresa, alternadas.
// - Actualización (9c, T40, criterio 86): con el cupo de exportaciones por instancia, en la ráfaga de 20 cada respuesta es 200
//   o 429 `EXPORTACION_OCUPADA` (al menos dos 200), el cuerpo de un 429 no trae marcas ni ids de ninguna empresa, y cada 429 se
//   repite en serie hasta su 200. Los 20 archivos se comprueban igual que antes (mismas filas que pedido de a uno, sin marcas
//   de la otra empresa).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  cerrarAdmin,
  claveDeFila,
  CLIENTE_RUC,
  comprobantesGuardados,
  descargar,
  exigirEstado,
  leerComprobantes,
  leerLibro,
  libro9b,
  Mundo,
  pedir,
  RUTA_COMPROBANTES,
  RUTA_EXPORTACION,
  RUTAS_9B,
  textoDelLibro,
  TIPO_XLSX,
  type Descarga,
  type Libro9b,
  type Res,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const CLIENTE_DNI_BETA = {
  tipoDocumento: 'DNI',
  numero: '71234567',
  nombre: 'Cliente Beta Exclusivo',
};
const CLIENTE_RUC_BETA = {
  tipoDocumento: 'RUC',
  numero: '20512345671',
  nombre: 'Distribuidora Beta Exclusiva S.A.C.',
  direccion: 'Jr. Beta 456, Lima',
};

let m: Mundo;
let libro: Libro9b;
const MES = '2026-12';

beforeAll(async () => {
  m = await Mundo.crear({ poolMax: 2 });
  libro = await libro9b(m);
  // B: tres comprobantes con clientes que solo B tiene.
  const mozo = await m.tok('B', 'mozo', 'S1');
  const cajero = await m.tok('B', 'cajero', 'S1');
  const turno = await m.abrirTurnoDe('B', 'cajero', 'S1', 'caja1');
  const vender = async (
    o: { tipo?: 'BOLETA' | 'FACTURA'; cliente?: Record<string, string> } = {},
  ) => {
    const cuenta = await m.cuentaC('B', 'S1', mozo);
    return m.cobrarParte(cuenta, cajero, turno, { pagos: 'EFECTIVO', ...o });
  };
  await vender({ cliente: CLIENTE_DNI_BETA });
  await vender({ tipo: 'FACTURA', cliente: CLIENTE_RUC_BETA });
  await vender();
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

type E = 'A' | 'B';
const otra = (e: E): E => (e === 'A' ? 'B' : 'A');
const sucursalesDe = (e: E): string[] => m.empresa(e).base.sucursales.map((s) => s.id);

/** Lo que solo tiene una empresa y no debe aparecer en el archivo de la otra. */
function marcasDe(e: E): string[] {
  const base = m.empresa(e).base;
  const propias = [
    ...base.sucursales.map((s) => s.nombre),
    ...base.emisores.map((x) => x.ruc),
    base.nombre,
  ];
  return e === 'A'
    ? [...propias, 'Cliente Alfa Uno', '40000001', CLIENTE_RUC.nombre, CLIENTE_RUC.numero]
    : [
        ...propias,
        CLIENTE_DNI_BETA.nombre,
        CLIENTE_DNI_BETA.numero,
        CLIENTE_RUC_BETA.nombre,
        CLIENTE_RUC_BETA.numero,
      ];
}

/** Los ids de la empresa que no deben salir en el JSON de la otra. */
function idsDe(e: E): string[] {
  const x = m.empresa(e);
  return [x.id, ...sucursalesDe(e), x.emisor1, x.carta.lomo.id, x.carta.gaseosa, x.carta.pisco];
}

const token = (e: E, sucursal: 'S1' = 'S1') => m.tok(e, 'admin', sucursal);

async function exportarDe(e: E, consulta: { mes: string; sucursalId?: string } = { mes: MES }) {
  const d = await descargar(m.ctx, await token(e), RUTA_EXPORTACION, consulta);
  const archivo = await leerLibro(d, `exportación de ${e}`);
  return { archivo, texto: textoDelLibro(archivo), ...leerComprobantes(archivo) };
}

/** Las filas de lo guardado de la empresa (por RUC, serie y número). */
const guardadosDe = (e: E, sucursales: readonly string[] = sucursalesDe(e)) =>
  comprobantesGuardados(m.empresa(e).id, MES, sucursales);

function sinMarcas(texto: string, marcas: string[], contexto: string): void {
  for (const marca of marcas) {
    expect(texto.includes(marca), `${contexto}: no debía aparecer "${marca}"`).toBe(false);
  }
}

function esJsonDeError(d: Descarga, estado: number, codigo: string): void {
  expect(d.status, d.texto).toBe(estado);
  expect(String(d.headers['content-type'])).toContain('json');
  expect(String(d.headers['content-type'])).not.toContain(TIPO_XLSX);
  expect(d.headers['content-disposition'], 'sin archivo adjunto').toBeUndefined();
  expect(d.json).toMatchObject({ codigo });
  expect(typeof d.json!.mensaje).toBe('string');
}

// ------------------------------------------------------------------------------------------------
// Criterio 72 · el archivo
// ------------------------------------------------------------------------------------------------

describe('criterio 72 · el archivo de A y el de B', () => {
  it('lo que tiene una empresa de propio no se parece a lo de la otra (las marcas de la prueba sirven)', () => {
    const deA = marcasDe('A');
    const deB = marcasDe('B');
    for (const marca of deB) {
      expect(deA.includes(marca), `la marca "${marca}" no debe ser de las dos empresas`).toBe(
        false,
      );
    }
    expect(new Set(deA.concat(deB)).size).toBe(deA.length + deB.length);
  });

  it('el archivo de A trae exactamente los comprobantes de A, con sus nombres y RUC, y nada de B; y al revés', async () => {
    for (const e of ['A', 'B'] as const) {
      const { filas, texto } = await exportarDe(e);
      const guardados = await guardadosDe(e);
      expect(filas.length, `filas de ${e}`).toBeGreaterThanOrEqual(3);
      expect(filas.map(claveDeFila)).toEqual(guardados.map(claveDeFila));
      sinMarcas(texto, marcasDe(otra(e)), `archivo de ${e}`);
      sinMarcas(texto, idsDe(otra(e)), `archivo de ${e}`);
      // Lo propio sí está (si no, la ausencia de lo ajeno no probaría nada).
      for (const sucursal of m.empresa(e).base.sucursales.slice(0, 1)) {
        expect(texto).toContain(sucursal.nombre);
      }
      expect(texto).toContain(m.empresa(e).base.emisores[0]!.ruc);
    }
  });

  it('con sucursalId de la propia empresa, solo esa sucursal y nada de la otra empresa', async () => {
    for (const e of ['A', 'B'] as const) {
      const sucursal = m.empresa(e).S1;
      const { filas, texto } = await exportarDe(e, { mes: MES, sucursalId: sucursal });
      const guardados = await guardadosDe(e, [sucursal]);
      expect(filas.map(claveDeFila)).toEqual(guardados.map(claveDeFila));
      sinMarcas(texto, marcasDe(otra(e)), `archivo de ${e} (S1)`);
    }
  });

  it('20 exportaciones de A y B a la vez, con un pool de 2 conexiones: cada archivo trae solo lo de su empresa y las mismas filas que pedido de a uno', async () => {
    const base = {
      A: (await exportarDe('A')).filas.map(claveDeFila),
      B: (await exportarDe('B')).filas.map(claveDeFila),
    };
    expect(base.A.length).toBeGreaterThan(0);
    expect(base.B.length).toBeGreaterThan(0);
    const tokens = { A: await token('A'), B: await token('B') };
    const pedidos = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 'A' : 'B') as E);
    const rafaga = await Promise.all(
      pedidos.map(async (e) => {
        const d = await descargar(m.ctx, tokens[e], RUTA_EXPORTACION, { mes: MES });
        return { e, d };
      }),
    );
    // Actualización (9c, criterio 86): con el cupo por instancia, cada respuesta de la ráfaga es 200 o 429
    // `EXPORTACION_OCUPADA` (al menos dos 200) y el cuerpo de un 429 no trae marcas ni ids de ninguna empresa.
    expect(
      rafaga.filter(({ d }) => d.status === 200).length,
      'al menos dos exportaciones responden 200',
    ).toBeGreaterThanOrEqual(2);
    for (const [i, { e, d }] of rafaga.entries()) {
      expect(
        [200, 429],
        `estado de la exportación ${i + 1} de ${e}: ${d.texto.slice(0, 200)}`,
      ).toContain(d.status);
      if (d.status === 429) {
        expect(d.json, `cuerpo del 429 de la exportación ${i + 1}`).toMatchObject({
          codigo: 'EXPORTACION_OCUPADA',
        });
        sinMarcas(d.texto, [...marcasDe('A'), ...marcasDe('B')], `429 de la exportación ${i + 1}`);
        sinMarcas(d.texto, [...idsDe('A'), ...idsDe('B')], `429 de la exportación ${i + 1}`);
        expect(String(d.headers['content-type'])).not.toContain(TIPO_XLSX);
      }
    }
    // Cada 429 se repite, en serie, hasta obtener su 200; los 20 archivos se comprueban como antes.
    const respuestas: Array<{ e: E; d: Descarga }> = [];
    for (const { e, d: primera } of rafaga) {
      let d = primera;
      for (let intento = 0; d.status === 429 && intento < 10; intento++) {
        await new Promise((resolver) => setTimeout(resolver, 200));
        d = await descargar(m.ctx, tokens[e], RUTA_EXPORTACION, { mes: MES });
      }
      respuestas.push({ e, d });
    }
    for (const [i, { e, d }] of respuestas.entries()) {
      const archivo = await leerLibro(d, `exportación ${i + 1} de ${e}`);
      const { filas } = leerComprobantes(archivo);
      expect(filas.map(claveDeFila), `filas de la exportación ${i + 1} de ${e}`).toEqual(base[e]);
      const texto = textoDelLibro(archivo);
      sinMarcas(texto, marcasDe(otra(e)), `exportación ${i + 1} de ${e}`);
      sinMarcas(texto, idsDe(otra(e)), `exportación ${i + 1} de ${e}`);
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 72 · ids de la otra empresa
// ------------------------------------------------------------------------------------------------

describe('criterio 72 · un sucursalId de la otra empresa', () => {
  it('responde 404 NO_ENCONTRADO sin archivo, con el mismo cuerpo que una sucursal inexistente (en las dos direcciones)', async () => {
    for (const e of ['A', 'B'] as const) {
      const ajena = m.empresa(otra(e)).S1;
      const deLaOtra = await descargar(m.ctx, await token(e), RUTA_EXPORTACION, {
        mes: MES,
        sucursalId: ajena,
      });
      const inexistente = await descargar(m.ctx, await token(e), RUTA_EXPORTACION, {
        mes: MES,
        sucursalId: randomUUID(),
      });
      esJsonDeError(deLaOtra, 404, 'NO_ENCONTRADO');
      esJsonDeError(inexistente, 404, 'NO_ENCONTRADO');
      expect(deLaOtra.json).toEqual(inexistente.json);
      expect(deLaOtra.texto).not.toContain(ajena);
      sinMarcas(deLaOtra.texto, marcasDe(otra(e)), `404 de ${e}`);
    }
  });

  it('el 404 no deja ningún archivo ni siquiera con un mes lleno de comprobantes de A', async () => {
    const d = await descargar(m.ctx, await token('B'), RUTA_EXPORTACION, {
      mes: MES,
      sucursalId: m.A.S1,
    });
    esJsonDeError(d, 404, 'NO_ENCONTRADO');
    expect(d.cuerpo.subarray(0, 2).toString()).not.toBe('PK');
    expect(libro.ids.s1Aceptada).toBeDefined();
  });
});

// ------------------------------------------------------------------------------------------------
// Aislamiento de stock, kardex, mermas y estado de los comprobantes (9b)
// ------------------------------------------------------------------------------------------------

describe('aislamiento de las lecturas de 9b', () => {
  const DIA_RANGO = { desde: '2026-12-03', hasta: '2026-12-03' };

  /** Pide las cuatro lecturas con `sucursalId` y devuelve cada respuesta. */
  const conSucursal = async (e: E, sucursalId: string): Promise<Res[]> => {
    const t = await token(e);
    return [
      await pedir(m.ctx, t, RUTAS_9B.stock, { sucursalId }),
      await pedir(m.ctx, t, `${RUTAS_9B.kardex}/${m.empresa(e).carta.gaseosa}`, { sucursalId }),
      await pedir(m.ctx, t, RUTAS_9B.mermas, { ...DIA_RANGO, sucursalId }),
      await pedir(m.ctx, t, RUTA_COMPROBANTES, { mes: MES, sucursalId }),
    ];
  };

  it('un sucursalId de la otra empresa es 404 NO_ENCONTRADO con el mismo cuerpo que uno inexistente en stock, kardex, mermas y comprobantes', async () => {
    for (const e of ['A', 'B'] as const) {
      const deLaOtra = await conSucursal(e, m.empresa(otra(e)).S1);
      const inexistente = await conSucursal(e, randomUUID());
      for (const [i, res] of deLaOtra.entries()) {
        expect({ estado: res.status, codigo: res.body?.codigo }, `${e} ruta ${i}`).toEqual({
          estado: 404,
          codigo: 'NO_ENCONTRADO',
        });
        expect(res.body, `${e} ruta ${i}: mismo cuerpo`).toEqual(inexistente[i]!.body);
        expect(res.text).not.toContain(m.empresa(otra(e)).S1);
      }
    }
  });

  it('el estado de los comprobantes de A (consolidado) solo trae sucursales de A, y el de B solo las de B', async () => {
    for (const e of ['A', 'B'] as const) {
      const res = await pedir(m.ctx, await token(e), RUTA_COMPROBANTES, { mes: MES });
      exigirEstado(res, 200, `estado de comprobantes de ${e}`);
      const ids = (res.body.sucursales as Array<{ sucursal: { id: string } }>).map(
        (s) => s.sucursal.id,
      );
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) expect(sucursalesDe(e)).toContain(id);
      sinMarcas(res.text, idsDe(otra(e)), `estado de ${e}`);
      sinMarcas(res.text, marcasDe(otra(e)), `estado de ${e}`);
    }
  });

  it('el stock y las mermas de A no traen nada de B, y al revés', async () => {
    for (const e of ['A', 'B'] as const) {
      const t = await token(e);
      for (const [ruta, consulta] of [
        [RUTAS_9B.stock, {}],
        [RUTAS_9B.mermas, DIA_RANGO],
      ] as const) {
        const res = await pedir(m.ctx, t, ruta, consulta);
        exigirEstado(res, 200, `${ruta} de ${e}`);
        sinMarcas(res.text, idsDe(otra(e)), `${ruta} de ${e}`);
        sinMarcas(res.text, marcasDe(otra(e)), `${ruta} de ${e}`);
      }
    }
  });

  it('el kardex de un producto de la otra empresa es 404 NO_ENCONTRADO con el mismo cuerpo que el de un producto inexistente', async () => {
    for (const e of ['A', 'B'] as const) {
      const t = await token(e);
      const ajeno = await pedir(m.ctx, t, `${RUTAS_9B.kardex}/${m.empresa(otra(e)).carta.gaseosa}`);
      const inexistente = await pedir(m.ctx, t, `${RUTAS_9B.kardex}/${randomUUID()}`);
      expect({ estado: ajeno.status, codigo: ajeno.body?.codigo }).toEqual({
        estado: 404,
        codigo: 'NO_ENCONTRADO',
      });
      expect(inexistente.status).toBe(404);
      expect(ajeno.body).toEqual(inexistente.body);
      expect(ajeno.text).not.toContain(m.empresa(otra(e)).carta.gaseosa);
    }
  });
});
