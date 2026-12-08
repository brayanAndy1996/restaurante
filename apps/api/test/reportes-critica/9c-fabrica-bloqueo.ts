// spec: 009-reportes (pruebas protegidas)
//
// Ayudantes de las pruebas protegidas de la entrega 9c sobre el cupo y el tope de tiempo de la exportación a Excel (P1c).
//
// Para detener una exportación sin depender del volumen, la prueba toma desde la conexión de administración
// (`DATABASE_ADMIN_URL`) `LOCK TABLE comprobante IN ACCESS EXCLUSIVE MODE` dentro de una transacción que suelta cuando quiere
// (siempre en un `finally`). Las guardas, la sesión y el alcance de la exportación no leen `comprobante`, así que la
// exportación llega al cupo y se detiene al contar las filas; un 429 responde aunque la tabla esté bloqueada porque no la lee.
// Es el único acceso por SQL de las pruebas de P1c (los datos se hacen por las rutas de la API).
//
// Aviso: el bloqueo es de toda la tabla de la base de pruebas, así que las pruebas de otros archivos que corran a la vez en la
// misma base esperan mientras dura; por eso cada bloqueo dura lo mínimo (de 0,3 a 2 s).
import type { Client } from 'pg';
import { abrirCliente, BASE_DE_PRUEBA } from '../utilidades';
import { llamar } from '../carta-critica/fabrica-permisos-carta';
import {
  cadena,
  descargar,
  filas,
  RUTA_EXPORTACION,
  type Consulta,
  type Descarga,
  type Mundo,
} from './fabrica-reportes';

export const esperar = (ms: number): Promise<void> =>
  new Promise((resolver) => setTimeout(resolver, ms));

export interface Bloqueo {
  /** Suelta el bloqueo (puede llamarse más de una vez). */
  soltar(): Promise<void>;
  /** `true` desde que se soltó. */
  readonly suelto: boolean;
}

/** Toma el bloqueo exclusivo de `comprobante` con una conexión propia de administración. */
export async function bloquearComprobantes(): Promise<Bloqueo> {
  const cliente: Client = await abrirCliente('admin');
  let suelto = false;
  try {
    await cliente.query('BEGIN');
    await cliente.query("SET LOCAL lock_timeout = '30s'");
    await cliente.query('LOCK TABLE comprobante IN ACCESS EXCLUSIVE MODE');
  } catch (error) {
    await cliente.query('ROLLBACK').catch(() => undefined);
    await cliente.end().catch(() => undefined);
    throw error;
  }
  return {
    get suelto() {
      return suelto;
    },
    async soltar() {
      if (suelto) return;
      suelto = true;
      await cliente.query('ROLLBACK').catch(() => undefined);
      await cliente.end().catch(() => undefined);
    },
  };
}

/** Lanza una exportación registrada para esperarla al final (ver `conComprobantesBloqueados`). */
export type Lanzar = (token: string | undefined, consulta: Consulta) => Registro;

/**
 * Toma el bloqueo, corre `fn` y lo suelta siempre (`finally`); después espera a que terminen todas las exportaciones que `fn`
 * lanzó con `lanzar` (las que quedaron esperando el bloqueo responden al soltarlo), para que no contaminen la prueba siguiente
 * con filas de auditoría tardías. `lanzar` anota en cada `Registro` si respondió antes de soltar el bloqueo.
 */
export async function conComprobantesBloqueados<T>(
  m: Mundo,
  fn: (bloqueo: Bloqueo, lanzar: Lanzar) => Promise<T>,
): Promise<T> {
  const bloqueo = await bloquearComprobantes();
  const lanzadas: Registro[] = [];
  const lanzar: Lanzar = (token, consulta) => {
    const registro = lanzarExportacion(m, token, consulta, bloqueo);
    lanzadas.push(registro);
    return registro;
  };
  try {
    return await fn(bloqueo, lanzar);
  } finally {
    await bloqueo.soltar();
    await Promise.allSettled(lanzadas.map((r) => r.promesa));
  }
}

/** Cuántas sentencias de la API esperan hoy un bloqueo de `comprobante` (vistas por el administrador). */
export async function esperandoComprobante(): Promise<number> {
  const r = await filas(
    `SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = $1 AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()
        AND query ~* 'comprobante'`,
    [BASE_DE_PRUEBA],
  );
  return Number(r[0]!.n);
}

/**
 * Espera a que haya `cuantas` sentencias más esperando el bloqueo que cuando se tomó (`base`, de `esperandoComprobante`
 * antes de lanzar las peticiones) y deja un respiro corto. Falla si no llegan en `limiteMs`.
 */
export async function esperarEsperas(
  base: number,
  cuantas: number,
  limiteMs = 15_000,
): Promise<void> {
  const inicio = Date.now();
  while (Date.now() - inicio < limiteMs) {
    if ((await esperandoComprobante()) - base >= cuantas) {
      await esperar(150);
      return;
    }
    await esperar(50);
  }
  throw new Error(
    `Las ${cuantas} exportaciones no llegaron a esperar la tabla comprobante en ${limiteMs} ms`,
  );
}

export interface Registro {
  /** La respuesta cuando llegue. */
  promesa: Promise<Descarga>;
  /** Terminó (con cualquier respuesta). */
  readonly terminada: boolean;
  /** La respuesta, una vez terminada. */
  readonly descarga: Descarga | undefined;
  /** Milisegundos desde que se lanzó hasta que respondió (una vez terminada). */
  readonly tardo: number | undefined;
  /** Respondió mientras el bloqueo seguía tomado (`undefined` si no hay bloqueo o aún no responde). */
  readonly antesDeSoltar: boolean | undefined;
}

/** Lanza `GET /reportes/comprobantes/exportacion` y anota cuándo y cómo respondió, sin esperarla. */
export function lanzarExportacion(
  m: Mundo,
  token: string | undefined,
  consulta: Consulta,
  bloqueo?: Bloqueo,
): Registro {
  const inicio = Date.now();
  let descarga: Descarga | undefined;
  let tardo: number | undefined;
  let antesDeSoltar: boolean | undefined;
  const promesa = descargar(m.ctx, token, RUTA_EXPORTACION, consulta).then((d) => {
    descarga = d;
    tardo = Date.now() - inicio;
    antesDeSoltar = bloqueo === undefined ? undefined : !bloqueo.suelto;
    return d;
  });
  // Una exportación que se deja colgar no debe tumbar la prueba con un rechazo sin atender.
  promesa.catch(() => undefined);
  return {
    promesa,
    get terminada() {
      return descarga !== undefined;
    },
    get descarga() {
      return descarga;
    },
    get tardo() {
      return tardo;
    },
    get antesDeSoltar() {
      return antesDeSoltar;
    },
  };
}

/** Espera la respuesta hasta `ms`; `false` si no llegó (la petición sigue en curso y se atiende al soltar el bloqueo). */
export async function respondioEn(
  registro: { promesa: Promise<unknown> },
  ms: number,
): Promise<boolean> {
  return Promise.race([registro.promesa.then(() => true), esperar(ms).then(() => false)]);
}

/** Pide la exportación con `HEAD` (la ruta solo existe para `GET`). */
export function pedirConHead(
  m: Mundo,
  token: string | undefined,
  consulta: Consulta,
): Promise<{ status: number; headers: Record<string, string> }> {
  return llamar(m.ctx, token, {
    metodo: 'head' as never,
    ruta: `${RUTA_EXPORTACION}${cadena(consulta)}`,
  }) as unknown as Promise<{ status: number; headers: Record<string, string> }>;
}
