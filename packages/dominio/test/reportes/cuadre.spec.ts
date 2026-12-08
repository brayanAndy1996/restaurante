// spec: 009-reportes (pruebas protegidas)
//
// P3a · Cuadre de montos de los reportes de ventas (reglas puras), criterios 14, 15 y 17 de `spec.md`:
// - `sumarMontosPorClave`: suma con `decimal.js` los montos de las filas que comparten clave (mapa en el orden de la
//   primera aparición, montos de 2 decimales, vacío sin filas);
// - `combinarVentas`: suma campo a campo dos resúmenes (el consolidado y los desgloses): montos a 2 decimales sin coma
//   flotante, cantidades enteras, `porTipo` en el orden de `TIPOS_COMPROBANTE` (solo los que tienen alguno), `porMedio`
//   con los cinco medios en el orden de `MEDIOS_PAGO`, `porDia` ordenado por día, `porTipoOrden` y `porCanal` con todos
//   los valores del catálogo y `ventasNetas` = `ventas.total` − `notasCredito.total`; no modifica las entradas.
// Ejemplos de "Datos de ejemplo" (S1 `"310.14"` + S2 `"69.20"` = `"379.34"`, EFECTIVO 3 / `"171.70"`, vueltos `"48.30"`) y
// propiedades con semilla fija (conmutativa, asociativa, neutro, igual a la suma exacta en céntimos).
// Hoy falla por "No implementado": las dos funciones lanzan `Error('No implementado')`.
import { describe, expect, it } from 'vitest';
import { CANALES_ORDEN, MEDIOS_PAGO, TIPOS_COMPROBANTE, TIPOS_ORDEN } from '../../src';
import { combinarVentas, sumarMontosPorClave, type ResumenDeVentas } from '../../src/reportes';

type Tipo = (typeof TIPOS_COMPROBANTE)[number];
type Medio = (typeof MEDIOS_PAGO)[number];
type TipoOrden = (typeof TIPOS_ORDEN)[number];
type Canal = (typeof CANALES_ORDEN)[number];

// ---------------------------------------------------------------------------------------------
// Montos exactos: céntimos enteros (BigInt) para armar las entradas y para calcular lo esperado
// ---------------------------------------------------------------------------------------------

const texto = (centimos: bigint): string => {
  const negativo = centimos < 0n;
  const abs = negativo ? -centimos : centimos;
  const enteros = (abs / 100n).toString();
  const decimales = (abs % 100n).toString().padStart(2, '0');
  return `${negativo ? '-' : ''}${enteros}.${decimales}`;
};

const DOS_DECIMALES = /^-?\d+\.\d{2}$/;

function mulberry32(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// Un resumen "crudo" (céntimos) y su paso a la forma de `ResumenDeVentas` en su orden canónico
// ---------------------------------------------------------------------------------------------

interface Crudo {
  total: bigint;
  cantidad: number;
  tipo: Record<Tipo, { c: number; t: bigint }>;
  medio: Record<Medio, { c: number; m: bigint }>;
  descuentos: bigint;
  cortesias: bigint;
  igv: bigint;
  icbper: bigint;
  redondeos: bigint;
  vueltos: bigint;
  simulados: { c: number; t: bigint };
  nc: { c: number; t: bigint; d: bigint };
  dia: Map<string, { c: number; t: bigint }>;
  orden: Record<TipoOrden, { c: number; t: bigint }>;
  canal: Record<Canal, { c: number; t: bigint }>;
}

const porClave = <K extends string, V>(claves: readonly K[], valor: (k: K) => V): Record<K, V> =>
  Object.fromEntries(claves.map((k) => [k, valor(k)])) as Record<K, V>;

function crudoVacio(): Crudo {
  return {
    total: 0n,
    cantidad: 0,
    tipo: porClave(TIPOS_COMPROBANTE, () => ({ c: 0, t: 0n })),
    medio: porClave(MEDIOS_PAGO, () => ({ c: 0, m: 0n })),
    descuentos: 0n,
    cortesias: 0n,
    igv: 0n,
    icbper: 0n,
    redondeos: 0n,
    vueltos: 0n,
    simulados: { c: 0, t: 0n },
    nc: { c: 0, t: 0n, d: 0n },
    dia: new Map(),
    orden: porClave(TIPOS_ORDEN, () => ({ c: 0, t: 0n })),
    canal: porClave(CANALES_ORDEN, () => ({ c: 0, t: 0n })),
  };
}

function aResumen(x: Crudo): ResumenDeVentas {
  return {
    ventas: {
      total: texto(x.total),
      cantidad: x.cantidad,
      porTipo: TIPOS_COMPROBANTE.filter((t) => x.tipo[t].c > 0).map((tipo) => ({
        tipo,
        cantidad: x.tipo[tipo].c,
        total: texto(x.tipo[tipo].t),
      })),
      porMedio: MEDIOS_PAGO.map((medio) => ({
        medio,
        cantidad: x.medio[medio].c,
        monto: texto(x.medio[medio].m),
      })),
      descuentos: texto(x.descuentos),
      cortesias: texto(x.cortesias),
      igv: texto(x.igv),
      icbper: texto(x.icbper),
      redondeos: texto(x.redondeos),
      vueltos: texto(x.vueltos),
    },
    simulados: { cantidad: x.simulados.c, total: texto(x.simulados.t) },
    notasCredito: { cantidad: x.nc.c, total: texto(x.nc.t), devuelto: texto(x.nc.d) },
    ventasNetas: texto(x.total - x.nc.t),
    porDia: [...x.dia.keys()]
      .sort()
      .map((dia) => ({ dia, cantidad: x.dia.get(dia)!.c, total: texto(x.dia.get(dia)!.t) })),
    porTipoOrden: TIPOS_ORDEN.map((tipo) => ({
      tipo,
      cantidad: x.orden[tipo].c,
      total: texto(x.orden[tipo].t),
    })),
    porCanal: CANALES_ORDEN.map((canal) => ({
      canal,
      cantidad: x.canal[canal].c,
      total: texto(x.canal[canal].t),
    })),
  };
}

function sumaCruda(a: Crudo, b: Crudo): Crudo {
  const r = crudoVacio();
  r.total = a.total + b.total;
  r.cantidad = a.cantidad + b.cantidad;
  for (const t of TIPOS_COMPROBANTE) {
    r.tipo[t] = { c: a.tipo[t].c + b.tipo[t].c, t: a.tipo[t].t + b.tipo[t].t };
  }
  for (const m of MEDIOS_PAGO) {
    r.medio[m] = { c: a.medio[m].c + b.medio[m].c, m: a.medio[m].m + b.medio[m].m };
  }
  r.descuentos = a.descuentos + b.descuentos;
  r.cortesias = a.cortesias + b.cortesias;
  r.igv = a.igv + b.igv;
  r.icbper = a.icbper + b.icbper;
  r.redondeos = a.redondeos + b.redondeos;
  r.vueltos = a.vueltos + b.vueltos;
  r.simulados = { c: a.simulados.c + b.simulados.c, t: a.simulados.t + b.simulados.t };
  r.nc = { c: a.nc.c + b.nc.c, t: a.nc.t + b.nc.t, d: a.nc.d + b.nc.d };
  for (const dia of new Set([...a.dia.keys(), ...b.dia.keys()])) {
    const x = a.dia.get(dia) ?? { c: 0, t: 0n };
    const y = b.dia.get(dia) ?? { c: 0, t: 0n };
    r.dia.set(dia, { c: x.c + y.c, t: x.t + y.t });
  }
  for (const t of TIPOS_ORDEN) {
    r.orden[t] = { c: a.orden[t].c + b.orden[t].c, t: a.orden[t].t + b.orden[t].t };
  }
  for (const c of CANALES_ORDEN) {
    r.canal[c] = { c: a.canal[c].c + b.canal[c].c, t: a.canal[c].t + b.canal[c].t };
  }
  return r;
}

/** Hasta 4 × 10^15 céntimos (4 × 10^13 soles): dos sumandos ya pasan de 2^53 y la coma flotante pierde céntimos. */
function centimosAlAzar(rng: () => number): bigint {
  const grande = rng() < 0.5;
  const magnitud = grande ? 4_000_000_000_000_000 : 1_000_000;
  return BigInt(Math.floor(rng() * magnitud));
}

const DIAS = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'];

function crudoAlAzar(rng: () => number): Crudo {
  const x = crudoVacio();
  for (const t of TIPOS_COMPROBANTE) {
    if (rng() < 0.7) {
      x.tipo[t] = { c: 1 + Math.floor(rng() * 5), t: centimosAlAzar(rng) };
    }
  }
  x.cantidad = TIPOS_COMPROBANTE.reduce((s, t) => s + x.tipo[t].c, 0);
  x.total = TIPOS_COMPROBANTE.reduce((s, t) => s + x.tipo[t].t, 0n);
  for (const m of MEDIOS_PAGO) {
    x.medio[m] = { c: Math.floor(rng() * 6), m: centimosAlAzar(rng) };
  }
  x.descuentos = centimosAlAzar(rng);
  x.cortesias = centimosAlAzar(rng);
  x.igv = centimosAlAzar(rng);
  x.icbper = centimosAlAzar(rng);
  x.redondeos = BigInt(Math.floor(rng() * 10));
  x.vueltos = centimosAlAzar(rng);
  x.simulados = { c: Math.floor(rng() * 4), t: centimosAlAzar(rng) };
  x.nc = { c: Math.floor(rng() * 4), t: centimosAlAzar(rng), d: centimosAlAzar(rng) };
  for (const dia of DIAS) {
    if (rng() < 0.5) x.dia.set(dia, { c: 1 + Math.floor(rng() * 9), t: centimosAlAzar(rng) });
  }
  for (const t of TIPOS_ORDEN) x.orden[t] = { c: Math.floor(rng() * 5), t: centimosAlAzar(rng) };
  for (const c of CANALES_ORDEN) x.canal[c] = { c: Math.floor(rng() * 5), t: centimosAlAzar(rng) };
  return x;
}

function congelar<T>(valor: T): T {
  if (typeof valor === 'object' && valor !== null) {
    for (const v of Object.values(valor)) congelar(v);
    Object.freeze(valor);
  }
  return valor;
}

/** Todo monto de una respuesta es texto con 2 decimales y toda cantidad un entero. */
function exigirFormato(r: ResumenDeVentas): void {
  const montos = [
    r.ventas.total,
    r.ventas.descuentos,
    r.ventas.cortesias,
    r.ventas.igv,
    r.ventas.icbper,
    r.ventas.redondeos,
    r.ventas.vueltos,
    r.simulados.total,
    r.notasCredito.total,
    r.notasCredito.devuelto,
    r.ventasNetas,
    ...r.ventas.porTipo.map((x) => x.total),
    ...r.ventas.porMedio.map((x) => x.monto),
    ...r.porDia.map((x) => x.total),
    ...r.porTipoOrden.map((x) => x.total),
    ...r.porCanal.map((x) => x.total),
  ];
  for (const m of montos) expect(m, m).toMatch(DOS_DECIMALES);
  const cantidades = [
    r.ventas.cantidad,
    r.simulados.cantidad,
    r.notasCredito.cantidad,
    ...r.ventas.porTipo.map((x) => x.cantidad),
    ...r.ventas.porMedio.map((x) => x.cantidad),
    ...r.porDia.map((x) => x.cantidad),
    ...r.porTipoOrden.map((x) => x.cantidad),
    ...r.porCanal.map((x) => x.cantidad),
  ];
  for (const c of cantidades) expect(Number.isInteger(c), String(c)).toBe(true);
}

// ---------------------------------------------------------------------------------------------
// Los ejemplos de "Datos de ejemplo": S1 (turno T1) y S2 (turno T2) del día D
// ---------------------------------------------------------------------------------------------

const S1: ResumenDeVentas = {
  ventas: {
    total: '310.14',
    cantidad: 5,
    porTipo: [{ tipo: 'BOLETA', cantidad: 5, total: '310.14' }],
    porMedio: [
      { medio: 'EFECTIVO', cantidad: 2, monto: '102.50' },
      { medio: 'TARJETA_CREDITO', cantidad: 1, monto: '69.20' },
      { medio: 'TARJETA_DEBITO', cantidad: 1, monto: '40.00' },
      { medio: 'YAPE', cantidad: 1, monto: '29.20' },
      { medio: 'PLIN', cantidad: 1, monto: '69.20' },
    ],
    descuentos: '0.00',
    cortesias: '0.00',
    igv: '44.84',
    icbper: '4.00',
    redondeos: '0.04',
    vueltos: '47.50',
  },
  simulados: { cantidad: 0, total: '0.00' },
  notasCredito: { cantidad: 0, total: '0.00', devuelto: '0.00' },
  ventasNetas: '310.14',
  porDia: [{ dia: '2026-12-03', cantidad: 5, total: '310.14' }],
  porTipoOrden: [
    { tipo: 'MESA', cantidad: 4, total: '276.80' },
    { tipo: 'MOSTRADOR', cantidad: 1, total: '33.34' },
    { tipo: 'PARA_LLEVAR', cantidad: 0, total: '0.00' },
    { tipo: 'DELIVERY', cantidad: 0, total: '0.00' },
  ],
  porCanal: [
    { canal: 'SALON', cantidad: 5, total: '310.14' },
    { canal: 'WEB', cantidad: 0, total: '0.00' },
    { canal: 'TELEFONO', cantidad: 0, total: '0.00' },
  ],
};

const S2: ResumenDeVentas = {
  ventas: {
    total: '69.20',
    cantidad: 1,
    porTipo: [{ tipo: 'BOLETA', cantidad: 1, total: '69.20' }],
    porMedio: [
      { medio: 'EFECTIVO', cantidad: 1, monto: '69.20' },
      { medio: 'TARJETA_CREDITO', cantidad: 0, monto: '0.00' },
      { medio: 'TARJETA_DEBITO', cantidad: 0, monto: '0.00' },
      { medio: 'YAPE', cantidad: 0, monto: '0.00' },
      { medio: 'PLIN', cantidad: 0, monto: '0.00' },
    ],
    descuentos: '0.00',
    cortesias: '0.00',
    igv: '0.00',
    icbper: '1.00',
    redondeos: '0.00',
    vueltos: '0.80',
  },
  simulados: { cantidad: 0, total: '0.00' },
  notasCredito: { cantidad: 0, total: '0.00', devuelto: '0.00' },
  ventasNetas: '69.20',
  porDia: [{ dia: '2026-12-03', cantidad: 1, total: '69.20' }],
  porTipoOrden: [
    { tipo: 'MESA', cantidad: 1, total: '69.20' },
    { tipo: 'MOSTRADOR', cantidad: 0, total: '0.00' },
    { tipo: 'PARA_LLEVAR', cantidad: 0, total: '0.00' },
    { tipo: 'DELIVERY', cantidad: 0, total: '0.00' },
  ],
  porCanal: [
    { canal: 'SALON', cantidad: 1, total: '69.20' },
    { canal: 'WEB', cantidad: 0, total: '0.00' },
    { canal: 'TELEFONO', cantidad: 0, total: '0.00' },
  ],
};

describe('combinarVentas · el ejemplo del consolidado (criterio 17)', () => {
  it('S1 `"310.14"` + S2 `"69.20"` da `"379.34"`, 6 comprobantes, EFECTIVO 3 con `"171.70"` y vueltos `"48.30"`', () => {
    const r = combinarVentas(S1, S2);
    expect(r.ventas.total).toBe('379.34');
    expect(r.ventas.cantidad).toBe(6);
    expect(r.ventas.porTipo).toEqual([{ tipo: 'BOLETA', cantidad: 6, total: '379.34' }]);
    expect(r.ventas.porMedio).toEqual([
      { medio: 'EFECTIVO', cantidad: 3, monto: '171.70' },
      { medio: 'TARJETA_CREDITO', cantidad: 1, monto: '69.20' },
      { medio: 'TARJETA_DEBITO', cantidad: 1, monto: '40.00' },
      { medio: 'YAPE', cantidad: 1, monto: '29.20' },
      { medio: 'PLIN', cantidad: 1, monto: '69.20' },
    ]);
    expect(r.ventas).toMatchObject({
      descuentos: '0.00',
      cortesias: '0.00',
      igv: '44.84',
      icbper: '5.00',
      redondeos: '0.04',
      vueltos: '48.30',
    });
    expect(r.ventasNetas).toBe('379.34');
    expect(r.porDia).toEqual([{ dia: '2026-12-03', cantidad: 6, total: '379.34' }]);
    expect(r.porTipoOrden).toEqual([
      { tipo: 'MESA', cantidad: 5, total: '346.00' },
      { tipo: 'MOSTRADOR', cantidad: 1, total: '33.34' },
      { tipo: 'PARA_LLEVAR', cantidad: 0, total: '0.00' },
      { tipo: 'DELIVERY', cantidad: 0, total: '0.00' },
    ]);
    expect(r.porCanal).toEqual([
      { canal: 'SALON', cantidad: 6, total: '379.34' },
      { canal: 'WEB', cantidad: 0, total: '0.00' },
      { canal: 'TELEFONO', cantidad: 0, total: '0.00' },
    ]);
    exigirFormato(r);
  });

  it('cuadra por medio de pago: Σ porMedio + redondeos = total y Σ porTipo = total (criterio 14)', () => {
    const r = combinarVentas(S1, S2);
    const medios = r.ventas.porMedio.reduce((s, m) => s + BigInt(m.monto.replace('.', '')), 0n);
    expect(medios + BigInt(r.ventas.redondeos.replace('.', ''))).toBe(
      BigInt(r.ventas.total.replace('.', '')),
    );
    const tipos = r.ventas.porTipo.reduce((s, m) => s + BigInt(m.total.replace('.', '')), 0n);
    expect(tipos).toBe(BigInt(r.ventas.total.replace('.', '')));
  });

  it('simulados, notas de crédito y devuelto se suman; las ventas netas son total menos notas', () => {
    const a: ResumenDeVentas = {
      ...S1,
      simulados: { cantidad: 5, total: '310.14' },
      notasCredito: { cantidad: 1, total: '28.00', devuelto: '28.00' },
      ventasNetas: '282.14',
    };
    const b: ResumenDeVentas = {
      ...S2,
      simulados: { cantidad: 1, total: '69.20' },
      notasCredito: { cantidad: 2, total: '9.00', devuelto: '8.90' },
      ventasNetas: '60.20',
    };
    const r = combinarVentas(a, b);
    expect(r.simulados).toEqual({ cantidad: 6, total: '379.34' });
    expect(r.notasCredito).toEqual({ cantidad: 3, total: '37.00', devuelto: '36.90' });
    expect(r.ventasNetas).toBe('342.34');
  });

  it('las ventas netas pueden quedar negativas (notas de un día sin ventas)', () => {
    const solo: ResumenDeVentas = {
      ...S2,
      ventas: { ...S2.ventas, total: '10.00' },
      notasCredito: { cantidad: 1, total: '25.50', devuelto: '0.00' },
      ventasNetas: '-15.50',
    };
    const vacio = aResumen(crudoVacio());
    expect(combinarVentas(solo, vacio).ventasNetas).toBe('-15.50');
    expect(combinarVentas(vacio, solo).ventasNetas).toBe('-15.50');
  });
});

describe('combinarVentas · orden y catálogos de la salida', () => {
  it('`porTipo` sale en el orden de TIPOS_COMPROBANTE y solo con los tipos que tienen alguno', () => {
    const soloFactura = aResumen(crudoVacio());
    soloFactura.ventas.porTipo = [{ tipo: 'FACTURA', cantidad: 2, total: '200.00' }];
    soloFactura.ventas.total = '200.00';
    soloFactura.ventas.cantidad = 2;
    soloFactura.ventasNetas = '200.00';
    const soloBoleta = aResumen(crudoVacio());
    soloBoleta.ventas.porTipo = [{ tipo: 'BOLETA', cantidad: 1, total: '50.00' }];
    soloBoleta.ventas.total = '50.00';
    soloBoleta.ventas.cantidad = 1;
    soloBoleta.ventasNetas = '50.00';
    for (const r of [
      combinarVentas(soloFactura, soloBoleta),
      combinarVentas(soloBoleta, soloFactura),
    ]) {
      expect(r.ventas.porTipo).toEqual([
        { tipo: 'BOLETA', cantidad: 1, total: '50.00' },
        { tipo: 'FACTURA', cantidad: 2, total: '200.00' },
      ]);
    }
    const dosVacios = combinarVentas(aResumen(crudoVacio()), aResumen(crudoVacio()));
    expect(dosVacios.ventas.porTipo).toEqual([]);
    expect(dosVacios.porDia).toEqual([]);
  });

  it('`porMedio` trae siempre los cinco medios en el orden de MEDIOS_PAGO', () => {
    const r = combinarVentas(aResumen(crudoVacio()), aResumen(crudoVacio()));
    expect(r.ventas.porMedio).toEqual(
      MEDIOS_PAGO.map((medio) => ({ medio, cantidad: 0, monto: '0.00' })),
    );
  });

  it('`porDia` junta los días de los dos resúmenes sumando los repetidos y los deja ordenados', () => {
    const a = aResumen(crudoVacio());
    a.porDia = [
      { dia: '2026-12-05', cantidad: 1, total: '10.00' },
      { dia: '2026-12-02', cantidad: 2, total: '20.50' },
    ];
    const b = aResumen(crudoVacio());
    b.porDia = [
      { dia: '2026-12-04', cantidad: 3, total: '30.00' },
      { dia: '2026-12-05', cantidad: 1, total: '0.10' },
    ];
    const r = combinarVentas(a, b);
    expect(r.porDia).toEqual([
      { dia: '2026-12-02', cantidad: 2, total: '20.50' },
      { dia: '2026-12-04', cantidad: 3, total: '30.00' },
      { dia: '2026-12-05', cantidad: 2, total: '10.10' },
    ]);
  });

  it('`porTipoOrden` y `porCanal` traen todos los valores del catálogo aunque las entradas omitan algunos', () => {
    const a = aResumen(crudoVacio());
    a.porTipoOrden = [{ tipo: 'DELIVERY', cantidad: 1, total: '15.00' }];
    a.porCanal = [{ canal: 'WEB', cantidad: 1, total: '15.00' }];
    const b = aResumen(crudoVacio());
    b.porTipoOrden = [{ tipo: 'MESA', cantidad: 2, total: '40.00' }];
    b.porCanal = [{ canal: 'SALON', cantidad: 2, total: '40.00' }];
    const r = combinarVentas(a, b);
    expect(r.porTipoOrden).toEqual([
      { tipo: 'MESA', cantidad: 2, total: '40.00' },
      { tipo: 'MOSTRADOR', cantidad: 0, total: '0.00' },
      { tipo: 'PARA_LLEVAR', cantidad: 0, total: '0.00' },
      { tipo: 'DELIVERY', cantidad: 1, total: '15.00' },
    ]);
    expect(r.porCanal).toEqual([
      { canal: 'SALON', cantidad: 2, total: '40.00' },
      { canal: 'WEB', cantidad: 1, total: '15.00' },
      { canal: 'TELEFONO', cantidad: 0, total: '0.00' },
    ]);
  });
});

describe('combinarVentas · sin coma flotante', () => {
  it('`"0.10"` más `"0.20"` es `"0.30"` y diez veces `"0.10"` es `"1.00"`', () => {
    const con = (total: string): ResumenDeVentas => {
      const x = aResumen(crudoVacio());
      x.ventas.total = total;
      x.ventas.igv = total;
      x.ventas.descuentos = total;
      x.ventasNetas = total;
      return x;
    };
    const r = combinarVentas(con('0.10'), con('0.20'));
    expect(r.ventas.total).toBe('0.30');
    expect(r.ventas.igv).toBe('0.30');
    expect(r.ventas.descuentos).toBe('0.30');
    expect(r.ventasNetas).toBe('0.30');
    let acumulado = con('0.00');
    for (let i = 0; i < 10; i++) acumulado = combinarVentas(acumulado, con('0.10'));
    expect(acumulado.ventas.total).toBe('1.00');
    expect(acumulado.ventasNetas).toBe('1.00');
  });

  it('un monto de 14 dígitos más un céntimo conserva el céntimo', () => {
    const x = aResumen(crudoVacio());
    x.ventas.total = '40000000000000.01';
    x.ventasNetas = '40000000000000.01';
    const uno = aResumen(crudoVacio());
    uno.ventas.total = '0.01';
    uno.ventasNetas = '0.01';
    const r = combinarVentas(x, uno);
    expect(r.ventas.total).toBe('40000000000000.02');
    expect(r.ventasNetas).toBe('40000000000000.02');
  });
});

describe('combinarVentas · no modifica las entradas', () => {
  it('con las dos entradas congeladas combina sin escribir en ellas y no las cambia', () => {
    const a = congelar(structuredClone(S1));
    const b = congelar(structuredClone(S2));
    const copiaA = structuredClone(S1);
    const copiaB = structuredClone(S2);
    const r = combinarVentas(a, b);
    expect(r.ventas.total).toBe('379.34');
    expect(a).toEqual(copiaA);
    expect(b).toEqual(copiaB);
  });

  it('devuelve una respuesta nueva: cambiarla no cambia las entradas', () => {
    const a = structuredClone(S1);
    const b = structuredClone(S2);
    const r = combinarVentas(a, b);
    r.ventas.porMedio[0]!.monto = '0.00';
    r.porDia.push({ dia: '2030-01-01', cantidad: 1, total: '1.00' });
    expect(a).toEqual(S1);
    expect(b).toEqual(S2);
  });
});

describe('combinarVentas · propiedades (semilla fija)', () => {
  const RONDAS = 300;

  it('es igual a la suma exacta en céntimos de cada campo y respeta formato y orden', () => {
    const rng = mulberry32(2026_12_06);
    for (let i = 0; i < RONDAS; i++) {
      const a = crudoAlAzar(rng);
      const b = crudoAlAzar(rng);
      const resultado = combinarVentas(aResumen(a), aResumen(b));
      expect(resultado, `ronda ${i}`).toEqual(aResumen(sumaCruda(a, b)));
      exigirFormato(resultado);
    }
  });

  it('es conmutativa y asociativa', () => {
    const rng = mulberry32(77);
    for (let i = 0; i < RONDAS; i++) {
      const a = aResumen(crudoAlAzar(rng));
      const b = aResumen(crudoAlAzar(rng));
      const c = aResumen(crudoAlAzar(rng));
      expect(combinarVentas(a, b), `conmutativa ${i}`).toEqual(combinarVentas(b, a));
      expect(combinarVentas(combinarVentas(a, b), c), `asociativa ${i}`).toEqual(
        combinarVentas(a, combinarVentas(b, c)),
      );
    }
  });

  it('el resumen vacío es el neutro', () => {
    const rng = mulberry32(5);
    const vacio = aResumen(crudoVacio());
    for (let i = 0; i < 100; i++) {
      const a = aResumen(crudoAlAzar(rng));
      expect(combinarVentas(a, vacio), `derecha ${i}`).toEqual(a);
      expect(combinarVentas(vacio, a), `izquierda ${i}`).toEqual(a);
    }
  });

  it('combinar muchas sucursales en cualquier orden da lo mismo (consolidado)', () => {
    const rng = mulberry32(31);
    for (let i = 0; i < 50; i++) {
      const crudos = Array.from({ length: 2 + Math.floor(rng() * 5) }, () => crudoAlAzar(rng));
      const esperado = aResumen(crudos.reduce(sumaCruda, crudoVacio()));
      const adelante = crudos.map(aResumen).reduce((x, y) => combinarVentas(x, y));
      const atras = [...crudos]
        .reverse()
        .map(aResumen)
        .reduce((x, y) => combinarVentas(x, y));
      expect(adelante, `adelante ${i}`).toEqual(esperado);
      expect(atras, `atrás ${i}`).toEqual(esperado);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// sumarMontosPorClave
// ---------------------------------------------------------------------------------------------

describe('sumarMontosPorClave', () => {
  it('suma los montos que comparten clave y deja las claves en el orden de su primera aparición', () => {
    const r = sumarMontosPorClave([
      { clave: '2026-12-03', monto: '310.14' },
      { clave: '2026-12-02', monto: '10.00' },
      { clave: '2026-12-03', monto: '69.20' },
      { clave: '2026-12-01', monto: '0.05' },
      { clave: '2026-12-02', monto: '0.05' },
    ]);
    expect([...r.entries()]).toEqual([
      ['2026-12-03', '379.34'],
      ['2026-12-02', '10.05'],
      ['2026-12-01', '0.05'],
    ]);
  });

  it('sin filas devuelve un mapa vacío', () => {
    const r = sumarMontosPorClave([]);
    expect(r).toBeInstanceOf(Map);
    expect(r.size).toBe(0);
  });

  it('una sola fila queda con sus 2 decimales', () => {
    expect([...sumarMontosPorClave([{ clave: 'EFECTIVO', monto: '102.50' }]).entries()]).toEqual([
      ['EFECTIVO', '102.50'],
    ]);
  });

  it('no usa coma flotante: `"0.10"` + `"0.20"` es `"0.30"` y diez veces `"0.10"` es `"1.00"`', () => {
    expect(
      sumarMontosPorClave([
        { clave: 'a', monto: '0.10' },
        { clave: 'a', monto: '0.20' },
      ]).get('a'),
    ).toBe('0.30');
    expect(
      sumarMontosPorClave(Array.from({ length: 10 }, () => ({ clave: 'x', monto: '0.10' }))).get(
        'x',
      ),
    ).toBe('1.00');
    expect(
      sumarMontosPorClave([
        { clave: 'g', monto: '40000000000000.01' },
        { clave: 'g', monto: '0.01' },
      ]).get('g'),
    ).toBe('40000000000000.02');
  });

  it('suma montos negativos (diferencias de arqueo) y deja el signo', () => {
    const r = sumarMontosPorClave([
      { clave: 'EFECTIVO', monto: '-5.50' },
      { clave: 'EFECTIVO', monto: '2.00' },
      { clave: 'YAPE', monto: '-0.01' },
    ]);
    expect(r.get('EFECTIVO')).toBe('-3.50');
    expect(r.get('YAPE')).toBe('-0.01');
  });

  it('una clave cuyos montos se anulan queda en `"0.00"` y sigue en el mapa', () => {
    const r = sumarMontosPorClave([
      { clave: 'k', monto: '12.34' },
      { clave: 'k', monto: '-12.34' },
    ]);
    expect(r.has('k')).toBe(true);
    expect(r.get('k')).toBe('0.00');
  });

  it('propiedad: cada clave suma exactamente sus céntimos, en cualquier orden y partición (semilla fija)', () => {
    const rng = mulberry32(99);
    for (let ronda = 0; ronda < 200; ronda++) {
      const n = 1 + Math.floor(rng() * 40);
      const filas = Array.from({ length: n }, () => ({
        clave: `k${Math.floor(rng() * 6)}`,
        centimos: centimosAlAzar(rng) * (rng() < 0.2 ? -1n : 1n),
      }));
      const esperado = new Map<string, bigint>();
      for (const f of filas) esperado.set(f.clave, (esperado.get(f.clave) ?? 0n) + f.centimos);
      const entradas = filas.map((f) => ({ clave: f.clave, monto: texto(f.centimos) }));
      const r = sumarMontosPorClave(entradas);
      expect([...r.keys()], `ronda ${ronda}: orden`).toEqual([...esperado.keys()]);
      for (const [clave, centimos] of esperado) {
        expect(r.get(clave), `ronda ${ronda}: ${clave}`).toBe(texto(centimos));
        expect(r.get(clave)).toMatch(DOS_DECIMALES);
      }
      // Reordenar las filas no cambia ninguna suma.
      const invertido = sumarMontosPorClave([...entradas].reverse());
      for (const [clave, monto] of r) expect(invertido.get(clave)).toBe(monto);
      // Partir las filas en dos y volver a sumar da lo mismo.
      const mitad = Math.floor(entradas.length / 2);
      const partes = [
        ...sumarMontosPorClave(entradas.slice(0, mitad)),
        ...sumarMontosPorClave(entradas.slice(mitad)),
      ].map(([clave, monto]) => ({ clave, monto }));
      const unidas = sumarMontosPorClave(partes);
      for (const [clave, monto] of r) expect(unidas.get(clave), `partido ${clave}`).toBe(monto);
    }
  });

  it('no modifica las filas de entrada', () => {
    const filas = congelar([
      { clave: 'a', monto: '1.10' },
      { clave: 'a', monto: '2.20' },
    ]);
    expect(sumarMontosPorClave(filas).get('a')).toBe('3.30');
    expect(filas).toEqual([
      { clave: 'a', monto: '1.10' },
      { clave: 'a', monto: '2.20' },
    ]);
  });
});
