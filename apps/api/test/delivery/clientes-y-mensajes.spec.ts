// Historia 008, grupo C4 (T17 y T18) · pruebas del desarrollador (no protegidas) de lo que las protegidas de
// `delivery-critica/` no recorren a fondo:
// - criterio 71: la ficha guarda hasta 5 direcciones de la más reciente a la más antigua; la misma dirección escrita con
//   otras mayúsculas o tildes no se repite; al confirmar un pedido web se actualiza el nombre;
// - criterio 52: un teléfono que no se puede normalizar es 400;
// - criterios 67 a 69: los cuatro mensajes de un pedido con las plantillas de la empresa, el enlace al celular del cliente
//   (sin enlace con un fijo) y el motivo del rechazo.
import { clienteRespuestaSchema, mensajesRespuestaSchema } from '@restaurante/contratos';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { abrirCliente } from '../utilidades';
import {
  MINUTO,
  arrancarDelivery,
  buscarCliente,
  celularNuevo,
  confirmarOk,
  crearOk,
  cuerpoT1,
  cuerpoW1,
  cuerpoW2,
  esperarError,
  exigirEstado,
  lineasTalCual,
  llamar,
  prepararMundo,
  registrarPorTelefono,
  rechazarOk,
  s1,
  ventanaNueva,
  type AppInventario,
  type MundoDelivery,
} from '../delivery-critica/fabrica-delivery';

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
  const w = await mundo();
  await ventanaNueva(w);
  await normalizar(w.A.base, admin);
});

const cajero = async (): Promise<string> => (await mundo()).A.base.t.cajero;

/** Un Lomo saltado (3/4): sin control de stock, para registrar muchos pedidos sin agotar la hamburguesa. */
const lomo = (w: MundoDelivery) => [
  { productoId: w.A.base.carta.lomo, modificadorIds: [w.A.base.carta.mod['3/4']], cantidad: 1 },
];

const entrega = (n: number, direccion = `Av. Larco ${n}`) => ({
  direccion,
  referencia: `Referencia ${n}`,
  distrito: 'Miraflores',
});

describe('criterio 71 · las direcciones de la ficha del cliente', () => {
  it('guarda hasta 5, de la más reciente a la más antigua, y borra la menos reciente al pasar de 5', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    for (let i = 1; i <= 6; i += 1) {
      ctx.reloj.avanzar(MINUTO);
      const cuerpo = cuerpoT1(w.A, {
        cliente: { nombre: 'Rosa Quispe', telefono },
        entrega: entrega(i),
        lineas: lomo(w),
        pago: { forma: 'YAPE' },
      });
      exigirEstado(await registrarPorTelefono(ctx, await cajero(), cuerpo), 201, `registro ${i}`);
    }
    const res = await buscarCliente(ctx, await cajero(), telefono);
    exigirEstado(res, 200, 'la ficha');
    const ficha = clienteRespuestaSchema.parse(res.body);
    expect(ficha.direcciones.map((d) => d.direccion)).toEqual([
      'Av. Larco 6',
      'Av. Larco 5',
      'Av. Larco 4',
      'Av. Larco 3',
      'Av. Larco 2',
    ]);
    expect(ficha.pedidosConfirmados).toBe(6);
  });

  it('la misma dirección con otras mayúsculas o tildes solo actualiza su usadaEn', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    exigirEstado(
      await registrarPorTelefono(
        ctx,
        await cajero(),
        cuerpoT1(w.A, {
          cliente: { nombre: 'Rosa', telefono },
          entrega: entrega(1, 'Av. Cajamarca 10'),
          lineas: lomo(w),
          pago: { forma: 'YAPE' },
        }),
      ),
      201,
      'primer registro',
    );
    const antes = clienteRespuestaSchema.parse(
      (await buscarCliente(ctx, await cajero(), telefono)).body,
    );
    ctx.reloj.avanzar(10 * MINUTO);
    exigirEstado(
      await registrarPorTelefono(
        ctx,
        await cajero(),
        cuerpoT1(w.A, {
          cliente: { nombre: 'Rosa', telefono },
          entrega: { ...entrega(2, 'AV.  CAJAMÁRCA 10'), distrito: 'MIRAFLORES' },
          lineas: lomo(w),
          pago: { forma: 'YAPE' },
        }),
      ),
      201,
      'segundo registro',
    );
    const despues = clienteRespuestaSchema.parse(
      (await buscarCliente(ctx, await cajero(), telefono)).body,
    );
    expect(despues.direcciones).toHaveLength(1);
    expect(despues.direcciones[0]!.id).toBe(antes.direcciones[0]!.id);
    expect(Date.parse(despues.direcciones[0]!.usadaEn)).toBeGreaterThan(
      Date.parse(antes.direcciones[0]!.usadaEn),
    );
  });

  it('al confirmar un pedido web con el teléfono de un cliente guardado se actualiza su nombre y se suma su pedido', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    exigirEstado(
      await registrarPorTelefono(
        ctx,
        await cajero(),
        cuerpoT1(w.A, { cliente: { nombre: 'Rosa Q.', telefono } }),
      ),
      201,
      'registrar por teléfono',
    );
    const cuerpo = cuerpoW1(w.A, { cliente: { nombre: 'Rosa Quispe Díaz', telefono } });
    const pedido = await crearOk(ctx, s1(w.A), cuerpo);
    // Crear no cambia la ficha (criterio 71): sigue con el nombre de antes.
    expect(
      clienteRespuestaSchema.parse((await buscarCliente(ctx, await cajero(), telefono)).body)
        .nombre,
    ).toBe('Rosa Q.');
    await confirmarOk(ctx, await cajero(), pedido.id, { lineas: lineasTalCual(cuerpo) });
    const ficha = clienteRespuestaSchema.parse(
      (await buscarCliente(ctx, await cajero(), telefono)).body,
    );
    expect(ficha.nombre).toBe('Rosa Quispe Díaz');
    expect(ficha.pedidosConfirmados).toBe(2);
    // Misma dirección que T1: no se repite.
    expect(ficha.direcciones).toHaveLength(1);
  });
});

describe('criterio 52 · la búsqueda exacta', () => {
  it('un teléfono que no se puede normalizar es 400 con su campo, y el que no tiene ficha es 404', async () => {
    for (const mal of ['abc', '12345', '887654321']) {
      const res = await buscarCliente(ctx, await cajero(), mal);
      esperarError(res, 400, 'DATOS_INVALIDOS');
    }
    esperarError(await buscarCliente(ctx, await cajero(), celularNuevo()), 404, 'NO_ENCONTRADO');
  });

  it('el teléfono se busca escrito de cualquier forma: con +51, espacios y guiones', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    exigirEstado(
      await registrarPorTelefono(
        ctx,
        await cajero(),
        cuerpoT1(w.A, { cliente: { nombre: 'Rosa', telefono } }),
      ),
      201,
      'registrar',
    );
    const digitos = telefono.replace(/ /g, '');
    for (const escrito of [
      digitos,
      `+51 ${telefono}`,
      `${digitos.slice(0, 3)}-${digitos.slice(3)}`,
    ]) {
      exigirEstado(await buscarCliente(ctx, await cajero(), escrito), 200, `buscar ${escrito}`);
    }
  });
});

describe('criterios 67 a 69 · los mensajes de un pedido', () => {
  it('trae las cuatro plantillas llenas con los datos del pedido y el enlace al celular del cliente', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    const cuerpo = cuerpoW1(w.A, { cliente: { nombre: 'Rosa Quispe', telefono } });
    const pedido = await crearOk(ctx, s1(w.A), cuerpo);
    const res = await llamar(ctx, await cajero(), {
      metodo: 'get',
      ruta: `/pedidos/${pedido.id}/mensajes`,
    });
    exigirEstado(res, 200, 'GET /pedidos/:id/mensajes');
    const { mensajes } = mensajesRespuestaSchema.parse(res.body);
    expect(mensajes.map((m) => m.tipo)).toEqual([
      'CONFIRMADO',
      'RECHAZADO',
      'LISTO_PARA_RECOGER',
      'EN_CAMINO',
    ]);
    const confirmado = mensajes[0]!;
    expect(confirmado.texto).toBe(
      `Hola Rosa Quispe, confirmamos tu pedido ${pedido.numero} de ${w.A.nombreCarta}. Total: S/ 59.80. Estará listo en 40 minutos. ¡Gracias!`,
    );
    const e164 = `51${telefono.replace(/ /g, '')}`;
    for (const m of mensajes) {
      expect(m.url).toBe(`https://wa.me/${e164}?text=${encodeURIComponent(m.texto)}`);
      expect(m.texto).not.toMatch(/\{[a-z]+\}/);
    }
  });

  it('usa las plantillas de la empresa y, tras rechazar, el motivo; con un teléfono fijo no hay enlace', async () => {
    const w = await mundo();
    const t = w.A.base.t;
    exigirEstado(
      await llamar(ctx, t.admin, {
        metodo: 'put',
        ruta: '/delivery/mensajes',
        cuerpo: {
          plantillas: [{ tipo: 'RECHAZADO', texto: 'No podemos, {nombre}: {motivo} ({sucursal})' }],
        },
      }),
      200,
      'cambiar la plantilla',
    );
    try {
      const cuerpo = cuerpoW1(w.A, {
        cliente: { nombre: 'Rosa Quispe', telefono: celularNuevo() },
      });
      const pedido = await crearOk(ctx, s1(w.A), cuerpo);
      await rechazarOk(ctx, await cajero(), pedido.id, 'Se agotó');
      const res = await llamar(ctx, await cajero(), {
        metodo: 'get',
        ruta: `/pedidos/${pedido.id}/mensajes`,
      });
      exigirEstado(res, 200, 'mensajes del rechazado');
      const rechazado = mensajesRespuestaSchema
        .parse(res.body)
        .mensajes.find((m) => m.tipo === 'RECHAZADO')!;
      expect(rechazado.texto).toMatch(/^No podemos, Rosa Quispe: Se agotó \(.+\)$/);

      const fijo = cuerpoT1(w.A, { cliente: { nombre: 'Doña Marta', telefono: '(01) 444-5555' } });
      const registro = await registrarPorTelefono(ctx, await cajero(), fijo);
      exigirEstado(registro, 201, 'registrar con un fijo');
      const delFijo = await llamar(ctx, await cajero(), {
        metodo: 'get',
        ruta: `/pedidos/${fijo.id}/mensajes`,
      });
      exigirEstado(delFijo, 200, 'mensajes de un fijo');
      for (const m of mensajesRespuestaSchema.parse(delFijo.body).mensajes) {
        expect(m.url).toBeNull();
        expect(m.texto).toContain('Doña Marta');
      }
    } finally {
      await llamar(ctx, t.admin, {
        metodo: 'put',
        ruta: '/delivery/mensajes',
        cuerpo: { plantillas: [{ tipo: 'RECHAZADO', texto: null }] },
      });
    }
  });

  it('un pedido de otra empresa o inexistente es 404', async () => {
    const w = await mundo();
    const cuerpo = cuerpoW2(w.B, { consentimiento: false });
    await w.B.base.refrescarSesiones();
    exigirEstado(await registrarPorTelefono(ctx, w.B.base.t.cajero, cuerpo), 201, 'registrar en B');
    esperarError(
      await llamar(ctx, await cajero(), { metodo: 'get', ruta: `/pedidos/${cuerpo.id}/mensajes` }),
      404,
      'NO_ENCONTRADO',
    );
  });
});
