// spec: 009-reportes (pruebas protegidas)
//
// Ronda 1b del ataque a la entrega 9b · F1 (alta): la exportación pierde filas cuando el par (serie, número) se repite entre
// una boleta y una nota de crédito de boleta justo en el borde de una página interna.
//
// Criterios de 009: 66 (una fila por cada comprobante no simulado del mes en las sucursales pedidas), 69 (la hoja "Resumen"
// cuadra con lo guardado) y 71 (la auditoría de la exportación registra `filas` = las filas del archivo).
//
// Lectura de la especificación: la serie es única por (empresa, emisor, tipo, serie), no por (emisor, serie): pueden existir
// la Boleta B001-2000 y la Nota de crédito (boleta) B001-2000 en el mismo emisor. El archivo debe traer ambas, sin importar cómo
// se divida el trabajo por dentro (la prueba no fija el tamaño de página ni el orden entre dos filas con el mismo RUC, serie y
// número).
//
// Armado (por las rutas de la API, salvo el volumen y la marca de "no simulado", que van por SQL con actor fijado como en 9b):
// - una venta en S1 (Boleta B001-1) procesada;
// - 2 100 boletas más (B001-2 a B001-2101) fabricadas el 2026-12-03 a partir de ella;
// - la serie de notas de crédito de boleta de la caja 1 de S1 pasa a ser "B001" desde el número 2000 (PUT de series de 006);
// - la nota de crédito que anula la B001-1, que queda como Nota de crédito (boleta) B001-2000.
// En total hay 2 102 comprobantes no simulados en S1 en diciembre de 2026; el borde de una página de 2 000 cae justo entre las
// dos filas B001-2000.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  anularConNota,
  api,
  auditoriaDe,
  CAMPOS_MONTO,
  centimos,
  cerrarAdmin,
  comprobantesGuardados,
  declararNoSimulados,
  descargar,
  ETIQUETA_DE_ESTADO,
  ETIQUETA_DE_TIPO,
  fabricarComprobantes,
  filas,
  HOJA_RESUMEN,
  leerComprobantes,
  leerLibro,
  montoDe,
  montoEsperadoEnExcel,
  Mundo,
  porRucSerieNumero,
  procesar,
  RUTA_EXPORTACION,
  textoDe,
  type FilaDeExcel,
  type Guardado,
} from './fabrica-reportes';
import type ExcelJS from 'exceljs';

vi.setConfig({ testTimeout: 900_000, hookTimeout: 900_000 });

const MES = '2026-12';
const ACCION = 'exportar_comprobantes';
const TOTAL_ESPERADO = 2102;

let m: Mundo;
let guardados: Guardado[] = [];
let archivo: ExcelJS.Workbook;
let filasDelArchivo: FilaDeExcel[] = [];
let auditoriaNueva: Awaited<ReturnType<typeof auditoriaDe>> = [];

const claveCompleta = (x: { tipo: string; serie: string; numero: number }) =>
  `${x.tipo}|${x.serie}|${x.numero}`;
const etiquetaDe = (g: Guardado) => ETIQUETA_DE_TIPO[g.tipo]!;

beforeAll(async () => {
  m = await Mundo.crear();
  const A = m.A;
  const admin = await m.tok('A', 'admin', 'S1');
  const cajas = await A.cajas();
  const turno = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja1');
  const cuenta = await m.cuentaC('A', 'S1', await m.tok('A', 'mozo', 'S1'));
  const venta = await m.cobrarParte(cuenta, await m.tok('A', 'cajero', 'S1'), turno, {
    pagos: 'EFECTIVO',
  });
  await procesar(m.ctx, A.id, venta.comprobanteId);
  const [plantilla] = await filas<{ serie: string; numero: number }>(
    'SELECT serie, numero::int AS numero FROM comprobante WHERE id = $1',
    [venta.comprobanteId],
  );
  // Boletas B001-2 a B001-2101 (la plantilla es la B001-1).
  await fabricarComprobantes(A.id, venta.comprobanteId, 2100, plantilla!.numero, '2026-12-03');
  // La serie de notas de crédito de boleta de la caja 1 de S1 comparte el nombre "B001" y empieza en el 2000.
  const serie = await api(
    m.ctx,
    admin,
    'put',
    `/sucursales/${A.S1}/cajas/${cajas.S1!.caja1}/series/NOTA_CREDITO_BOLETA`,
    { serie: plantilla!.serie, primerNumero: plantilla!.numero + 1999 },
  );
  expect(serie.status, 'PUT de la serie de notas de crédito de boleta').toBe(200);
  await anularConNota(
    m,
    'A',
    await m.tok('A', 'supervisor', 'S1'),
    venta.comprobanteId,
    venta.total,
    'Anulación de la prueba de paginación',
  );
  await declararNoSimulados(A.id);
  guardados = await comprobantesGuardados(A.id, MES, [A.S1]);

  const antes = await auditoriaDe(A.id, [ACCION]);
  const d = await descargar(m.ctx, admin, RUTA_EXPORTACION, { mes: MES, sucursalId: A.S1 });
  archivo = await leerLibro(d, 'exportación de S1');
  filasDelArchivo = leerComprobantes(archivo).filas;
  const despues = await auditoriaDe(A.id, [ACCION]);
  auditoriaNueva = despues.filter((f) => !antes.some((a) => a.id === f.id));
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Control del armado (pasa hoy: lo guardado es lo que se quiso armar)
// ------------------------------------------------------------------------------------------------

describe('control del armado', () => {
  it('hay 2 102 comprobantes no simulados en S1: la Boleta B001-2000 y la Nota de crédito (boleta) B001-2000 entre ellos', () => {
    expect(guardados).toHaveLength(TOTAL_ESPERADO);
    const boleta = guardados.find(
      (g) => g.tipo === 'BOLETA' && g.serie === 'B001' && g.numero === 2000,
    );
    const nota = guardados.find(
      (g) => g.tipo === 'NOTA_CREDITO_BOLETA' && g.serie === 'B001' && g.numero === 2000,
    );
    expect(boleta, 'Boleta B001-2000 guardada').toBeDefined();
    expect(nota, 'Nota de crédito (boleta) B001-2000 guardada').toBeDefined();
    expect(boleta!.ruc).toBe(nota!.ruc);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 66 · una fila por comprobante
// ------------------------------------------------------------------------------------------------

describe('criterio 66 · ninguna fila se pierde en el borde de una página', () => {
  it('la hoja "Comprobantes" trae tantas filas como comprobantes guardados (2 102)', () => {
    expect(filasDelArchivo).toHaveLength(guardados.length);
    expect(filasDelArchivo).toHaveLength(TOTAL_ESPERADO);
  });

  it('están tanto la Boleta B001-2000 como la Nota de crédito (boleta) B001-2000', () => {
    const claves = filasDelArchivo.map(claveCompleta);
    expect(claves).toContain('Boleta|B001|2000');
    expect(claves).toContain('Nota de crédito (boleta)|B001|2000');
  });

  it('el conjunto de (tipo, serie, número) del archivo es exactamente el guardado, sin faltantes ni repetidos', () => {
    const delArchivo = filasDelArchivo.map(claveCompleta).sort();
    const esperado = guardados.map((g) => claveCompleta({ ...g, tipo: etiquetaDe(g) })).sort();
    expect(new Set(delArchivo).size, 'no hay filas repetidas').toBe(delArchivo.length);
    const enArchivo = new Set(delArchivo);
    const faltan = esperado.filter((c) => !enArchivo.has(c));
    expect(faltan, 'comprobantes guardados que no están en el archivo').toEqual([]);
    expect(delArchivo).toEqual(esperado);
  });

  it('el orden sigue siendo por RUC del emisor, serie y número', () => {
    for (let i = 1; i < filasDelArchivo.length; i++) {
      expect(
        porRucSerieNumero(filasDelArchivo[i - 1]!, filasDelArchivo[i]!),
        `fila ${i + 1} antes de fila ${i + 2}`,
      ).toBeLessThanOrEqual(0);
    }
  });

  it('la exportación consolidada (sin sucursalId) trae las mismas 2 102 filas', async () => {
    const token = await m.tok('A', 'admin', 'S1');
    const d = await descargar(m.ctx, token, RUTA_EXPORTACION, { mes: MES });
    const consolidada = leerComprobantes(await leerLibro(d, 'exportación consolidada')).filas;
    expect(consolidada).toHaveLength(TOTAL_ESPERADO);
    const claves = consolidada.map(claveCompleta);
    expect(claves).toContain('Boleta|B001|2000');
    expect(claves).toContain('Nota de crédito (boleta)|B001|2000');
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 69 · el Resumen cuadra con lo guardado
// ------------------------------------------------------------------------------------------------

type Acumulado = { cantidad: number; sumas: Record<(typeof CAMPOS_MONTO)[number], bigint> };

function acumularGuardados(clave: (g: Guardado) => string): Map<string, Acumulado> {
  const mapa = new Map<string, Acumulado>();
  for (const g of guardados) {
    const a: Acumulado = mapa.get(clave(g)) ?? {
      cantidad: 0,
      sumas: Object.fromEntries(CAMPOS_MONTO.map((c) => [c, 0n])) as Acumulado['sumas'],
    };
    a.cantidad += 1;
    for (const campo of CAMPOS_MONTO) {
      const valor = g[campo];
      if (valor !== null) a.sumas[campo] += centimos(montoEsperadoEnExcel(g.tipo, valor));
    }
    mapa.set(clave(g), a);
  }
  return mapa;
}

/** Los números (con dos decimales) de la fila de "Resumen" donde una celda dice exactamente la etiqueta. */
function numerosDeResumen(hoja: ExcelJS.Worksheet, etiqueta: string): string[] | null {
  let numeros: string[] | null = null;
  hoja.eachRow({ includeEmpty: false }, (fila) => {
    if (numeros) return;
    const celdas: ExcelJS.Cell[] = [];
    fila.eachCell({ includeEmpty: false }, (c) => celdas.push(c));
    if (!celdas.some((c) => typeof c.value === 'string' && textoDe(c) === etiqueta)) return;
    numeros = celdas
      .filter((c) => typeof c.value === 'number')
      .map((c) => (c.value as number).toFixed(2));
  });
  return numeros;
}

function contiene(numeros: string[], esperados: string[]): boolean {
  const restantes = [...numeros];
  for (const e of esperados) {
    const i = restantes.indexOf(e);
    if (i < 0) return false;
    restantes.splice(i, 1);
  }
  return true;
}

describe('criterio 69 · la hoja "Resumen" cuadra con lo guardado, no con lo que sobrevivió a la paginación', () => {
  const verificar = (mapa: Map<string, Acumulado>, etiquetas: string[], cual: string): void => {
    const resumen = archivo.getWorksheet(HOJA_RESUMEN);
    expect(resumen, 'hoja Resumen').toBeDefined();
    for (const etiqueta of etiquetas) {
      const esperado = mapa.get(etiqueta);
      const numeros = numerosDeResumen(resumen!, etiqueta);
      if (!esperado) {
        if (numeros)
          expect(
            numeros.every((n) => n === '0.00'),
            `${cual} ${etiqueta}`,
          ).toBe(true);
        continue;
      }
      expect(numeros, `fila de "${etiqueta}" en Resumen`).not.toBeNull();
      const texto = [
        `${esperado.cantidad}.00`,
        ...CAMPOS_MONTO.map((c) => montoDe(esperado.sumas[c])),
      ];
      expect(
        contiene(numeros!, texto),
        `Resumen de "${etiqueta}": ${JSON.stringify(numeros)} debía contener ${JSON.stringify(texto)}`,
      ).toBe(true);
    }
  };

  it('por tipo: cantidad y suma de cada monto de lo guardado (2 101 boletas y 1 nota de crédito de boleta)', () => {
    const porTipo = acumularGuardados((g) => etiquetaDe(g));
    expect(
      porTipo.get('Boleta')!.cantidad + porTipo.get('Nota de crédito (boleta)')!.cantidad,
    ).toBe(TOTAL_ESPERADO);
    verificar(porTipo, Object.values(ETIQUETA_DE_TIPO), 'tipo');
  });

  it('por estado: cantidad y suma de cada monto de lo guardado', () => {
    const porEstado = acumularGuardados((g) => ETIQUETA_DE_ESTADO[g.estado]!);
    verificar(porEstado, Object.values(ETIQUETA_DE_ESTADO), 'estado');
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 71 · la auditoría registra las filas del archivo
// ------------------------------------------------------------------------------------------------

describe('criterio 71 · auditoría de la exportación', () => {
  it('deja una sola fila `exportar_comprobantes` con filas = 2 102 y la sucursal pedida', () => {
    expect(auditoriaNueva).toHaveLength(1);
    const detalle = auditoriaNueva[0]!.detalle as {
      mes: string;
      sucursalIds: string[];
      filas: number;
    };
    expect(detalle.mes).toBe(MES);
    expect(detalle.sucursalIds).toEqual([m.A.S1]);
    expect(detalle.filas).toBe(TOTAL_ESPERADO);
    expect(detalle.filas, 'la auditoría dice lo mismo que el archivo').toBe(filasDelArchivo.length);
  });
});
