// spec: 009-reportes (pruebas protegidas)
//
// P1a · Aislamiento entre empresas (ruta crítica), 009 criterios 42 a 45, sobre las cinco rutas de la entrega 9a.
//
// - 42: ningún reporte de A trae montos, eventos, nombres, mozos, productos ni usuarios de B (Supervisor y Administrador,
//   por sucursal y consolidado), con los totales del ejemplo; y lo mismo al revés con la sesión del Administrador de B.
// - 43: un `sucursalId` de B responde 404, un `usuarioId` de B responde 200 vacío, un cursor de B usado en A responde 400, y
//   el mismo UUID de orden repetido entre empresas no mezcla filas.
// - 44: 100 peticiones a los cinco reportes alternando A y B con un pool de 2 conexiones: cada respuesta trae solo datos de
//   su empresa y los mismos totales que pedidas de a una.
// - 45: ningún archivo de `apps/api/src/modulos/reportes/` contiene SQL ni usa la conexión.
//
// Lecturas de la especificación:
// - "Datos de B" se detectan por los identificadores de B (empresa, sucursales, personas, turno, comprobante, orden e ítem
//   de la anulación) y por los nombres de sus personas que no se repiten en A; las pruebas no miran nombres de productos
//   (B y A tienen la misma carta de ejemplo con otros ids).
// - El cursor de B se obtiene de la primera página del control de B tras más de 50 eventos de B.
// - Solo se repite entre empresas el UUID de una orden (los ids de los productos los asigna el servidor).
// - Los fuentes se revisan sin comentarios; se prohíben `SELECT`, `INSERT INTO`, `DELETE FROM`, `UPDATE … SET`, `.query(`,
//   `QueryTypes`, `CONEXION_API`, `CONEXION_APARTE`, `CONEXION_PLATAFORMA` y la palabra `conexion`.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  reporteControlSchema,
  reporteProductosSchema,
  reporteVentasSchema,
} from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  claveDe,
  anularItem,
  api,
  cerrarAdmin,
  DIA,
  DIA_D,
  ejemplo,
  escribir,
  exigirEstado,
  leer,
  Mundo,
  pedir,
  RUTAS_9A,
  TODAS_LAS_RUTAS_9A,
  type Consulta,
  type Ejemplo,
  type Res,
  type Sucursal,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let m: Mundo;
let ej: Ejemplo;

beforeAll(async () => {
  m = await Mundo.crear({ poolMax: 2 });
  ej = await ejemplo(m);
  // Un evento de control en A (Ana anula con la clave de Carlos), para que el control de A no sea vacío.
  const ana = await m.tok('A', 'ana', 'S1');
  const cuenta = await m.cuentaC('A', 'S1', ana);
  const clave = await claveDe(m, 'A', ana, 'carlos', 'ANULAR_ITEM_ENVIADO');
  exigirEstado(
    await anularItem(m, ana, cuenta.ordenId, cuenta.item.lomo!, {
      autorizacion: clave,
      motivo: 'Cliente se retiró',
    }),
    201,
    'Anular con clave en A (004, criterio 35)',
  );
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

type E = 'A' | 'B';

const rutaDe = (ruta: string) => ruta.replace('/reportes/', '');

const idsDeEmpresa = (e: E): string[] => {
  const empresa = m.empresa(e);
  const ids = [empresa.id, empresa.S1, empresa.S2, empresa.S3, empresa.S4 ?? ''];
  for (const p of Object.values(empresa.personas)) ids.push((p as unknown as { id: string }).id);
  ids.push((m.persona(e, 'admin') as { id: string }).id);
  return ids.filter((x) => x !== '' && x !== undefined);
};

/** Los identificadores y nombres propios de una empresa, que no deben aparecer en los reportes de la otra. */
function marcasDe(e: E): string[] {
  const otra: E = e === 'A' ? 'B' : 'A';
  const nombres = (x: E) =>
    Object.values(m.empresa(x).personas)
      .map((p) =>
        String((p as unknown as { respuesta?: { nombre?: unknown } }).respuesta?.nombre ?? ''),
      )
      .filter((n) => n !== '');
  const propios = nombres(e).filter(
    (n) => n.length > 3 && !nombres(otra).some((o) => o.includes(n) || n.includes(o)),
  );
  const marcas = [...idsDeEmpresa(e), ...propios];
  if (e === 'B') {
    marcas.push(
      ej.b.turno,
      ej.b.comprobante,
      ej.b.ordenAnulada,
      ej.b.itemAnulado,
      m.B.carta.lomo.id,
    );
  } else {
    marcas.push(
      ej.t1,
      ej.t2,
      ej.comprobanteT2,
      ej.ordenT2,
      ej.ordenDeLuis,
      ej.ordenDeMostrador,
      ...ej.comprobantesT1,
      ...ej.ordenesDeAna,
      m.A.carta.lomo.id,
    );
  }
  return marcas;
}

function sinMarcas(res: Res, marcas: readonly string[], contexto: string): void {
  const texto = JSON.stringify(res.body);
  for (const marca of marcas) {
    expect(texto.includes(marca), `${contexto} no debe traer ${marca}`).toBe(false);
  }
}

const pedirComo = async (
  e: E,
  quien: string,
  sucursal: Sucursal | null,
  ruta: string,
  consulta: Consulta = DIA,
): Promise<Res> => pedir(m.ctx, await m.tok(e, quien, sucursal), ruta, consulta);

const sinInstante = (cuerpo: unknown): unknown => ({
  ...(cuerpo as Record<string, unknown>),
  generadoEn: '',
});

// ------------------------------------------------------------------------------------------------
// Criterio 42 · nada de B
// ------------------------------------------------------------------------------------------------

describe('criterio 42 · nada de B en los reportes de A', () => {
  it('el resumen de A (Supervisor, Administrador por sucursal y consolidado) tiene los totales del ejemplo y nada de B', async () => {
    const supervisor = leer(
      await pedirComo('A', 'supervisor', 'S1', RUTAS_9A.resumen),
      reporteVentasSchema,
      'resumen de S1',
    );
    expect(supervisor.ventas.total).toBe('310.14');
    expect(supervisor.ventas.cantidad).toBe(5);
    const consolidado = leer(
      await pedirComo('A', 'admin', 'S1', RUTAS_9A.resumen),
      reporteVentasSchema,
      'consolidado de A',
    );
    expect(consolidado.ventas.total).toBe('379.34');
    expect(consolidado.ventas.cantidad).toBe(6);
    const s2 = leer(
      await pedirComo('A', 'admin', 'S1', RUTAS_9A.resumen, { ...DIA, sucursalId: m.A.S2 }),
      reporteVentasSchema,
      'S2 de A',
    );
    expect(s2.ventas.total).toBe('69.20');
    // Los 500.00 de B no están en ningún total de A.
    expect(consolidado.porDia.find((d) => d.dia === DIA_D)?.total).toBe('379.34');
  });

  it('ninguna de las cinco rutas de A trae identificadores, nombres, mozos, productos ni usuarios de B', async () => {
    const marcas = marcasDe('B');
    expect(marcas.length).toBeGreaterThan(10);
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      for (const [quien, sucursal, consulta] of [
        ['supervisor', 'S1', DIA],
        ['admin', 'S1', DIA],
        ['admin', 'S1', { ...DIA, sucursalId: m.A.S1 }],
        ['admin', 'S1', { ...DIA, sucursalId: m.A.S2 }],
        ['admin', 'S1', { desde: '2026-09-02', hasta: '2026-12-03' }],
      ] as const) {
        const res = await pedirComo('A', quien, sucursal, ruta, consulta);
        exigirEstado(res, 200, `${quien} en ${rutaDe(ruta)}`);
        sinMarcas(res, marcas, `${quien} en ${rutaDe(ruta)} ${JSON.stringify(consulta)}`);
      }
    }
  });

  it('el control de A trae su anulación y no la de B; los usuarios y el producto de B no aparecen', async () => {
    const r = leer(
      await pedirComo('A', 'admin', 'S1', RUTAS_9A.control),
      reporteControlSchema,
      'control de A',
    );
    expect(r.eventos).toHaveLength(1);
    expect(r.eventos[0]).toMatchObject({
      tipo: 'ANULACION_ITEM',
      solicitante: { tipo: 'PERSONA', id: m.persona('A', 'ana').id },
      autorizadoPor: { id: m.persona('A', 'carlos').id },
    });
    expect(r.totales.find((t) => t.tipo === 'ANULACION_ITEM')?.cantidad).toBe(1);
    expect(r.usuarios.map((u) => u.id).sort()).toEqual(
      [m.persona('A', 'ana').id, m.persona('A', 'carlos').id].sort(),
    );
    const productos = leer(
      await pedirComo('A', 'admin', 'S1', RUTAS_9A.productos),
      reporteProductosSchema,
      'productos de A',
    );
    // 500.00 de B son 17 Lomos y 2 Piscos: los Piscos de B no aparecen en A, los Lomos de A son los de A (8 de las cuatro C y 1 de mostrador).
    expect(productos.filas.find((f) => f.nombre === 'Pisco sour')).toBeUndefined();
    expect(productos.total).toBe('379.34');
  });

  it('con la sesión del Administrador de B, los reportes de B traen sus 500.00 y su anulación, y nada de A', async () => {
    const marcas = marcasDe('A');
    expect(marcas.length).toBeGreaterThan(10);
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      for (const [quien, consulta] of [
        ['admin', DIA],
        ['supervisor', DIA],
        ['admin', { ...DIA, sucursalId: m.B.S1 }],
      ] as const) {
        const res = await pedirComo('B', quien, 'S1', ruta, consulta);
        exigirEstado(res, 200, `B ${quien} en ${rutaDe(ruta)}`);
        sinMarcas(res, marcas, `B ${quien} en ${rutaDe(ruta)}`);
      }
    }
    const resumen = leer(
      await pedirComo('B', 'admin', 'S1', RUTAS_9A.resumen),
      reporteVentasSchema,
      'resumen de B',
    );
    expect(resumen.ventas.total).toBe('500.00');
    expect(resumen.ventas.cantidad).toBe(1);
    const control = leer(
      await pedirComo('B', 'admin', 'S1', RUTAS_9A.control),
      reporteControlSchema,
      'control de B',
    );
    expect(control.eventos).toHaveLength(1);
    expect(control.eventos[0]).toMatchObject({
      tipo: 'ANULACION_ITEM',
      solicitante: { tipo: 'PERSONA', id: m.persona('B', 'mozo').id },
      autorizadoPor: { id: m.persona('B', 'supervisor').id },
      motivo: 'Cliente de B se retiró',
    });
    const turnos = await pedirComo('B', 'admin', 'S1', RUTAS_9A.turnos);
    expect((turnos.body.turnos as Array<{ id: string }>).map((t) => t.id)).toEqual([ej.b.turno]);
    const productos = leer(
      await pedirComo('B', 'admin', 'S1', RUTAS_9A.productos),
      reporteProductosSchema,
      'productos de B',
    );
    expect(productos.filas.map((f) => [f.nombre, f.cantidad, f.importe])).toEqual([
      ['Lomo saltado', 17, '476.00'],
      ['Pisco sour', 2, '24.00'],
    ]);
    expect(productos.total).toBe('500.00');
    const mozos = await pedirComo('B', 'admin', 'S1', RUTAS_9A.mozos);
    expect(mozos.body.total).toBe('500.00');
    expect(mozos.body.filas).toEqual([
      {
        mozo: { id: m.persona('B', 'mozo').id, nombre: expect.any(String) },
        ordenes: 1,
        comprobantes: 1,
        total: '500.00',
      },
    ]);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 43 · ids de B
// ------------------------------------------------------------------------------------------------

describe('criterio 43 · ids de B', () => {
  it('un sucursalId de B responde 404 NO_ENCONTRADO en las cinco rutas, sin nada de B en el cuerpo', async () => {
    for (const ruta of TODAS_LAS_RUTAS_9A) {
      const res = await pedirComo('A', 'admin', 'S1', ruta, { ...DIA, sucursalId: m.B.S1 });
      expect({ estado: res.status, codigo: res.body?.codigo }, rutaDe(ruta)).toEqual({
        estado: 404,
        codigo: 'NO_ENCONTRADO',
      });
      sinMarcas(res, [m.B.S1, m.B.id], rutaDe(ruta));
    }
  });

  it('un usuarioId de B responde 200 vacío en el control de A', async () => {
    for (const usuarioId of [m.persona('B', 'mozo').id, m.persona('B', 'supervisor').id]) {
      const res = await pedirComo('A', 'admin', 'S1', RUTAS_9A.control, { ...DIA, usuarioId });
      const r = leer(res, reporteControlSchema, 'usuario de B');
      expect(r.eventos).toEqual([]);
      expect(r.siguiente).toBeNull();
      expect(r.totales.every((t) => t.cantidad === 0 && t.monto === '0.00')).toBe(true);
    }
  });

  it('un cursor de una consulta de B usado en A responde 400 DATOS_INVALIDOS', async () => {
    // B junta más de 50 eventos de control (ciclos de aplicar y quitar un descuento).
    const supervisorB = await m.tok('B', 'supervisor', 'S1');
    const mozoB = await m.tok('B', 'mozo', 'S1');
    const cuenta = await m.cuenta('B', 'S1', mozoB, [['lomo', 1]]);
    for (let i = 0; i < 27; i++) {
      const aplicar = await escribir(
        m.ctx,
        supervisorB,
        'post',
        `/cuentas/${cuenta.ordenId}/descuentos`,
        {
          id: randomUUID(),
          itemId: cuenta.item.lomo,
          tipo: 'PORCENTAJE',
          valor: '5.00',
          motivo: 'Cliente frecuente',
        },
      );
      exigirEstado(aplicar, 201, 'Aplicar descuento en B');
      exigirEstado(
        await api(
          m.ctx,
          supervisorB,
          'delete',
          `/cuentas/${cuenta.ordenId}/descuentos/${aplicar.body.id}`,
        ),
        204,
        'Quitar descuento en B',
      );
      m.ctx.reloj.avanzar(1000);
    }
    const primera = leer(
      await pedirComo('B', 'admin', 'S1', RUTAS_9A.control),
      reporteControlSchema,
      'primera página de B',
    );
    expect(primera.eventos).toHaveLength(50);
    const cursorDeB = primera.siguiente;
    expect(cursorDeB).not.toBeNull();
    for (const [quien, consulta] of [
      ['supervisor', { ...DIA, cursor: cursorDeB! }],
      ['admin', { ...DIA, cursor: cursorDeB! }],
      ['admin', { ...DIA, cursor: cursorDeB!, sucursalId: m.A.S1 }],
    ] as const) {
      const res = await pedirComo('A', quien, 'S1', RUTAS_9A.control, consulta);
      expect({ estado: res.status, codigo: res.body?.codigo }, quien).toEqual({
        estado: 400,
        codigo: 'DATOS_INVALIDOS',
      });
      sinMarcas(res, marcasDe('B'), 'cursor de B en A');
    }
    // El mismo cursor sí sirve en B.
    const segunda = await pedirComo('B', 'admin', 'S1', RUTAS_9A.control, {
      ...DIA,
      cursor: cursorDeB!,
    });
    exigirEstado(segunda, 200, 'El cursor de B en B');
  });

  it('el mismo UUID de orden en A y en B no mezcla filas: cada empresa ve solo su venta', async () => {
    const ordenComun = randomUUID();
    const turnoA = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
    const cuentaA = await m.cuentaConId(
      'A',
      'S3',
      await m.tok('A', 'supervisorS3', 'S3'),
      ordenComun,
      [['lomo', 1]],
    );
    const cobroA = await m.cobrarParte(cuentaA, await m.tok('A', 'cajeroS3', 'S3'), turnoA, {
      pagos: 'EFECTIVO',
    });
    const cuentaB = await m.cuentaConId('B', 'S1', await m.tok('B', 'mozo', 'S1'), ordenComun, [
      ['pisco', 1],
    ]);
    const cobroB = await m.cobrarParte(cuentaB, await m.tok('B', 'cajero', 'S1'), ej.b.turno, {
      pagos: 'EFECTIVO',
    });
    expect(cobroA.total).toBe('28.00');
    expect(cobroB.total).toBe('12.00');

    const productosA = leer(
      await pedirComo('A', 'supervisorS3', 'S3', RUTAS_9A.productos),
      reporteProductosSchema,
      'productos de S3',
    );
    expect(productosA.filas.map((f) => [f.nombre, f.cantidad, f.importe])).toEqual([
      ['Lomo saltado', 1, '28.00'],
    ]);
    const mozosA = await pedirComo('A', 'supervisorS3', 'S3', RUTAS_9A.mozos);
    exigirEstado(mozosA, 200, 'mozos de S3');
    expect(mozosA.body.filas).toHaveLength(1);
    expect(mozosA.body.filas[0]).toMatchObject({ ordenes: 1, comprobantes: 1, total: '28.00' });

    const productosB = leer(
      await pedirComo('B', 'admin', 'S1', RUTAS_9A.productos),
      reporteProductosSchema,
      'productos de B',
    );
    expect(productosB.filas.map((f) => [f.nombre, f.cantidad, f.importe])).toEqual([
      ['Lomo saltado', 17, '476.00'],
      ['Pisco sour', 3, '36.00'],
    ]);
    expect(productosB.total).toBe('512.00');
    const resumenB = leer(
      await pedirComo('B', 'admin', 'S1', RUTAS_9A.resumen),
      reporteVentasSchema,
      'resumen de B',
    );
    expect(resumenB.ventas.total).toBe('512.00');
    expect(resumenB.ventas.cantidad).toBe(2);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 44 · concurrencia entre empresas con un pool de 2 conexiones
// ------------------------------------------------------------------------------------------------

describe('criterio 44 · 100 peticiones alternando A y B con un pool de 2 conexiones', () => {
  it('cada respuesta trae solo datos de su empresa y los mismos totales que pedida de a una', async () => {
    const principales: Array<{ e: E; quien: string }> = [
      { e: 'A', quien: 'admin' },
      { e: 'B', quien: 'admin' },
      { e: 'A', quien: 'supervisor' },
      { e: 'B', quien: 'supervisor' },
    ];
    // Los tokens se abren antes (abrir una sesión no es parte de lo que se mide).
    for (const p of principales) await m.tok(p.e, p.quien, 'S1');
    // La base, de a una.
    const base = new Map<string, unknown>();
    for (const p of principales) {
      for (const ruta of TODAS_LAS_RUTAS_9A) {
        const res = await pedirComo(p.e, p.quien, 'S1', ruta);
        exigirEstado(res, 200, `${p.e} ${p.quien} en ${rutaDe(ruta)}`);
        base.set(`${p.e}:${p.quien}:${ruta}`, sinInstante(res.body));
      }
    }
    const marcasA = marcasDe('A');
    const marcasB = marcasDe('B');
    const pedidas = Array.from({ length: 100 }, (_, i) => {
      const p = principales[i % 4]!;
      const ruta = TODAS_LAS_RUTAS_9A[Math.floor(i / 4) % 5]!;
      return { ...p, ruta };
    });
    for (let lote = 0; lote < pedidas.length; lote += 25) {
      const respuestas = await Promise.all(
        pedidas.slice(lote, lote + 25).map(async (p) => ({
          p,
          res: await pedirComo(p.e, p.quien, 'S1', p.ruta),
        })),
      );
      for (const { p, res } of respuestas) {
        const nombre = `${p.e} ${p.quien} en ${rutaDe(p.ruta)}`;
        exigirEstado(res, 200, nombre);
        sinMarcas(res, p.e === 'A' ? marcasB : marcasA, nombre);
        expect(sinInstante(res.body), nombre).toEqual(base.get(`${p.e}:${p.quien}:${p.ruta}`));
      }
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 45 · sin SQL propio
// ------------------------------------------------------------------------------------------------

describe('criterio 45 · el módulo reportes no tiene SQL ni usa la conexión', () => {
  const RAIZ = join(__dirname, '../../src/modulos/reportes');

  function archivos(directorio: string): string[] {
    return readdirSync(directorio).flatMap((nombre) => {
      const ruta = join(directorio, nombre);
      return statSync(ruta).isDirectory() ? archivos(ruta) : [ruta];
    });
  }

  const sinComentarios = (texto: string): string =>
    texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('ningún fuente de apps/api/src/modulos/reportes/ contiene SQL ni usa la conexión', () => {
    const fuentes = archivos(RAIZ).filter((f) => /\.(ts|tsx|sql)$/.test(f));
    expect(fuentes.length).toBeGreaterThan(0);
    const prohibidos: Array<[string, RegExp]> = [
      ['SELECT', /\bSELECT\b/],
      ['INSERT INTO', /\bINSERT\s+INTO\b/],
      ['DELETE FROM', /\bDELETE\s+FROM\b/],
      ['UPDATE … SET', /\bUPDATE\s+\S+\s+SET\b/],
      ['.query(', /\.query\s*\(/],
      ['QueryTypes', /QueryTypes/],
      ['CONEXION_API', /CONEXION_API/],
      ['CONEXION_APARTE', /CONEXION_APARTE/],
      ['CONEXION_PLATAFORMA', /CONEXION_PLATAFORMA/],
      ['conexion', /\bconexion\b/i],
      ['sequelize', /sequelize/i],
    ];
    for (const archivo of fuentes) {
      const texto = sinComentarios(readFileSync(archivo, 'utf8'));
      for (const [nombre, patron] of prohibidos) {
        expect(patron.test(texto), `${archivo} contiene ${nombre}`).toBe(false);
      }
    }
  });
});
