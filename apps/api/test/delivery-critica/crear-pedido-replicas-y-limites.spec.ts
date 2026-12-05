// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P2 (parte 2) · Réplicas y límites del pedido web público (ruta crítica), criterios 25 a 28:
// - 25: repetir el `POST` con el mismo `id` y la misma entrada normalizada devuelve el cuerpo de la primera respuesta
//   (también si el pedido ya está confirmado, rechazado o vencido), sin evento y sin contar para los límites; otra
//   entrada u otra sucursal con el mismo `id` es 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`; diez simultáneas dejan un pedido;
// - 26: uno pendiente por teléfono y sucursal (409 `PEDIDO_PENDIENTE`); el vencido no bloquea (y se guarda
//   `VENCIDA`); el confirmado o rechazado tampoco; dos simultáneos con el mismo celular, uno solo se crea;
// - 27: 5 pedidos por conexión (huella de la IP, con IPv6 por /64 y las escrituras distintas de la misma IP) cada 30
//   minutos en la misma sucursal; 429 `DEMASIADOS_PEDIDOS` con `reintentarEnSegundos` y `Retry-After`; diez
//   simultáneas desde la misma IP no pasan del límite;
// - 28: 30 pedidos pendientes vigentes por sucursal; el siguiente es 429 con `Retry-After: 60`.
// Hoy las rutas públicas responden 401 (sin `@Publica`) y la configuración lanza "No implementado": las pruebas
// fallan por eso.
import { pedidoPublicoSchema } from '@restaurante/contratos';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  MINUTO,
  arrancarDelivery,
  celularNuevo,
  clienteNuevo,
  conEventos,
  configDeEjemplo,
  configurarLugar,
  confirmarOk,
  contar,
  crearOk,
  cuerpoW1,
  cuerpoW2,
  diaNuevo,
  enviarPedido,
  esperarError,
  exigirEstado,
  filaOrden,
  filaPedidoWeb,
  huellaDePedidos,
  personaConRol,
  prepararMundo,
  rechazarOk,
  s1,
  ventanaNueva,
  verEstado,
  type AppInventario,
  type CuerpoWeb,
  type Lugar,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let mundoPendiente: Promise<MundoDelivery> | undefined;
const mundo = (): Promise<MundoDelivery> => (mundoPendiente ??= prepararMundo(ctx));

beforeAll(async () => {
  ctx = await arrancarDelivery({ poolMax: 5 });
  admin = await abrirCliente('admin');
});

afterAll(async () => {
  await mundoPendiente?.then((w) => w.cierres.cerrarTodo()).catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
});

beforeEach(async () => {
  await ventanaNueva(await mundo());
});

const L = async (): Promise<Lugar> => s1((await mundo()).A);

/** Un lugar aparte de A (S2 o S3) con la configuración de ejemplo, para no mezclar los límites con los de S1. */
async function lugarAparte(nombre: 'S2' | 'S3', slug: string): Promise<Lugar> {
  const w = await mundo();
  return configurarLugar(ctx, w.A, nombre, slug, configDeEjemplo(w.A.delivery));
}

// ===================================================================================================
// Criterio 25 · réplica por id
// ===================================================================================================

describe('criterio 25 · réplica por id', () => {
  it('repetir el POST con el mismo id y la misma entrada responde 201 con el cuerpo de la primera, sin otro pedido, otro número ni evento', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A);
    const cliente = clienteNuevo(ctx);
    const primera = await crearOk(ctx, l, cuerpo, cliente);
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const { resultado, eventos } = await conEventos(ctx, async () => {
      const salida = [];
      for (let i = 0; i < 3; i += 1) salida.push(await enviarPedido(ctx, l, cuerpo, cliente));
      return salida;
    });
    for (const res of resultado) {
      exigirEstado(res, 201, 'réplica');
      expect(res.body).toEqual(primera);
    }
    expect(eventos.filter((e) => e.nombre.startsWith('pedido.'))).toEqual([]);
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('la réplica llega también desde otra conexión (el id es de la empresa, no de la IP)', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW2(w.A);
    const primera = await crearOk(ctx, l, cuerpo);
    const res = await enviarPedido(ctx, l, cuerpo, clienteNuevo(ctx));
    exigirEstado(res, 201, 'réplica desde otra IP');
    expect(res.body).toEqual(primera);
  });

  it('la entrada normalizada cuenta como la misma: id en mayúsculas, modificadores en otro orden, textos con espacios, teléfono y montos escritos de otra forma', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono: '987 111 222' } });
    const primera = await crearOk(ctx, l, cuerpo);
    const equivalente = {
      ...cuerpo,
      id: cuerpo.id.toUpperCase(),
      lineas: [
        { ...cuerpo.lineas[0]!, modificadorIds: [...cuerpo.lineas[0]!.modificadorIds].reverse() },
        cuerpo.lineas[1]!,
      ],
      cliente: { nombre: '  Rosa Quispe ', telefono: '+51 987-111-222' },
      entrega: {
        direccion: ' Av. Larco 345, dpto. 502 ',
        referencia: 'Frente al parque  ',
        distrito: 'Miraflores',
      },
      pago: { forma: 'EFECTIVO', pagaCon: '100' },
    };
    const res = await enviarPedido(ctx, l, equivalente);
    exigirEstado(res, 201, 'réplica con la entrada equivalente');
    expect(res.body).toEqual(primera);
    expect(await contar(admin, `SELECT 1 FROM pedido_web WHERE orden_id = '${cuerpo.id}'`)).toBe(1);
  });

  it('el mismo id con otra entrada es 422 CLAVE_IDEMPOTENCIA_REUTILIZADA y no cambia nada', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A);
    const primera = await crearOk(ctx, l, cuerpo);
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    for (const cambio of [
      { nota: 'otra cosa' },
      { pago: { forma: 'YAPE' } },
      { entrega: { ...(cuerpo.entrega as object), referencia: 'Otra referencia' } },
      { cliente: { nombre: 'Rosa Quispe', telefono: celularNuevo() } },
      { lineas: [cuerpo.lineas[0]!] },
    ]) {
      const res = await enviarPedido(ctx, l, { ...cuerpo, ...cambio });
      esperarError(res, 422, 'CLAVE_IDEMPOTENCIA_REUTILIZADA');
    }
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect((await verEstado(ctx, l, cuerpo.id)).body).toMatchObject({
      id: primera.id,
      numero: primera.numero,
    });
  });

  it('el mismo id en otra sucursal de la misma empresa es 422 CLAVE_IDEMPOTENCIA_REUTILIZADA', async () => {
    const w = await mundo();
    const l = await L();
    const otra = await lugarAparte('S2', 'surco');
    const cuerpo = cuerpoW2(w.A);
    await crearOk(ctx, l, cuerpo);
    const res = await enviarPedido(ctx, otra, cuerpo);
    esperarError(res, 422, 'CLAVE_IDEMPOTENCIA_REUTILIZADA');
    expect(await contar(admin, `SELECT 1 FROM orden WHERE id = '${cuerpo.id}'`)).toBe(1);
  });

  it('la réplica de un pedido vencido sigue respondiendo 201 con el cuerpo original (estado PENDIENTE)', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW2(w.A);
    const cliente = clienteNuevo(ctx);
    const primera = await crearOk(ctx, l, cuerpo, cliente);
    ctx.reloj.avanzar(31 * MINUTO);
    const res = await enviarPedido(ctx, l, cuerpo, cliente);
    exigirEstado(res, 201, 'réplica de un vencido');
    expect(res.body).toEqual(primera);
    expect(res.body.estado).toBe('PENDIENTE');
  });

  it('la réplica de un pedido ya confirmado o ya rechazado sigue respondiendo 201 con el cuerpo original', async () => {
    const w = await mundo();
    const l = await L();
    const t = w.A.base.t;
    const uno = cuerpoW2(w.A);
    const dos = cuerpoW2(w.A);
    const primeraUno = await crearOk(ctx, l, uno);
    const primeraDos = await crearOk(ctx, l, dos);
    await confirmarOk(ctx, t.cajero, uno.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    await rechazarOk(ctx, t.cajero, dos.id, 'Pedido falso');
    for (const [cuerpo, primera] of [
      [uno, primeraUno],
      [dos, primeraDos],
    ] as const) {
      const res = await enviarPedido(ctx, l, cuerpo);
      exigirEstado(res, 201, 'réplica de un pedido ya resuelto');
      expect(res.body).toEqual(primera);
    }
    expect(await contar(admin, `SELECT 1 FROM orden WHERE id IN ('${uno.id}', '${dos.id}')`)).toBe(
      2,
    );
  });

  it('las réplicas no cuentan para el límite por conexión: 4 réplicas y 5 pedidos distintos, todos 201; el sexto distinto, 429', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    const cliente = clienteNuevo(ctx);
    const primero = cuerpoW2(w.A);
    await crearOk(ctx, l, primero, cliente);
    for (let i = 0; i < 4; i += 1)
      exigirEstado(await enviarPedido(ctx, l, primero, cliente), 201, 'réplica');
    for (let i = 0; i < 4; i += 1) await crearOk(ctx, l, cuerpoW2(w.A), cliente);
    esperarError(await enviarPedido(ctx, l, cuerpoW2(w.A), cliente), 429, 'DEMASIADOS_PEDIDOS');
  });

  it('diez peticiones simultáneas con el mismo id dejan un solo pedido con un solo número y todas acaban en 201 con el mismo cuerpo', async () => {
    const w = await mundo();
    const l = await L();
    const cuerpo = cuerpoW1(w.A);
    const cliente = clienteNuevo(ctx);
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const respuestas = await Promise.all(
      Array.from({ length: 10 }, () => enviarPedido(ctx, l, cuerpo, cliente)),
    );
    const cuerpos: unknown[] = [];
    for (const res of respuestas) {
      if (res.status === 201) {
        cuerpos.push(res.body);
      } else {
        // Una 409 CONFLICTO se puede repetir y entonces responde 201.
        esperarError(res, 409, 'CONFLICTO');
        const otra = await enviarPedido(ctx, l, cuerpo, cliente);
        exigirEstado(otra, 201, 'repetir tras CONFLICTO');
        cuerpos.push(otra.body);
      }
    }
    for (const c of cuerpos) expect(c).toEqual(cuerpos[0]);
    const p = pedidoPublicoSchema.parse(cuerpos[0]);
    expect(await contar(admin, `SELECT 1 FROM orden WHERE id = '${p.id}'`)).toBe(1);
    expect(await contar(admin, `SELECT 1 FROM pedido_web WHERE orden_id = '${p.id}'`)).toBe(1);
    expect(await contar(admin, `SELECT 1 FROM entrega WHERE orden_id = '${p.id}'`)).toBe(1);
    const despues = await huellaDePedidos(admin, w.A.empresaId);
    expect(despues.orden).toBe(String(Number(antes.orden) + 1));
    expect(
      await contar(
        admin,
        `SELECT 1 FROM orden WHERE sucursal_id = '${l.sucursalId}' AND numero_pedido = ${p.numero}
            AND dia_operativo_pedido = (SELECT dia_operativo_pedido FROM orden WHERE id = '${p.id}')`,
      ),
    ).toBe(1);
  });
});

// ===================================================================================================
// Criterio 26 · uno pendiente por teléfono
// ===================================================================================================

describe('criterio 26 · uno pendiente por teléfono y sucursal', () => {
  const mensaje =
    'Ya recibimos un pedido con este celular. Escríbenos por WhatsApp si quieres cambiarlo';

  it('otro pedido con el mismo celular es 409 PEDIDO_PENDIENTE y nada se guarda; también con el celular escrito de otra forma', async () => {
    const w = await mundo();
    const l = await L();
    const telefono = celularNuevo();
    await crearOk(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } }));
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    for (const escrito of [
      telefono,
      `+51 ${telefono}`,
      `51${telefono.replace(/ /g, '')}`,
      telefono.replace(/ /g, '-'),
    ]) {
      const cuerpo = cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono: escrito } });
      const res = await enviarPedido(ctx, l, cuerpo);
      esperarError(res, 409, 'PEDIDO_PENDIENTE');
      expect(res.body.mensaje).toBe(mensaje);
      expect(await filaOrden(admin, cuerpo.id)).toBeNull();
    }
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
  });

  it('es por sucursal: el mismo celular puede tener un pendiente en otra sucursal', async () => {
    const w = await mundo();
    const l = await L();
    const otra = await lugarAparte('S2', 'surco');
    const telefono = celularNuevo();
    await crearOk(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } }));
    const ok = await crearOk(ctx, otra, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } }));
    expect(ok.estado).toBe('PENDIENTE');
  });

  it('a los 29:59.999 sigue bloqueando; a los 30:00.000 ya no y el vencido se guarda como VENCIDA con descartada_en = venceEn', async () => {
    const w = await mundo();
    const l = await L();
    const telefono = celularNuevo();
    const primero = await crearOk(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } }));
    const venceEn = new Date(primero.venceEn);
    ctx.reloj.fijar(venceEn.getTime() - 1);
    esperarError(
      await enviarPedido(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } })),
      409,
      'PEDIDO_PENDIENTE',
    );
    expect((await filaOrden(admin, primero.id))!.estado).toBe('PENDIENTE');
    ctx.reloj.fijar(venceEn);
    const segundo = await crearOk(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } }));
    expect(segundo.estado).toBe('PENDIENTE');
    const guardada = (await filaOrden(admin, primero.id))!;
    expect(guardada.estado).toBe('VENCIDA');
    expect(new Date(guardada.descartada_en as string).getTime()).toBe(venceEn.getTime());
    // El vencido no devuelve su número: el segundo es otro.
    expect(segundo.numero).toBeGreaterThan(primero.numero);
  });

  it('un pedido confirmado o rechazado del mismo celular no bloquea el siguiente', async () => {
    const w = await mundo();
    const l = await L();
    const t = w.A.base.t;
    const rechazado = celularNuevo();
    const confirmado = celularNuevo();
    const a = await crearOk(
      ctx,
      l,
      cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono: rechazado } }),
    );
    const b = await crearOk(
      ctx,
      l,
      cuerpoW2(w.A, { cliente: { nombre: 'Beto', telefono: confirmado } }),
    );
    await rechazarOk(ctx, t.cajero, a.id, 'No respondió por WhatsApp');
    await confirmarOk(ctx, t.cajero, b.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    for (const telefono of [rechazado, confirmado]) {
      const otra = await crearOk(
        ctx,
        l,
        cuerpoW2(w.A, { cliente: { nombre: 'Otra vez', telefono } }),
      );
      expect(otra.estado).toBe('PENDIENTE');
    }
  });

  it('dos pedidos simultáneos con el mismo celular y distinto id: exactamente uno responde 201', async () => {
    const w = await mundo();
    const l = await L();
    const telefono = celularNuevo();
    const respuestas = await Promise.all([
      enviarPedido(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } })),
      enviarPedido(ctx, l, cuerpoW2(w.A, { cliente: { nombre: 'Ana', telefono } })),
    ]);
    expect(respuestas.filter((r) => r.status === 201)).toHaveLength(1);
    const otra = respuestas.find((r) => r.status !== 201)!;
    esperarError(otra, 409, 'PEDIDO_PENDIENTE');
    expect(
      await contar(
        admin,
        `SELECT 1 FROM entrega e JOIN orden o ON o.id = e.orden_id
          WHERE o.sucursal_id = '${l.sucursalId}' AND o.estado = 'PENDIENTE' AND e.telefono = '+51${telefono.replace(/ /g, '')}'`,
      ),
    ).toBe(1);
  });
});

// ===================================================================================================
// Criterio 27 · límite por conexión
// ===================================================================================================

describe('criterio 27 · límite por conexión (5 pedidos cada 30 minutos por sucursal)', () => {
  it('el sexto desde la misma IP en la misma sucursal es 429 DEMASIADOS_PEDIDOS con reintentarEnSegundos exacto y Retry-After, sin guardar nada', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    const cliente = clienteNuevo(ctx);
    for (let i = 0; i < 5; i += 1) await crearOk(ctx, l, cuerpoW2(w.A), cliente);
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const cuerpo = cuerpoW2(w.A);
    const res = await enviarPedido(ctx, l, cuerpo, cliente);
    esperarError(res, 429, 'DEMASIADOS_PEDIDOS');
    expect(res.body.reintentarEnSegundos).toBe(30 * 60);
    expect(res.headers['retry-after']).toBe('1800');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect(await filaOrden(admin, cuerpo.id)).toBeNull();

    // Otra cabecera de IP (X-Forwarded-For) no engaña al límite: la IP sale de la cabecera configurada.
    const enganado = await cliente
      .post(`/publico/cartas/${l.empresaSlug}/${l.sucursalSlug}/pedidos`, cuerpoW2(w.A))
      .set('X-Forwarded-For', '203.0.113.77');
    esperarError(enganado, 429, 'DEMASIADOS_PEDIDOS');

    // Otra IP sí puede.
    const otra = await crearOk(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx));
    expect(otra.estado).toBe('PENDIENTE');
  });

  it('la ventana es de 30 minutos: a 1 ms de cumplirse sigue el 429 con reintentarEnSegundos 1; a los 30 minutos exactos, 201', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    const cliente = clienteNuevo(ctx);
    const t0 = ctx.reloj.ahora().getTime();
    for (let i = 0; i < 5; i += 1) await crearOk(ctx, l, cuerpoW2(w.A), cliente);
    ctx.reloj.fijar(t0 + 30 * MINUTO - 1);
    const casi = await enviarPedido(ctx, l, cuerpoW2(w.A), cliente);
    esperarError(casi, 429, 'DEMASIADOS_PEDIDOS');
    expect(casi.body.reintentarEnSegundos).toBe(1);
    expect(casi.headers['retry-after']).toBe('1');
    ctx.reloj.fijar(t0 + 30 * MINUTO);
    exigirEstado(await enviarPedido(ctx, l, cuerpoW2(w.A), cliente), 201, 'a los 30 minutos');
  });

  it('otra sucursal no cuenta: con 5 en S3, la misma IP puede pedir en S2', async () => {
    const w = await mundo();
    const l3 = await lugarAparte('S3', 'san-borja');
    const l2 = await lugarAparte('S2', 'surco');
    await diaNuevo(w);
    const cliente = clienteNuevo(ctx);
    for (let i = 0; i < 5; i += 1) await crearOk(ctx, l3, cuerpoW2(w.A), cliente);
    const ok = await crearOk(ctx, l2, cuerpoW2(w.A), cliente);
    expect(ok.estado).toBe('PENDIENTE');
  });

  it('una IP no agota a las demás: 5 de una IP no impiden a otra IP en la misma sucursal', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    const ruidosa = clienteNuevo(ctx);
    for (let i = 0; i < 5; i += 1) await crearOk(ctx, l, cuerpoW2(w.A), ruidosa);
    await crearOk(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx));
  });

  it('guarda huella_ip (la misma para la misma IP, distinta para otra) y nunca la IP', async () => {
    const w = await mundo();
    const l = await L();
    const a = clienteNuevo(ctx);
    const b = clienteNuevo(ctx);
    const uno = await crearOk(ctx, l, cuerpoW2(w.A), a);
    const dos = await crearOk(ctx, l, cuerpoW2(w.A), a);
    const tres = await crearOk(ctx, l, cuerpoW2(w.A), b);
    const f1 = (await filaPedidoWeb(admin, uno.id))!;
    const f2 = (await filaPedidoWeb(admin, dos.id))!;
    const f3 = (await filaPedidoWeb(admin, tres.id))!;
    expect(f1.huella_ip).toBe(f2.huella_ip);
    expect(f1.huella_ip).not.toBe(f3.huella_ip);
    for (const [f, cliente] of [
      [f1, a],
      [f2, a],
      [f3, b],
    ] as const) {
      expect(JSON.stringify(f)).not.toContain(cliente.ip!);
      expect(String(f.huella_ip)).toMatch(/^\\x[0-9a-f]{64}$/);
    }
  });

  it('IPv6: todas las direcciones del mismo /64 son la misma conexión; otro /64, no', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    const direcciones = [
      '2001:db8:abcd:12::1',
      '2001:0db8:abcd:0012:0000:0000:0000:0002',
      '2001:db8:abcd:12:ffff:ffff:ffff:ffff',
      '2001:db8:abcd:12:1:2:3:4',
      '2001:DB8:ABCD:12::99',
    ];
    for (const ip of direcciones) await crearOk(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx, ip));
    esperarError(
      await enviarPedido(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx, '2001:db8:abcd:12::7')),
      429,
      'DEMASIADOS_PEDIDOS',
    );
    const otroPrefijo = await crearOk(
      ctx,
      l,
      cuerpoW2(w.A),
      clienteNuevo(ctx, '2001:db8:abcd:13::1'),
    );
    expect(otroPrefijo.estado).toBe('PENDIENTE');
  });

  it('las escrituras distintas de la misma IP cuentan igual: IPv6 abreviada, expandida, en mayúsculas y con ceros de más', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    const mismas = [
      '2001:db8::1',
      '2001:0db8:0000:0000:0000:0000:0000:0001',
      '2001:db8:0:0:0:0:0:1',
      '2001:DB8::1',
    ];
    for (const ip of mismas) await crearOk(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx, ip));
    await crearOk(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx, '2001:db8::1'));
    esperarError(
      await enviarPedido(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx, '2001:db8:0:0:0:0:0:1')),
      429,
      'DEMASIADOS_PEDIDOS',
    );
  });

  it('diez pedidos simultáneos desde la misma IP con celulares distintos no pasan del límite', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    const cliente = clienteNuevo(ctx);
    const previos: string[] = [];
    for (let i = 0; i < 2; i += 1) previos.push((await crearOk(ctx, l, cuerpoW2(w.A), cliente)).id);
    const respuestas = await Promise.all(
      Array.from({ length: 10 }, () => enviarPedido(ctx, l, cuerpoW2(w.A), cliente)),
    );
    const creadas = respuestas.filter((r) => r.status === 201);
    expect(creadas.length).toBeGreaterThanOrEqual(1);
    expect(creadas.length).toBeLessThanOrEqual(3);
    for (const r of respuestas.filter((x) => x.status !== 201)) {
      esperarError(r, 429, 'DEMASIADOS_PEDIDOS');
    }
    const huella = String((await filaPedidoWeb(admin, previos[0]!))!.huella_ip).slice(2);
    expect(
      await contar(
        admin,
        `SELECT 1 FROM pedido_web WHERE sucursal_id = '${l.sucursalId}' AND huella_ip = decode('${huella}', 'hex')`,
      ),
    ).toBeLessThanOrEqual(5);
  });
});

// ===================================================================================================
// Criterio 28 · tope de la sucursal
// ===================================================================================================

describe('criterio 28 · tope de 30 pedidos pendientes por sucursal', () => {
  /** Crea `n` pedidos pendientes con celular e IP distintos. */
  async function llenar(l: Lugar, n: number): Promise<CuerpoWeb[]> {
    const w = await mundo();
    const cuerpos: CuerpoWeb[] = [];
    for (let i = 0; i < n; i += 1) {
      const cuerpo = cuerpoW2(w.A);
      await crearOk(ctx, l, cuerpo, clienteNuevo(ctx));
      cuerpos.push(cuerpo);
    }
    return cuerpos;
  }

  it('con 30 pendientes vigentes, el siguiente es 429 DEMASIADOS_PEDIDOS con Retry-After 60 y no guarda nada', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    await llenar(l, 30);
    const antes = await huellaDePedidos(admin, w.A.empresaId);
    const cuerpo = cuerpoW2(w.A);
    const res = await enviarPedido(ctx, l, cuerpo, clienteNuevo(ctx));
    esperarError(res, 429, 'DEMASIADOS_PEDIDOS');
    expect(res.body.mensaje).toBe('Estamos recibiendo muchos pedidos. Escríbenos por WhatsApp');
    expect(res.headers['retry-after']).toBe('60');
    expect(await huellaDePedidos(admin, w.A.empresaId)).toEqual(antes);
    expect(await filaOrden(admin, cuerpo.id)).toBeNull();
  });

  it('otra sucursal no cuenta: con S3 llena, S1 sigue aceptando', async () => {
    const w = await mundo();
    const l3 = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    await llenar(l3, 30);
    const ok = await crearOk(ctx, await L(), cuerpoW2(w.A), clienteNuevo(ctx));
    expect(ok.estado).toBe('PENDIENTE');
  });

  it('los vencidos no cuentan: a los 30 minutos de los primeros, se vuelve a aceptar', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    await llenar(l, 30);
    esperarError(
      await enviarPedido(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx)),
      429,
      'DEMASIADOS_PEDIDOS',
    );
    ctx.reloj.avanzar(30 * MINUTO);
    const ok = await crearOk(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx));
    expect(ok.estado).toBe('PENDIENTE');
  });

  it('un pendiente que se rechaza o se confirma libera un lugar', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    const { token } = await personaConRol(w, w.A, 'CAJERO', l);
    const cuerpos = await llenar(l, 30);
    esperarError(
      await enviarPedido(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx)),
      429,
      'DEMASIADOS_PEDIDOS',
    );
    await rechazarOk(ctx, token, cuerpos[0]!.id, 'Pedido falso');
    exigirEstado(
      await enviarPedido(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx)),
      201,
      'tras rechazar uno',
    );
    esperarError(
      await enviarPedido(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx)),
      429,
      'DEMASIADOS_PEDIDOS',
    );
    await confirmarOk(ctx, token, cuerpos[1]!.id, { lineas: [{ posicion: 0, cantidad: 1 }] });
    exigirEstado(
      await enviarPedido(ctx, l, cuerpoW2(w.A), clienteNuevo(ctx)),
      201,
      'tras confirmar otro',
    );
  });

  it('una réplica con el tope lleno responde 201 (no es un pedido nuevo)', async () => {
    const w = await mundo();
    const l = await lugarAparte('S3', 'san-borja');
    await diaNuevo(w);
    const cuerpos = await llenar(l, 30);
    // El primer cliente ya no existe como instancia: la réplica llega de otra conexión.
    const res = await enviarPedido(ctx, l, cuerpos[0]!, clienteNuevo(ctx));
    exigirEstado(res, 201, 'réplica con el tope lleno');
  });
});
