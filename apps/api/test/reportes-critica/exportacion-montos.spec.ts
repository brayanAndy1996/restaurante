// spec: 009-reportes (pruebas protegidas)
//
// P3b · Montos exactos de la exportación a Excel (ruta crítica), 009 criterios 66, 67 y 69, y de paso 68 y 70 en lo que
// toca al contenido del archivo. `GET /reportes/comprobantes/exportacion?mes&sucursalId` como Administrador; el archivo
// descargado se lee de vuelta con `exceljs` y se compara con lo que está guardado en `comprobante` (lectura de solo lectura).
//
// - 66: hojas "Comprobantes" y "Resumen"; encabezados exactos en la fila 1, fija al desplazar; una fila por comprobante no
//   simulado de las sucursales pedidas con `fecha_emision` en el mes (no por día operativo ni por la hora UTC), ordenadas por
//   RUC del emisor, serie y número; tipo, cliente, estado, documento que modifica o reemplaza, motivo, sucursal y RUC.
// - 67: cada monto es el guardado (leído con dos decimales), con formato `#,##0.00`, en negativo en las notas de crédito, y la
//   fecha es una fecha de Excel (`dd/mm/yyyy`). Con precios al azar de `"0.01"` a `"99999.99"`.
// - 68: rechazados y anulados incluidos con su estado; la reemisión es otra fila que dice a cuál reemplaza.
// - 69: hoja "Resumen" por tipo y por estado con cantidad y suma de cada monto, como valores (no fórmulas) e iguales a la suma
//   de las filas; más el mes, la fecha y hora de generación y las sucursales incluidas.
// - 70: un mes sin comprobantes devuelve el archivo con los encabezados y el resumen en cero.
//
// Lecturas de la especificación:
// - Los datos se arman por las rutas de la API (cobros, notas de crédito, reemisión, cambio a factura, rechazos del
//   simulador). La única escritura por SQL (con actor fijado) es `declararNoSimulados`: el modo de facturación de un emisor
//   solo pasa de "sin configurar" a `SIMULADO` y nunca vuelve, y sin `SIMULADO` el PSE no acepta ni anula nada; sin esa
//   marca no habría notas de crédito, anulados, rechazados ni reemisiones que no fueran simulados (los dos simulados que
//   hay se dejan como se emitieron para probar que no salen).
// - La hoja "Resumen" no tiene una forma fijada por la especificación: se lee por filas. Cada tipo (`Boleta`, `Factura`,
//   `Nota de crédito (boleta)`, `Nota de crédito (factura)`) y cada estado (`Por enviar`, `Enviado`, `Aceptado`, `Rechazado`,
//   `Anulado`) con comprobantes tiene una fila donde una celda dice exactamente esa etiqueta y las celdas numéricas de la
//   misma fila traen la cantidad y la suma de cada monto (los de "Comprobantes", con las notas en negativo), en cualquier
//   orden. Un tipo o estado sin comprobantes puede faltar o estar en cero.
// - "Documento que modifica o reemplaza": para una nota, el documento que acredita; para una reemisión o una factura de
//   cambio, el que reemplaza; la celda trae el tipo (boleta o factura), la serie y el número (con o sin ceros a la izquierda)
//   de ese documento; vacía en los demás. El encabezado se reconoce por contener "modifica" o "reemplaza".
// - En un emisor Nuevo RUS (S2) las bases (`op_*`) no se guardan: la celda sale vacía o en cero.
// - El tipo de documento del cliente sale como el nombre (`DNI`, `RUC`) o como el código de SUNAT (`1`, `6`).
// - El mes es el de la fecha de emisión (Lima): el cobro de las 23:30 del 31 de diciembre (ya 1 de enero en UTC) es de
//   diciembre; el de las 00:30 del 1 de enero, de enero aunque su día operativo sea el 31 de diciembre.
// - Armado: S4 no tiene el módulo REPORTES (criterio 5: el consolidado incluye solo las sucursales con el módulo). La
//   fábrica crea S4 con el "Plan base", que trae todos los módulos, así que el `beforeAll` le cambia el plan a uno sin
//   REPORTES (`cambiarPlan`), como hacen `alcance-reportes` y `alcance-reportes-9b`. Corrección de armado (la prueba suponía
//   un estado que no creaba); no cambia ninguna aserción.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  aleatorio,
  anularConNota,
  bordeDeMes,
  cerrarAdmin,
  centimos,
  claveDeFila,
  compararConGuardados,
  comprobantesGuardados,
  crearProductosAlAzar,
  declararNoSimulados,
  descargar,
  ENCABEZADOS_EXCEL,
  ETIQUETA_DE_ESTADO,
  ETIQUETA_DE_TIPO,
  HOJA_COMPROBANTES,
  HOJA_RESUMEN,
  leerComprobantes,
  leerLibro,
  libro9b,
  montoDe,
  Mundo,
  porRucSerieNumero,
  RUTA_EXPORTACION,
  textoDe,
  textoDelLibro,
  venderProducto,
  ventaAlAzar,
  CAMPOS_MONTO,
  type FilaDeExcel,
  type Guardado,
  type Libro9b,
  type ProductoAlAzar,
} from './fabrica-reportes';
import type ExcelJS from 'exceljs';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const SIN_REPORTES = ['SALON', 'COCINA', 'CAJA', 'FACTURACION', 'PEDIDOS_WEB', 'INVENTARIO'];

let m: Mundo;
let libro: Libro9b;
let productos: ProductoAlAzar[] = [];
const vendidos = new Map<
  string,
  { comprobanteId: string; total: string; producto: ProductoAlAzar }
>();
const notasDeAzar: string[] = [];
const alAzar: string[] = [];
let borde: { finDeDiciembre: string; inicioDeEnero: string };

beforeAll(async () => {
  m = await Mundo.crear();
  libro = await libro9b(m);
  // S4 sin el módulo REPORTES en su plan (el "Plan base" de la fábrica los trae todos), como en alcance-reportes.
  await m.cambiarPlan('A', 'S4', SIN_REPORTES);
  const rng = aleatorio(9066);
  // Ventas al azar de S3 (descuentos, cortesías, partes por ítems e iguales, medios combinados).
  const quien = { mozo: 'supervisorS3', cajero: 'cajeroS3', supervisor: 'supervisorS3' };
  for (let i = 0; i < 8; i++) {
    const v = await ventaAlAzar(m, 'A', 'S3', rng, quien, libro.turnoS3);
    alAzar.push(...v.comprobantes);
  }
  // Veinte productos con precio al azar entre 0.01 y 99999.99, una unidad de cada uno.
  productos = await crearProductosAlAzar(m, rng, 20);
  const supervisorS3 = await m.tok('A', 'supervisorS3', 'S3');
  const cajeroS3 = await m.tok('A', 'cajeroS3', 'S3');
  for (const p of productos) {
    const v = await venderProducto(m, 'S3', supervisorS3, cajeroS3, libro.turnoS3, p);
    vendidos.set(p.id, { ...v, producto: p });
  }
  // Notas de crédito (en negativo en el archivo) sobre cuatro de ellos, entre ellos los dos extremos.
  for (const p of productos.slice(0, 4)) {
    const v = vendidos.get(p.id)!;
    notasDeAzar.push(
      await anularConNota(
        m,
        'A',
        supervisorS3,
        v.comprobanteId,
        v.total,
        `Anulación de ${p.precio}`,
      ),
    );
  }
  await declararNoSimulados(m.A.id, libro.simulados);
  // Al final, porque mueve el reloj de la API hacia adelante.
  borde = await bordeDeMes(m, libro.simulados);
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

const sucursalesDeA = () => [m.A.S1, m.A.S2, m.A.S3];
const nombreDe = (id: string): string => m.A.base.sucursales.find((s) => s.id === id)!.nombre;

async function exportar(consulta: { mes: string; sucursalId?: string }) {
  const token = await m.tok('A', 'admin', 'S1');
  const d = await descargar(m.ctx, token, RUTA_EXPORTACION, consulta);
  const archivo = await leerLibro(d, `exportación ${JSON.stringify(consulta)}`);
  return { archivo, d, ...leerComprobantes(archivo) };
}

async function guardadosDe(mes: string, sucursalIds: readonly string[] = sucursalesDeA()) {
  return comprobantesGuardados(m.A.id, mes, sucursalIds);
}

const porId = (guardados: Guardado[], id: string): Guardado => {
  const g = guardados.find((x) => x.id === id);
  if (!g) throw new Error(`El comprobante ${id} no está en lo guardado del mes`);
  return g;
};
const filaDe = (filas: FilaDeExcel[], g: Guardado): FilaDeExcel => {
  const f = filas.find((x) => claveDeFila(x) === claveDeFila(g));
  if (!f) throw new Error(`No hay fila para ${g.tipo} ${g.serie}-${g.numero}`);
  return f;
};

type Acumulado = { cantidad: number; sumas: Record<(typeof CAMPOS_MONTO)[number], bigint> };
const vacio = (): Acumulado => ({
  cantidad: 0,
  sumas: Object.fromEntries(CAMPOS_MONTO.map((c) => [c, 0n])) as Acumulado['sumas'],
});

/** Σ por tipo y por estado de las filas del archivo, en céntimos (sin coma flotante). */
function acumular(filas: FilaDeExcel[]): {
  porTipo: Map<string, Acumulado>;
  porEstado: Map<string, Acumulado>;
} {
  const porTipo = new Map<string, Acumulado>();
  const porEstado = new Map<string, Acumulado>();
  for (const f of filas) {
    for (const [mapa, clave] of [
      [porTipo, f.tipo],
      [porEstado, f.estado],
    ] as const) {
      const a = mapa.get(clave) ?? vacio();
      a.cantidad += 1;
      for (const campo of CAMPOS_MONTO) a.sumas[campo] += centimos(f.montos[campo] ?? '0.00');
      mapa.set(clave, a);
    }
  }
  return { porTipo, porEstado };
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

/** `esperados` contenidos en `numeros` como multiconjunto. */
function contiene(numeros: string[], esperados: string[]): boolean {
  const restantes = [...numeros];
  for (const e of esperados) {
    const i = restantes.indexOf(e);
    if (i < 0) return false;
    restantes.splice(i, 1);
  }
  return true;
}

const textoEsperado = (a: Acumulado): string[] => [
  `${a.cantidad}.00`,
  ...CAMPOS_MONTO.map((c) => montoDe(a.sumas[c])),
];

// ------------------------------------------------------------------------------------------------
// Criterio 66 · hojas, encabezados y filas
// ------------------------------------------------------------------------------------------------

describe('criterio 66 · hojas, encabezados y filas', () => {
  it('el archivo tiene las hojas "Comprobantes" y "Resumen"; los encabezados exactos en la fila 1, fija al desplazar', async () => {
    const { archivo, hoja, encabezados } = await exportar({ mes: '2026-12' });
    expect(archivo.worksheets.map((h) => h.name)).toEqual(
      expect.arrayContaining([HOJA_COMPROBANTES, HOJA_RESUMEN]),
    );
    expect(encabezados).toHaveLength(ENCABEZADOS_EXCEL.length);
    ENCABEZADOS_EXCEL.forEach((esperado, i) => {
      if (typeof esperado === 'string')
        expect(encabezados[i], `encabezado ${i + 1}`).toBe(esperado);
      else expect(encabezados[i], `encabezado ${i + 1}`).toMatch(esperado);
    });
    // No hay una columna más a la derecha.
    expect(textoDe(hoja.getRow(1).getCell(ENCABEZADOS_EXCEL.length + 1))).toBe('');
    const fija = (hoja.views ?? []).some((v) => v.state === 'frozen' && (v.ySplit ?? 0) >= 1);
    expect(fija, 'la fila 1 queda fija al desplazar').toBe(true);
  });

  it('una fila por comprobante no simulado de las sucursales con fecha de emisión en el mes, sin simulados y en orden RUC, serie, número', async () => {
    const { filas } = await exportar({ mes: '2026-12' });
    const guardados = await guardadosDe('2026-12');
    const conSimulados = await comprobantesGuardados(m.A.id, '2026-12', sucursalesDeA(), {
      conSimulados: true,
    });
    // Hay comprobantes de las tres sucursales y de los dos emisores, y dos simulados que no deben salir.
    expect(conSimulados.length).toBe(guardados.length + libro.simulados.length);
    expect(new Set(guardados.map((g) => g.sucursal_id)).size).toBe(3);
    expect(new Set(guardados.map((g) => g.ruc)).size).toBeGreaterThanOrEqual(2);
    expect(guardados.length).toBeGreaterThan(40);
    for (const id of libro.simulados) {
      const s = porId(conSimulados, id);
      expect(
        filas.some((f) => claveDeFila(f) === claveDeFila(s)),
        `simulado ${s.serie}-${s.numero}`,
      ).toBe(false);
    }
    expect(filas.map(claveDeFila)).toEqual(guardados.map(claveDeFila));
    // El orden es el de RUC, serie y número, con el número como número (no como texto).
    const ordenadas = [...filas].sort(porRucSerieNumero);
    expect(filas.map(claveDeFila)).toEqual(ordenadas.map(claveDeFila));
    for (const f of filas) expect(f.numero).toBeGreaterThan(0);
    compararConGuardados(filas, guardados);
  });

  it('el mes se arma por fecha de emisión de Lima: el cobro del 31 de diciembre a las 23:30 es de diciembre y el del 1 de enero a las 00:30, de enero', async () => {
    const diciembre = await exportar({ mes: '2026-12' });
    const enero = await exportar({ mes: '2027-01' });
    const gDiciembre = await guardadosDe('2026-12');
    const gEnero = await guardadosDe('2027-01');
    const fin = porId(gDiciembre, borde.finDeDiciembre);
    expect(fin.fecha).toBe('2026-12-31');
    expect(gEnero.map((g) => g.id)).toEqual([borde.inicioDeEnero]);
    expect(
      diciembre.filas.some((f) => claveDeFila(f) === claveDeFila(fin)),
      'el de las 23:30 sale en diciembre',
    ).toBe(true);
    const inicio = gEnero[0]!;
    expect(inicio.fecha).toBe('2027-01-01');
    expect(
      diciembre.filas.some((f) => claveDeFila(f) === claveDeFila(inicio)),
      'el de las 00:30 del 1 de enero no sale en diciembre',
    ).toBe(false);
    expect(enero.filas.map(claveDeFila)).toEqual([claveDeFila(inicio)]);
    expect(enero.filas[0]!.fecha!.toISOString().slice(0, 10)).toBe('2027-01-01');
    compararConGuardados(enero.filas, gEnero);
  });

  it('con sucursalId, solo las filas de esa sucursal, con su nombre y el RUC de su emisor', async () => {
    for (const sucursal of [m.A.S1, m.A.S2, m.A.S3]) {
      const { filas } = await exportar({ mes: '2026-12', sucursalId: sucursal });
      const guardados = await guardadosDe('2026-12', [sucursal]);
      expect(guardados.length).toBeGreaterThan(0);
      expect(filas.map(claveDeFila)).toEqual(guardados.map(claveDeFila));
      expect(new Set(filas.map((f) => f.sucursal))).toEqual(new Set([nombreDe(sucursal)]));
      compararConGuardados(filas, guardados);
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 68 · estados, notas, reemisión y cambio a factura
// ------------------------------------------------------------------------------------------------

describe('criterio 68 · estados, notas de crédito y reemisión', () => {
  it('aparecen los cinco estados con su etiqueta; los rechazados y los anulados se incluyen, y la reemisión dice a cuál reemplaza', async () => {
    const { filas } = await exportar({ mes: '2026-12' });
    const g = await guardadosDe('2026-12');
    const estados = new Set(filas.map((f) => f.estado));
    expect([...estados].sort()).toEqual(Object.values(ETIQUETA_DE_ESTADO).sort());

    const ids = libro.ids;
    expect(filaDe(filas, porId(g, ids.s1PorEnviar!)).estado).toBe('Por enviar');
    expect(filaDe(filas, porId(g, ids.s1Enviado!)).estado).toBe('Enviado');
    expect(filaDe(filas, porId(g, ids.s1Aceptada!)).estado).toBe('Aceptado');
    const rechazada = porId(g, ids.s1Rechazada!);
    expect(filaDe(filas, rechazada).estado).toBe('Rechazado');
    const reemision = filaDe(filas, porId(g, ids.s1Reemision!));
    expect(reemision.estado).toBe('Aceptado');
    expect(reemision.documento).toMatch(
      new RegExp(`${rechazada.serie}[^0-9]*0*${rechazada.numero}(?![0-9])`),
    );
    expect(reemision.tipo).toBe('Boleta');
    expect(filaDe(filas, porId(g, ids.s1Anulada!)).estado).toBe('Anulado');
  });

  it('las notas de crédito salen con su tipo, en negativo, con el documento que modifican y su motivo', async () => {
    const { filas } = await exportar({ mes: '2026-12' });
    const g = await guardadosDe('2026-12');
    const ids = libro.ids;

    const anulada = porId(g, ids.s1Anulada!);
    const notaAnulacion = filaDe(filas, porId(g, ids.s1NotaAnulacion!));
    expect(notaAnulacion.tipo).toBe('Nota de crédito (boleta)');
    expect(notaAnulacion.motivo).toBe('Venta mal digitada');
    expect(notaAnulacion.documento).toMatch(
      new RegExp(`${anulada.serie}[^0-9]*0*${anulada.numero}(?![0-9])`),
    );
    expect(notaAnulacion.montos.total).toBe(`-${anulada.total}`);
    expect(filaDe(filas, anulada).montos.total).toBe(anulada.total);

    const devuelta = porId(g, ids.s1Devuelta!);
    const notaDevolucion = filaDe(filas, porId(g, ids.s1NotaDevolucion!));
    expect(notaDevolucion.montos.total).toBe('-28.00');
    expect(notaDevolucion.motivo).toBe('El lomo llegó frío');
    expect(notaDevolucion.documento).toMatch(
      new RegExp(`${devuelta.serie}[^0-9]*0*${devuelta.numero}(?![0-9])`),
    );

    // Cambio a factura: la nota en negativo y la factura de cambio en positivo, que dice a cuál reemplaza.
    const cambiada = porId(g, ids.s1Cambiada!);
    const notaCambio = filaDe(filas, porId(g, ids.s1NotaCambio!));
    const facturaDeCambio = filaDe(filas, porId(g, ids.s1FacturaDeCambio!));
    expect(notaCambio.montos.total).toBe(`-${cambiada.total}`);
    expect(notaCambio.motivo).toBe('El cliente pidió factura');
    expect(facturaDeCambio.tipo).toBe('Factura');
    expect(facturaDeCambio.montos.total).toBe(cambiada.total);
    expect(facturaDeCambio.documento).toMatch(
      new RegExp(`${cambiada.serie}[^0-9]*0*${cambiada.numero}(?![0-9])`),
    );

    // Los tipos que existen en el libro tienen su etiqueta (las notas de facturas, las de más de 700 soles, también).
    expect(new Set(filas.map((f) => f.tipo))).toEqual(new Set(Object.values(ETIQUETA_DE_TIPO)));
  });

  it('la boleta con cliente DNI lleva su documento y su nombre, y la factura, el RUC y la razón social del cliente', async () => {
    const { filas } = await exportar({ mes: '2026-12' });
    const g = await guardadosDe('2026-12');
    const conDni = filaDe(filas, porId(g, libro.ids.s1ConDni!));
    expect(conDni.numeroDocumento).toBe('40000001');
    expect(conDni.cliente).toBe('Cliente Alfa Uno');
    const factura = porId(g, libro.ids.s1Factura!);
    const filaFactura = filaDe(filas, factura);
    expect(filaFactura.numeroDocumento).toBe(factura.cliente_numero);
    expect(filaFactura.cliente).toBe(factura.cliente_nombre);
    expect(filaFactura.tipo).toBe('Factura');
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 67 · montos exactos
// ------------------------------------------------------------------------------------------------

describe('criterio 67 · montos exactos', () => {
  it('con precios al azar entre 0.01 y 99999.99, cada monto leído de vuelta con dos decimales es el guardado, y la nota de crédito va en negativo', async () => {
    const { filas } = await exportar({ mes: '2026-12' });
    const g = await guardadosDe('2026-12');
    expect(productos).toHaveLength(20);
    // Los extremos de la propiedad están en el archivo.
    const totales = productos.map((p) => vendidos.get(p.id)!.total);
    expect(totales).toContain('0.01');
    expect(totales).toContain('99999.99');
    for (const p of productos) {
      const venta = vendidos.get(p.id)!;
      const guardado = porId(g, venta.comprobanteId);
      const fila = filaDe(filas, guardado);
      // El total que dijo la API al cobrar, el guardado y el del archivo son el mismo texto.
      expect(venta.total, `total del cobro de ${p.precio}`).toBe(guardado.total);
      expect(fila.montos.total, `Total de ${p.precio}`).toBe(venta.total);
      for (const campo of CAMPOS_MONTO) {
        if (guardado[campo] === null) continue;
        expect(fila.montos[campo], `${campo} de ${p.precio}`).toBe(guardado[campo]);
        expect(fila.formatos[campo]).toBe('#,##0.00');
      }
    }
    // Las cuatro notas de crédito: mismo monto, en negativo.
    expect(notasDeAzar).toHaveLength(4);
    for (const [i, notaId] of notasDeAzar.entries()) {
      const nota = porId(g, notaId);
      const fila = filaDe(filas, nota);
      const original = vendidos.get(productos[i]!.id)!;
      // La nota de una factura (más de 700 soles) es "de factura".
      expect(fila.tipo).toBe(
        porId(g, original.comprobanteId).tipo === 'FACTURA'
          ? 'Nota de crédito (factura)'
          : 'Nota de crédito (boleta)',
      );
      expect(fila.montos.total).toBe(`-${original.total}`);
      expect(centimos(fila.montos.total!)).toBe(-centimos(original.total));
      for (const campo of CAMPOS_MONTO) {
        const guardado = nota[campo];
        if (guardado === null) continue;
        expect(fila.montos[campo], `${campo} de la nota de ${original.total}`).toBe(
          /^0+\.00$/.test(guardado) ? '0.00' : `-${guardado}`,
        );
      }
    }
  });

  it('los comprobantes al azar (descuentos, cortesías, partes por ítems e iguales, medios combinados) salen con lo guardado', async () => {
    const { filas } = await exportar({ mes: '2026-12' });
    const g = await guardadosDe('2026-12');
    expect(alAzar.length).toBeGreaterThanOrEqual(8);
    const conCortesia = alAzar.filter((id) => centimos(porId(g, id).op_gratuitas ?? '0.00') > 0n);
    const conDescuento = alAzar.filter((id) => centimos(porId(g, id).descuentos) > 0n);
    expect(
      conCortesia.length + conDescuento.length,
      'el azar no dejó descuentos ni cortesías',
    ).toBeGreaterThan(0);
    const elegidos = alAzar.map((id) => porId(g, id)).sort(porRucSerieNumero);
    compararConGuardados(
      elegidos.map((guardado) => filaDe(filas, guardado)),
      elegidos,
    );
  });

  it('la fecha de emisión es una fecha de Excel con formato dd/mm/aaaa, no un texto', async () => {
    const { filas } = await exportar({ mes: '2026-12' });
    expect(filas.length).toBeGreaterThan(0);
    for (const f of filas) {
      expect(f.celdas[0]!.value, claveDeFila(f)).toBeInstanceOf(Date);
      expect(f.celdas[0]!.numFmt, claveDeFila(f)).toMatch(/^dd\/mm\/yyyy$/i);
    }
  });

  it('la suma de la columna Total del archivo es la suma de lo guardado (con las notas restando)', async () => {
    const { filas } = await exportar({ mes: '2026-12' });
    const g = await guardadosDe('2026-12');
    const guardado = g.reduce(
      (s, x) => s + (x.tipo.startsWith('NOTA_CREDITO') ? -centimos(x.total) : centimos(x.total)),
      0n,
    );
    expect(filas.reduce((s, f) => s + centimos(f.montos.total!), 0n)).toBe(guardado);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 69 · hoja "Resumen"
// ------------------------------------------------------------------------------------------------

describe('criterio 69 · hoja "Resumen"', () => {
  it('por tipo y por estado trae la cantidad y la suma de cada monto, igual a la suma de las filas de "Comprobantes"', async () => {
    const { archivo, filas } = await exportar({ mes: '2026-12' });
    const resumen = archivo.getWorksheet(HOJA_RESUMEN);
    expect(resumen, 'hoja Resumen').toBeDefined();
    const { porTipo, porEstado } = acumular(filas);
    expect(porTipo.size).toBeGreaterThanOrEqual(3);
    expect(porEstado.size).toBe(5);
    for (const [mapa, etiquetas] of [
      [porTipo, Object.values(ETIQUETA_DE_TIPO)],
      [porEstado, Object.values(ETIQUETA_DE_ESTADO)],
    ] as const) {
      for (const etiqueta of etiquetas) {
        const numeros = numerosDeResumen(resumen!, etiqueta);
        const esperado = mapa.get(etiqueta);
        if (!esperado) {
          // Sin comprobantes de ese tipo o estado: no hay fila o está en cero.
          if (numeros)
            expect(
              numeros.every((n) => n === '0.00'),
              etiqueta,
            ).toBe(true);
          continue;
        }
        expect(numeros, `fila de "${etiqueta}" en Resumen`).not.toBeNull();
        expect(
          contiene(numeros!, textoEsperado(esperado)),
          `Resumen de "${etiqueta}": ${JSON.stringify(numeros)} debía contener ${JSON.stringify(textoEsperado(esperado))}`,
        ).toBe(true);
      }
    }
  });

  it('los números del resumen son valores, no fórmulas', async () => {
    const { archivo } = await exportar({ mes: '2026-12' });
    const resumen = archivo.getWorksheet(HOJA_RESUMEN)!;
    let numericas = 0;
    resumen.eachRow({ includeEmpty: false }, (fila) =>
      fila.eachCell({ includeEmpty: false }, (c) => {
        const v = c.value as unknown;
        const esFormula =
          typeof v === 'object' && v !== null && ('formula' in v || 'sharedFormula' in v);
        expect(esFormula, `la celda ${c.address} no es una fórmula`).toBe(false);
        if (typeof v === 'number') numericas += 1;
      }),
    );
    expect(numericas).toBeGreaterThan(0);
  });

  it('trae el mes, la fecha y hora de generación y las sucursales incluidas', async () => {
    const { archivo } = await exportar({ mes: '2026-12' });
    const resumen = archivo.getWorksheet(HOJA_RESUMEN)!;
    const celdas: ExcelJS.Cell[] = [];
    resumen.eachRow({ includeEmpty: false }, (fila) =>
      fila.eachCell({ includeEmpty: false }, (c) => celdas.push(c)),
    );
    const textos = celdas.map(textoDe);
    expect(
      textos.some((t) => /2026-12|12\/2026|diciembre/i.test(t)),
      'el mes',
    ).toBe(true);
    expect(
      celdas.some((c) => c.value instanceof Date || /\d{1,2}:\d{2}/.test(textoDe(c))),
      'la fecha y hora de generación',
    ).toBe(true);
    for (const s of sucursalesDeA()) {
      expect(
        textos.some((t) => t.includes(nombreDe(s))),
        `la sucursal ${nombreDe(s)}`,
      ).toBe(true);
    }
    // S4 no tiene el módulo REPORTES: no entra en el alcance ni en el archivo.
    expect(textos.some((t) => t.includes(nombreDe(m.A.S4!)))).toBe(false);
  });

  it('con sucursalId, el resumen es de esa sucursal: sus sumas son las de sus filas y solo nombra a esa sucursal', async () => {
    const { archivo, filas } = await exportar({ mes: '2026-12', sucursalId: m.A.S3 });
    const resumen = archivo.getWorksheet(HOJA_RESUMEN)!;
    const { porEstado } = acumular(filas);
    expect(filas.length).toBeGreaterThan(20);
    for (const [etiqueta, esperado] of porEstado) {
      const numeros = numerosDeResumen(resumen, etiqueta);
      expect(numeros, `fila de "${etiqueta}"`).not.toBeNull();
      expect(contiene(numeros!, textoEsperado(esperado)), etiqueta).toBe(true);
    }
    const texto = textoDelLibro(archivo);
    expect(texto).toContain(nombreDe(m.A.S3));
    expect(texto).not.toContain(nombreDe(m.A.S1));
    expect(texto).not.toContain(nombreDe(m.A.S2));
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 70 · un mes sin comprobantes
// ------------------------------------------------------------------------------------------------

describe('criterio 70 · un mes sin comprobantes', () => {
  it('devuelve el archivo con los encabezados y el resumen en cero', async () => {
    const { archivo, encabezados, filas, hoja } = await exportar({ mes: '2026-11' });
    expect(await guardadosDe('2026-11')).toHaveLength(0);
    expect(filas).toHaveLength(0);
    expect(hoja.actualRowCount).toBe(1);
    ENCABEZADOS_EXCEL.forEach((esperado, i) => {
      if (typeof esperado === 'string') expect(encabezados[i]).toBe(esperado);
      else expect(encabezados[i]).toMatch(esperado);
    });
    const resumen = archivo.getWorksheet(HOJA_RESUMEN)!;
    for (const etiqueta of [
      ...Object.values(ETIQUETA_DE_TIPO),
      ...Object.values(ETIQUETA_DE_ESTADO),
    ]) {
      const numeros = numerosDeResumen(resumen, etiqueta);
      if (numeros)
        expect(
          numeros.every((n) => n === '0.00'),
          etiqueta,
        ).toBe(true);
    }
    expect(textoDe(resumen.getRow(1).getCell(1)) + textoDelLibro(archivo)).toMatch(
      /2026-11|11\/2026|noviembre/i,
    );
  });
});
