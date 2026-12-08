// spec: 009-reportes (pruebas protegidas)
//
// Ronda 1 de ataque adversarial de 9a, falla F2 (009, criterios 26, 27, 28 y 29): un cobro en modo `TOTAL` o `ITEMS` con
// formato `CONSUMO` ("por consumo") caía entero en `sinDesglose`. Decisión del orquestador (plan.md, "Decisiones tras la
// ronda 1"): `sinDesglose` es solo para los cobros en partes `IGUALES` (criterio 27); en `TOTAL` e `ITEMS`, cada producto
// se atribuye con lo guardado (el neto por ítem de la parte) y el total de productos sigue cuadrando con el resumen.
//
// - Cuenta C (Lomo x2, Gaseosa, Bolsa x2, Mandarina) en `TOTAL` + `CONSUMO`: Lomo {2, "56.00"}, Gaseosa {1, "9.00"},
//   Mandarina {1, "3.00"}, Bolsa {2, "0.20"}, `sinDesglose` en cero, icbper "1.00", total "69.20".
// - `ITEMS` (1 Lomo) + `CONSUMO`: Lomo {1, "28.00"} y `sinDesglose` en cero; el resto de la cuenta también.
// - `agrupar=FAMILIA` con `CONSUMO` (criterio 28), descuento y cortesía por ítem (criterio 26), descuento por cuenta.
// - `IGUALES` sigue yendo a `sinDesglose` (criterio 27): la cuenta C en 2 partes iguales deja "68.00" y 2 comprobantes ahí
//   y la Bolsa {2, "0.20"} en su producto.
// - Propiedad (criterio 29): cobros al azar mezclando `DETALLADO` y `CONSUMO` en `TOTAL`, `ITEMS` e `IGUALES`: Σ filas +
//   sinDesglose + icbper = total = `ventas.total` del resumen.
//
// Lecturas de la especificación (valores esperados decididos aquí, no leídos de la implementación):
// - Todo ocurre en S3, que no tiene otras ventas: cada prueba compara la foto de antes y la de después (los cambios), y
//   la primera, además, el reporte entero (S3 empieza vacía).
// - Un descuento por ítem de 10 % sobre 2 Lomos deja 50.40 (28.00 x 2 menos 5.60) y 25.20 por unidad (ejemplo del
//   criterio 26 para 1 Lomo); una cortesía de 1 de 2 Gaseosas deja cantidad 1, cantidadCortesia 1 e importe 9.00.
// - Un descuento de 5 % por cuenta sobre Lomo + Gaseosa + Mandarina (28.00 + 9.00 + 3.00 = 40.00) cobra 38.00; repartido
//   en proporción da 26.60, 8.55 y 2.85 (los tres exactos). Lo guardado de cada producto no depende del formato del
//   comprobante: en `DETALLADO` y en `CONSUMO` el reporte de productos da lo mismo.
// - En la propiedad sin `IGUALES`, toda unidad pedida (cobrada o de cortesía) aparece en alguna fila: Σ (cantidad +
//   cantidadCortesia) del cambio es el total de unidades pedidas. Con `IGUALES`, `sinDesglose.comprobantes` crece como
//   máximo en 2 por cuenta cobrada en partes iguales.
import { randomUUID } from 'node:crypto';
import {
  reporteProductosSchema,
  reporteVentasSchema,
  type ReporteProductos,
} from '@restaurante/contratos';
import type { FormatoComprobante, ParteEntrada } from '@restaurante/dominio/caja';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  aleatorio,
  centimos,
  cerrarAdmin,
  DIA,
  elegir,
  entre,
  escribir,
  exigirEstado,
  leer,
  montoDe,
  Mundo,
  pedir,
  RUTAS_9A,
  sumarMontos,
  type Consulta,
  type Cuenta,
  type Libre,
  type NombreLinea,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

let m: Mundo;
let turno: string;

beforeAll(async () => {
  m = await Mundo.crear();
  turno = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

const supervisor = () => m.tok('A', 'supervisorS3', 'S3');
const cajero = () => m.tok('A', 'cajeroS3', 'S3');

async function productos(consulta: Consulta = DIA): Promise<ReporteProductos> {
  const res = await pedir(m.ctx, await supervisor(), RUTAS_9A.productos, consulta);
  return leer(res, reporteProductosSchema, `GET ${RUTAS_9A.productos}`);
}

async function ventasDelResumen(): Promise<{ total: string; cantidad: number }> {
  const res = await pedir(m.ctx, await supervisor(), RUTAS_9A.resumen, DIA);
  return leer(res, reporteVentasSchema, `GET ${RUTAS_9A.resumen}`).ventas;
}

interface Cambio {
  cantidad: number;
  cantidadCortesia: number;
  importe: string;
}
interface Cambios {
  filas: Record<string, Cambio>;
  sinDesglose: { comprobantes: number; importe: string };
  icbper: string;
  total: string;
}

/** Lo que cambió entre dos fotos del reporte (solo las filas que cambiaron), con los montos en céntimos exactos. */
function cambios(antes: ReporteProductos, despues: ReporteProductos): Cambios {
  const filas: Record<string, Cambio> = {};
  const nombres = new Set([...antes.filas, ...despues.filas].map((f) => f.nombre));
  for (const nombre of nombres) {
    const a = antes.filas.find((f) => f.nombre === nombre);
    const d = despues.filas.find((f) => f.nombre === nombre);
    const c: Cambio = {
      cantidad: (d?.cantidad ?? 0) - (a?.cantidad ?? 0),
      cantidadCortesia: (d?.cantidadCortesia ?? 0) - (a?.cantidadCortesia ?? 0),
      importe: montoDe(centimos(d?.importe ?? '0.00') - centimos(a?.importe ?? '0.00')),
    };
    if (c.cantidad !== 0 || c.cantidadCortesia !== 0 || c.importe !== '0.00') filas[nombre] = c;
  }
  return {
    filas,
    sinDesglose: {
      comprobantes: despues.sinDesglose.comprobantes - antes.sinDesglose.comprobantes,
      importe: montoDe(centimos(despues.sinDesglose.importe) - centimos(antes.sinDesglose.importe)),
    },
    icbper: montoDe(centimos(despues.icbper) - centimos(antes.icbper)),
    total: montoDe(centimos(despues.total) - centimos(antes.total)),
  };
}

const SIN_DESGLOSE_NUEVO = { comprobantes: 0, importe: '0.00' };
const fila = (cantidad: number, importe: string, cantidadCortesia = 0): Cambio => ({
  cantidad,
  cantidadCortesia,
  importe,
});

/** Σ filas + sinDesglose + icbper = total (criterio 29). */
function cuadra(r: ReporteProductos): void {
  expect(sumarMontos([...r.filas.map((f) => f.importe), r.sinDesglose.importe, r.icbper])).toBe(
    r.total,
  );
}

/** Cuenta de S3 con las líneas dadas (la abre el Supervisor de S3, que también opera el salón). */
async function cuentaDe(lineas: Array<[NombreLinea, number]>): Promise<Cuenta> {
  return m.cuenta('A', 'S3', await supervisor(), lineas);
}

async function descuento(cuenta: Cuenta, itemId: string | null, valor: string): Promise<void> {
  exigirEstado(
    await escribir(m.ctx, await supervisor(), 'post', `/cuentas/${cuenta.ordenId}/descuentos`, {
      id: randomUUID(),
      itemId,
      tipo: 'PORCENTAJE',
      valor,
      motivo: 'Cliente frecuente',
    }),
    201,
    'Descuento (006, criterios 38 y 39)',
  );
}

async function cortesia(cuenta: Cuenta, itemId: string, cantidad: number): Promise<void> {
  exigirEstado(
    await escribir(m.ctx, await supervisor(), 'post', `/cuentas/${cuenta.ordenId}/cortesias`, {
      id: randomUUID(),
      itemId,
      cantidad,
      motivo: 'Atención de la casa',
    }),
    201,
    'Cortesía (006, criterio 43)',
  );
}

/** Cobra una parte en efectivo y devuelve lo que cambió en el reporte de productos y el total cobrado. */
async function cobrarYMedir(
  cuenta: Cuenta,
  parte: ParteEntrada,
  formato: FormatoComprobante,
): Promise<Cambios & { cobrado: string }> {
  const antes = await productos();
  const r = await m.cobrarParte(cuenta, await cajero(), turno, {
    parte,
    formato,
    pagos: 'EFECTIVO',
  });
  const c = cambios(antes, await productos());
  return { ...c, cobrado: r.total };
}

// ------------------------------------------------------------------------------------------------
// Criterio 26 · TOTAL con formato CONSUMO
// ------------------------------------------------------------------------------------------------

describe('F2 · criterio 26 · una cuenta cobrada entera "por consumo" se atribuye a sus productos', () => {
  it('cuenta C en TOTAL + CONSUMO: Lomo {2, 56.00}, Gaseosa {1, 9.00}, Mandarina {1, 3.00}, Bolsa {2, 0.20}, sinDesglose en cero', async () => {
    const cuenta = await m.cuentaC('A', 'S3', await supervisor());
    const c = await cobrarYMedir(cuenta, { tipo: 'TOTAL' }, 'CONSUMO');
    expect(c.cobrado).toBe('69.20');
    expect(c.filas).toEqual({
      'Lomo saltado': fila(2, '56.00'),
      'Gaseosa 1 L': fila(1, '9.00'),
      Mandarina: fila(1, '3.00'),
      'Bolsa plástica': fila(2, '0.20'),
    });
    expect(c.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    expect(c.icbper).toBe('1.00');
    expect(c.total).toBe('69.20');

    // S3 empezaba vacía: el reporte entero es ese cobro, ordenado por importe.
    const r = await productos();
    expect(
      r.filas.map(({ nombre, cantidad, cantidadCortesia, importe }) => ({
        nombre,
        cantidad,
        cantidadCortesia,
        importe,
      })),
    ).toEqual([
      { nombre: 'Lomo saltado', cantidad: 2, cantidadCortesia: 0, importe: '56.00' },
      { nombre: 'Gaseosa 1 L', cantidad: 1, cantidadCortesia: 0, importe: '9.00' },
      { nombre: 'Mandarina', cantidad: 1, cantidadCortesia: 0, importe: '3.00' },
      { nombre: 'Bolsa plástica', cantidad: 2, cantidadCortesia: 0, importe: '0.20' },
    ]);
    expect(r.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    expect(r.icbper).toBe('1.00');
    expect(r.total).toBe('69.20');
    cuadra(r);
    expect(r.total).toBe((await ventasDelResumen()).total);
  });

  it('agrupar=FAMILIA con CONSUMO: la fila de la familia suma lo mismo que los productos y sinDesglose sigue en cero (criterio 28)', async () => {
    const cuenta = await m.cuentaC('A', 'S3', await supervisor());
    const antes = await productos({ ...DIA, agrupar: 'FAMILIA' });
    await m.cobrarParte(cuenta, await cajero(), turno, { formato: 'CONSUMO', pagos: 'EFECTIVO' });
    const despues = await productos({ ...DIA, agrupar: 'FAMILIA' });
    const c = cambios(antes, despues);
    expect(c.filas).toEqual({ Platos: fila(6, '68.20') });
    expect(c.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    expect(c.icbper).toBe('1.00');
    expect(c.total).toBe('69.20');
    cuadra(despues);

    const porProducto = await productos();
    expect(despues.total).toBe(porProducto.total);
    expect(despues.sinDesglose).toEqual(porProducto.sinDesglose);
    const suma = (r: ReporteProductos, campo: 'cantidad' | 'cantidadCortesia') =>
      r.filas.reduce((s, f) => s + f[campo], 0);
    expect(suma(despues, 'cantidad')).toBe(suma(porProducto, 'cantidad'));
    expect(suma(despues, 'cantidadCortesia')).toBe(suma(porProducto, 'cantidadCortesia'));
    expect(sumarMontos(despues.filas.map((f) => f.importe))).toBe(
      sumarMontos(porProducto.filas.map((f) => f.importe)),
    );
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 26 · ITEMS con formato CONSUMO
// ------------------------------------------------------------------------------------------------

describe('F2 · criterio 26 · una parte por ítems "por consumo" se atribuye a su producto', () => {
  it('1 Lomo de una cuenta de 2 Lomos y 1 Gaseosa en ITEMS + CONSUMO: Lomo {1, 28.00} y sinDesglose en cero; el resto de la cuenta también', async () => {
    const cuenta = await cuentaDe([
      ['lomo', 2],
      ['gaseosa', 1],
    ]);
    const primera = await cobrarYMedir(
      cuenta,
      { tipo: 'ITEMS', items: [{ itemId: cuenta.item.lomo!, cantidad: 1 }] },
      'CONSUMO',
    );
    expect(primera.cobrado).toBe('28.00');
    expect(primera.filas).toEqual({ 'Lomo saltado': fila(1, '28.00') });
    expect(primera.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    expect(primera.icbper).toBe('0.00');
    expect(primera.total).toBe('28.00');

    const resto = await cobrarYMedir(cuenta, { tipo: 'TOTAL' }, 'CONSUMO');
    expect(resto.cobrado).toBe('37.00');
    expect(resto.filas).toEqual({
      'Lomo saltado': fila(1, '28.00'),
      'Gaseosa 1 L': fila(1, '9.00'),
    });
    expect(resto.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    expect(resto.total).toBe('37.00');
    cuadra(await productos());
  });

  it('un descuento de 10 % sobre 2 Lomos cobrados de a uno "por consumo" deja 25.20 por unidad', async () => {
    const cuenta = await cuentaDe([['lomo', 2]]);
    await descuento(cuenta, cuenta.item.lomo!, '10.00');
    const primera = await cobrarYMedir(
      cuenta,
      { tipo: 'ITEMS', items: [{ itemId: cuenta.item.lomo!, cantidad: 1 }] },
      'CONSUMO',
    );
    expect(primera.filas).toEqual({ 'Lomo saltado': fila(1, '25.20') });
    expect(primera.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    expect(primera.total).toBe('25.20');
    const resto = await cobrarYMedir(cuenta, { tipo: 'TOTAL' }, 'CONSUMO');
    expect(resto.filas).toEqual({ 'Lomo saltado': fila(1, '25.20') });
    expect(resto.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    expect(resto.total).toBe('25.20');
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 26 · descuentos y cortesías con CONSUMO
// ------------------------------------------------------------------------------------------------

describe('F2 · criterio 26 · descuentos y cortesías no dependen del formato del comprobante', () => {
  const lineas: Array<[NombreLinea, number]> = [
    ['lomo', 2],
    ['gaseosa', 2],
    ['mandarina', 1],
  ];

  async function conDescuentoYCortesia(formato: FormatoComprobante) {
    const cuenta = await cuentaDe(lineas);
    await descuento(cuenta, cuenta.item.lomo!, '10.00');
    await cortesia(cuenta, cuenta.item.gaseosa!, 1);
    return cobrarYMedir(cuenta, { tipo: 'TOTAL' }, formato);
  }

  it('descuento de 10 % en 2 Lomos y cortesía de 1 de 2 Gaseosas: Lomo {2, 50.40}, Gaseosa {1 y 1 de cortesía, 9.00}, Mandarina {1, 3.00}, igual en DETALLADO y en CONSUMO', async () => {
    const esperadas = {
      'Lomo saltado': fila(2, '50.40'),
      'Gaseosa 1 L': fila(1, '9.00', 1),
      Mandarina: fila(1, '3.00'),
    };
    const detallado = await conDescuentoYCortesia('DETALLADO');
    expect(detallado.filas).toEqual(esperadas);
    expect(detallado.total).toBe('62.40');
    expect(detallado.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);

    const consumo = await conDescuentoYCortesia('CONSUMO');
    expect(consumo.filas).toEqual(esperadas);
    expect(consumo.total).toBe('62.40');
    expect(consumo.cobrado).toBe('62.40');
    expect(consumo.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    expect(consumo.icbper).toBe('0.00');
    cuadra(await productos());
  });

  it('un descuento de 5 % por cuenta (Lomo + Gaseosa + Mandarina = 38.00): lo mismo por producto en DETALLADO y en CONSUMO', async () => {
    const cobrarConDescuentoDeCuenta = async (formato: FormatoComprobante) => {
      const cuenta = await cuentaDe([
        ['lomo', 1],
        ['gaseosa', 1],
        ['mandarina', 1],
      ]);
      await descuento(cuenta, null, '5.00');
      return cobrarYMedir(cuenta, { tipo: 'TOTAL' }, formato);
    };
    const esperadas = {
      'Lomo saltado': fila(1, '26.60'),
      'Gaseosa 1 L': fila(1, '8.55'),
      Mandarina: fila(1, '2.85'),
    };
    const detallado = await cobrarConDescuentoDeCuenta('DETALLADO');
    expect(detallado.filas).toEqual(esperadas);
    expect(detallado.total).toBe('38.00');
    const consumo = await cobrarConDescuentoDeCuenta('CONSUMO');
    expect(consumo.filas).toEqual(esperadas);
    expect(consumo.total).toBe('38.00');
    expect(consumo.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    cuadra(await productos());
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 27 · IGUALES sigue en sinDesglose
// ------------------------------------------------------------------------------------------------

describe('F2 · criterio 27 · las partes iguales siguen yendo a sinDesglose', () => {
  it('la cuenta C en 2 partes iguales deja 68.00 y 2 comprobantes en sinDesglose; Lomo, Gaseosa y Mandarina no cambian y la Bolsa {2, 0.20} va a su producto', async () => {
    const cuenta = await m.cuentaC('A', 'S3', await supervisor());
    const primera = await cobrarYMedir(cuenta, { tipo: 'IGUALES', partesRestantes: 2 }, 'CONSUMO');
    const segunda = await cobrarYMedir(cuenta, { tipo: 'IGUALES', partesRestantes: 1 }, 'CONSUMO');
    expect(sumarMontos([primera.cobrado, segunda.cobrado])).toBe('69.20');

    expect(primera.sinDesglose.comprobantes).toBe(1);
    expect(segunda.sinDesglose.comprobantes).toBe(1);
    expect(sumarMontos([primera.sinDesglose.importe, segunda.sinDesglose.importe])).toBe('68.00');
    const bolsas = [primera, segunda].map((c) => c.filas['Bolsa plástica']);
    expect(bolsas.every((b) => b !== undefined)).toBe(true);
    expect(bolsas.reduce((s, b) => s + b!.cantidad, 0)).toBe(2);
    expect(sumarMontos(bolsas.map((b) => b!.importe))).toBe('0.20');
    for (const c of [primera, segunda]) {
      expect(Object.keys(c.filas)).toEqual(['Bolsa plástica']);
    }
    const r = await productos();
    cuadra(r);
    expect(r.total).toBe((await ventasDelResumen()).total);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 29 · propiedad con cobros al azar, DETALLADO y CONSUMO mezclados
// ------------------------------------------------------------------------------------------------

const PRODUCTOS_AL_AZAR: Array<[NombreLinea, number]> = [
  ['lomo', 3],
  ['gaseosa', 3],
  ['bolsa', 3],
  ['mandarina', 2],
  ['tostada', 2],
  ['pisco', 2],
];

type Modo = 'TOTAL' | 'ITEMS' | 'IGUALES';

interface VentaMixta {
  total: string;
  unidades: number;
  iguales: boolean;
}

/**
 * Una cuenta al azar de S3 (1 a 4 productos, a veces con descuento por ítem, cortesía y descuento por cuenta) cobrada en
 * el modo y el formato pedidos: `TOTAL` entera; `ITEMS` una unidad y el resto con el mismo formato; `IGUALES` en dos partes
 * (siempre `CONSUMO`).
 */
async function ventaMixta(
  rng: () => number,
  modo: Modo,
  formato: FormatoComprobante,
): Promise<VentaMixta> {
  const elegidos = PRODUCTOS_AL_AZAR.filter(() => rng() < 0.5);
  if (elegidos.length === 0) elegidos.push(['lomo', 3]);
  const lineas = elegidos.map(([n, max]) => [n, entre(rng, 1, max)] as [NombreLinea, number]);
  const unidades = lineas.reduce((s, [, n]) => s + n, 0);
  const cuenta = await cuentaDe(lineas);
  if (cuenta.item.lomo && rng() < 0.4) {
    await descuento(cuenta, cuenta.item.lomo, rng() < 0.5 ? '10.00' : '15.00');
  }
  for (const nombre of ['gaseosa', 'mandarina', 'tostada', 'pisco'] as const) {
    if (cuenta.item[nombre] && rng() < 0.3) {
      await cortesia(cuenta, cuenta.item[nombre]!, 1);
      break;
    }
  }
  if (rng() < 0.25) await descuento(cuenta, null, '5.00');

  const cobrador = await cajero();
  let total = 0n;
  const cobrarUna = async (parte: ParteEntrada, f: FormatoComprobante): Promise<boolean> => {
    const r = await m.cobrarParte(cuenta, cobrador, turno, {
      parte,
      formato: f,
      tipo: 'BOLETA',
      pagos: 'AL_AZAR',
      rng,
    });
    total += centimos(r.total);
    return (r.cuerpo.cuenta as Libre).estado === 'CERRADA';
  };
  const vista = await m.vistaDeCuenta(cobrador, cuenta.ordenId);
  const cobrable = vista.lineas.filter(
    (l) => l.cantidad - l.cantidadCortesia - l.cantidadFacturada > 0,
  );
  const totalDeLaCuenta = await m.totalDeParte(cobrador, cuenta.ordenId, { tipo: 'TOTAL' });
  let iguales = false;
  if (modo === 'IGUALES' && cobrable.length > 0 && centimos(totalDeLaCuenta) >= 100n) {
    await cobrarUna({ tipo: 'IGUALES', partesRestantes: 2 }, 'CONSUMO');
    await cobrarUna({ tipo: 'IGUALES', partesRestantes: 1 }, 'CONSUMO');
    iguales = true;
  } else if (modo === 'ITEMS' && cobrable.length > 0 && centimos(totalDeLaCuenta) >= 100n) {
    const una = elegir(rng, cobrable);
    const cerrada = await cobrarUna(
      { tipo: 'ITEMS', items: [{ itemId: una.itemId, cantidad: 1 }] },
      formato,
    );
    if (!cerrada) await cobrarUna({ tipo: 'TOTAL' }, formato);
  } else {
    await cobrarUna({ tipo: 'TOTAL' }, formato);
  }
  return { total: montoDe(total), unidades, iguales };
}

describe('F2 · criterio 29 · cuadre con cobros al azar mezclando DETALLADO y CONSUMO', () => {
  it('TOTAL e ITEMS, en DETALLADO y en CONSUMO: nada va a sinDesglose, cada unidad pedida está en una fila y Σ filas + icbper = total = ventas.total', async () => {
    const rng = aleatorio(20291);
    const antes = await productos();
    const ventasAntes = await ventasDelResumen();
    const ciclo: Array<[Modo, FormatoComprobante]> = [
      ['TOTAL', 'CONSUMO'],
      ['ITEMS', 'CONSUMO'],
      ['TOTAL', 'DETALLADO'],
      ['ITEMS', 'DETALLADO'],
    ];
    let cobrado = 0n;
    let unidades = 0;
    for (let i = 0; i < 8; i++) {
      const [modo, formato] = ciclo[i % ciclo.length]!;
      const v = await ventaMixta(rng, modo, formato);
      cobrado += centimos(v.total);
      unidades += v.unidades;
    }
    const despues = await productos();
    const c = cambios(antes, despues);
    expect(c.sinDesglose).toEqual(SIN_DESGLOSE_NUEVO);
    expect(c.total).toBe(montoDe(cobrado));
    expect(Object.values(c.filas).reduce((s, f) => s + f.cantidad + f.cantidadCortesia, 0)).toBe(
      unidades,
    );
    cuadra(despues);
    const ventas = await ventasDelResumen();
    expect(despues.total).toBe(ventas.total);
    expect(ventas.total).toBe(montoDe(centimos(ventasAntes.total) + cobrado));
    const familias = await productos({ ...DIA, agrupar: 'FAMILIA' });
    cuadra(familias);
    expect(familias.total).toBe(ventas.total);
    expect(familias.sinDesglose).toEqual(despues.sinDesglose);
  });

  it('TOTAL, ITEMS e IGUALES mezclados: solo las partes iguales van a sinDesglose y Σ filas + sinDesglose + icbper = total = ventas.total', async () => {
    const rng = aleatorio(30292);
    const antes = await productos();
    const ciclo: Array<[Modo, FormatoComprobante]> = [
      ['IGUALES', 'CONSUMO'],
      ['TOTAL', 'CONSUMO'],
      ['ITEMS', 'CONSUMO'],
      ['TOTAL', 'DETALLADO'],
    ];
    let cobrado = 0n;
    let igualesCobradas = 0;
    for (let i = 0; i < 8; i++) {
      const [modo, formato] = ciclo[i % ciclo.length]!;
      const v = await ventaMixta(rng, modo, formato);
      cobrado += centimos(v.total);
      if (v.iguales) igualesCobradas++;
    }
    expect(
      igualesCobradas,
      'la propiedad necesita al menos una cuenta en partes iguales',
    ).toBeGreaterThan(0);
    const despues = await productos();
    const c = cambios(antes, despues);
    expect(c.total).toBe(montoDe(cobrado));
    expect(c.sinDesglose.comprobantes).toBeGreaterThan(0);
    expect(c.sinDesglose.comprobantes).toBeLessThanOrEqual(2 * igualesCobradas);
    cuadra(despues);
    const ventas = await ventasDelResumen();
    expect(despues.total).toBe(ventas.total);
    const familias = await productos({ ...DIA, agrupar: 'FAMILIA' });
    cuadra(familias);
    expect(familias.total).toBe(ventas.total);
    expect(familias.sinDesglose).toEqual(despues.sinDesglose);
    expect(sumarMontos(familias.filas.map((f) => f.importe))).toBe(
      sumarMontos(despues.filas.map((f) => f.importe)),
    );
  });
});
