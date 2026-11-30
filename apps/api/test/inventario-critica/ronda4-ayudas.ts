// spec: 007-inventario (pruebas protegidas)
//
// Ayudantes de las pruebas protegidas de la ronda 4 de ataque adversarial (007-inventario, entrega 7a). Solo usan contratos
// públicos (las rutas de `/carta`, el salón y `/ordenes`) y un cliente administrador para retener filas y tablas y fijar el orden
// de los hechos. No leen la implementación de la historia.
import { randomBytes } from 'node:crypto';
import type { Client } from 'pg';
import { crearEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { llamar, type MundoEmpresa, type Res } from './fabrica-inventario';

export const dormir = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

/** Un simple propio de la prueba (con el tipo de control dado); `seVendeSolo: false` para componentes y ligados. */
export async function simpleDeRonda4(
  m: MundoEmpresa,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const vendeSolo = extra.seVendeSolo !== false;
  const p = await crearEnCarta(
    m.ctx,
    m.t.admin,
    '/carta/productos',
    simpleNuevo(m.carta, {
      nombre: `R4 ${randomBytes(4).toString('hex')}`,
      tipoControlStock: 'SIN_CONTROL',
      ...(vendeSolo ? { precio: '5.00' } : { precio: undefined, seVendeSolo: false }),
      ...extra,
    }),
  );
  return p.id;
}

/**
 * Crea `cuantos` simples que se venden solos y devuelve sus ids de menor a mayor. El orden de candados es por id: el primero
 * es el menor de todos (con 6 candidatos queda, en promedio, por debajo de 0,15 del rango de los UUID) y sirve de producto
 * retenido por la prueba, el primero que el envío pide.
 */
export async function vendiblesOrdenados(m: MundoEmpresa, cuantos = 6): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < cuantos; i++) ids.push(await simpleDeRonda4(m));
  return ids.sort();
}

/**
 * Crea con `crear` hasta obtener un id mayor que `tope`. El `tope` ya es de los menores de varios candidatos, así que cada
 * intento sale bien con probabilidad alta (más de 0,7) y 60 intentos seguidos fallando no ocurren en la práctica
 * (menos de 0,3^60), a diferencia de buscar un id por debajo de un tope que puede quedar cerca de 0.
 */
export async function crearConIdMayorQue(
  crear: () => Promise<string>,
  tope: string,
  maximo = 60,
): Promise<string> {
  for (let intento = 0; intento < maximo; intento++) {
    const id = await crear();
    if (id > tope) return id;
  }
  throw new Error(`No se logró un producto con id mayor que ${tope}`);
}

/** Retiene `FOR UPDATE` un producto: el envío que lo necesite espera a que se suelte. */
export async function retenerProducto(cliente: Client, productoId: string): Promise<void> {
  await cliente.query('BEGIN');
  await cliente.query('SELECT id FROM producto WHERE id = $1 FOR UPDATE', [productoId]);
}

/** `PATCH /carta/productos/:id` con el Administrador; arranca de inmediato (la petición de supertest es perezosa). */
export function patchProducto(
  m: MundoEmpresa,
  id: string,
  cuerpo: Record<string, unknown>,
): Promise<Res> {
  return llamar(m.ctx, m.t.admin, {
    metodo: 'patch',
    ruta: `/carta/productos/${id}`,
    cuerpo,
  }).then((r) => r);
}
