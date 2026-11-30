// spec: 007-inventario (pruebas protegidas)
//
// Ayudantes de las pruebas protegidas P2 a P4 de la historia 007, entrega 7a (stock en la operación). Solo usan
// contratos públicos: la API real con `crearAplicacion({ inventario: 'real' })`, `RelojManual` y
// `PublicadorEnMemoria`; las empresas dadas de alta con `POST /plataforma/empresas`; los usuarios con
// `POST /usuarios`; la carta de ejemplo de 004 por las rutas de `/carta` de 003; el salón y las órdenes por las rutas de
// 004; y las rutas de `/inventario` de la tabla de endpoints de `spec.md`. El stock inicial se fija siempre por las
// rutas públicas (la carga de Cocina y el ajuste por conteo del Supervisor), nunca por SQL. Para leer filas usan un
// cliente administrador (solo lectura). No leen la implementación de la historia.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { crearAplicacion } from '../../src/aplicacion';
import { AlmacenEnMemoria } from '../../src/nucleo/archivos';
import { PublicadorEnMemoria } from '../../src/nucleo/eventos';
import { RelojManual } from '../../src/nucleo/reloj';
import type { InventarioPuerto } from '../../src/modulos/pedidos/inventario';
import {
  crearEscenarioCarta,
  crearPersona,
  esperarError,
  exigirEstado,
  llamar,
  sesionContrasena,
  type AppCarta,
  type EscenarioCarta,
  type PersonaCarta,
} from '../carta-critica/fabrica-permisos-carta';
import {
  abrirOrden,
  anularItemOk,
  anularOrdenOk,
  asentar,
  clave,
  envio,
  enviarComanda,
  lineasDe,
  sembrarCartaEjemplo,
  SalonDePrueba,
  type CartaEjemplo,
  type EnvioRespuestaDePrueba,
  type LineaCuerpo,
  type Res,
} from '../salon-critica/fabrica-p2';
import { fijarEntornoDePrueba } from '../utilidades';

export {
  anularItemOk,
  anularOrdenOk,
  asentar,
  clave,
  envio,
  enviarComanda,
  esperarError,
  exigirEstado,
  llamar,
  sesionContrasena,
};
export type { AppCarta, CartaEjemplo, EnvioRespuestaDePrueba, LineaCuerpo, PersonaCarta, Res };

/** Día operativo en el que se carga el stock inicial de `spec.md` ("Datos de ejemplo"). */
export const HOY = '2026-11-03';
/** Martes 3 de noviembre de 2026, 10:00 en Lima (hora de corte por defecto: 05:00). */
export const INICIO_HOY = '2026-11-03T10:00:00-05:00';
export const MINUTO = 60_000;
export const HORA = 60 * MINUTO;
export const LIMITE_SALDO = 9_999_999;
export const SISTEMA_CIERRE = 'sistema:cierre-porciones';
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Libre = Record<string, any>;

// ------------------------------------------------------------------------------------------------
// La aplicación
// ------------------------------------------------------------------------------------------------

export interface OpcionesAppInventario {
  poolMax?: number;
  inicio?: string;
  /**
   * `'real'` (por defecto): `crearAplicacion({ inventario: 'real' })`. `'por-defecto'`: no pasa la opción (en `test` el
   * puerto es el nulo, criterio 9). Un objeto: ese puerto.
   */
  puerto?: 'real' | 'por-defecto' | InventarioPuerto;
  /** Habilita Socket.IO (los eventos salen por el transporte real y no por el publicador en memoria). */
  tiempoReal?: boolean;
}

export interface AppInventario extends AppCarta {
  tiempoReal: boolean;
}

/**
 * Arranca la API real con `RelojManual`, `PublicadorEnMemoria` y `AlmacenEnMemoria`, sin `EMPRESA_POR_HEADER`, con el
 * inventario real, escuchando en un puerto propio (admite peticiones concurrentes). Pool de 5 conexiones por defecto.
 */
export async function arrancarInventario(
  opciones: OpcionesAppInventario = {},
): Promise<AppInventario> {
  fijarEntornoDePrueba({ poolMax: opciones.poolMax ?? 5, empresaPorHeader: false });
  const reloj = new RelojManual(opciones.inicio ?? INICIO_HOY);
  const publicador = new PublicadorEnMemoria();
  const almacen = new AlmacenEnMemoria();
  const puerto = opciones.puerto ?? 'real';
  const tiempoReal = opciones.tiempoReal === true;
  const app = await crearAplicacion({
    reloj,
    logger: false,
    almacenArchivos: almacen,
    ...(puerto === 'por-defecto' ? {} : { inventario: puerto }),
    ...(tiempoReal
      ? { tiempoReal: { habilitado: true } }
      : { publicadorEventos: publicador, tiempoReal: { habilitado: false } }),
  });
  await app.listen(0, '127.0.0.1');
  return {
    app,
    reloj,
    publicador,
    almacen,
    tiempoReal,
    http: () => request(app.getHttpServer()),
    cerrar: () => app.close(),
  };
}

// ------------------------------------------------------------------------------------------------
// El mundo de una empresa: carta de ejemplo, salón y sesiones
// ------------------------------------------------------------------------------------------------

export interface SesionesInventario {
  /** Administrador sin sucursal activa. */
  admin: string;
  /** Administrador con S1 activa. */
  adminS1: string;
  mozo: string;
  mozo2: string;
  cocina: string;
  supervisor: string;
  /** Cajero de S1. */
  cajero: string;
}

export interface MundoEmpresa {
  ctx: AppCarta;
  empresaId: string;
  S1: string;
  S2: string;
  S3: string | null;
  carta: CartaEjemplo;
  salon: SalonDePrueba;
  t: SesionesInventario;
  personas: {
    mozo: PersonaCarta;
    mozo2: PersonaCarta;
    cocina: PersonaCarta;
    supervisor: PersonaCarta;
    cajero: PersonaCarta;
  };
  /** Vuelve a abrir todas las sesiones (después de mover el reloj de la API, las anteriores pueden haber expirado). */
  refrescarSesiones(): Promise<void>;
}

export interface Mundo {
  ctx: AppCarta;
  e: EscenarioCarta;
  A: MundoEmpresa;
  B: MundoEmpresa | null;
}

async function armarEmpresa(ctx: AppCarta, empresa: EscenarioCarta['A']): Promise<MundoEmpresa> {
  const S1 = empresa.S1;
  const mozo2 = await crearPersona(ctx, empresa.tokenAdmin, [{ sucursalId: S1, rol: 'MOZO' }]);
  const personas = {
    mozo: empresa.mozo,
    mozo2,
    cocina: empresa.cocina,
    supervisor: empresa.supervisor,
    cajero: empresa.cajero,
  };
  const abrir = async (): Promise<SesionesInventario> => ({
    admin: await sesionContrasena(ctx, empresa.base.admin, null),
    adminS1: await sesionContrasena(ctx, empresa.base.admin, S1),
    mozo: await sesionContrasena(ctx, personas.mozo, S1),
    mozo2: await sesionContrasena(ctx, personas.mozo2, S1),
    cocina: await sesionContrasena(ctx, personas.cocina, S1),
    supervisor: await sesionContrasena(ctx, personas.supervisor, S1),
    cajero: await sesionContrasena(ctx, personas.cajero, S1),
  });
  let renovaciones = 0;
  const t = await abrir();
  const carta = await sembrarCartaEjemplo(ctx, t.admin, t.adminS1);
  const mundo: MundoEmpresa = {
    ctx,
    empresaId: empresa.empresaId,
    S1,
    S2: empresa.S2,
    S3: empresa.S3,
    carta,
    salon: new SalonDePrueba(ctx, t.admin, S1, 'Salón'),
    t,
    personas,
    refrescarSesiones: async () => {
      Object.assign(mundo.t, await abrir());
      renovaciones += 1;
      // Las mesas se llaman como la inicial de la etiqueta más un número: cada salón nuevo usa una inicial distinta.
      const inicial = 'ABCDEFGHIJKLMNOPQRTUVWXYZ'[renovaciones % 25]!;
      mundo.salon = new SalonDePrueba(ctx, mundo.t.admin, S1, `${inicial}zona ${renovaciones}`);
    },
  };
  return mundo;
}

/** El superadministrador y la empresa A (con su carta de ejemplo y sus sesiones) y, si se pide, la B. */
export async function crearMundo(ctx: AppCarta, opciones: { conB?: boolean } = {}): Promise<Mundo> {
  const e = await crearEscenarioCarta(ctx);
  const A = await armarEmpresa(ctx, e.A);
  const B = opciones.conB === true ? await armarEmpresa(ctx, e.B) : null;
  return { ctx, e, A, B };
}

// ------------------------------------------------------------------------------------------------
// Rutas de inventario
// ------------------------------------------------------------------------------------------------

export interface Opciones {
  id?: string;
  clave?: string;
}

export function cargarCrudo(
  ctx: AppCarta,
  token: string,
  lineas: { productoId: string; cantidad: number }[],
  opciones: Opciones = {},
): Promise<Res> {
  return llamar(ctx, token, {
    metodo: 'post',
    ruta: '/inventario/cargas',
    cuerpo: { id: opciones.id ?? randomUUID(), lineas },
    cabeceras: clave(opciones.clave),
  });
}

/** Carga porciones y exige 201. */
export async function cargarOk(
  ctx: AppCarta,
  token: string,
  lineas: { productoId: string; cantidad: number }[],
  opciones: Opciones = {},
): Promise<Libre> {
  const res = await cargarCrudo(ctx, token, lineas, opciones);
  exigirEstado(res, 201, 'cargar porciones (007, criterio 31)');
  return res.body as Libre;
}

export function ajustarCrudo(
  ctx: AppCarta,
  token: string,
  lineas: { productoId: string; cantidadContada: number }[],
  motivo = 'Conteo',
  opciones: Opciones = {},
): Promise<Res> {
  return llamar(ctx, token, {
    metodo: 'post',
    ruta: '/inventario/ajustes',
    cuerpo: { id: opciones.id ?? randomUUID(), motivo, lineas },
    cabeceras: clave(opciones.clave),
  });
}

/** Ajuste por conteo (cantidad contada) y exige 201. */
export async function ajustarOk(
  ctx: AppCarta,
  token: string,
  lineas: { productoId: string; cantidadContada: number }[],
  motivo = 'Conteo',
  opciones: Opciones = {},
): Promise<Libre> {
  const res = await ajustarCrudo(ctx, token, lineas, motivo, opciones);
  exigirEstado(res, 201, 'ajustar por conteo (007, criterio 39)');
  return res.body as Libre;
}

export function mermarCrudo(
  ctx: AppCarta,
  token: string,
  lineas: { productoId: string; cantidad: number }[],
  motivo = 'Vencido',
  opciones: Opciones = {},
): Promise<Res> {
  return llamar(ctx, token, {
    metodo: 'post',
    ruta: '/inventario/mermas',
    cuerpo: { id: opciones.id ?? randomUUID(), motivo, lineas },
    cabeceras: clave(opciones.clave),
  });
}

export async function mermarOk(
  ctx: AppCarta,
  token: string,
  lineas: { productoId: string; cantidad: number }[],
  motivo = 'Vencido',
  opciones: Opciones = {},
): Promise<Libre> {
  const res = await mermarCrudo(ctx, token, lineas, motivo, opciones);
  exigirEstado(res, 201, 'registrar una merma (007, criterio 40)');
  return res.body as Libre;
}

/** Deja cada producto con exactamente ese saldo, con un ajuste por conteo del Supervisor (criterio 39). */
export async function fijarSaldos(
  m: MundoEmpresa,
  saldos: Record<string, number>,
  motivo = 'Conteo',
): Promise<Libre> {
  return ajustarOk(
    m.ctx,
    m.t.supervisor,
    Object.entries(saldos).map(([productoId, cantidadContada]) => ({
      productoId,
      cantidadContada,
    })),
    motivo,
  );
}

/**
 * El stock inicial de S1 de `spec.md`: porciones de Hamburguesa clásica 10, Chicha morada 10, Menú del día 20, Refresco
 * del día 20, Sopa de casa 15 y Ají de gallina 8 (carga de Cocina) y unidades de Inca Kola 500 ml 24, Cerveza Pilsen 24,
 * Huevo frito 30 y Gaseosa 1 L 12 (ajuste por conteo del Supervisor). El destino de los sobrantes es `MERMA` salvo en el
 * Ají de gallina (`DIA_SIGUIENTE`).
 */
export async function stockInicial(m: MundoEmpresa): Promise<void> {
  const c = m.carta;
  const patch = await llamar(m.ctx, m.t.admin, {
    metodo: 'patch',
    ruta: `/carta/productos/${c.ajiDeGallina}`,
    cuerpo: { destinoSobrantes: 'DIA_SIGUIENTE' },
  });
  exigirEstado(patch, 200, 'destino de sobrantes del Ají de gallina (007, criterio 3)');
  await cargarOk(m.ctx, m.t.cocina, [
    { productoId: c.hamburguesa, cantidad: 10 },
    { productoId: c.chichaMorada, cantidad: 10 },
    { productoId: c.menu, cantidad: 20 },
    { productoId: c.refresco, cantidad: 20 },
    { productoId: c.sopaDeCasa, cantidad: 15 },
    { productoId: c.ajiDeGallina, cantidad: 8 },
  ]);
  await ajustarOk(m.ctx, m.t.supervisor, [
    { productoId: c.incaKola500, cantidadContada: 24 },
    { productoId: c.cervezaPilsen, cantidadContada: 24 },
    { productoId: c.huevoFrito, cantidadContada: 30 },
    { productoId: c.gaseosa, cantidadContada: 12 },
  ]);
}

/** `PATCH /sucursales/:sucursalId/inventario` (criterio 1) con el Administrador; exige 200. */
export async function bloquearUnidades(
  m: MundoEmpresa,
  valor: boolean,
  sucursalId: string = m.S1,
): Promise<void> {
  const res = await llamar(m.ctx, m.t.admin, {
    metodo: 'patch',
    ruta: `/sucursales/${sucursalId}/inventario`,
    cuerpo: { bloquearUnidadesSinStock: valor },
  });
  exigirEstado(res, 200, 'configurar las reglas de inventario (007, criterio 1)');
}

/** `GET /salon/stock?productoIds=…` (004, criterio 73 y 007, criterio 49); devuelve el saldo por producto. */
export async function disponibles(
  m: MundoEmpresa,
  productoIds: string[],
  token: string = m.t.mozo,
): Promise<Record<string, number>> {
  const res = await llamar(m.ctx, token, {
    metodo: 'get',
    ruta: `/salon/stock?productoIds=${productoIds.join(',')}`,
  });
  exigirEstado(res, 200, 'GET /salon/stock');
  const salida: Record<string, number> = {};
  for (const p of (res.body as { productos: { productoId: string; disponible: number }[] })
    .productos) {
    salida[p.productoId] = p.disponible;
  }
  return salida;
}

// ------------------------------------------------------------------------------------------------
// Órdenes y envíos
// ------------------------------------------------------------------------------------------------

export function lineas(m: MundoEmpresa) {
  return lineasDe(m.carta);
}

/** El envío E1 de `spec.md`: Combo hamburguesa (Cerveza, Ensalada) × 3, Lomo saltado (3/4, Huevo) × 1, Gaseosa 1 L × 2. */
export function lineasE1(m: MundoEmpresa): LineaCuerpo[] {
  const L = lineas(m);
  return [L.combo(['Cerveza', 'Ensalada'], 3), L.lomo(['3/4', 'Huevo'], 1), L.gaseosa(2)];
}

/** El envío E2 de `spec.md`: Menú del día (Sopa, Ají de gallina) × 2. */
export function lineasE2(m: MundoEmpresa): LineaCuerpo[] {
  return [lineas(m).menu(['Sopa', 'Ají de gallina'], 2)];
}

/** Abre una mesa nueva (con el Mozo por defecto) y devuelve el id de la orden. */
export async function ordenNueva(m: MundoEmpresa, token: string = m.t.mozo): Promise<string> {
  return (await abrirOrden(m.ctx, m.salon, token)).id;
}

/** Envía las líneas a una orden nueva (o a la dada) y devuelve la respuesta cruda con los ids usados. */
export async function enviarCrudo(
  m: MundoEmpresa,
  lineasDelEnvio: LineaCuerpo[],
  opciones: { token?: string; ordenId?: string; id?: string; clave?: string } = {},
): Promise<Res & { ordenId: string; envioId: string }> {
  const token = opciones.token ?? m.t.mozo;
  const ordenId = opciones.ordenId ?? (await ordenNueva(m, token));
  const envioId = opciones.id ?? randomUUID();
  const res = await enviarComanda(
    m.ctx,
    token,
    ordenId,
    envio(lineasDelEnvio, envioId),
    opciones.clave,
  );
  return Object.assign(res, { ordenId, envioId });
}

/** Envía y exige 201; devuelve el envío con los ids de la orden y del envío. */
export async function enviarOk(
  m: MundoEmpresa,
  lineasDelEnvio: LineaCuerpo[],
  opciones: { token?: string; ordenId?: string; id?: string; clave?: string } = {},
): Promise<EnvioRespuestaDePrueba & { ordenId: string; envioId: string }> {
  const res = await enviarCrudo(m, lineasDelEnvio, opciones);
  exigirEstado(res, 201, 'enviar la comanda (007)');
  return Object.assign(res.body as EnvioRespuestaDePrueba, {
    ordenId: res.ordenId,
    envioId: res.envioId,
  });
}

// ------------------------------------------------------------------------------------------------
// Lectura de filas (cliente administrador)
// ------------------------------------------------------------------------------------------------

export interface FilaKardex {
  numero: number;
  tipo: string;
  cantidad: number;
  saldo: number;
  fecha: Date;
  dia_operativo: string;
  origen: string;
  origen_id: string | null;
  dia_cerrado: string | null;
  motivo: string | null;
  creado_por_usuario_id: string | null;
  creado_por_equipo_id: string | null;
  creado_por_superadministrador_id: string | null;
  creado_por_sistema: string | null;
}

/** Los movimientos de un producto en una sucursal, del número 1 en adelante. */
export async function kardexDe(
  admin: Client,
  sucursalId: string,
  productoId: string,
): Promise<FilaKardex[]> {
  const { rows } = await admin.query(
    `SELECT numero, tipo, cantidad, saldo, fecha, dia_operativo::text AS dia_operativo, origen,
            origen_id, dia_cerrado::text AS dia_cerrado, motivo, creado_por_usuario_id,
            creado_por_equipo_id, creado_por_superadministrador_id, creado_por_sistema
       FROM movimiento_kardex
      WHERE sucursal_id = $1 AND producto_id = $2
      ORDER BY numero`,
    [sucursalId, productoId],
  );
  return rows as FilaKardex[];
}

/** Los movimientos de un producto a partir del número siguiente a `despuesDe`. */
export async function kardexDesde(
  admin: Client,
  sucursalId: string,
  productoId: string,
  despuesDe: number,
): Promise<FilaKardex[]> {
  return (await kardexDe(admin, sucursalId, productoId)).filter((f) => f.numero > despuesDe);
}

/** El último `numero` del kardex de un producto en una sucursal (0 si no tiene movimientos). */
export async function ultimoNumero(
  admin: Client,
  sucursalId: string,
  productoId: string,
): Promise<number> {
  const { rows } = await admin.query(
    `SELECT coalesce(max(numero), 0)::int AS n FROM movimiento_kardex
      WHERE sucursal_id = $1 AND producto_id = $2`,
    [sucursalId, productoId],
  );
  return (rows[0] as { n: number }).n;
}

/** El saldo guardado de un producto en una sucursal (0 si no hay fila). */
export async function saldoDe(
  admin: Client,
  sucursalId: string,
  productoId: string,
): Promise<number> {
  const { rows } = await admin.query(
    `SELECT saldo FROM stock_sucursal WHERE sucursal_id = $1 AND producto_id = $2`,
    [sucursalId, productoId],
  );
  return rows.length === 0 ? 0 : (rows[0] as { saldo: number }).saldo;
}

export interface FilaDeStock {
  producto_id: string;
  saldo: number;
  dia_saldo: string | null;
  ultimo_numero: number;
}

export async function filaDeStock(
  admin: Client,
  sucursalId: string,
  productoId: string,
): Promise<FilaDeStock | null> {
  const { rows } = await admin.query(
    `SELECT producto_id, saldo, dia_saldo::text AS dia_saldo, ultimo_numero
       FROM stock_sucursal WHERE sucursal_id = $1 AND producto_id = $2`,
    [sucursalId, productoId],
  );
  return (rows[0] as FilaDeStock | undefined) ?? null;
}

/** El agotado vigente de un producto en una sucursal, o `null`. */
export async function agotadoDe(
  admin: Client,
  sucursalId: string,
  productoId: string,
): Promise<{ hasta: string; origen: string } | null> {
  const { rows } = await admin.query(
    `SELECT hasta, origen FROM producto_agotado WHERE sucursal_id = $1 AND producto_id = $2`,
    [sucursalId, productoId],
  );
  return (rows[0] as { hasta: string; origen: string } | undefined) ?? null;
}

/** Filas de auditoría de la empresa de una acción, de la más antigua a la más nueva. */
export async function auditoriaDe(
  admin: Client,
  empresaId: string,
  accion: string,
): Promise<Libre[]> {
  const { rows } = await admin.query(
    `SELECT * FROM auditoria WHERE empresa_id = $1 AND accion = $2 ORDER BY ocurrido_en, id`,
    [empresaId, accion],
  );
  return rows as Libre[];
}

/**
 * Cuántas filas tiene cada tabla que un envío, una venta de mostrador o una operación de stock puede escribir (más el
 * saldo y el último número de cada fila de stock): para comprobar que un rechazo no dejó nada ("todo o nada").
 */
export async function huella(admin: Client, empresaId: string): Promise<Record<string, string>> {
  const tablas = [
    'orden',
    'envio',
    'item',
    'comanda',
    'trabajo_impresion',
    'movimiento_kardex',
    'operacion_stock',
    'producto_agotado',
  ];
  const salida: Record<string, string> = {};
  for (const tabla of tablas) {
    const { rows } = await admin.query(
      `SELECT count(*)::text AS n FROM ${tabla} WHERE empresa_id = $1`,
      [empresaId],
    );
    salida[tabla] = (rows[0] as { n: string }).n;
  }
  const { rows: stock } = await admin.query(
    `SELECT coalesce(string_agg(producto_id::text || ':' || sucursal_id::text || ':' || saldo::text || ':' ||
                                ultimo_numero::text, ',' ORDER BY producto_id, sucursal_id), '') AS s
       FROM stock_sucursal WHERE empresa_id = $1`,
    [empresaId],
  );
  salida.stock = (stock[0] as { s: string }).s;
  const { rows: aud } = await admin.query(
    `SELECT count(*)::text AS n FROM auditoria WHERE empresa_id = $1`,
    [empresaId],
  );
  salida.auditoria = (aud[0] as { n: string }).n;
  return salida;
}

/**
 * El invariante del kardex (criterio 22), con una consulta de solo lectura: para toda fila de stock de la empresa, el
 * saldo es la suma de las cantidades de sus movimientos, los números van de 1 en 1 sin saltos ni repetidos, el saldo
 * de cada movimiento es el del anterior más su cantidad y `ultimo_numero` es el último número. Devuelve las fallas
 * (vacío si todo cuadra).
 */
export async function fallasDelKardex(admin: Client, empresaId: string): Promise<string[]> {
  const { rows } = await admin.query(
    `WITH m AS (
       SELECT producto_id, sucursal_id, numero, cantidad, saldo,
              row_number() OVER w AS posicion,
              sum(cantidad) OVER w AS acumulado
         FROM movimiento_kardex
        WHERE empresa_id = $1
       WINDOW w AS (PARTITION BY producto_id, sucursal_id ORDER BY numero)
     )
     SELECT producto_id::text || '@' || sucursal_id::text || ' numero ' || numero::text ||
            ' esperado ' || posicion::text AS falla
       FROM m WHERE numero <> posicion
     UNION ALL
     SELECT producto_id::text || '@' || sucursal_id::text || ' movimiento ' || numero::text ||
            ' saldo ' || saldo::text || ' acumulado ' || acumulado::text
       FROM m WHERE saldo <> acumulado
     UNION ALL
     SELECT s.producto_id::text || '@' || s.sucursal_id::text || ' fila saldo ' || s.saldo::text ||
            ' suma ' || coalesce((SELECT sum(k.cantidad) FROM movimiento_kardex k
                                   WHERE k.producto_id = s.producto_id AND k.sucursal_id = s.sucursal_id), 0)::text
       FROM stock_sucursal s
      WHERE s.empresa_id = $1
        AND s.saldo <> coalesce((SELECT sum(k.cantidad) FROM movimiento_kardex k
                                  WHERE k.producto_id = s.producto_id AND k.sucursal_id = s.sucursal_id), 0)
     UNION ALL
     SELECT s.producto_id::text || '@' || s.sucursal_id::text || ' ultimo_numero ' || s.ultimo_numero::text
       FROM stock_sucursal s
      WHERE s.empresa_id = $1
        AND s.ultimo_numero <> coalesce((SELECT max(k.numero) FROM movimiento_kardex k
                                          WHERE k.producto_id = s.producto_id AND k.sucursal_id = s.sucursal_id), 0)`,
    [empresaId],
  );
  return (rows as { falla: string }[]).map((r) => r.falla);
}

// ------------------------------------------------------------------------------------------------
// Eventos
// ------------------------------------------------------------------------------------------------

/** Deja pasar los efectos de después de confirmar y devuelve los eventos publicados (de un nombre, o todos). */
export async function eventosPublicados(ctx: AppCarta, nombre?: string) {
  await asentar();
  const todos = ctx.publicador.eventos();
  return nombre === undefined ? todos : todos.filter((ev) => ev.nombre === nombre);
}

/** Ejecuta `hacer` con el publicador limpio y devuelve el resultado y lo publicado. */
export async function conEventos<T>(ctx: AppCarta, hacer: () => Promise<T>) {
  await asentar();
  ctx.publicador.limpiar();
  const resultado = await hacer();
  return { resultado, eventos: await eventosPublicados(ctx) };
}

// ------------------------------------------------------------------------------------------------
// Planes (módulos de la sucursal)
// ------------------------------------------------------------------------------------------------

export const TODOS_LOS_MODULOS = [
  'SALON',
  'COCINA',
  'CAJA',
  'FACTURACION',
  'PEDIDOS_WEB',
  'INVENTARIO',
  'REPORTES',
] as const;

/**
 * Cambia el plan de la suscripción de una sucursal a uno nuevo con exactamente esos módulos (superadministrador,
 * rutas de plataforma de 002). Rige desde la siguiente petición.
 */
export async function cambiarPlan(
  mundo: Mundo,
  empresa: 'A' | 'B',
  sucursalId: string,
  modulos: readonly string[],
): Promise<void> {
  const token = mundo.e.sa.token;
  const plan = await llamar(mundo.ctx, token, {
    metodo: 'post',
    ruta: '/plataforma/planes',
    cuerpo: {
      codigo: `P-${randomUUID().slice(0, 8)}`,
      nombre: 'Plan de prueba de módulos',
      diasGracia: 7,
      modulos,
      porDefecto: false,
      activo: true,
      motivo: 'Plan de prueba de inventario',
    },
  });
  exigirEstado(plan, 201, 'crear el plan de prueba');
  const suscripcion = mundo.e[empresa].base.suscripciones[sucursalId];
  if (!suscripcion) throw new Error(`Sin suscripción para la sucursal ${sucursalId}`);
  const cambio = await llamar(mundo.ctx, token, {
    metodo: 'patch',
    ruta: `/plataforma/suscripciones/${suscripcion.id}`,
    cuerpo: { planId: plan.body.id, motivo: 'Cambio de plan de prueba de inventario' },
  });
  exigirEstado(cambio, 200, 'cambiar el plan de la sucursal');
}

// ------------------------------------------------------------------------------------------------
// Estado conocido antes de cada prueba
// ------------------------------------------------------------------------------------------------

/** Los saldos de "Datos de ejemplo" de `spec.md` por producto. */
export function saldosIniciales(c: CartaEjemplo): Record<string, number> {
  return {
    [c.hamburguesa]: 10,
    [c.chichaMorada]: 10,
    [c.menu]: 20,
    [c.refresco]: 20,
    [c.sopaDeCasa]: 15,
    [c.ajiDeGallina]: 8,
    [c.incaKola500]: 24,
    [c.cervezaPilsen]: 24,
    [c.huevoFrito]: 30,
    [c.gaseosa]: 12,
  };
}

/**
 * Devuelve la sucursal S1 de la empresa al estado del stock inicial sin tocar el pasado del kardex: quita los agotados
 * que hayan quedado (de cualquier origen), deja la regla de unidades en "avisa" y fija cada saldo con un ajuste por
 * conteo (que además reactiva por stock lo que corresponda).
 */
export async function normalizar(m: MundoEmpresa, admin: Client): Promise<void> {
  await bloquearUnidades(m, false);
  const saldos = saldosIniciales(m.carta);
  for (const productoId of Object.keys(saldos)) {
    if ((await agotadoDe(admin, m.S1, productoId)) !== null) {
      const res = await llamar(m.ctx, m.t.cocina, {
        metodo: 'delete',
        ruta: `/carta/sucursal/agotados/${productoId}`,
      });
      exigirEstado(res, 204, 'quitar un agotado que quedó de la prueba anterior');
    }
  }
  await fijarSaldos(m, saldos, 'Normalizar');
}
