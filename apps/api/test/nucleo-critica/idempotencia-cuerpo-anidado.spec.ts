// spec: 007-inventario (pruebas protegidas)
//
// Entrega 7b, falla del adversarial (ruta crítica: idempotencia de las escrituras): un cuerpo JSON muy anidado con
// `Idempotency-Key` no puede tumbar la API con un 500. Contrato observable:
// - un cuerpo de arreglos (o de objetos y arreglos mezclados) a gran profundidad, que cabe en el límite de 100 KB, con
//   una `Idempotency-Key` válida responde 400 `DATOS_INVALIDOS`, nunca 500 `ERROR_INTERNO`, y sin registrar un error
//   interno en el log;
// - la clave no queda reservada: tras el 400, la misma clave con un cuerpo válido funciona con normalidad (2xx habitual,
//   ni 409 ni 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`) y la petición rechazada no dejó fila en `idempotencia`;
// - el rechazo no deja datos (ni movimientos u operaciones de stock, ni zonas);
// - se cubre una ruta con idempotencia obligatoria (`POST /inventario/ajustes`) y una con idempotencia opcional
//   (`POST /sucursales/:sucursalId/zonas`);
// - control de no regresión: un cuerpo válido y poco anidado con clave sigue respondiendo su 2xx y la réplica con la misma
//   clave devuelve la misma respuesta.
// No se fija la profundidad máxima admitida ni cómo se logra (límite o recorrido iterativo), ni el mensaje ni `campos`.
// Hoy falla: la huella de la entrada recorre el cuerpo de forma recursiva antes de validarlo y desborda la pila (500).
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  arrancarInventario,
  clave,
  crearMundo,
  esperarError,
  exigirEstado,
  huella,
  llamar,
  stockInicial,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
  type Res,
} from '../inventario-critica/fabrica-inventario';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

const LIMITE_CUERPO = 100 * 1024;

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
  await stockInicial(A());
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

// ------------------------------------------------------------------------------------------------
// Cuerpos anidados (texto JSON crudo, bien formado y bajo el límite de 100 KB)
// ------------------------------------------------------------------------------------------------

/** `[[[ … ]]]`: arreglos anidados a la profundidad dada. */
const arreglos = (n: number): string => '['.repeat(n) + ']'.repeat(n);
/** `[{"a":[{"a": … 1 … }]}]`: arreglo, objeto, arreglo, objeto… (profundidad 2 n). */
const arregloYObjeto = (n: number): string => '[{"a":'.repeat(n) + '1' + '}]'.repeat(n);
/** `{"a":[{"a":[ … 1 … ]}]}`: objeto, arreglo, objeto, arreglo… (profundidad 2 n). */
const objetoYArreglo = (n: number): string => '{"a":['.repeat(n) + '1' + ']}'.repeat(n);

const CUERPOS: { nombre: string; texto: string }[] = [
  { nombre: 'arreglos a profundidad 5 000', texto: arreglos(5_000) },
  { nombre: 'arreglos a profundidad 20 000', texto: arreglos(20_000) },
  { nombre: 'arreglos y objetos mezclados a profundidad 10 000', texto: arregloYObjeto(5_000) },
  { nombre: 'objetos y arreglos mezclados a profundidad 20 000', texto: objetoYArreglo(10_000) },
];

it('los cuerpos de la prueba caben en el límite de 100 KB y están bien formados', () => {
  for (const { nombre, texto } of CUERPOS) {
    expect(texto.length, nombre).toBeLessThan(LIMITE_CUERPO);
    expect(() => JSON.parse(texto), nombre).not.toThrow();
  }
});

// ------------------------------------------------------------------------------------------------
// Las dos rutas
// ------------------------------------------------------------------------------------------------

interface RutaDePrueba {
  nombre: string;
  /** Envía `cuerpo` (texto crudo o valor) con la clave dada. */
  enviar(cuerpo: string | object, claveIdem: string): Promise<Res>;
  /** Un cuerpo válido y poco anidado (cada llamada produce uno nuevo con ids propios). */
  valido(): object;
  /** Estado 2xx habitual de la ruta. */
  estadoOk: number;
  /** Lo que la ruta puede dejar en la base: se compara antes y después de un rechazo. */
  fotoDeDatos(): Promise<unknown>;
}

const rutas = (): RutaDePrueba[] => [
  {
    nombre: 'POST /inventario/ajustes (idempotencia obligatoria)',
    enviar: (cuerpo, claveIdem) =>
      llamar(ctx, A().t.supervisor, {
        metodo: 'post',
        ruta: '/inventario/ajustes',
        cuerpo,
        cabeceras: { 'Content-Type': 'application/json', 'Idempotency-Key': claveIdem },
      }),
    valido: () => ({
      id: randomUUID(),
      motivo: 'Conteo',
      lineas: [{ productoId: A().carta.hamburguesa, cantidadContada: 5 }],
    }),
    estadoOk: 201,
    fotoDeDatos: () => huella(admin, A().empresaId),
  },
  {
    nombre: 'POST /sucursales/:sucursalId/zonas (idempotencia opcional)',
    enviar: (cuerpo, claveIdem) =>
      llamar(ctx, A().t.admin, {
        metodo: 'post',
        ruta: `/sucursales/${A().S1}/zonas`,
        cuerpo,
        cabeceras: { 'Content-Type': 'application/json', 'Idempotency-Key': claveIdem },
      }),
    valido: () => ({ nombre: `Z${randomUUID().slice(0, 8)}`, columnas: 4, filas: 3 }),
    estadoOk: 201,
    fotoDeDatos: async () => {
      const { rows } = await admin.query(
        'SELECT count(*)::text AS n FROM zona WHERE empresa_id = $1',
        [A().empresaId],
      );
      return rows[0];
    },
  },
];

/** Cuántas filas de `idempotencia` tiene una clave en la empresa A. */
async function filasDeLaClave(claveIdem: string): Promise<number> {
  const { rows } = await admin.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM idempotencia WHERE empresa_id = $1 AND clave = $2',
    [A().empresaId, claveIdem],
  );
  return rows[0]!.n;
}

describe('cuerpo JSON muy anidado con Idempotency-Key', () => {
  for (const ruta of rutas()) {
    describe(ruta.nombre, () => {
      for (const cuerpo of CUERPOS) {
        it(`${cuerpo.nombre}: 400 DATOS_INVALIDOS, sin error interno ni datos, y la clave queda libre`, async () => {
          const claveIdem = randomUUID();
          const antes = await ruta.fotoDeDatos();
          const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
          let res: Res;
          let erroresInternos = 0;
          try {
            res = await ruta.enviar(cuerpo.texto, claveIdem);
            erroresInternos = error.mock.calls.length;
          } finally {
            error.mockRestore();
          }
          esperarError(res, 400, 'DATOS_INVALIDOS');
          expect(erroresInternos, 'no debe registrarse un error interno').toBe(0);

          // Nada quedó: ni datos de la ruta ni la reserva de la clave.
          expect(await ruta.fotoDeDatos()).toEqual(antes);
          expect(await filasDeLaClave(claveIdem)).toBe(0);

          // La misma clave con un cuerpo válido funciona con normalidad.
          const valido = await ruta.enviar(ruta.valido(), claveIdem);
          exigirEstado(valido, ruta.estadoOk, 'misma clave con un cuerpo válido tras el 400');
          expect(await filasDeLaClave(claveIdem)).toBe(1);
        });
      }
    });
  }
});

describe('control de no regresión: cuerpo válido y poco anidado con clave', () => {
  for (const ruta of rutas()) {
    it(`${ruta.nombre}: responde su 2xx y la réplica con la misma clave devuelve la misma respuesta`, async () => {
      const claveIdem = clave()['Idempotency-Key']!;
      const cuerpo = ruta.valido();
      const primera = await ruta.enviar(cuerpo, claveIdem);
      exigirEstado(primera, ruta.estadoOk, 'cuerpo válido con clave');
      const despuesDeLaPrimera = await ruta.fotoDeDatos();

      const replica = await ruta.enviar(cuerpo, claveIdem);
      expect(replica.status, replica.text).toBe(primera.status);
      expect(replica.body).toEqual(primera.body);
      expect(await ruta.fotoDeDatos()).toEqual(despuesDeLaPrimera);
      expect(await filasDeLaClave(claveIdem)).toBe(1);
    });
  }
});
