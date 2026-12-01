// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Ronda 2 de ataque adversarial contra 8a, falla F5 (criterios 2, 9 y 63): el esquema de contratos y la API normalizan
// el nombre de un distrito de forma distinta. El esquema solo quita las marcas U+0300 a U+036F; la clave que de verdad se
// guarda (`normalizarDistrito` de `packages/dominio`) quita TODAS las marcas combinantes (`\p{M}`). Dos huecos:
// 1. Un nombre hecho solo de marcas combinantes (U+0301, U+20DD) pasa la validación de largo (1 a 60) pero su clave
//    normalizada queda vacía: hoy rompe el `CHECK` de la base con un 500.
// 2. Dos nombres que el esquema ve distintos ("Miraflores" y "Miraflores" + U+20DD; "Surquillo" y "Surquillo" + U+093C)
//    tienen la MISMA clave real: hoy chocan con el índice único (500) en vez de dar el 400 de "distrito repetido".
//
// Lo que se afirma (plan, "Decisiones tras la ronda 2"): nunca un 500; un nombre sin clave y un distrito repetido son
// `DATOS_INVALIDOS` con el campo `costoEnvio.distritos.<i>.nombre` y la configuración guardada no cambia; dos distritos
// genuinamente distintos siguen guardándose (200).
// Hoy falla: el nombre vacío y el par repetido responden 500.
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  camposDe,
  configDeEjemplo,
  esperarError,
  exigirEstado,
  guardarDelivery,
  llamar,
  prepararMundo,
  s1,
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

/** U+0301, acento agudo combinante: la clave de un nombre hecho solo de esto queda vacía. */
const MARCA_ACENTO = '́';
/** U+20DD, círculo combinante que encierra (categoría Me): el esquema de hoy no lo quita. */
const MARCA_CIRCULO = '⃝';
/** U+093C, nukta devanagari (categoría Mn): tampoco está en el rango U+0300 a U+036F. */
const MARCA_NUKTA = '़';

const porDistrito = (distritos: { nombre: string; costo: string }[]): Libre => ({
  modo: 'POR_DISTRITO',
  fijo: null,
  distritos,
});

/** `PUT /sucursales/:id/delivery` de S1 de A con la lista de distritos dada (la respuesta cruda). */
async function guardarConDistritos(
  w: MundoDelivery,
  distritos: { nombre: string; costo: string }[],
) {
  return llamar(ctx, w.A.base.t.admin, {
    metodo: 'put',
    ruta: `/sucursales/${s1(w.A).sucursalId}/delivery`,
    cuerpo: configDeEjemplo(w.A.delivery, { costoEnvio: porDistrito(distritos) }),
  });
}

/** La configuración guardada de S1 de A (`GET`), para comprobar que una entrada rechazada no cambia nada. */
async function configGuardada(w: MundoDelivery): Promise<unknown> {
  const res = await llamar(ctx, w.A.base.t.admin, {
    metodo: 'get',
    ruta: `/sucursales/${s1(w.A).sucursalId}/delivery`,
  });
  exigirEstado(res, 200, 'la configuración de delivery guardada');
  return res.body;
}

async function restaurar(w: MundoDelivery): Promise<void> {
  await guardarDelivery(ctx, w.A.base.t.admin, s1(w.A).sucursalId, configDeEjemplo(w.A.delivery));
}

describe('F5 · un distrito cuyo nombre normaliza a vacío es 400 DATOS_INVALIDOS, no 500', () => {
  const NOMBRES_VACIOS: [string, string][] = [
    ['una sola marca de acento (U+0301)', MARCA_ACENTO],
    ['una sola marca de círculo combinante (U+20DD)', MARCA_CIRCULO],
    ['una sola marca nukta (U+093C)', MARCA_NUKTA],
    ['varias marcas distintas juntas', `${MARCA_ACENTO}${MARCA_CIRCULO}${MARCA_NUKTA}`],
    ['marcas con espacios alrededor', ` ${MARCA_CIRCULO} `],
  ];

  for (const [descripcion, nombre] of NOMBRES_VACIOS) {
    it(`${descripcion}: rechazado con el campo del distrito y la configuración queda igual`, async () => {
      const w = await mundo();
      await restaurar(w);
      const antes = await configGuardada(w);
      try {
        // El distrito sin clave va en segunda posición, después de uno válido.
        const res = await guardarConDistritos(w, [
          { nombre: 'Miraflores', costo: '5.00' },
          { nombre, costo: '6.00' },
        ]);
        expect(res.status, `no debe ser 500: ${res.status} ${res.text}`).toBeLessThan(500);
        esperarError(res, 400, 'DATOS_INVALIDOS');
        expect(camposDe(res)).toContain('costoEnvio.distritos.1.nombre');
        expect(await configGuardada(w)).toEqual(antes);
      } finally {
        await restaurar(w);
      }
    });
  }

  it('el nombre sin clave como único distrito (posición 0) también es DATOS_INVALIDOS con su campo', async () => {
    const w = await mundo();
    await restaurar(w);
    const antes = await configGuardada(w);
    try {
      const res = await guardarConDistritos(w, [{ nombre: MARCA_ACENTO, costo: '5.00' }]);
      expect(res.status, `no debe ser 500: ${res.status} ${res.text}`).toBeLessThan(500);
      esperarError(res, 400, 'DATOS_INVALIDOS');
      expect(camposDe(res)).toContain('costoEnvio.distritos.0.nombre');
      expect(await configGuardada(w)).toEqual(antes);
    } finally {
      await restaurar(w);
    }
  });

  it('nada queda guardado en la tabla de tarifas con una clave vacía', async () => {
    const w = await mundo();
    await restaurar(w);
    try {
      await guardarConDistritos(w, [
        { nombre: 'Miraflores', costo: '5.00' },
        { nombre: MARCA_CIRCULO, costo: '6.00' },
      ]);
      const { rows } = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM tarifa_envio
          WHERE empresa_id = $1 AND distrito_normalizado = ''`,
        [w.A.empresaId],
      );
      expect(rows[0]!.n).toBe(0);
    } finally {
      await restaurar(w);
    }
  });
});

describe('F5 · dos distritos con la misma clave real son 400 por repetido, no 500', () => {
  const PARES: [string, string, string][] = [
    ['con un círculo combinante (U+20DD)', 'Miraflores', `Miraflores${MARCA_CIRCULO}`],
    ['con una nukta (U+093C)', 'Surquillo', `Surquillo${MARCA_NUKTA}`],
  ];

  for (const [descripcion, primero, segundo] of PARES) {
    it(`"${primero}" y "${segundo}" (${descripcion}): repetido en la segunda posición y la configuración queda igual`, async () => {
      const w = await mundo();
      await restaurar(w);
      const antes = await configGuardada(w);
      try {
        const res = await guardarConDistritos(w, [
          { nombre: primero, costo: '5.00' },
          { nombre: segundo, costo: '6.00' },
        ]);
        expect(res.status, `no debe ser 500: ${res.status} ${res.text}`).toBeLessThan(500);
        esperarError(res, 400, 'DATOS_INVALIDOS');
        expect(camposDe(res)).toContain('costoEnvio.distritos.1.nombre');
        expect(await configGuardada(w)).toEqual(antes);
      } finally {
        await restaurar(w);
      }
    });

    it(`el mismo par al revés ("${segundo}" y "${primero}") también es repetido, en la segunda posición`, async () => {
      const w = await mundo();
      await restaurar(w);
      const antes = await configGuardada(w);
      try {
        const res = await guardarConDistritos(w, [
          { nombre: segundo, costo: '6.00' },
          { nombre: primero, costo: '5.00' },
        ]);
        expect(res.status, `no debe ser 500: ${res.status} ${res.text}`).toBeLessThan(500);
        esperarError(res, 400, 'DATOS_INVALIDOS');
        expect(camposDe(res)).toContain('costoEnvio.distritos.1.nombre');
        expect(await configGuardada(w)).toEqual(antes);
      } finally {
        await restaurar(w);
      }
    });
  }

  it('un par repetido en medio de otros distritos válidos señala solo al repetido', async () => {
    const w = await mundo();
    await restaurar(w);
    try {
      const res = await guardarConDistritos(w, [
        { nombre: 'San Isidro', costo: '7.00' },
        { nombre: 'Miraflores', costo: '5.00' },
        { nombre: 'Barranco', costo: '8.00' },
        { nombre: `Miraflores${MARCA_CIRCULO}`, costo: '6.00' },
      ]);
      expect(res.status, `no debe ser 500: ${res.status} ${res.text}`).toBeLessThan(500);
      esperarError(res, 400, 'DATOS_INVALIDOS');
      expect(camposDe(res)).toContain('costoEnvio.distritos.3.nombre');
      expect(camposDe(res)).not.toContain('costoEnvio.distritos.0.nombre');
    } finally {
      await restaurar(w);
    }
  });
});

describe('F5 · control: distritos genuinamente distintos se guardan', () => {
  it('"Miraflores" y "Surco" dan 200 y vuelven tal cual', async () => {
    const w = await mundo();
    try {
      const res = await guardarConDistritos(w, [
        { nombre: 'Miraflores', costo: '5.00' },
        { nombre: 'Surco', costo: '9.00' },
      ]);
      exigirEstado(res, 200, 'dos distritos distintos (008, criterio 2)');
      expect(res.body.costoEnvio.distritos).toEqual([
        expect.objectContaining({ nombre: 'Miraflores', costo: '5.00' }),
        expect.objectContaining({ nombre: 'Surco', costo: '9.00' }),
      ]);
    } finally {
      await restaurar(w);
    }
  });
});
