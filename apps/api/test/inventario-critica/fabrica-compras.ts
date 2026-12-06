// spec: 007-inventario (pruebas protegidas)
//
// Ayudantes de las pruebas protegidas P5 y P6 de la historia 007, entrega 7b (compras y costo promedio). Solo usan
// contratos públicos: la API real (`crearAplicacion({ inventario: 'real' })`), las rutas de 7b de la tabla de endpoints
// de `spec.md` (proveedores, ingresos, anulación, mínimo y alertas) y un cliente administrador de solo lectura para
// leer filas. Los datos de partida (proveedores, ingresos, saldos) se crean siempre por las rutas públicas, nunca por
// SQL. No leen la implementación de la historia. Importan de `fabrica-inventario.ts` sin tocarlo.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { rucAleatorio } from '../aislamiento/fabrica';
import {
  clave,
  exigirEstado,
  HOY,
  huella,
  llamar,
  type AppCarta,
  type Libre,
  type MundoEmpresa,
  type Res,
} from './fabrica-inventario';

export { rucAleatorio };

/** Las tablas nuevas de 7b ("Cambios al modelo de datos" de `spec.md`). */
export const TABLAS_COMPRAS = [
  'proveedor',
  'ingreso_mercaderia',
  'ingreso_mercaderia_linea',
] as const;
export type TablaCompras = (typeof TABLAS_COMPRAS)[number];

/** Una fecha de documento válida con el reloj de las pruebas (hoy, en Lima; criterio 72). */
export const FECHA_DOCUMENTO = HOY;

export const nombreUnico = (prefijo = 'Distribuidora'): string =>
  `${prefijo} ${randomUUID().slice(0, 12)}`;

/** Un número de documento válido (mayúsculas, dígitos y guiones; criterio 72) y distinto en cada llamada. */
export const numeroUnico = (serie = 'F001'): string =>
  `${serie}-${randomUUID().slice(0, 8).toUpperCase()}`;

// ------------------------------------------------------------------------------------------------
// Proveedores
// ------------------------------------------------------------------------------------------------

export interface CuerpoProveedor {
  nombre: string;
  ruc?: string;
  telefono?: string;
}

export function proveedorCrudo(
  ctx: AppCarta,
  token: string | undefined,
  cuerpo: CuerpoProveedor,
  opciones: { clave?: string } = {},
): Promise<Res> {
  return llamar(ctx, token, {
    metodo: 'post',
    ruta: '/inventario/proveedores',
    cuerpo,
    ...(opciones.clave === undefined ? {} : { cabeceras: clave(opciones.clave) }),
  });
}

/** Crea un proveedor (criterio 63) y exige 201. Sin datos, un nombre único. */
export async function proveedorOk(
  ctx: AppCarta,
  token: string,
  cuerpo: Partial<CuerpoProveedor> = {},
  opciones: { clave?: string } = {},
): Promise<Libre> {
  const res = await proveedorCrudo(ctx, token, { nombre: nombreUnico(), ...cuerpo }, opciones);
  exigirEstado(res, 201, 'crear un proveedor (007, criterio 63)');
  return res.body as Libre;
}

export function modificarProveedorCrudo(
  ctx: AppCarta,
  token: string | undefined,
  id: string,
  cuerpo: Libre,
): Promise<Res> {
  return llamar(ctx, token, { metodo: 'patch', ruta: `/inventario/proveedores/${id}`, cuerpo });
}

export async function modificarProveedorOk(
  ctx: AppCarta,
  token: string,
  id: string,
  cuerpo: Libre,
): Promise<Libre> {
  const res = await modificarProveedorCrudo(ctx, token, id, cuerpo);
  exigirEstado(res, 200, 'modificar un proveedor (007, criterio 64)');
  return res.body as Libre;
}

export function listarProveedoresCrudo(
  ctx: AppCarta,
  token: string | undefined,
  consulta = '',
): Promise<Res> {
  return llamar(ctx, token, { metodo: 'get', ruta: `/inventario/proveedores${consulta}` });
}

// ------------------------------------------------------------------------------------------------
// Ingresos de mercadería
// ------------------------------------------------------------------------------------------------

export interface LineaDeIngreso {
  productoId: string;
  cantidad: number;
  costoTotal: string;
}

export interface OpcionesDeIngreso {
  id?: string;
  clave?: string;
  documento?: { tipo: string; numero?: string };
  fechaDocumento?: string;
  observacion?: string;
}

/** El cuerpo de `POST /inventario/ingresos` (criterio 71). Sin opciones: una factura con número único y fecha de hoy. */
export function cuerpoDeIngreso(
  proveedorId: string,
  lineas: LineaDeIngreso[],
  opciones: OpcionesDeIngreso = {},
): Libre {
  return {
    id: opciones.id ?? randomUUID(),
    proveedorId,
    documento: opciones.documento ?? { tipo: 'FACTURA', numero: numeroUnico() },
    fechaDocumento: opciones.fechaDocumento ?? FECHA_DOCUMENTO,
    lineas,
    ...(opciones.observacion === undefined ? {} : { observacion: opciones.observacion }),
  };
}

export async function ingresarCrudo(
  ctx: AppCarta,
  token: string | undefined,
  proveedorId: string,
  lineas: LineaDeIngreso[],
  opciones: OpcionesDeIngreso = {},
): Promise<Res & { ingresoId: string }> {
  const cuerpo = cuerpoDeIngreso(proveedorId, lineas, opciones);
  const res = await llamar(ctx, token, {
    metodo: 'post',
    ruta: '/inventario/ingresos',
    cuerpo,
    cabeceras: clave(opciones.clave),
  });
  return Object.assign(res, { ingresoId: cuerpo.id as string });
}

/** Registra un ingreso (criterio 71) y exige 201. */
export async function ingresarOk(
  ctx: AppCarta,
  token: string,
  proveedorId: string,
  lineas: LineaDeIngreso[],
  opciones: OpcionesDeIngreso = {},
): Promise<Libre> {
  const res = await ingresarCrudo(ctx, token, proveedorId, lineas, opciones);
  exigirEstado(res, 201, 'registrar un ingreso de mercadería (007, criterio 71)');
  return res.body as Libre;
}

export function anularIngresoCrudo(
  ctx: AppCarta,
  token: string | undefined,
  ingresoId: string,
  motivo = 'Error de digitación',
  opciones: { clave?: string } = {},
): Promise<Res> {
  return llamar(ctx, token, {
    metodo: 'post',
    ruta: `/inventario/ingresos/${ingresoId}/anulacion`,
    cuerpo: { motivo },
    cabeceras: clave(opciones.clave),
  });
}

/** Anula un ingreso (criterio 82) y exige 200. */
export async function anularIngresoOk(
  ctx: AppCarta,
  token: string,
  ingresoId: string,
  motivo = 'Error de digitación',
  opciones: { clave?: string } = {},
): Promise<Libre> {
  const res = await anularIngresoCrudo(ctx, token, ingresoId, motivo, opciones);
  exigirEstado(res, 200, 'anular un ingreso (007, criterio 82)');
  return res.body as Libre;
}

export function obtenerIngresoCrudo(
  ctx: AppCarta,
  token: string | undefined,
  ingresoId: string,
): Promise<Res> {
  return llamar(ctx, token, { metodo: 'get', ruta: `/inventario/ingresos/${ingresoId}` });
}

export function listarIngresosCrudo(
  ctx: AppCarta,
  token: string | undefined,
  consulta = '',
): Promise<Res> {
  return llamar(ctx, token, { metodo: 'get', ruta: `/inventario/ingresos${consulta}` });
}

// ------------------------------------------------------------------------------------------------
// Stock mínimo, alertas y stock valorizado
// ------------------------------------------------------------------------------------------------

export function fijarMinimoCrudo(
  ctx: AppCarta,
  token: string | undefined,
  productoId: string,
  stockMinimo: number | null,
): Promise<Res> {
  return llamar(ctx, token, {
    metodo: 'put',
    ruta: `/inventario/productos/${productoId}/minimo`,
    cuerpo: { stockMinimo },
  });
}

/** Fija o quita el mínimo (criterio 86) y exige 200. */
export async function fijarMinimoOk(
  ctx: AppCarta,
  token: string,
  productoId: string,
  stockMinimo: number | null,
): Promise<Libre> {
  const res = await fijarMinimoCrudo(ctx, token, productoId, stockMinimo);
  exigirEstado(res, 200, 'fijar el stock mínimo (007, criterio 86)');
  return res.body as Libre;
}

export function alertasCrudo(ctx: AppCarta, token: string | undefined): Promise<Res> {
  return llamar(ctx, token, { metodo: 'get', ruta: '/inventario/alertas' });
}

/** `GET /inventario/stock` (criterios 46 y 85) con exigencia de 200. */
export async function stockDeSucursal(ctx: AppCarta, token: string): Promise<Libre> {
  const res = await llamar(ctx, token, { metodo: 'get', ruta: '/inventario/stock' });
  exigirEstado(res, 200, 'GET /inventario/stock');
  return res.body as Libre;
}

/** La fila de un producto en `GET /inventario/stock`. */
export async function filaDeStockHttp(
  ctx: AppCarta,
  token: string,
  productoId: string,
): Promise<Libre> {
  const stock = await stockDeSucursal(ctx, token);
  const fila = (stock.productos as Libre[]).find((p) => p.productoId === productoId);
  if (fila === undefined)
    throw new Error(`GET /inventario/stock no lista el producto ${productoId}`);
  return fila;
}

// ------------------------------------------------------------------------------------------------
// Lectura de filas (cliente administrador)
// ------------------------------------------------------------------------------------------------

/** La fila de `stock_sucursal` con sus costos y su mínimo (columnas de la migración 2 de 7a). */
export async function stockConCostos(
  admin: Client,
  sucursalId: string,
  productoId: string,
): Promise<Libre | null> {
  const { rows } = await admin.query(
    `SELECT saldo, ultimo_numero, costo_promedio::text AS costo_promedio, stock_minimo,
            bajo_minimo_desde
       FROM stock_sucursal WHERE sucursal_id = $1 AND producto_id = $2`,
    [sucursalId, productoId],
  );
  return (rows[0] as Libre | undefined) ?? null;
}

/** Los movimientos de un producto en una sucursal con sus costos como texto (columnas de la migración 2 de 7a). */
export async function kardexConCostos(
  admin: Client,
  sucursalId: string,
  productoId: string,
): Promise<Libre[]> {
  const { rows } = await admin.query(
    `SELECT numero, tipo, cantidad, saldo, origen, origen_id, motivo,
            costo_unitario::text AS costo_unitario, costo_total::text AS costo_total,
            costo_promedio::text AS costo_promedio, creado_por_usuario_id, creado_por_equipo_id,
            creado_por_superadministrador_id, creado_por_sistema
       FROM movimiento_kardex WHERE sucursal_id = $1 AND producto_id = $2 ORDER BY numero`,
    [sucursalId, productoId],
  );
  return rows as Libre[];
}

/** ¿Existe la tabla? (`to_regclass`), para que una foto compare antes y después aunque la tabla aún no exista. */
export async function existeTabla(admin: Client, tabla: string): Promise<boolean> {
  const r = await admin.query<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, [
    `public.${tabla}`,
  ]);
  return r.rows[0]!.t !== null;
}

/** El contenido completo de las tablas de 7b de una empresa (`'SIN_TABLA'` si la tabla no existe). */
export async function fotoDeCompras(
  admin: Client,
  empresaId: string,
): Promise<Record<TablaCompras, unknown>> {
  const salida = {} as Record<TablaCompras, unknown>;
  for (const tabla of TABLAS_COMPRAS) {
    if (!(await existeTabla(admin, tabla))) {
      salida[tabla] = 'SIN_TABLA';
      continue;
    }
    const { rows } = await admin.query(
      `SELECT to_jsonb(t) AS fila FROM ${tabla} t WHERE empresa_id = $1 ORDER BY to_jsonb(t)::text`,
      [empresaId],
    );
    salida[tabla] = (rows as { fila: unknown }[]).map((r) => r.fila);
  }
  return salida;
}

/**
 * Todo lo que una operación de 7b puede escribir: las tablas de 7b completas, el stock con su promedio, su mínimo y
 * su `bajo_minimo_desde`, y la huella de 7a (kardex, operaciones, auditoría, agotados). Para comprobar que un rechazo
 * no dejó nada.
 */
export async function huellaCompras(admin: Client, empresaId: string): Promise<Libre> {
  const { rows } = await admin.query(
    `SELECT coalesce(string_agg(producto_id::text || ':' || sucursal_id::text || ':' || saldo::text || ':' ||
                                coalesce(costo_promedio::text, '-') || ':' || coalesce(stock_minimo::text, '-') || ':' ||
                                coalesce(bajo_minimo_desde::text, '-'),
                                ',' ORDER BY producto_id, sucursal_id), '') AS s
       FROM stock_sucursal WHERE empresa_id = $1`,
    [empresaId],
  );
  return {
    base: await huella(admin, empresaId),
    costos: (rows[0] as { s: string }).s,
    compras: await fotoDeCompras(admin, empresaId),
  };
}

/** El número de filas de auditoría de la empresa (todas las acciones). */
export async function totalAuditoria(admin: Client, empresaId: string): Promise<number> {
  const { rows } = await admin.query(
    `SELECT count(*)::int AS n FROM auditoria WHERE empresa_id = $1`,
    [empresaId],
  );
  return (rows[0] as { n: number }).n;
}

// ------------------------------------------------------------------------------------------------
// Comparar "el mismo cuerpo" de una respuesta de error
// ------------------------------------------------------------------------------------------------

/** El cuerpo de la respuesta con los ids dados reemplazados, para comparar "el mismo cuerpo" con un id inexistente. */
export const cuerpoSinIds = (res: Res, ids: string[]): string => {
  let texto = JSON.stringify(res.body);
  for (const id of ids) texto = texto.split(id).join('<id>');
  return texto;
};

/** Un producto por unidades de la carta de ejemplo con el que se compra (criterio 73: solo `UNIDADES`). */
export const productosDeCompra = (m: MundoEmpresa) => ({
  gaseosa: m.carta.gaseosa,
  incaKola: m.carta.incaKola500,
  cerveza: m.carta.cervezaPilsen,
  huevo: m.carta.huevoFrito,
});
