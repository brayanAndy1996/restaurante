import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';
import type {
  DocumentoRelacionadoDeExportacion,
  FilaDeExportacion,
  PosicionDeExportacion,
} from '../../facturacion';
import {
  CAMPOS_DE_MONTO_DE_EXPORTACION,
  ResumenDeExportacion,
  montoDeExportacion,
  type CampoDeMontoDeExportacion,
  type FilaDeResumenDeExportacion,
  type MontosDeExportacion,
} from '@restaurante/dominio/reportes';
import {
  COLUMNAS_DE_COMPROBANTES,
  ETIQUETA_DE_ESTADO,
  ETIQUETA_DE_TIPO,
  FORMATO_DE_FECHA,
  FORMATO_DE_FECHA_Y_HORA,
  FORMATO_DE_MONTO,
  HOJA_COMPROBANTES,
  HOJA_RESUMEN,
} from './columnas';

/** Lo que el libro necesita saber además de las filas. */
export interface DatosDelLibro {
  /** Mes `AAAA-MM` de la exportación. */
  mes: string;
  generadoEn: Date;
  /** Las sucursales incluidas, por nombre (el nombre de cada fila sale de aquí). */
  sucursales: readonly { id: string; nombre: string }[];
}

/** Una página de filas a partir de la última entregada; vacía cuando ya no hay más. */
export type LectorDePaginas = (
  despuesDe: PosicionDeExportacion | null,
  limite: number,
) => Promise<FilaDeExportacion[]>;

/**
 * Lo que XML 1.0 admite en un texto: tabulación, salto de línea, retorno de carro y los caracteres de U+0020 a U+D7FF, de
 * U+E000 a U+FFFD y los de planos superiores. Con la bandera `u`, un sustituto suelto cuenta como un carácter propio (fuera
 * de esos rangos) y se elimina, y un par válido se conserva.
 */
const PROHIBIDOS_EN_XML = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;

/**
 * El texto sin los caracteres que XML 1.0 prohíbe (controles, U+FFFE, U+FFFF, sustitutos sueltos): un solo carácter así
 * deja la hoja mal formada y el archivo ya no se abre. Se aplica a todo texto que entra a una celda (criterios 66, 67 y 71).
 */
export function textoParaXml<T extends string | null>(texto: T): T {
  return (texto === null ? texto : texto.replace(PROHIBIDOS_EN_XML, '')) as T;
}

/** El archivo armado y cuántas filas de comprobantes lleva (sin el encabezado). */
export interface LibroArmado {
  contenido: Buffer;
  filas: number;
}

const LIMA_UTC_MENOS_HORAS = 5;

/**
 * La fecha `AAAA-MM-DD` como fecha de Excel: medianoche UTC de ese día, que Excel muestra como ese día sin corrimientos.
 * Es el único lugar donde un día se vuelve un `Date`.
 */
function fechaDeExcel(dia: string): Date {
  const [anio, mes, diaDelMes] = dia.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(anio, mes - 1, diaDelMes));
}

/** La hora de pared de Lima de un instante, como fecha de Excel (Excel no guarda zona horaria). */
function horaDeLimaParaExcel(instante: Date): Date {
  return new Date(instante.getTime() - LIMA_UTC_MENOS_HORAS * 3_600_000);
}

/**
 * Un monto guardado (texto `NUMERIC`) como número de la celda: **solo aquí** se convierte, al escribir. Con a lo más 2
 * decimales y hasta 14 cifras (`NUMERIC(10, 2)` en los comprobantes), el número que escribe Excel vuelve a leerse con los
 * mismos dos decimales.
 */
function numeroDeCelda(texto: string | null): number | null {
  if (texto === null) return null;
  const numero = Number(texto);
  return Object.is(numero, -0) ? 0 : numero;
}

function montosDe(fila: FilaDeExportacion): MontosDeExportacion {
  return {
    opGravadas: fila.opGravadas,
    opExoneradas: fila.opExoneradas,
    opInafectas: fila.opInafectas,
    opGratuitas: fila.opGratuitas,
    descuentos: fila.descuentos,
    igv: fila.igv,
    icbper: fila.icbper,
    total: fila.total,
  };
}

const textoDelDocumento = (d: DocumentoRelacionadoDeExportacion): string =>
  `${ETIQUETA_DE_TIPO[d.tipo]} ${d.serie}-${String(d.numero).padStart(8, '0')}`;

/**
 * `Boleta B001-00000123`: el documento que la nota modifica o la reemisión reemplaza. La reemisión de una nota de crédito
 * rechazada dice a cuál nota reemplaza y, además, qué documento modifica: `Reemplaza Nota de crédito (boleta) BC01-00000005;
 * modifica Boleta B001-00000123`.
 */
function documentoRelacionado(fila: FilaDeExportacion): string | null {
  const r = fila.relacionado;
  if (r === null) return null;
  if (fila.tambienModifica === null) return textoDelDocumento(r);
  return `Reemplaza ${textoDelDocumento(r)}; modifica ${textoDelDocumento(fila.tambienModifica)}`;
}

/**
 * Arma el libro con `exceljs` en su escritor por streaming hacia un `Buffer` (nada se escribe a disco): la hoja
 * "Comprobantes" (una fila por comprobante, leída por páginas de `tamanoDePagina` para no tener todas en memoria) y
 * después la hoja "Resumen", calculada con `decimal.js` sobre las mismas filas (criterios 66, 67 y 69).
 */
export async function armarLibro(
  datos: DatosDelLibro,
  leerPagina: LectorDePaginas,
  tamanoDePagina: number,
): Promise<LibroArmado> {
  const salida = new PassThrough();
  const trozos: Buffer[] = [];
  salida.on('data', (trozo: Buffer) => trozos.push(trozo));
  const terminado = new Promise<void>((resolver, rechazar) => {
    salida.on('end', resolver);
    salida.on('error', rechazar);
  });
  const libro = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream: salida,
    useStyles: true,
    useSharedStrings: false,
  });
  libro.creator = 'Software para restaurantes';
  libro.created = datos.generadoEn;

  const nombresDeSucursal = new Map(datos.sucursales.map((s) => [s.id, s.nombre]));
  const resumen = new ResumenDeExportacion();
  let filas = 0;

  // Hoja "Comprobantes": encabezados en la fila 1, fija al desplazar.
  const hoja = libro.addWorksheet(HOJA_COMPROBANTES, {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 1 }],
  });
  hoja.columns = COLUMNAS_DE_COMPROBANTES.map((c) => ({ width: c.ancho }));
  const encabezados = hoja.addRow(COLUMNAS_DE_COMPROBANTES.map((c) => c.encabezado));
  encabezados.font = { bold: true };
  encabezados.commit();

  let ultima: PosicionDeExportacion | null = null;
  for (;;) {
    const pagina = await leerPagina(ultima, tamanoDePagina);
    for (const f of pagina) {
      const montos = CAMPOS_DE_MONTO_DE_EXPORTACION.map((campo) =>
        numeroDeCelda(montoDeExportacion(f.tipo, montosDe(f)[campo])),
      );
      const fila = hoja.addRow([
        fechaDeExcel(f.fechaEmision),
        ETIQUETA_DE_TIPO[f.tipo],
        textoParaXml(f.serie),
        f.numero,
        f.clienteTipoDocumento,
        textoParaXml(f.clienteNumero),
        textoParaXml(f.clienteNombre),
        textoParaXml(f.moneda),
        ...montos,
        ETIQUETA_DE_ESTADO[f.estado],
        textoParaXml(documentoRelacionado(f)),
        textoParaXml(f.motivo),
        textoParaXml(nombresDeSucursal.get(f.sucursalId) ?? ''),
        textoParaXml(f.rucEmisor),
      ]);
      fila.getCell(1).numFmt = FORMATO_DE_FECHA;
      for (let i = 0; i < montos.length; i++) fila.getCell(9 + i).numFmt = FORMATO_DE_MONTO;
      fila.commit();
      resumen.agregar(f, montosDe(f));
      filas += 1;
    }
    const final = pagina[pagina.length - 1];
    if (final === undefined || pagina.length < tamanoDePagina) break;
    ultima = {
      rucEmisor: final.rucEmisor,
      serie: final.serie,
      numero: final.numero,
      tipo: final.tipo,
      id: final.id,
    };
  }
  hoja.commit();

  escribirResumen(libro.addWorksheet(HOJA_RESUMEN), datos, resumen);
  await libro.commit();
  await terminado;
  return { contenido: Buffer.concat(trozos), filas };
}

/** Hoja "Resumen": el mes, la generación, las sucursales y las sumas por tipo y por estado, como valores (no fórmulas). */
function escribirResumen(
  hoja: ExcelJS.Worksheet,
  datos: DatosDelLibro,
  resumen: ResumenDeExportacion,
): void {
  hoja.columns = [
    { width: 30 },
    ...CAMPOS_DE_MONTO_DE_EXPORTACION.map(() => ({ width: 15 })),
    { width: 15 },
  ];
  const texto = (valores: (string | number | Date | null)[], negrita = false): ExcelJS.Row => {
    const fila = hoja.addRow(valores);
    if (negrita) fila.font = { bold: true };
    return fila;
  };

  texto(['Resumen de comprobantes para el contador'], true).commit();
  texto([]).commit();
  texto(['Mes (fecha de emisión)', datos.mes]).commit();
  const generado = texto(['Generado el', horaDeLimaParaExcel(datos.generadoEn)]);
  generado.getCell(2).numFmt = FORMATO_DE_FECHA_Y_HORA;
  generado.commit();
  datos.sucursales.forEach((s, i) =>
    texto([i === 0 ? 'Sucursales incluidas' : null, textoParaXml(s.nombre)]).commit(),
  );
  texto([]).commit();

  const tabla = <C extends string>(
    titulo: string,
    filas: FilaDeResumenDeExportacion<C>[],
    etiqueta: (clave: C) => string,
  ): void => {
    texto([titulo, 'Cantidad', ...encabezadosDeMonto()], true).commit();
    for (const f of filas) {
      const fila = texto([
        etiqueta(f.clave),
        f.cantidad,
        ...CAMPOS_DE_MONTO_DE_EXPORTACION.map((campo: CampoDeMontoDeExportacion) =>
          numeroDeCelda(f.sumas[campo]),
        ),
      ]);
      fila.getCell(2).numFmt = '0';
      for (let i = 0; i < CAMPOS_DE_MONTO_DE_EXPORTACION.length; i++) {
        fila.getCell(3 + i).numFmt = FORMATO_DE_MONTO;
      }
      fila.commit();
    }
    texto([]).commit();
  };
  tabla('Por tipo', resumen.porTipo(), (clave) => ETIQUETA_DE_TIPO[clave]);
  tabla('Por estado', resumen.porEstado(), (clave) => ETIQUETA_DE_ESTADO[clave]);
  texto(['Las notas de crédito van en negativo.']).commit();
  hoja.commit();
}

function encabezadosDeMonto(): string[] {
  return COLUMNAS_DE_COMPROBANTES.slice(8, 16).map((c) => c.encabezado);
}
