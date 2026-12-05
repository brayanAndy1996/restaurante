// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Ronda 1 de ataque adversarial contra 8a, falla F1 (criterios 2, 53, 54, 63 y 71): una dirección (o un distrito) cuya
// forma normalizada (NFD, sin marcas) crece mucho. Cada sílaba hangul precompuesta (U+D55C, "한") se descompone en 3 jamo
// al normalizar, así que una dirección de 200 caracteres (el máximo de la entrada) da una clave de 600, más que los 400
// que admite `cliente_direccion.clave_normalizada`; y un distrito de 60 da 180, más que los 60 que admite
// `tarifa_envio.distrito_normalizado`. El pedido web se crea sin tocar la ficha del cliente (criterio 71), así que el 201
// de crear no avisa del problema: aparece al confirmar (o al registrar por teléfono con consentimiento), y la base
// rechazaba la clave con un 500 que dejaba el pedido imposible de confirmar para siempre.
//
// Lo que se afirma (plan, "Decisiones tras la ronda 1"): la operación termina con éxito, la dirección o el distrito que
// ve el cliente quedan intactos (solo cambia la clave interna de búsqueda, cuyo valor exacto no se afirma) y el ticket y
// el WhatsApp muestran la dirección completa sin recortar.
// Hoy falla: confirmar, registrar por teléfono o configurar el distrito responden 500.
import {
  confirmacionRespuestaSchema,
  registroTelefonicoRespuestaSchema,
} from '@restaurante/contratos';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  buscarCliente,
  celularNuevo,
  configDeEjemplo,
  confirmar,
  crearOk,
  cuerpoT1,
  cuerpoW1,
  detalleOk,
  exigirEstado,
  guardarDelivery,
  leerEnlaceWhatsapp,
  lineasTalCual,
  llamar,
  ponerImpresoraDeCaja,
  prepararMundo,
  registrarPorTelefono,
  s1,
  trabajosDeTipo,
  ventanaNueva,
  type AppInventario,
  type MundoDelivery,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

/** Una sílaba hangul precompuesta: en NFD son 3 caracteres. */
const SILABA = '한';
/** 200 caracteres (el máximo de `direccion`): su clave normalizada mide 600 caracteres. */
const DIRECCION_LARGA = SILABA.repeat(200);
/** 60 caracteres (el máximo de `distrito`): su forma normalizada mide 180 caracteres. */
const DISTRITO_LARGO = SILABA.repeat(60);

let ctx: AppInventario;
let admin: Client;
let mundoPendiente: Promise<MundoDelivery> | undefined;
const mundo = (): Promise<MundoDelivery> => (mundoPendiente ??= prepararMundo(ctx));
let impresoraPendiente: Promise<void> | undefined;
const conImpresora = async (): Promise<void> => {
  const w = await mundo();
  impresoraPendiente ??= ponerImpresoraDeCaja(w, w.A, s1(w.A));
  await impresoraPendiente;
};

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

/** Todo el texto de un documento de impresión sin espacios ni saltos: aguanta que el ticket parta la dirección en líneas. */
function textoPlano(valor: unknown): string {
  const trozos: string[] = [];
  const recorrer = (v: unknown): void => {
    if (typeof v === 'string') trozos.push(v);
    else if (Array.isArray(v)) v.forEach(recorrer);
    else if (v !== null && typeof v === 'object') Object.values(v).forEach(recorrer);
  };
  recorrer(valor);
  return trozos.join('').replace(/\s+/g, '');
}

describe('F1 · una dirección que crece mucho al normalizarse no impide confirmar ni registrar', () => {
  it('pedido web: crear da 201, confirmar da 200 y guarda la ficha con la dirección tal cual; el ticket la muestra completa', async () => {
    await conImpresora();
    const w = await mundo();
    const telefono = celularNuevo();
    const cuerpo = cuerpoW1(w.A, {
      cliente: { nombre: 'Rosa Quispe', telefono },
      entrega: {
        direccion: DIRECCION_LARGA,
        referencia: 'Frente al parque',
        distrito: 'Miraflores',
      },
    });
    // Crear no escribe la ficha: sigue en 201 y el WhatsApp del cliente lleva la dirección completa.
    const p = await crearOk(ctx, s1(w.A), cuerpo);
    expect(leerEnlaceWhatsapp(p.whatsapp.url).texto).toContain(
      `Dirección: ${DIRECCION_LARGA}, Miraflores`,
    );

    // Confirmar: hoy 500 (la clave de la ficha rebasa el CHECK de la base); debe ser 200.
    const res = await confirmar(ctx, w.A.base.t.cajero, p.id, { lineas: lineasTalCual(cuerpo) });
    exigirEstado(res, 200, 'confirmar un pedido con una dirección de 200 caracteres hangul');
    const r = confirmacionRespuestaSchema.parse(res.body);
    expect(r.pedido.estado).toBe('ABIERTA');
    expect(r.pedido.entrega).toMatchObject({ direccion: DIRECCION_LARGA, distrito: 'Miraflores' });

    // La ficha del cliente guarda la dirección tal cual, sin recortar el texto.
    const ficha = await buscarCliente(ctx, w.A.base.t.cajero, telefono);
    exigirEstado(ficha, 200, 'la ficha del cliente después de confirmar');
    expect(ficha.body.direcciones).toHaveLength(1);
    expect(ficha.body.direcciones[0]).toMatchObject({
      direccion: DIRECCION_LARGA,
      referencia: 'Frente al parque',
      distrito: 'Miraflores',
    });

    // El detalle y el ticket muestran la dirección completa.
    const d = await detalleOk(ctx, w.A.base.t.cajero, p.id);
    expect(d.estado).toBe('ABIERTA');
    expect(d.entrega.direccion).toBe(DIRECCION_LARGA);
    const trabajos = await trabajosDeTipo(admin, s1(w.A).sucursalId, 'PEDIDO', p.id);
    expect(trabajos).toHaveLength(1);
    expect(textoPlano(trabajos[0]!.documento)).toContain(DIRECCION_LARGA);
  });

  it('pedido por teléfono con consentimiento: POST /pedidos da 201, no 500, y la ficha y el ticket llevan la dirección completa', async () => {
    await conImpresora();
    const w = await mundo();
    const telefono = celularNuevo();
    const cuerpo = cuerpoT1(w.A, {
      cliente: { nombre: 'Rosa Quispe', telefono },
      entrega: {
        direccion: DIRECCION_LARGA,
        referencia: 'Frente al parque',
        distrito: 'Miraflores',
      },
    });
    const res = await registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo);
    exigirEstado(res, 201, 'registrar por teléfono con una dirección de 200 caracteres hangul');
    const r = registroTelefonicoRespuestaSchema.parse(res.body);
    expect(r.pedido.estado).toBe('ABIERTA');
    expect(r.pedido.entrega).toMatchObject({ direccion: DIRECCION_LARGA, distrito: 'Miraflores' });

    const ficha = await buscarCliente(ctx, w.A.base.t.cajero, telefono);
    exigirEstado(ficha, 200, 'la ficha del cliente después de registrar');
    expect(ficha.body.direcciones).toHaveLength(1);
    expect(ficha.body.direcciones[0]).toMatchObject({
      direccion: DIRECCION_LARGA,
      referencia: 'Frente al parque',
      distrito: 'Miraflores',
    });

    const trabajos = await trabajosDeTipo(admin, s1(w.A).sucursalId, 'PEDIDO', cuerpo.id);
    expect(trabajos).toHaveLength(1);
    expect(textoPlano(trabajos[0]!.documento)).toContain(DIRECCION_LARGA);
  });

  it('la misma dirección larga dos veces no duplica la ficha (se reconoce por su clave) y confirmar sigue en 200', async () => {
    const w = await mundo();
    const telefono = celularNuevo();
    for (let vez = 0; vez < 2; vez++) {
      const cuerpo = cuerpoW1(w.A, {
        cliente: { nombre: 'Rosa Quispe', telefono },
        entrega: {
          direccion: DIRECCION_LARGA,
          referencia: 'Frente al parque',
          distrito: 'Miraflores',
        },
      });
      const p = await crearOk(ctx, s1(w.A), cuerpo);
      const res = await confirmar(ctx, w.A.base.t.cajero, p.id, { lineas: lineasTalCual(cuerpo) });
      exigirEstado(res, 200, `confirmar la vez ${vez + 1} con la misma dirección larga`);
      await ventanaNueva(w);
    }
    const ficha = await buscarCliente(ctx, w.A.base.t.cajero, telefono);
    exigirEstado(ficha, 200, 'la ficha del cliente');
    expect(ficha.body.direcciones).toHaveLength(1);
    expect(ficha.body.direcciones[0].direccion).toBe(DIRECCION_LARGA);
  });

  it('configurar un distrito de 60 caracteres hangul (180 al normalizar) no da 500: 200 con el nombre intacto, o 400 de validación', async () => {
    const w = await mundo();
    const lugar = s1(w.A);
    try {
      const res = await llamar(ctx, w.A.base.t.admin, {
        metodo: 'put',
        ruta: `/sucursales/${lugar.sucursalId}/delivery`,
        cuerpo: configDeEjemplo(w.A.delivery, {
          costoEnvio: {
            modo: 'POR_DISTRITO',
            fijo: null,
            distritos: [{ nombre: DISTRITO_LARGO, costo: '5.00' }],
          },
        }),
      });
      expect([200, 400], `${res.status} ${res.text}`).toContain(res.status);
      if (res.status === 200) {
        expect(res.body.costoEnvio.distritos).toEqual([
          expect.objectContaining({ nombre: DISTRITO_LARGO, costo: '5.00' }),
        ]);
      }
    } finally {
      await guardarDelivery(ctx, w.A.base.t.admin, lugar.sucursalId, configDeEjemplo(w.A.delivery));
    }
  });
});
