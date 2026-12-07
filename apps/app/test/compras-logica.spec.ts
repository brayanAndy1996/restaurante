import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/lib/api';
import { ErrorApi } from '../src/lib/errores';
import {
  borradorNuevo,
  buscarIngresoDelDocumento,
  calcularLinea,
  cantidadEscrita,
  costoEnSoles,
  erroresDeProveedorRepetido,
  esDocumentoRepetido,
  limpiarNumeroDeDocumento,
  minimoEscrito,
  revisarBorrador,
  revisarProveedor,
  textoDeAlerta,
  textoDeDocumento,
  textoDeLoQueQueda,
  textoDeProductosBajoMinimo,
  totalDelBorrador,
  totalEnSoles,
} from '../src/modulos/inventario/compras';
import { esPantallaDeInicio } from '../src/componentes/AvisoDeAlertasStock';
import { uuid } from './ayudas-salon';

// spec: 007-inventario, criterios 63-65, 71-75, 86-92 (7b; pruebas no protegidas, no es ruta crítica).

const HOY = '2026-12-06';
const PROVEEDOR = {
  id: uuid(8001),
  nombre: 'Distribuidora Andina',
  ruc: '20123456786',
  telefono: null,
  activo: true,
  creadoEn: '2026-12-01T10:00:00.000Z',
};
const LINEA = {
  productoId: uuid(8101),
  nombre: 'Gaseosa 500 ml',
  detalle: null,
  cantidad: '24',
  costoTotal: '60',
};

const errorApi = (codigo: string, campos: { campo: string; mensaje: string }[] = []) =>
  new ErrorApi({ estado: 409, codigo, mensaje: 'x', campos });

describe('compras: la línea de un ingreso', () => {
  it('el costo unitario sale de la regla del dominio, con 6 decimales', () => {
    const c = calcularLinea({ cantidad: '24', costoTotal: '60' });
    expect(c.cantidad).toBe(24);
    expect(c.costoTotal).toBe('60.00');
    expect(c.costoUnitario).toBe('2.500000');
    expect(c.problema).toBeNull();
  });

  it('un regalo (costo 0) es válido y su costo unitario es 0', () => {
    const c = calcularLinea({ cantidad: '10', costoTotal: '0' });
    expect(c.costoTotal).toBe('0.00');
    expect(c.costoUnitario).toBe('0.000000');
    expect(c.problema).toBeNull();
  });

  it('sin cantidad o sin costo no hay costo unitario, pero tampoco error mientras no se escribe', () => {
    expect(calcularLinea({ cantidad: '', costoTotal: '60' }).costoUnitario).toBeNull();
    expect(calcularLinea({ cantidad: '24', costoTotal: '' }).costoUnitario).toBeNull();
    expect(calcularLinea({ cantidad: '', costoTotal: '' }).problema).toBeNull();
  });

  it('la cantidad es un entero de 1 a 99 999', () => {
    expect(cantidadEscrita('1')).toBe(1);
    expect(cantidadEscrita('99999')).toBe(99999);
    expect(cantidadEscrita('0')).toBeNull();
    expect(cantidadEscrita('100000')).toBeNull();
    expect(cantidadEscrita('2.5')).toBeNull();
    expect(calcularLinea({ cantidad: '0', costoTotal: '5' }).problema).toMatch(/cantidad/i);
  });

  it('el costo con más de 2 decimales o negativo se rechaza con palabras', () => {
    expect(calcularLinea({ cantidad: '2', costoTotal: '1.234' }).problema).toMatch(/soles/);
    expect(calcularLinea({ cantidad: '2', costoTotal: '-5' }).problema).toMatch(/soles/);
  });

  it('el total del borrador suma las líneas completas con decimal, sin errores de coma flotante', () => {
    expect(totalDelBorrador([])).toBeNull();
    expect(
      totalDelBorrador([
        { ...LINEA, costoTotal: '0.10' },
        { ...LINEA, productoId: uuid(8102), costoTotal: '0.20' },
        { ...LINEA, productoId: uuid(8103), cantidad: '', costoTotal: '99' },
      ]),
    ).toBe('0.30');
  });
});

describe('compras: revisar un ingreso antes de mandarlo', () => {
  const completo = () => ({
    ...borradorNuevo(HOY),
    proveedor: PROVEEDOR,
    numero: 'F001-123',
    lineas: [LINEA],
  });

  it('con todo completo arma la entrada que espera la API', () => {
    const r = revisarBorrador(completo(), HOY);
    expect(r.errores).toEqual({});
    expect(r.entrada).toEqual({
      proveedorId: PROVEEDOR.id,
      documento: { tipo: 'FACTURA', numero: 'F001-123' },
      fechaDocumento: HOY,
      lineas: [{ productoId: LINEA.productoId, cantidad: 24, costoTotal: '60.00' }],
    });
  });

  it('dice qué falta, por campo, y no arma la entrada', () => {
    const r = revisarBorrador(borradorNuevo(HOY), HOY);
    expect(r.entrada).toBeNull();
    expect(Object.keys(r.errores).sort()).toEqual(['lineas', 'numero', 'proveedor']);
  });

  it('sin documento no pide número y manda solo el tipo', () => {
    const r = revisarBorrador({ ...completo(), tipo: 'SIN_DOCUMENTO', numero: '' }, HOY);
    expect(r.entrada?.documento).toEqual({ tipo: 'SIN_DOCUMENTO' });
  });

  it('la fecha no puede ser futura ni de hace más de un año', () => {
    expect(revisarBorrador({ ...completo(), fecha: '2026-12-07' }, HOY).errores.fecha).toMatch(
      /aún no llega/,
    );
    expect(revisarBorrador({ ...completo(), fecha: '2025-01-01' }, HOY).errores.fecha).toMatch(
      /más de un año/,
    );
    expect(revisarBorrador({ ...completo(), fecha: HOY }, HOY).errores.fecha).toBeUndefined();
  });

  it('marca la línea que no se puede registrar, por producto', () => {
    const r = revisarBorrador({ ...completo(), lineas: [{ ...LINEA, costoTotal: '' }] }, HOY);
    expect(r.entrada).toBeNull();
    expect(r.erroresDeLinea[LINEA.productoId]).toMatch(/cuánto costó/);
  });

  it('la observación pasa de 300 letras y no se manda', () => {
    const r = revisarBorrador({ ...completo(), observacion: 'a'.repeat(301) }, HOY);
    expect(r.errores.observacion).toMatch(/300/);
  });

  it('la observación se recorta y solo viaja si hay', () => {
    const r = revisarBorrador({ ...completo(), observacion: '  llegó fría  ' }, HOY);
    expect(r.entrada?.observacion).toBe('llegó fría');
  });

  it('más de 100 productos dice cuántos quitar', () => {
    const lineas = Array.from({ length: 101 }, (_, i) => ({
      ...LINEA,
      productoId: uuid(9000 + i),
    }));
    expect(revisarBorrador({ ...completo(), lineas }, HOY).errores.lineas).toMatch(/Quita 1\b/);
  });
});

describe('compras: documento, números y proveedor', () => {
  it('el número de documento queda en mayúsculas, con dígitos y guiones, hasta 30', () => {
    expect(limpiarNumeroDeDocumento('f001 - 123/45')).toBe('F001-12345');
    expect(limpiarNumeroDeDocumento('a'.repeat(40))).toHaveLength(30);
  });

  it('el documento se dice con su tipo y su número', () => {
    expect(textoDeDocumento({ tipo: 'FACTURA', numero: 'F001-1' })).toBe('Factura F001-1');
    expect(textoDeDocumento({ tipo: 'SIN_DOCUMENTO', numero: null })).toBe('Sin documento');
  });

  it('solo un 409 sobre el documento es "documento repetido"', () => {
    expect(
      esDocumentoRepetido(
        errorApi('CONFLICTO', [{ campo: 'documento.numero', mensaje: 'Ya existe' }]),
      ),
    ).toBe(true);
    expect(esDocumentoRepetido(errorApi('CONFLICTO', [{ campo: 'nombre', mensaje: 'x' }]))).toBe(
      false,
    );
    expect(esDocumentoRepetido(new Error('x'))).toBe(false);
  });

  it('el proveedor se valida con el esquema de la API y dice qué campo falla', () => {
    expect(revisarProveedor({ nombre: ' Andina  SAC ', ruc: '', telefono: '' })).toEqual({
      errores: {},
      entrada: { nombre: 'Andina SAC' },
    });
    const malo = revisarProveedor({ nombre: '', ruc: '123', telefono: '1' });
    expect(malo.entrada).toBeNull();
    expect(Object.keys(malo.errores).sort()).toEqual(['nombre', 'ruc', 'telefono']);
  });

  it('un proveedor repetido marca el nombre y/o el RUC', () => {
    const e = errorApi('CONFLICTO', [
      { campo: 'nombre', mensaje: 'x' },
      { campo: 'ruc', mensaje: 'y' },
    ]);
    expect(Object.keys(erroresDeProveedorRepetido(e)).sort()).toEqual(['nombre', 'ruc']);
    expect(erroresDeProveedorRepetido(new Error('x'))).toEqual({});
  });
});

describe('compras: costos, mínimo y alertas dichos en palabras', () => {
  it('el costo se muestra con hasta 4 decimales y el total con 2', () => {
    expect(costoEnSoles('2.500000')).toBe('S/ 2.50');
    expect(costoEnSoles('2.772727')).toBe('S/ 2.7727');
    expect(costoEnSoles(null)).toBe('—');
    expect(totalEnSoles('1234.5')).toBe('S/ 1,234.50');
    expect(totalEnSoles(undefined)).toBe('—');
  });

  it('dice cuántos productos están bajo su mínimo, en singular y plural', () => {
    expect(textoDeProductosBajoMinimo(1)).toBe('1 producto bajo su mínimo');
    expect(textoDeProductosBajoMinimo(3)).toBe('3 productos bajo su mínimo');
  });

  it('el aviso de un producto dice cuánto queda y cuál es el mínimo', () => {
    expect(textoDeAlerta({ nombre: 'Inca Kola 500 ml', saldo: 3, stockMinimo: 12 })).toBe(
      'Inca Kola 500 ml bajó de su mínimo: quedan 3, mínimo 12',
    );
    expect(textoDeLoQueQueda(1)).toBe('queda 1');
    expect(textoDeLoQueQueda(0)).toBe('no queda ninguno');
    expect(textoDeLoQueQueda(-2)).toBe('se vendió de más: −2');
  });

  it('el mínimo es un entero de 1 a 9 999 999', () => {
    expect(minimoEscrito('12')).toBe(12);
    expect(minimoEscrito('')).toBeNull();
    expect(minimoEscrito('0')).toBeNull();
    expect(minimoEscrito('1.5')).toBeNull();
    expect(minimoEscrito('99999999')).toBeNull();
  });

  it('el conteo del aviso solo sale en las pantallas de inicio', () => {
    for (const ruta of ['/', '/salon', '/caja', '/cocina', '/salon/']) {
      expect(esPantallaDeInicio(ruta)).toBe(true);
    }
    for (const ruta of [
      '/inventario',
      '/inventario/alertas',
      '/caja/mercaderia',
      '/salon/mesa/1',
    ]) {
      expect(esPantallaDeInicio(ruta)).toBe(false);
    }
  });
});

describe('buscar el ingreso de un documento repetido (criterio 91)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('pide desde el día anterior al del documento: un ingreso de madrugada cae en el día operativo de ayer', async () => {
    const proveedorId = uuid(8201);
    const ingreso = {
      id: uuid(8202),
      anulacion: null,
      proveedor: { id: proveedorId },
      documento: { tipo: 'FACTURA', numero: 'F001-4521' },
    };
    const pedidas: string[] = [];
    vi.spyOn(api, 'get').mockImplementation((ruta: string) => {
      pedidas.push(ruta);
      return Promise.resolve({ ingresos: [ingreso], siguiente: null });
    });
    const encontrado = await buscarIngresoDelDocumento({
      proveedorId,
      tipo: 'FACTURA',
      numero: 'F001-4521',
      desde: '2026-12-07',
    });
    expect(encontrado?.id).toBe(ingreso.id);
    expect(pedidas).toHaveLength(1);
    expect(new URL(pedidas[0] ?? '', 'http://x').searchParams.get('desde')).toBe('2026-12-06');
  });
});
