import type { ReporteMermas } from '@restaurante/contratos';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/lib/api';
import { ErrorApi } from '../src/lib/errores';
import { nombreDelMes } from '../src/lib/formato';
import {
  nombreDeLaCabecera,
  nombreDelArchivo,
  mensajeDeExportacion,
} from '../src/modulos/reportes/exportacion';
import {
  AYUDA_DE_NOTAS_DE_CREDITO,
  cantidadConMiles,
  controlPedido,
  direccionDelPanel,
  etiquetaDeMes,
  grupoDe,
  mesDeLima,
  mesPedido,
  nombreDeSucursal,
  opcionesDeMes,
  origenPedido,
  rangoDeMes,
  seccionPedida,
  textoDeCuota,
  totalesDeMermas,
  usoDeLaCuota,
} from '../src/modulos/reportes/reportes';
import { json, servidor } from './ayudas';

// spec: 009-reportes, criterios 74 a 77 (inventario, comprobantes y exportación en la PWA; pruebas no protegidas, no son
// ruta crítica).

const S1 = '33333333-3333-4333-8333-333333333333';
const S2 = '44444444-4444-4444-8444-444444444444';

afterEach(() => vi.unstubAllGlobals());

describe('secciones de 9b (criterio 74 y 75)', () => {
  it('cada sección pertenece a su grupo', () => {
    expect(grupoDe('resumen')).toBe('ventas');
    expect(grupoDe('control')).toBe('control');
    expect(grupoDe('stock')).toBe('inventario');
    expect(grupoDe('mermas')).toBe('inventario');
    expect(grupoDe('kardex')).toBe('inventario');
    expect(grupoDe('comprobantes')).toBe('comprobantes');
  });

  it('la dirección reconoce las nuevas secciones y cae en "Resumen" si no entiende', () => {
    expect(seccionPedida('mermas')).toBe('mermas');
    expect(seccionPedida('comprobantes')).toBe('comprobantes');
    expect(seccionPedida('otra')).toBe('resumen');
    expect(controlPedido('PORCIONES')).toBe('PORCIONES');
    expect(controlPedido('x')).toBe('todos');
    expect(origenPedido('ANULACION')).toBe('ANULACION');
    expect(origenPedido('x')).toBeNull();
  });
});

describe('mermas: totales por origen (criterio 57 y 59)', () => {
  const totales: ReporteMermas['totales'] = [
    { origen: 'CIERRE_DIA', movimientos: 3, cantidad: 22, costo: '0.00', sinCosto: 3 },
    { origen: 'MERMA', movimientos: 6, cantidad: 14, costo: '259.00', sinCosto: 0 },
  ];

  it('siempre los tres orígenes, en su orden y con ceros los que no vinieron', () => {
    const t = totalesDeMermas(totales, null);
    expect(t.map((x) => x.origen)).toEqual(['MERMA', 'ANULACION', 'CIERRE_DIA']);
    expect(t[1]).toEqual({
      origen: 'ANULACION',
      movimientos: 0,
      cantidad: 0,
      costo: '0.00',
      sinCosto: 0,
    });
    expect(t[0]?.costo).toBe('259.00');
  });

  it('filtrado por un origen, solo ese: los otros no están en cero, no se pidieron', () => {
    expect(totalesDeMermas(totales, 'MERMA').map((x) => x.origen)).toEqual(['MERMA']);
  });
});

describe('mes de los comprobantes (criterios 60 y 75)', () => {
  it('el mes de Lima de un instante cuenta a Lima, no a UTC', () => {
    // 2026-12-01 02:00 en Lima es 07:00 UTC; 2026-12-01 00:30 UTC es todavía 30 de noviembre en Lima.
    expect(mesDeLima(new Date('2026-12-01T07:00:00Z'))).toBe('2026-12');
    expect(mesDeLima(new Date('2026-12-01T00:30:00Z'))).toBe('2026-11');
  });

  it('un mes mal escrito o anterior al 2000 vuelve al actual', () => {
    expect(mesPedido('2026-03', '2026-12')).toBe('2026-03');
    expect(mesPedido('2026-13', '2026-12')).toBe('2026-12');
    expect(mesPedido('1999-12', '2026-12')).toBe('2026-12');
    expect(mesPedido('2026-3', '2026-12')).toBe('2026-12');
    expect(mesPedido(null, '2026-12')).toBe('2026-12');
  });

  it('las opciones: 24 meses del más nuevo al más viejo, pasando por el cambio de año', () => {
    const o = opcionesDeMes('2026-02', '2026-02');
    expect(o).toHaveLength(24);
    expect(o[0]).toEqual({ valor: '2026-02', etiqueta: 'Febrero de 2026' });
    expect(o[1]?.valor).toBe('2026-01');
    expect(o[2]?.valor).toBe('2025-12');
    expect(o.at(-1)?.valor).toBe('2024-03');
  });

  it('un mes de la dirección fuera de la lista se agrega, en su lugar', () => {
    const o = opcionesDeMes('2026-12', '2020-05');
    expect(o).toHaveLength(25);
    expect(o.at(-1)).toEqual({ valor: '2020-05', etiqueta: 'Mayo de 2020' });
  });

  it('el rango del mes para abrir el panel, con febrero bisiesto y diciembre', () => {
    expect(rangoDeMes('2026-12')).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' });
    expect(rangoDeMes('2028-02')).toEqual({ desde: '2028-02-01', hasta: '2028-02-29' });
    expect(rangoDeMes('2026-02')).toEqual({ desde: '2026-02-01', hasta: '2026-02-28' });
    expect(rangoDeMes('2026-04').hasta).toBe('2026-04-30');
  });

  it('el nombre del mes en el español del negocio', () => {
    expect(nombreDelMes('2026-09')).toBe('setiembre de 2026');
    expect(etiquetaDeMes('2026-12')).toBe('Diciembre de 2026');
  });
});

describe('cuota del plan (criterio 75 y 62)', () => {
  const plan = { id: S1, nombre: 'Plan Local' };

  it('"312 de 500 comprobantes del plan" sin excedente', () => {
    const t = textoDeCuota({ plan, cuota: 500, emitidos: 312, excedente: 0 });
    expect(t.principal).toBe('312 de 500 comprobantes del plan');
    expect(t.excedente).toBeNull();
    expect(usoDeLaCuota({ plan, cuota: 500, emitidos: 312, excedente: 0 })).toBe(62);
  });

  it('con excedente lo dice, y la barra no pasa de llena', () => {
    const c = { plan, cuota: 150, emitidos: 162, excedente: 12 };
    expect(textoDeCuota(c).excedente).toBe('Excedente: 12');
    expect(usoDeLaCuota(c)).toBe(100);
  });

  it('un plan sin cuota solo cuenta lo emitido y no tiene barra', () => {
    const c = { plan, cuota: null, emitidos: 1, excedente: 0 };
    expect(textoDeCuota(c).principal).toBe('1 comprobante emitido');
    expect(textoDeCuota(c).plan).toBe('Plan Local (sin cuota)');
    expect(usoDeLaCuota(c)).toBeNull();
    expect(usoDeLaCuota({ ...c, cuota: 0 })).toBeNull();
  });

  it('con plan, la línea dice "Tu plan: …"; sin suscripción (nombre vacío) dice "Sin plan asignado"', () => {
    const c = { plan, cuota: 500, emitidos: 3, excedente: 0 };
    expect(textoDeCuota(c).lineaDelPlan).toBe('Tu plan: Plan Local');
    expect(textoDeCuota({ ...c, cuota: null }).lineaDelPlan).toBe(
      'Tu plan: Plan Local (sin cuota)',
    );
    for (const nombre of ['', '   ']) {
      const sin = textoDeCuota({
        plan: { id: S1, nombre },
        cuota: null,
        emitidos: 3,
        excedente: 0,
      });
      expect(sin.lineaDelPlan).toBe('Sin plan asignado');
      expect(sin.plan).toBe('Sin plan asignado');
    }
  });

  it('los miles con coma', () => {
    expect(cantidadConMiles(1200)).toBe('1,200');
    expect(cantidadConMiles(312)).toBe('312');
    expect(textoDeCuota({ plan, cuota: 5000, emitidos: 1234, excedente: 0 }).principal).toBe(
      '1,234 de 5,000 comprobantes del plan',
    );
  });
});

describe('enlace al panel de comprobantes de 006 (criterio 64)', () => {
  it('el Administrador va a Ajustes, con el estado, el mes entero y la sucursal', () => {
    const d = direccionDelPanel(
      { esAdministrador: true },
      { mes: '2026-12', estado: 'RECHAZADO', sucursalId: S2 },
    );
    const [ruta, consulta] = d.split('?');
    expect(ruta).toBe('/administracion/comprobantes');
    const p = new URLSearchParams(consulta);
    expect(p.get('estado')).toBe('RECHAZADO');
    expect(p.get('desde')).toBe('2026-12-01');
    expect(p.get('hasta')).toBe('2026-12-31');
    expect(p.get('sucursal')).toBe(S2);
    expect(p.has('alerta')).toBe(false);
  });

  it('el Supervisor va a Caja, sin sucursal (la suya) y con las alertas', () => {
    const d = direccionDelPanel(
      { esAdministrador: false },
      { mes: '2026-11', alerta: true, sucursalId: S1 },
    );
    const [ruta, consulta] = d.split('?');
    expect(ruta).toBe('/caja/comprobantes');
    const p = new URLSearchParams(consulta);
    expect(p.get('alerta')).toBe('1');
    expect(p.get('hasta')).toBe('2026-11-30');
    expect(p.has('sucursal')).toBe(false);
    expect(p.has('estado')).toBe(false);
  });
});

describe('stock: nombres de sucursal', () => {
  it('toma el nombre de la lista de la sesión, o el de la activa, o uno genérico', () => {
    const lista = [{ id: S2, nombre: 'Surco' }];
    expect(nombreDeSucursal(S2, lista, null)).toBe('Surco');
    expect(nombreDeSucursal(S1, lista, { id: S1, nombre: 'Miraflores' })).toBe('Miraflores');
    expect(nombreDeSucursal(S1, lista, null)).toBe('Sucursal');
  });
});

describe('exportación a Excel (criterios 65 y 76)', () => {
  it('el nombre del archivo, con o sin sucursal y sin tildes', () => {
    expect(nombreDelArchivo('2026-12', null)).toBe('comprobantes-2026-12.xlsx');
    expect(nombreDelArchivo('2026-12', 'Miraflores')).toBe('comprobantes-miraflores-2026-12.xlsx');
    expect(nombreDelArchivo('2026-12', 'Cevichería San Isidro')).toBe(
      'comprobantes-cevicheria-san-isidro-2026-12.xlsx',
    );
    expect(nombreDelArchivo('2026-12', '¡¡¡')).toBe('comprobantes-2026-12.xlsx');
  });

  it('lee el nombre de `Content-Disposition` solo si es un `.xlsx` sencillo', () => {
    expect(nombreDeLaCabecera('attachment; filename="comprobantes-2026-12.xlsx"')).toBe(
      'comprobantes-2026-12.xlsx',
    );
    expect(nombreDeLaCabecera('attachment; filename=comprobantes-surco-2026-12.xlsx')).toBe(
      'comprobantes-surco-2026-12.xlsx',
    );
    expect(nombreDeLaCabecera(null)).toBeNull();
    expect(nombreDeLaCabecera('attachment')).toBeNull();
    expect(nombreDeLaCabecera('attachment; filename="../../etc/passwd"')).toBeNull();
    expect(nombreDeLaCabecera('attachment; filename="malo.exe"')).toBeNull();
  });

  const error = (codigo: string, estado: number, mensaje = 'x') =>
    new ErrorApi({ estado, codigo, mensaje });

  it('el 422 muestra el mensaje de la API y la salida', () => {
    const m = mensajeDeExportacion(
      error(
        'EXPORTACION_DEMASIADO_GRANDE',
        422,
        'El mes tiene demasiados comprobantes para un solo archivo (más de 50 000). Exporta por sucursal.',
      ),
      { conSucursal: false },
    );
    expect(m.titulo).toBe('Hay demasiados comprobantes para un solo archivo');
    expect(m.texto).toBe(
      'El mes tiene demasiados comprobantes para un solo archivo (más de 50 000). Exporta por sucursal.',
    );
  });

  it('el 422 de una sola sucursal sugiere otro mes; el consolidado sin pista, una sucursal', () => {
    const conSucursal = mensajeDeExportacion(
      error('EXPORTACION_DEMASIADO_GRANDE', 422, 'El mes tiene demasiados (más de 50 000).'),
      { conSucursal: true },
    );
    expect(conSucursal.texto).toBe('El mes tiene demasiados (más de 50 000). Prueba con otro mes.');
    const todas = mensajeDeExportacion(
      error('EXPORTACION_DEMASIADO_GRANDE', 422, 'El mes tiene demasiados (más de 50 000).'),
      { conSucursal: false },
    );
    expect(todas.texto).toContain('Elige una sucursal arriba');
  });

  it('el 429 dice que hay otra exportación en curso y que se intente en unos segundos (criterio 92)', () => {
    for (const conSucursal of [false, true]) {
      const m = mensajeDeExportacion(
        new ErrorApi({
          estado: 429,
          codigo: 'EXPORTACION_OCUPADA',
          mensaje: 'Hay otra exportación en curso; inténtalo en unos segundos.',
          reintentarEnSegundos: 5,
        }),
        { conSucursal },
      );
      expect(m).toEqual({
        titulo: 'Hay otra exportación en curso',
        texto: 'Inténtalo en unos segundos.',
      });
    }
  });

  it('el 503 `EXPORTACION_DEMORADA` sugiere una sucursal solo si no hay una elegida (criterio 92)', () => {
    const demorada = error('EXPORTACION_DEMORADA', 503, 'La exportación tardó demasiado.');
    const todas = mensajeDeExportacion(demorada, { conSucursal: false });
    expect(todas.titulo).toBe('El archivo tardó demasiado en prepararse');
    expect(todas.texto).toBe(
      'Inténtalo en unos minutos o elige una sucursal arriba para exportar de a una.',
    );
    const una = mensajeDeExportacion(demorada, { conSucursal: true });
    expect(una.titulo).toBe('El archivo tardó demasiado en prepararse');
    expect(una.texto).toBe('Inténtalo en unos minutos.');
  });

  it('los textos del 429 y del 503 no repiten el mensaje técnico de la API', () => {
    const ocupada = mensajeDeExportacion(error('EXPORTACION_OCUPADA', 429, 'mensaje-interno'), {
      conSucursal: false,
    });
    const demorada = mensajeDeExportacion(error('EXPORTACION_DEMORADA', 503, 'mensaje-interno'), {
      conSucursal: false,
    });
    expect(`${ocupada.titulo} ${ocupada.texto} ${demorada.titulo} ${demorada.texto}`).not.toContain(
      'mensaje-interno',
    );
  });

  it('el 403, la falta de conexión y lo inesperado se dicen con palabras', () => {
    expect(mensajeDeExportacion(error('PROHIBIDO', 403), { conSucursal: false }).texto).toBe(
      'Solo el Administrador puede exportar los comprobantes a Excel.',
    );
    const red = mensajeDeExportacion(error('SIN_CONEXION', 0), { conSucursal: false });
    expect(red.titulo).toBe('No se descargó el archivo');
    expect(red.texto).toMatch(/No hay conexión/);
    expect(mensajeDeExportacion(new Error('x'), { conSucursal: false }).texto).toBe(
      'Algo salió mal. Inténtalo de nuevo.',
    );
  });
});

describe('cliente de la API: `aceptar` (la exportación pide un .xlsx)', () => {
  it('manda el `Accept` pedido; sin él, el de siempre', async () => {
    const s = servidor({ 'GET /a': () => json(200, {}), 'GET /b': () => json(200, {}) });
    await api.get('/a', { aceptar: 'application/vnd.ms-excel' });
    await api.get('/b');
    expect(s.llamadas[0]?.cabeceras.get('Accept')).toBe('application/vnd.ms-excel');
    expect(s.llamadas[1]?.cabeceras.get('Accept')).toBe('application/json');
  });

  it('un 503 `EXPORTACION_DEMORADA` no se reintenta nunca, ni con los reintentos por defecto (criterio 92)', async () => {
    const s = servidor({
      'GET /exportar': () =>
        json(503, { codigo: 'EXPORTACION_DEMORADA', mensaje: 'La exportación tardó demasiado.' }),
    });
    await expect(api.get('/exportar')).rejects.toMatchObject({
      estado: 503,
      codigo: 'EXPORTACION_DEMORADA',
    });
    // Si se hubiera reintentado, la primera espera (600 ms) habría dejado una segunda llamada antes de rechazar.
    expect(s.de('GET', '/exportar')).toHaveLength(1);
  });

  it('un 429 `EXPORTACION_OCUPADA` tampoco se reintenta y conserva los segundos de espera', async () => {
    const s = servidor({
      'GET /exportar': () =>
        json(429, {
          codigo: 'EXPORTACION_OCUPADA',
          mensaje: 'Hay otra exportación en curso; inténtalo en unos segundos.',
          reintentarEnSegundos: 5,
        }),
    });
    await expect(api.get('/exportar')).rejects.toMatchObject({
      estado: 429,
      codigo: 'EXPORTACION_OCUPADA',
      reintentarEnSegundos: 5,
    });
    expect(s.de('GET', '/exportar')).toHaveLength(1);
  });
});

describe('Resumen de ventas: ayuda del cambio a factura (criterio 85)', () => {
  it('dice que el cambio de boleta a factura no cuenta porque no devuelve dinero', () => {
    expect(AYUDA_DE_NOTAS_DE_CREDITO).toBe(
      'No incluye los cambios de boleta a factura: no devuelven dinero',
    );
  });
});
