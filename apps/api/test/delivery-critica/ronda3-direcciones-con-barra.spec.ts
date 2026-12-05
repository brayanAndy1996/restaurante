// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Ronda 3 de ataque adversarial contra 8a, falla F1 (criterio 71): dos direcciones distintas se funden en la ficha del
// cliente. La clave de una dirección de la ficha se arma uniendo la dirección y el distrito normalizados con un `|`
// literal. Ni la dirección ni el distrito prohíben ese carácter, así que dos pares (dirección, distrito) genuinamente
// distintos ("Jr. Puno 120|Lince" + "Lima" y "Jr. Puno 120" + "Lince|Lima") producen la misma clave y el
// `ON CONFLICT ... DO UPDATE` de la ficha sobrescribe la dirección anterior en vez de agregar una aparte.
//
// Lo que se afirma (plan, "Decisiones tras la ronda 3"): la segunda entrega, que no coincide con la primera ni en la
// dirección ni en el distrito carácter por carácter, es una dirección NUEVA: la ficha queda con 2 direcciones, cada una
// con su referencia, su dirección y su distrito intactos. La misma entrega repetida sigue sin duplicar la ficha.
// Hoy falla: la ficha queda con 1 dirección (la segunda sobrescribe a la primera).
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizar } from '../inventario-critica/fabrica-inventario';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  buscarCliente,
  celularNuevo,
  configDeEjemplo,
  cuerpoT1,
  exigirEstado,
  guardarDelivery,
  prepararMundo,
  registrarPorTelefono,
  s1,
  ventanaNueva,
  type AppInventario,
  type Libre,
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
  const w = await mundo();
  await ventanaNueva(w);
  // Cada pedido de W1 descuenta stock: se repone para que ningún caso se quede sin existencias.
  await normalizar(w.A.base, admin);
});

/** Costo de envío fijo: el distrito es texto libre, sin lista cerrada (así admite cualquier carácter, `|` incluido). */
const ENVIO_FIJO: Libre = { modo: 'FIJO', fijo: '5.00', distritos: [] };

interface Entrega {
  direccion: string;
  referencia: string;
  distrito: string;
}

/** Registra por teléfono (Cajero, con consentimiento) una entrega para ese celular y exige 201. */
async function registrar(
  w: MundoDelivery,
  telefono: string,
  entrega: Entrega,
  que: string,
): Promise<void> {
  const cuerpo = cuerpoT1(w.A, {
    cliente: { nombre: 'Rosa Quispe', telefono },
    entrega,
  });
  const res = await registrarPorTelefono(ctx, w.A.base.t.cajero, cuerpo);
  exigirEstado(res, 201, que);
}

/** Las direcciones de la ficha del cliente de ese celular (`GET /clientes?telefono=`). */
async function direccionesDe(w: MundoDelivery, telefono: string): Promise<Entrega[]> {
  const ficha = await buscarCliente(ctx, w.A.base.t.cajero, telefono);
  exigirEstado(ficha, 200, 'la ficha del cliente (008, criterio 71)');
  return ficha.body.direcciones as Entrega[];
}

/** Deja S1 de A con costo de envío fijo mientras corre `prueba` y vuelve a la configuración de ejemplo al terminar. */
async function conEnvioFijo(w: MundoDelivery, prueba: () => Promise<void>): Promise<void> {
  const lugar = s1(w.A);
  await guardarDelivery(
    ctx,
    w.A.base.t.admin,
    lugar.sucursalId,
    configDeEjemplo(w.A.delivery, { costoEnvio: ENVIO_FIJO }),
  );
  try {
    await prueba();
  } finally {
    await guardarDelivery(ctx, w.A.base.t.admin, lugar.sucursalId, configDeEjemplo(w.A.delivery));
  }
}

describe('F1 · dos direcciones distintas no se funden en la ficha del cliente por un "|"', () => {
  it('la "|" en la dirección de la primera y en el distrito de la segunda: la ficha tiene 2 direcciones con sus datos intactos', async () => {
    const w = await mundo();
    await conEnvioFijo(w, async () => {
      const telefono = celularNuevo();
      const primera: Entrega = {
        direccion: 'Jr. Puno 120|Lince',
        referencia: 'Casa A',
        distrito: 'Lima',
      };
      const segunda: Entrega = {
        direccion: 'Jr. Puno 120',
        referencia: 'Casa B',
        distrito: 'Lince|Lima',
      };
      await registrar(w, telefono, primera, 'registrar por teléfono la primera entrega');
      await registrar(w, telefono, segunda, 'registrar por teléfono la segunda entrega');

      const direcciones = await direccionesDe(w, telefono);
      expect(
        direcciones,
        'la segunda entrega es una dirección nueva, no sobrescribe a la primera',
      ).toHaveLength(2);
      expect(direcciones).toEqual(
        expect.arrayContaining([
          expect.objectContaining(primera),
          expect.objectContaining(segunda),
        ]),
      );
    });
  });

  it('el orden al revés (primero la del "|" en el distrito) también deja 2 direcciones', async () => {
    const w = await mundo();
    await conEnvioFijo(w, async () => {
      const telefono = celularNuevo();
      const primera: Entrega = {
        direccion: 'Jr. Puno 120',
        referencia: 'Casa B',
        distrito: 'Lince|Lima',
      };
      const segunda: Entrega = {
        direccion: 'Jr. Puno 120|Lince',
        referencia: 'Casa A',
        distrito: 'Lima',
      };
      await registrar(w, telefono, primera, 'registrar por teléfono la primera entrega');
      await registrar(w, telefono, segunda, 'registrar por teléfono la segunda entrega');

      const direcciones = await direccionesDe(w, telefono);
      expect(direcciones).toHaveLength(2);
      expect(direcciones).toEqual(
        expect.arrayContaining([
          expect.objectContaining(primera),
          expect.objectContaining(segunda),
        ]),
      );
    });
  });

  it('control: la misma entrega registrada dos veces sigue siendo una sola dirección', async () => {
    const w = await mundo();
    await conEnvioFijo(w, async () => {
      const telefono = celularNuevo();
      const entrega: Entrega = {
        direccion: 'Jr. Puno 120|Lince',
        referencia: 'Casa A',
        distrito: 'Lince|Lima',
      };
      await registrar(w, telefono, entrega, 'registrar por teléfono la entrega (vez 1)');
      await registrar(w, telefono, entrega, 'registrar por teléfono la entrega (vez 2)');

      const direcciones = await direccionesDe(w, telefono);
      expect(direcciones).toHaveLength(1);
      expect(direcciones[0]).toMatchObject(entrega);
    });
  });

  it('control: dos direcciones sin "|" en nada, distintas, ya se guardan como 2', async () => {
    const w = await mundo();
    await conEnvioFijo(w, async () => {
      const telefono = celularNuevo();
      const primera: Entrega = {
        direccion: 'Jr. Puno 120',
        referencia: 'Casa A',
        distrito: 'Lima',
      };
      const segunda: Entrega = {
        direccion: 'Jr. Puno 120',
        referencia: 'Casa B',
        distrito: 'Lince',
      };
      await registrar(w, telefono, primera, 'registrar por teléfono la primera entrega');
      await registrar(w, telefono, segunda, 'registrar por teléfono la segunda entrega');

      const direcciones = await direccionesDe(w, telefono);
      expect(direcciones).toHaveLength(2);
    });
  });
});
