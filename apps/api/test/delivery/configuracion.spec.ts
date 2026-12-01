// Pruebas del desarrollador (no protegidas) · Historia 008, grupo C1 (T7), criterios 1 a 5: la configuración de delivery
// de una sucursal, los mensajes de la empresa y las condiciones para la PWA, con su auditoría, su 404 entre empresas y sus
// rechazos por rol. Usan los ayudantes de las pruebas de la historia (la API real, las dos empresas A y B, la carta de
// ejemplo, "Táper" y "Delivery").
import {
  condicionesInternasSchema,
  deliverySucursalRespuestaSchema,
  plantillasRespuestaSchema,
} from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  DISTRITOS,
  arrancarDelivery,
  auditoriaDe,
  configDeEjemplo,
  esperarError,
  exigirEstado,
  llamar,
  prepararMundo,
  type AppInventario,
  type Libre,
  type MundoDelivery,
} from '../delivery-critica/fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let ctx: AppInventario;
let admin: Client;
let w: MundoDelivery;

beforeAll(async () => {
  ctx = await arrancarDelivery();
  admin = await abrirCliente('admin');
  w = await prepararMundo(ctx);
});

afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

const rutaDe = (sucursalId: string): string => `/sucursales/${sucursalId}/delivery`;
const get = (token: string, sucursalId: string) =>
  llamar(ctx, token, { metodo: 'get', ruta: rutaDe(sucursalId) });
const put = (token: string, sucursalId: string, cuerpo: Libre) =>
  llamar(ctx, token, { metodo: 'put', ruta: rutaDe(sucursalId), cuerpo });

const filasDe = async (tabla: string, sucursalId: string): Promise<number> =>
  (
    await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${tabla} WHERE sucursal_id = $1`,
      [sucursalId],
    )
  ).rows[0]!.n;

// ------------------------------------------------------------------------------------------------
// Criterio 1 · consultar
// ------------------------------------------------------------------------------------------------
describe('criterio 1 · GET /sucursales/:sucursalId/delivery', () => {
  it('S1 de A (configurada y publicada): la configuración de ejemplo, el producto de envío y ningún faltante', async () => {
    const res = await get(w.A.base.t.admin, w.A.base.S1);
    exigirEstado(res, 200, 'consultar la configuración de S1');
    expect(deliverySucursalRespuestaSchema.parse(res.body)).toEqual({
      sucursalId: w.A.base.S1,
      recibePedidosWeb: true,
      recojo: true,
      envio: true,
      costoEnvio: { modo: 'POR_DISTRITO', fijo: null, distritos: DISTRITOS },
      pedidoMinimo: '30.00',
      formasPago: ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'],
      productoEnvio: { id: w.A.delivery, nombre: 'Delivery' },
      tiempoEstimadoMinutos: 40,
      faltantes: [],
    });
  });

  it('una sucursal sin fila guardada responde los valores por defecto y lo que le falta, en orden', async () => {
    const res = await get(w.A.base.t.admin, w.A.base.S2);
    exigirEstado(res, 200, 'consultar S2');
    expect(res.body).toEqual({
      sucursalId: w.A.base.S2,
      recibePedidosWeb: false,
      recojo: true,
      envio: false,
      costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
      pedidoMinimo: null,
      formasPago: ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'],
      productoEnvio: null,
      tiempoEstimadoMinutos: null,
      faltantes: ['CARTA_NO_PUBLICADA', 'WHATSAPP', 'HORARIO'],
    });
    expect(await filasDe('delivery_sucursal', w.A.base.S2)).toBe(0);
  });

  it('una sucursal de B y una inexistente responden el mismo 404', async () => {
    const deB = await get(w.A.base.t.admin, w.B.base.S1);
    const inexistente = await get(w.A.base.t.admin, randomUUID());
    esperarError(deB, 404, 'NO_ENCONTRADO');
    esperarError(inexistente, 404, 'NO_ENCONTRADO');
    expect(deB.body).toEqual(inexistente.body);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 2 · guardar
// ------------------------------------------------------------------------------------------------
describe('criterio 2 · PUT /sucursales/:sucursalId/delivery', () => {
  const S = () => w.A.base.S2;
  const token = () => w.A.base.t.admin;
  const reiniciar = async () => {
    // Deja S2 sin nada guardado (solo para estas pruebas: la tabla se limpia como administrador de la base).
    await admin.query(`DELETE FROM tarifa_envio WHERE sucursal_id = $1`, [S()]);
    await admin.query(`DELETE FROM delivery_sucursal WHERE sucursal_id = $1`, [S()]);
  };

  it('guarda y devuelve lo mismo que luego consulta, con los montos a 2 decimales y los distritos en su orden', async () => {
    await reiniciar();
    const cuerpo = configDeEjemplo(w.A.delivery, {
      pedidoMinimo: '30',
      costoEnvio: {
        modo: 'POR_DISTRITO',
        fijo: null,
        distritos: [
          { nombre: 'Surquillo', costo: '6' },
          { nombre: 'Miraflores', costo: '5.5' },
          { nombre: 'San Isidro', costo: '7.00' },
        ],
      },
      formasPago: ['YAPE', 'EFECTIVO'],
    });
    const res = await put(token(), S(), cuerpo);
    exigirEstado(res, 200, 'guardar');
    const esperado = {
      sucursalId: S(),
      recibePedidosWeb: true,
      recojo: true,
      envio: true,
      costoEnvio: {
        modo: 'POR_DISTRITO',
        fijo: null,
        distritos: [
          { nombre: 'Surquillo', costo: '6.00' },
          { nombre: 'Miraflores', costo: '5.50' },
          { nombre: 'San Isidro', costo: '7.00' },
        ],
      },
      pedidoMinimo: '30.00',
      formasPago: ['YAPE', 'EFECTIVO'],
      productoEnvio: { id: w.A.delivery, nombre: 'Delivery' },
      tiempoEstimadoMinutos: 40,
    };
    expect(res.body).toMatchObject(esperado);
    // Falta lo que no es de esta configuración: la carta sin publicar, el WhatsApp y el horario.
    expect(res.body.faltantes).toEqual(['CARTA_NO_PUBLICADA', 'WHATSAPP', 'HORARIO']);
    const otra = await get(token(), S());
    exigirEstado(otra, 200, 'consultar');
    expect(otra.body).toEqual(res.body);
    expect(await filasDe('tarifa_envio', S())).toBe(3);
  });

  it('cambiar de modo reemplaza la lista de distritos; FIJO y A_COORDINAR no guardan ninguno', async () => {
    await reiniciar();
    exigirEstado(await put(token(), S(), configDeEjemplo(w.A.delivery)), 200, 'POR_DISTRITO');
    expect(await filasDe('tarifa_envio', S())).toBe(3);
    const fijo = await put(
      token(),
      S(),
      configDeEjemplo(w.A.delivery, { costoEnvio: { modo: 'FIJO', fijo: '4', distritos: [] } }),
    );
    exigirEstado(fijo, 200, 'FIJO');
    expect(fijo.body.costoEnvio).toEqual({ modo: 'FIJO', fijo: '4.00', distritos: [] });
    expect(await filasDe('tarifa_envio', S())).toBe(0);
    const coordinar = await put(
      token(),
      S(),
      configDeEjemplo(w.A.delivery, {
        costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
      }),
    );
    exigirEstado(coordinar, 200, 'A_COORDINAR');
    expect(coordinar.body.costoEnvio).toEqual({ modo: 'A_COORDINAR', fijo: null, distritos: [] });
    const vuelve = await put(token(), S(), configDeEjemplo(w.A.delivery));
    exigirEstado(vuelve, 200, 'otra vez POR_DISTRITO');
    expect(vuelve.body.costoEnvio.distritos).toEqual(DISTRITOS);
    expect(await filasDe('tarifa_envio', S())).toBe(3);
  });

  it('los 400 de forma: modo y monto que no cuadran, distritos repetidos sin tildes, formas de pago, tiempo y campos de más', async () => {
    const malos: [string, Libre][] = [
      [
        'FIJO sin monto',
        configDeEjemplo(w.A.delivery, { costoEnvio: { modo: 'FIJO', fijo: null, distritos: [] } }),
      ],
      [
        'FIJO con distritos',
        configDeEjemplo(w.A.delivery, {
          costoEnvio: { modo: 'FIJO', fijo: '3', distritos: DISTRITOS },
        }),
      ],
      [
        'POR_DISTRITO sin distritos',
        configDeEjemplo(w.A.delivery, {
          costoEnvio: { modo: 'POR_DISTRITO', fijo: null, distritos: [] },
        }),
      ],
      [
        'distritos repetidos',
        configDeEjemplo(w.A.delivery, {
          costoEnvio: {
            modo: 'POR_DISTRITO',
            fijo: null,
            distritos: [
              { nombre: 'Miraflores', costo: '5.00' },
              { nombre: ' MIRAFLÓRES ', costo: '6.00' },
            ],
          },
        }),
      ],
      [
        'A_COORDINAR con monto',
        configDeEjemplo(w.A.delivery, {
          costoEnvio: { modo: 'A_COORDINAR', fijo: '3.00', distritos: [] },
        }),
      ],
      [
        'costo fijo de 1000',
        configDeEjemplo(w.A.delivery, {
          costoEnvio: { modo: 'FIJO', fijo: '1000.00', distritos: [] },
        }),
      ],
      ['mínimo de 0', configDeEjemplo(w.A.delivery, { pedidoMinimo: '0.00' })],
      ['formas de pago vacías', configDeEjemplo(w.A.delivery, { formasPago: [] })],
      ['formas de pago repetidas', configDeEjemplo(w.A.delivery, { formasPago: ['YAPE', 'YAPE'] })],
      ['forma de pago desconocida', configDeEjemplo(w.A.delivery, { formasPago: ['CHEQUE'] })],
      ['tiempo de 4 minutos', configDeEjemplo(w.A.delivery, { tiempoEstimadoMinutos: 4 })],
      ['tiempo de 241 minutos', configDeEjemplo(w.A.delivery, { tiempoEstimadoMinutos: 241 })],
      ['empresaId de más', configDeEjemplo(w.A.delivery, { empresaId: randomUUID() })],
      [
        'sin productoEnvioId',
        (() => {
          const { productoEnvioId: _omitido, ...resto } = configDeEjemplo(w.A.delivery);
          return resto;
        })(),
      ],
    ];
    for (const [que, cuerpo] of malos) {
      const res = await put(token(), S(), cuerpo);
      expect(res.status, `${que}: ${res.text}`).toBe(400);
      expect(res.body, que).toMatchObject({ codigo: 'DATOS_INVALIDOS' });
    }
  });

  it('el producto de envío: de B, inexistente o que no sirve es 422 REFERENCIA_INVALIDA con el mismo cuerpo', async () => {
    const deB = await put(token(), S(), configDeEjemplo(w.B.delivery));
    const inexistente = await put(token(), S(), configDeEjemplo(randomUUID()));
    // La Hamburguesa clásica tiene estación y control de stock: no puede cobrar el envío.
    const conEstacion = await put(token(), S(), configDeEjemplo(w.A.base.carta.hamburguesa));
    for (const res of [deB, inexistente, conEstacion]) {
      esperarError(res, 422, 'REFERENCIA_INVALIDA');
      expect((res.body.campos as { campo: string }[]).map((c) => c.campo)).toEqual([
        'productoEnvioId',
      ]);
    }
    expect(deB.body).toEqual(inexistente.body);
    expect(deB.text).not.toContain(w.B.delivery);
  });

  it('con envío y un costo que puede ser mayor que cero, el producto de envío es obligatorio (422 DATOS_INVALIDOS)', async () => {
    const sinProducto: Libre[] = [
      configDeEjemplo(null),
      configDeEjemplo(null, { costoEnvio: { modo: 'FIJO', fijo: '3.00', distritos: [] } }),
      configDeEjemplo(null, { costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] } }),
    ];
    for (const cuerpo of sinProducto) {
      const res = await put(token(), S(), cuerpo);
      esperarError(res, 422, 'DATOS_INVALIDOS');
      expect((res.body.campos as { campo: string }[]).map((c) => c.campo)).toEqual([
        'productoEnvioId',
      ]);
    }
  });

  it('con envío y un costo que no puede ser mayor que cero, el producto es opcional; sin envío, también', async () => {
    await reiniciar();
    const gratis = await put(
      token(),
      S(),
      configDeEjemplo(null, { costoEnvio: { modo: 'FIJO', fijo: '0.00', distritos: [] } }),
    );
    exigirEstado(gratis, 200, 'envío gratis sin producto');
    expect(gratis.body.productoEnvio).toBeNull();
    const sinEnvio = await put(token(), S(), configDeEjemplo(null, { envio: false }));
    exigirEstado(sinEnvio, 200, 'sin envío');
  });

  it('recibir pedidos web exige recojo o delivery (422 DATOS_INVALIDOS); apagado, se puede guardar sin ninguno', async () => {
    const res = await put(token(), S(), configDeEjemplo(null, { recojo: false, envio: false }));
    esperarError(res, 422, 'DATOS_INVALIDOS');
    const apagado = await put(
      token(),
      S(),
      configDeEjemplo(null, { recojo: false, envio: false, recibePedidosWeb: false }),
    );
    exigirEstado(apagado, 200, 'sin recibir pedidos web y sin modalidades');
    expect(apagado.body.faltantes).toContain('MODALIDAD');
  });

  it('el producto de envío que se desactiva deja de contar: sale sin producto y con PRODUCTO_ENVIO en faltantes', async () => {
    await reiniciar();
    // Un producto de envío propio, para no afectar a los demás.
    const familia = await llamar(ctx, w.A.base.t.admin, {
      metodo: 'post',
      ruta: '/carta/familias',
      cuerpo: { nombre: `Envíos ${randomUUID().slice(0, 8)}` },
    });
    exigirEstado(familia, 201, 'familia');
    const producto = await llamar(ctx, w.A.base.t.admin, {
      metodo: 'post',
      ruta: '/carta/productos',
      cuerpo: {
        tipo: 'SIMPLE',
        nombre: `Envío ${randomUUID().slice(0, 8)}`,
        familiaId: familia.body.id,
        seVendeSolo: false,
        afectacionIgv: 'GRAVADO',
        estacionId: null,
        tipoControlStock: 'SIN_CONTROL',
      },
    });
    exigirEstado(producto, 201, 'producto de envío');
    exigirEstado(
      await put(token(), S(), configDeEjemplo(producto.body.id as string)),
      200,
      'usarlo',
    );
    exigirEstado(
      await llamar(ctx, w.A.base.t.admin, {
        metodo: 'patch',
        ruta: `/carta/productos/${producto.body.id as string}`,
        cuerpo: { activo: false },
      }),
      200,
      'desactivarlo',
    );
    const res = await get(token(), S());
    exigirEstado(res, 200, 'consultar');
    expect(res.body.productoEnvio).toBeNull();
    expect(res.body.faltantes).toContain('PRODUCTO_ENVIO');
    // Guardar otra vez el mismo producto ya no se puede.
    esperarError(
      await put(token(), S(), configDeEjemplo(producto.body.id as string)),
      422,
      'REFERENCIA_INVALIDA',
    );
  });

  it('una sucursal de B o inexistente es 404 y no cambia nada en B', async () => {
    const antes = await filasDe('delivery_sucursal', w.B.base.S1);
    const deB = await put(
      token(),
      w.B.base.S1,
      configDeEjemplo(w.A.delivery, { pedidoMinimo: '99' }),
    );
    const inexistente = await put(token(), randomUUID(), configDeEjemplo(w.A.delivery));
    esperarError(deB, 404, 'NO_ENCONTRADO');
    esperarError(inexistente, 404, 'NO_ENCONTRADO');
    expect(deB.body).toEqual(inexistente.body);
    expect(await filasDe('delivery_sucursal', w.B.base.S1)).toBe(antes);
    expect(
      (
        await admin.query(
          `SELECT pedido_minimo::text AS m FROM delivery_sucursal WHERE sucursal_id = $1`,
          [w.B.base.S1],
        )
      ).rows[0].m,
    ).toBe('30.00');
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 5 · quién y auditoría
// ------------------------------------------------------------------------------------------------
describe('criterio 5 · quién configura y la auditoría', () => {
  it('solo el Administrador: el Cajero, el Supervisor y el Mozo reciben 403 sin cambiar nada ni dejar auditoría', async () => {
    const antes = (await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).length;
    const fotoAntes = (await get(w.A.base.t.admin, w.A.base.S1)).body;
    for (const t of [w.A.base.t.cajero, w.A.base.t.supervisor, w.A.base.t.mozo]) {
      esperarError(await get(t, w.A.base.S1), 403, 'PROHIBIDO');
      esperarError(
        await put(t, w.A.base.S1, configDeEjemplo(w.A.delivery, { pedidoMinimo: '99.00' })),
        403,
        'PROHIBIDO',
      );
    }
    expect((await get(w.A.base.t.admin, w.A.base.S1)).body).toEqual(fotoAntes);
    expect((await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).length).toBe(
      antes,
    );
  });

  it('un cambio deja una fila con el antes y el después; repetirlo, un guardado inválido o un rechazo no dejan otra', async () => {
    const token = w.A.base.t.admin;
    const S = w.A.base.S1;
    const antes = (await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).length;
    const cuerpo = configDeEjemplo(w.A.delivery, {
      pedidoMinimo: '45.00',
      tiempoEstimadoMinutos: 50,
    });
    exigirEstado(await put(token, S, cuerpo), 200, 'cambiar');
    const filas = await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal');
    expect(filas).toHaveLength(antes + 1);
    // Con el reloj manual todas las filas tienen la misma hora: se identifica la nueva por su contenido.
    const fila = filas.find((f) => JSON.stringify(f.detalle).includes('45.00'))!;
    expect(fila).toMatchObject({
      entidad: 'delivery_sucursal',
      sucursal_id: S,
      actor_usuario_id: w.m.e.A.base.admin.id,
    });
    expect(fila.sesion_id).not.toBeNull();
    expect(fila.detalle).toEqual({
      cambios: {
        pedidoMinimo: { antes: '30.00', despues: '45.00' },
        tiempoEstimadoMinutos: { antes: 40, despues: 50 },
      },
    });
    exigirEstado(await put(token, S, cuerpo), 200, 'repetir');
    expect((await put(token, S, { ...cuerpo, tiempoEstimadoMinutos: 3 })).status).toBe(400);
    esperarError(await put(token, S, configDeEjemplo(randomUUID())), 422, 'REFERENCIA_INVALIDA');
    expect((await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).length).toBe(
      antes + 1,
    );
    exigirEstado(await put(token, S, configDeEjemplo(w.A.delivery)), 200, 'volver');
    expect((await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).length).toBe(
      antes + 2,
    );
  });

  it('guardar los valores por defecto en una sucursal sin fila no crea fila ni auditoría', async () => {
    const S = w.A.base.S3!;
    const antes = (await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).length;
    exigirEstado(
      await put(w.A.base.t.admin, S, {
        recibePedidosWeb: false,
        recojo: true,
        envio: false,
        costoEnvio: { modo: 'A_COORDINAR', fijo: null, distritos: [] },
        pedidoMinimo: null,
        formasPago: ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'],
        productoEnvioId: null,
        tiempoEstimadoMinutos: null,
      }),
      200,
      'valores por defecto',
    );
    expect(await filasDe('delivery_sucursal', S)).toBe(0);
    expect((await auditoriaDe(admin, w.A.empresaId, 'configurar_delivery_sucursal')).length).toBe(
      antes,
    );
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 3 · mensajes
// ------------------------------------------------------------------------------------------------
describe('criterio 3 · /delivery/mensajes', () => {
  const token = () => w.A.base.t.admin;
  const leer = (t = token()) => llamar(ctx, t, { metodo: 'get', ruta: '/delivery/mensajes' });
  const guardar = (cuerpo: unknown, t = token()) =>
    llamar(ctx, t, { metodo: 'put', ruta: '/delivery/mensajes', cuerpo });

  it('GET: los cuatro tipos con su texto por defecto', async () => {
    const res = await leer();
    exigirEstado(res, 200, 'mensajes');
    const cuerpo = plantillasRespuestaSchema.parse(res.body);
    expect(cuerpo.plantillas.map((p) => p.tipo)).toEqual([
      'CONFIRMADO',
      'RECHAZADO',
      'LISTO_PARA_RECOGER',
      'EN_CAMINO',
    ]);
    expect(cuerpo.plantillas.every((p) => p.porDefecto)).toBe(true);
    expect(cuerpo.plantillas[0]!.texto).toBe(
      'Hola {nombre}, confirmamos tu pedido {numero} de {restaurante}. Total: S/ {total}. Estará listo en {tiempo}. ¡Gracias!',
    );
  });

  it('PUT cambia solo las que vienen, null vuelve al original, y deja una fila por cambio', async () => {
    const filas = async () =>
      (await auditoriaDe(admin, w.A.empresaId, 'configurar_mensajes_delivery')).length;
    const antes = await filas();
    const res = await guardar({
      plantillas: [
        { tipo: 'EN_CAMINO', texto: 'Ya vamos, {nombre}: pedido {numero}.' },
        { tipo: 'RECHAZADO', texto: null },
      ],
    });
    exigirEstado(res, 200, 'guardar');
    const porTipo = Object.fromEntries(
      (res.body.plantillas as { tipo: string; texto: string; porDefecto: boolean }[]).map((p) => [
        p.tipo,
        p,
      ]),
    );
    expect(porTipo.EN_CAMINO).toEqual({
      tipo: 'EN_CAMINO',
      texto: 'Ya vamos, {nombre}: pedido {numero}.',
      porDefecto: false,
    });
    expect(porTipo.RECHAZADO!.porDefecto).toBe(true);
    expect(porTipo.CONFIRMADO!.porDefecto).toBe(true);
    // Solo cambió una: EN_CAMINO (RECHAZADO ya estaba en su texto original).
    const nuevas = await auditoriaDe(admin, w.A.empresaId, 'configurar_mensajes_delivery');
    expect(nuevas).toHaveLength(antes + 1);
    const fila = nuevas.find((f) => JSON.stringify(f.detalle).includes('Ya vamos'))!;
    expect(fila.entidad).toBe('plantilla_mensaje');
    expect(fila.detalle).toMatchObject({
      cambios: [{ tipo: 'EN_CAMINO', despues: { texto: 'Ya vamos, {nombre}: pedido {numero}.' } }],
    });
    // Repetir lo mismo no cambia nada.
    exigirEstado(
      await guardar({
        plantillas: [{ tipo: 'EN_CAMINO', texto: 'Ya vamos, {nombre}: pedido {numero}.' }],
      }),
      200,
      'repetir',
    );
    expect(await filas()).toBe(antes + 1);
    // Volver al original sí cambia.
    const vuelve = await guardar({ plantillas: [{ tipo: 'EN_CAMINO', texto: null }] });
    exigirEstado(vuelve, 200, 'volver');
    expect(vuelve.body.plantillas.every((p: { porDefecto: boolean }) => p.porDefecto)).toBe(true);
    expect(await filas()).toBe(antes + 2);
  });

  it('cada empresa tiene las suyas: lo que cambia A no se ve en B', async () => {
    exigirEstado(
      await guardar({ plantillas: [{ tipo: 'CONFIRMADO', texto: 'Solo de A' }] }),
      200,
      'cambiar en A',
    );
    const deB = await leer(w.B.base.t.admin);
    exigirEstado(deB, 200, 'mensajes de B');
    expect(deB.body.plantillas.every((p: { porDefecto: boolean }) => p.porDefecto)).toBe(true);
    exigirEstado(
      await guardar({ plantillas: [{ tipo: 'CONFIRMADO', texto: null }] }),
      200,
      'volver en A',
    );
  });

  it('400: marcador desconocido, texto vacío o de más de 500, tipo repetido, lista vacía o campos de más; sin fila', async () => {
    const antes = (await auditoriaDe(admin, w.A.empresaId, 'configurar_mensajes_delivery')).length;
    const malos: unknown[] = [
      { plantillas: [{ tipo: 'EN_CAMINO', texto: 'Hola {inventado}' }] },
      { plantillas: [{ tipo: 'EN_CAMINO', texto: '' }] },
      { plantillas: [{ tipo: 'EN_CAMINO', texto: 'x'.repeat(501) }] },
      {
        plantillas: [
          { tipo: 'EN_CAMINO', texto: 'a' },
          { tipo: 'EN_CAMINO', texto: 'b' },
        ],
      },
      { plantillas: [] },
      { plantillas: [{ tipo: 'OTRO', texto: 'a' }] },
      { plantillas: [{ tipo: 'EN_CAMINO', texto: 'a', extra: true }] },
      { plantillas: [{ tipo: 'EN_CAMINO', texto: 'a' }], empresaId: randomUUID() },
    ];
    for (const cuerpo of malos) {
      const res = await guardar(cuerpo);
      expect(res.status, JSON.stringify(cuerpo) + res.text).toBe(400);
    }
    expect((await auditoriaDe(admin, w.A.empresaId, 'configurar_mensajes_delivery')).length).toBe(
      antes,
    );
  });

  it('solo el Administrador: los demás roles reciben 403 y no cambian nada', async () => {
    for (const t of [w.A.base.t.cajero, w.A.base.t.supervisor, w.A.base.t.mozo]) {
      esperarError(await leer(t), 403, 'PROHIBIDO');
      esperarError(
        await guardar({ plantillas: [{ tipo: 'CONFIRMADO', texto: 'Hackeado' }] }, t),
        403,
        'PROHIBIDO',
      );
    }
    const res = await leer();
    expect(res.body.plantillas.every((p: { porDefecto: boolean }) => p.porDefecto)).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 4 · condiciones para la PWA
// ------------------------------------------------------------------------------------------------
describe('criterio 4 · GET /delivery/condiciones', () => {
  const condiciones = (token: string) =>
    llamar(ctx, token, { metodo: 'get', ruta: '/delivery/condiciones' });

  it('el Cajero de S1 recibe las condiciones de su sucursal, sin recibePedidosWeb ni faltantes', async () => {
    const res = await condiciones(w.A.base.t.cajero);
    exigirEstado(res, 200, 'condiciones');
    expect(condicionesInternasSchema.parse(res.body)).toEqual({
      sucursalId: w.A.base.S1,
      recojo: true,
      envio: true,
      costoEnvio: { modo: 'POR_DISTRITO', fijo: null, distritos: DISTRITOS },
      pedidoMinimo: '30.00',
      formasPago: ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'],
      tiempoEstimadoMinutos: 40,
      productoEnvioConfigurado: true,
    });
    expect(res.body).not.toHaveProperty('recibePedidosWeb');
    expect(res.body).not.toHaveProperty('faltantes');
    expect(res.body).not.toHaveProperty('productoEnvio');
  });

  it('el Supervisor y el Administrador con sucursal activa también; el Mozo y Cocina, 403; sin sucursal activa, 409', async () => {
    exigirEstado(await condiciones(w.A.base.t.supervisor), 200, 'supervisor');
    exigirEstado(await condiciones(w.A.base.t.adminS1), 200, 'administrador con S1');
    esperarError(await condiciones(w.A.base.t.mozo), 403, 'PROHIBIDO');
    esperarError(await condiciones(w.A.base.t.cocina), 403, 'PROHIBIDO');
    esperarError(await condiciones(w.A.base.t.admin), 409, 'SUCURSAL_NO_ELEGIDA');
  });

  it('sin sesión es 401', async () => {
    const res = await ctx.http().get('/delivery/condiciones');
    expect(res.status).toBe(401);
  });
});
