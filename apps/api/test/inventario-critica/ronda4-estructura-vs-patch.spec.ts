// spec: 007-inventario (pruebas protegidas)
//
// Ronda 4 de ataque adversarial contra 7a (ruta crítica P2), falla 1 (criterios 12, 13, 21 y 27): el candado del envío solo es
// correcto mientras la ESTRUCTURA de la carta no cambie mientras espera. Si un combo gana un componente, o un grupo de
// modificadores cambia el producto que liga una opción, aparece un producto que el primer candado nunca tomó y el envío usa su
// tipo de control sin candado: la misma carrera de la ronda 3, por un camino nuevo. Plan, "Decisiones tras la ronda 4": el envío
// es un punto fijo con reintento (bloquea su candidato, lee la carta y, si lo que de verdad toca no es subconjunto de lo
// bloqueado, vuelve a un `SAVEPOINT` y repite con el conjunto ampliado, en una sola pasada ascendente por intento).
//
// Reproducción determinista (como las de las rondas anteriores): un cliente aparte retiene `FOR UPDATE` un producto L de id menor
// (el primero que el envío pide), así que el envío espera. Mientras espera: (1) un `PATCH` de estructura cambia lo que la línea
// toca (200, no espera a nadie) y (2) un `PATCH` de `tipoControlStock` del producto nuevo queda en vuelo, retenido al escribir su
// auditoría con la tabla `auditoria` bloqueada por otro cliente (ya tiene el producto y su cambio sin confirmar). Se suelta L y,
// después de que el envío llegue al producto nuevo, se suelta la auditoría. El envío debe usar el tipo que el producto tiene
// cuando por fin lo bloquea:
// - combo K que gana un componente N (SIN_CONTROL -> PORCIONES con saldo 0): 422 `STOCK_INSUFICIENTE`, no 201 vendiendo N;
// - opción de un grupo que pasa a ligar Y (SIN_CONTROL -> PORCIONES con saldo 0): 422 `STOCK_INSUFICIENTE`;
// - caso inverso: Y era PORCIONES con saldo 0 y el `PATCH` la pasa a UNIDADES (sucursal sin bloqueo): 201 y vende (criterio 13).
// Y una guarda: un envío normal, sin ningún `PATCH` concurrente, responde 201 y descuenta una sola vez.
// Hoy falla: el segundo candado pide el producto nuevo cuando la carta ya se leyó, y el envío usa el tipo que leyó antes.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  agotadoDe,
  arrancarInventario,
  crearMundo,
  enviarCrudo,
  esperarError,
  fallasDelKardex,
  kardexDe,
  lineasE1,
  llamar,
  normalizar,
  ordenNueva,
  saldoDe,
  stockInicial,
  type AppInventario,
  type LineaCuerpo,
  type Mundo,
  type MundoEmpresa,
  type Res,
} from './fabrica-inventario';
import {
  dormir,
  patchProducto,
  retenerProducto,
  simpleDeRonda4,
  crearConIdMayorQue,
  vendiblesOrdenados,
} from './ronda4-ayudas';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let retiene: Client;
let auditoria: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  retiene = await abrirCliente('admin');
  auditoria = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 6 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await retiene?.query('ROLLBACK').catch(() => undefined);
  await auditoria?.query('ROLLBACK').catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
  await retiene?.end();
  await auditoria?.end();
});

const linea = (
  productoId: string,
  cantidad: number,
  modificadorIds: string[] = [],
): LineaCuerpo => ({
  productoId,
  modificadorIds,
  cantidad,
});

/** La carrera: envío esperando `retenido`; cambio de estructura; `PATCH` de tipo en vuelo; se sueltan en ese orden. */
async function carrera(opciones: {
  lineas: LineaCuerpo[];
  retenido: string;
  cambioDeEstructura: () => Promise<Res>;
  productoNuevo: string;
  tipoNuevo: 'PORCIONES' | 'UNIDADES';
}): Promise<{ envio: Res & { envioId: string }; patchDeTipo: Res }> {
  const ordenId = await ordenNueva(A());
  await retenerProducto(retiene, opciones.retenido);
  try {
    const deElEnvio = enviarCrudo(A(), opciones.lineas, { ordenId });
    await dormir(1500);
    const estructura = await opciones.cambioDeEstructura();
    expect(estructura.status, `cambio de estructura: ${estructura.text}`).toBe(200);
    // El PATCH de tipo del producto nuevo: toma el producto, cambia el tipo sin confirmar y espera su auditoría.
    await auditoria.query('BEGIN');
    await auditoria.query('LOCK TABLE auditoria IN SHARE MODE');
    const deElPatch = patchProducto(A(), opciones.productoNuevo, {
      tipoControlStock: opciones.tipoNuevo,
    });
    await dormir(1500);
    // Se suelta el primer candado: el envío sigue, lee la carta y llega al producto nuevo, que sigue en vuelo.
    await retiene.query('COMMIT');
    await dormir(2000);
    await auditoria.query('COMMIT');
    const [envio, patchDeTipo] = await Promise.all([deElEnvio, deElPatch]);
    return { envio, patchDeTipo };
  } finally {
    await retiene.query('ROLLBACK').catch(() => undefined);
    await auditoria.query('ROLLBACK').catch(() => undefined);
  }
}

const enviosGuardados = async (envioId: string): Promise<number> =>
  Number((await admin.query('SELECT count(*) AS n FROM envio WHERE id = $1', [envioId])).rows[0].n);

/** Un combo K con un solo componente X y un L que se vende solo con id menor que los dos. */
async function comboConUnComponente(): Promise<{ x: string; k: string; l: string }> {
  const [l] = await vendiblesOrdenados(A());
  const x = await crearConIdMayorQue(() => simpleDeRonda4(A(), { seVendeSolo: false }), l!);
  const k = await crearConIdMayorQue(
    async () =>
      (
        await crearEnCarta(ctx, A().t.admin, '/carta/productos', {
          tipo: 'COMBO',
          nombre: `Combo R4 ${randomUUID().slice(0, 8)}`,
          familiaId: c().familiaId,
          precio: '20.00',
          tipoControlStock: 'SIN_CONTROL',
          componentes: [{ productoId: x, cantidad: 1 }],
        })
      ).id,
    l!,
  );
  return { x, k, l: l! };
}

/** Un simple S que se vende solo con un grupo `Op A` (liga P0) y `Op B`, y un L con id menor que S y P0. */
async function productoConGrupo(): Promise<{
  s: string;
  p0: string;
  l: string;
  grupoId: string;
  opA: string;
  opB: string;
}> {
  const [l] = await vendiblesOrdenados(A());
  const p0 = await crearConIdMayorQue(() => simpleDeRonda4(A(), { seVendeSolo: false }), l!);
  const grupo = await crearEnCarta(ctx, A().t.admin, '/carta/grupos-modificadores', {
    nombre: `Grupo R4 ${randomUUID().slice(0, 8)}`,
    seleccion: 'UNICA',
    obligatorio: true,
    modificadores: [
      { nombre: 'Op A', precioExtra: '0.00', productoId: p0 },
      { nombre: 'Op B', precioExtra: '0.00' },
    ],
  });
  const opA = grupo.modificadores!.find((m) => m.nombre === 'Op A')!.id;
  const opB = grupo.modificadores!.find((m) => m.nombre === 'Op B')!.id;
  const s = await crearConIdMayorQue(
    () => simpleDeRonda4(A(), { gruposModificadores: [grupo.id] }),
    l!,
  );
  return { s, p0, l: l!, grupoId: grupo.id, opA, opB };
}

/** `PATCH` del grupo: la opción A pasa a ligar `productoId`. */
const ligarOpcionA = (g: { grupoId: string; opA: string; opB: string }, productoId: string) =>
  llamar(ctx, A().t.admin, {
    metodo: 'patch',
    ruta: `/carta/grupos-modificadores/${g.grupoId}`,
    cuerpo: {
      modificadores: [
        { id: g.opA, nombre: 'Op A', precioExtra: '0.00', productoId },
        { id: g.opB, nombre: 'Op B', precioExtra: '0.00' },
      ],
    },
  });

describe('falla 1 · el envío usa el tipo de control del producto que aparece cuando la carta cambia de estructura mientras espera', () => {
  it('un combo que gana un componente que pasa a PORCIONES con saldo 0 mientras el envío espera: 422 STOCK_INSUFICIENTE y no se guarda nada', async () => {
    const { x, k, l } = await comboConUnComponente();
    const n = await simpleDeRonda4(A(), { seVendeSolo: false });
    const { envio, patchDeTipo } = await carrera({
      lineas: [linea(k, 1), linea(l, 1)],
      retenido: l,
      cambioDeEstructura: () =>
        patchProducto(A(), k, {
          componentes: [
            { productoId: x, cantidad: 1 },
            { productoId: n, cantidad: 1 },
          ],
        }),
      productoNuevo: n,
      tipoNuevo: 'PORCIONES',
    });
    expect(patchDeTipo.status, `PATCH de tipo: ${patchDeTipo.text}`).toBe(200);
    esperarError(envio, 422, 'STOCK_INSUFICIENTE');
    expect(envio.body.faltantes).toEqual([
      expect.objectContaining({ productoId: n, disponible: 0, pedido: 1 }),
    ]);
    expect(await enviosGuardados(envio.envioId)).toBe(0);
    expect(await kardexDe(admin, A().S1, n)).toEqual([]);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('la opción de un grupo que pasa a ligar un producto que pasa a PORCIONES con saldo 0 mientras el envío espera: 422 STOCK_INSUFICIENTE', async () => {
    const g = await productoConGrupo();
    const y = await simpleDeRonda4(A(), { seVendeSolo: false });
    const { envio, patchDeTipo } = await carrera({
      lineas: [linea(g.s, 1, [g.opA]), linea(g.l, 1)],
      retenido: g.l,
      cambioDeEstructura: () => ligarOpcionA(g, y),
      productoNuevo: y,
      tipoNuevo: 'PORCIONES',
    });
    expect(patchDeTipo.status, `PATCH de tipo: ${patchDeTipo.text}`).toBe(200);
    esperarError(envio, 422, 'STOCK_INSUFICIENTE');
    expect(envio.body.faltantes).toEqual([
      expect.objectContaining({ productoId: y, disponible: 0, pedido: 1 }),
    ]);
    expect(await enviosGuardados(envio.envioId)).toBe(0);
    expect(await kardexDe(admin, A().S1, y)).toEqual([]);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });

  it('caso inverso: el producto ligado era PORCIONES con saldo 0 y pasa a UNIDADES mientras el envío espera; sin bloqueo de unidades el envío responde 201 y vende', async () => {
    const g = await productoConGrupo();
    const y = await simpleDeRonda4(A(), { seVendeSolo: false, tipoControlStock: 'PORCIONES' });
    const { envio, patchDeTipo } = await carrera({
      lineas: [linea(g.s, 1, [g.opA]), linea(g.l, 1)],
      retenido: g.l,
      cambioDeEstructura: () => ligarOpcionA(g, y),
      productoNuevo: y,
      tipoNuevo: 'UNIDADES',
    });
    expect(patchDeTipo.status, `PATCH de tipo: ${patchDeTipo.text}`).toBe(200);
    expect(envio.status, `envío: ${envio.text}`).toBe(201);
    expect(await saldoDe(admin, A().S1, y)).toBe(-1);
    expect((await kardexDe(admin, A().S1, y)).map((f) => [f.tipo, f.cantidad, f.saldo])).toEqual([
      ['VENTA', -1, -1],
    ]);
    // Las unidades no se agotan solas (criterio 16).
    expect(await agotadoDe(admin, A().S1, y)).toBeNull();
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});

describe('guarda · un envío normal sigue saliendo en una sola pasada', () => {
  it('sin ningún PATCH concurrente, el envío E1 responde 201, descuenta una sola vez y deja un solo envío', async () => {
    await stockInicial(A());
    await normalizar(A(), admin);
    const antes = await saldoDe(admin, A().S1, c().hamburguesa);
    const inicio = Date.now();
    const res = await enviarCrudo(A(), lineasE1(A()));
    expect(res.status, res.text).toBe(201);
    // Sin reintentos de verdad: sale rápido (los reintentos solo existen si la carta cambia mientras se espera).
    expect(Date.now() - inicio).toBeLessThan(15_000);
    expect(await saldoDe(admin, A().S1, c().hamburguesa)).toBe(antes - 3);
    expect(await enviosGuardados(res.envioId)).toBe(1);
    const ventas = (await kardexDe(admin, A().S1, c().hamburguesa)).filter(
      (f) => f.origen === 'ENVIO' && f.origen_id === res.envioId,
    );
    expect(ventas).toHaveLength(1);
    expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
  });
});
