// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// Ayudantes de las pruebas protegidas P1 a P6 de la historia 008, entrega 8a (para llevar y delivery). Solo usan
// contratos públicos: la API real con `crearAplicacion({ inventario: 'real' })`, `RelojManual` y `PublicadorEnMemoria`;
// las empresas dadas de alta con `POST /plataforma/empresas`; los usuarios con `POST /usuarios`; la carta de ejemplo
// de 004 (más "Táper" y "Delivery") por las rutas de `/carta` de 003; el stock inicial de 007 por las rutas de
// `/inventario`; la carta web, el horario y el WhatsApp de la sucursal por las rutas de 005 y 002; la configuración
// de delivery por `PUT /sucursales/:sucursalId/delivery`; y las rutas de la tabla de endpoints de `spec.md`. Nunca
// fijan nada por SQL: para leer filas usan un cliente administrador (solo lectura). No leen la implementación de la
// historia.
import { pedidoPublicoSchema, type PedidoPublico } from '@restaurante/contratos';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { ClientePublico } from '../soporte';
import { abrirTurno, caja, efectivo, ponerTasa, type AppP5 } from '../caja-critica/fabrica-caja';
import { Cierres, crearImpresora } from '../impresion-critica/fabrica-p5';
import {
  ajustarOk,
  arrancarInventario,
  auditoriaDe,
  cambiarPlan as cambiarPlanBase,
  crearMundo,
  eventosPublicados,
  kardexDe,
  saldoDe,
  stockInicial,
  TODOS_LOS_MODULOS,
  type AppInventario,
  type Libre,
  type Mundo,
  type MundoEmpresa,
} from '../inventario-critica/fabrica-inventario';
import {
  asentar,
  clave,
  crearEnCarta,
  esperarError,
  exigirEstado,
  lineasDe,
  llamar,
  nombreUnico,
  sesionContrasena,
  type LineaCuerpo,
  type Res,
} from '../salon-critica/fabrica-p2';
import { crearPersona, sesionPin, equipoDe } from '../carta-critica/fabrica-permisos-carta';

export {
  ajustarOk,
  asentar,
  auditoriaDe,
  clave,
  crearMundo,
  efectivo,
  esperarError,
  eventosPublicados,
  exigirEstado,
  kardexDe,
  lineasDe,
  llamar,
  nombreUnico,
  saldoDe,
  sesionContrasena,
  sesionPin,
  TODOS_LOS_MODULOS,
  equipoDe,
  ClientePublico,
};
export type { AppInventario, LineaCuerpo, Libre, Mundo, MundoEmpresa, PedidoPublico, Res };

export const SEGUNDO = 1_000;
export const MINUTO = 60_000;
export const HORA = 60 * MINUTO;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Martes 3 de noviembre de 2026, 14:00 en Lima: dentro del horario de S1 (12:00 a 23:00); día operativo `2026-11-03`. */
export const INICIO = '2026-11-03T14:00:00-05:00';
export const ANTES_DE_ABRIR = '2026-11-03T10:00:00-05:00';
export const DESPUES_DE_CERRAR = '2026-11-03T23:30:00-05:00';

export const WHATSAPP = '+51987654321';
export const HORARIO = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({
  dia,
  desde: '12:00',
  hasta: '23:00',
}));
export const MENSAJE_NO_DISPONIBLE = 'La carta no está disponible';
export const CUERPO_404_PUBLICO = {
  codigo: 'NO_ENCONTRADO',
  mensaje: MENSAJE_NO_DISPONIBLE,
} as const;
export const CARTA_WEB_URL = 'http://localhost:3001';

// ------------------------------------------------------------------------------------------------
// La aplicación
// ------------------------------------------------------------------------------------------------

/**
 * Arranca la API real con el inventario real, `RelojManual` (martes 14:00 de Lima) y `PublicadorEnMemoria` (o Socket.IO
 * si `tiempoReal`), sin `EMPRESA_POR_HEADER` y escuchando en un puerto propio (admite peticiones concurrentes).
 */
export function arrancarDelivery(
  opciones: { poolMax?: number; inicio?: string; tiempoReal?: boolean } = {},
): Promise<AppInventario> {
  return arrancarInventario({
    poolMax: opciones.poolMax ?? 5,
    inicio: opciones.inicio ?? INICIO,
    ...(opciones.tiempoReal === undefined ? {} : { tiempoReal: opciones.tiempoReal }),
  });
}

/** Un cliente sin sesión con su propia IP (cada instancia, una distinta). */
export const clienteNuevo = (ctx: Pick<AppInventario, 'app'>, ip?: string): ClientePublico =>
  new ClientePublico(ctx.app, ip === undefined ? {} : { ip });

// ------------------------------------------------------------------------------------------------
// El mundo: dos empresas con carta, stock, carta web publicada, WhatsApp, horario y delivery configurado
// ------------------------------------------------------------------------------------------------

export type NombreDeLugar = 'S1' | 'S2' | 'S3';

export interface Lugar {
  nombre: NombreDeLugar;
  sucursalId: string;
  empresaSlug: string;
  sucursalSlug: string;
}

export interface EmpresaDelivery {
  clave: 'A' | 'B';
  base: MundoEmpresa;
  empresaId: string;
  empresaSlug: string;
  /** El emisor de la empresa (el alta crea uno). */
  emisorId: string;
  /** El nombre de la carta web ("Sabor Norteño" en A). */
  nombreCarta: string;
  taper: string;
  delivery: string;
  lugares: Partial<Record<NombreDeLugar, Lugar>>;
}

export interface MundoDelivery {
  ctx: AppInventario;
  m: Mundo;
  A: EmpresaDelivery;
  B: EmpresaDelivery;
  cierres: Cierres;
}

/** Los tres distritos y tarifas de los datos de ejemplo. */
export const DISTRITOS = [
  { nombre: 'Miraflores', costo: '5.00' },
  { nombre: 'San Isidro', costo: '7.00' },
  { nombre: 'Surquillo', costo: '6.00' },
];

/** La configuración de delivery de S1 de los datos de ejemplo. */
export function configDeEjemplo(productoEnvioId: string | null, cambios: Libre = {}): Libre {
  return {
    recibePedidosWeb: true,
    recojo: true,
    envio: true,
    costoEnvio: { modo: 'POR_DISTRITO', fijo: null, distritos: DISTRITOS },
    pedidoMinimo: '30.00',
    formasPago: ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA'],
    productoEnvioId,
    tiempoEstimadoMinutos: 40,
    ...cambios,
  };
}

/** `PUT /sucursales/:sucursalId/delivery` con el Administrador de la empresa (exige 200). */
export async function guardarDelivery(
  ctx: AppInventario,
  token: string,
  sucursalId: string,
  cuerpo: Libre,
): Promise<Libre> {
  const res = await llamar(ctx, token, {
    metodo: 'put',
    ruta: `/sucursales/${sucursalId}/delivery`,
    cuerpo,
  });
  exigirEstado(res, 200, 'configurar el delivery de la sucursal (008, criterio 2)');
  return res.body as Libre;
}

async function ponerOk(
  ctx: AppInventario,
  token: string,
  metodo: 'put' | 'patch',
  ruta: string,
  cuerpo: unknown,
  que: string,
): Promise<void> {
  exigirEstado(await llamar(ctx, token, { metodo, ruta, cuerpo }), 200, que);
}

/** El nombre legible de una sucursal a partir de su dirección: `miraflores` es "Miraflores", `san-borja` es "San Borja". */
const nombreDeSucursal = (slug: string): string =>
  slug
    .split('-')
    .map((palabra) => palabra.charAt(0).toUpperCase() + palabra.slice(1))
    .join(' ');

/**
 * Deja un lugar (S1, S2 o S3 de A; S1 de B) listo para recibir pedidos web: carta publicada con su dirección, horario
 * de 12:00 a 23:00, WhatsApp `+51987654321` y la configuración de delivery de los datos de ejemplo.
 */
export async function configurarLugar(
  ctx: AppInventario,
  e: EmpresaDelivery,
  nombre: NombreDeLugar,
  sucursalSlug: string,
  config: Libre | null = configDeEjemplo(e.delivery),
): Promise<Lugar> {
  const sucursalId = nombre === 'S1' ? e.base.S1 : nombre === 'S2' ? e.base.S2 : e.base.S3!;
  const token = e.base.t.admin;
  await ponerOk(
    ctx,
    token,
    'put',
    `/carta-web/sucursales/${sucursalId}`,
    { slug: sucursalSlug, publicada: true },
    `publicar la carta de ${nombre} (005, criterio 4)`,
  );
  await ponerOk(
    ctx,
    token,
    'patch',
    `/sucursales/${sucursalId}`,
    { nombre: nombreDeSucursal(sucursalSlug), horario: HORARIO, whatsapp: WHATSAPP },
    `poner el nombre, el horario y el WhatsApp de ${nombre} (002)`,
  );
  if (config !== null) await guardarDelivery(ctx, token, sucursalId, config);
  const lugar: Lugar = { nombre, sucursalId, empresaSlug: e.empresaSlug, sucursalSlug };
  e.lugares[nombre] = lugar;
  return lugar;
}

async function prepararEmpresa(
  ctx: AppInventario,
  base: MundoEmpresa,
  clave: 'A' | 'B',
  emisorId: string,
  nombreCarta: string,
  sucursalSlug: string,
  configurar: boolean,
): Promise<EmpresaDelivery> {
  const t = base.t;
  await stockInicial(base);
  const otros = await crearEnCarta(ctx, t.admin, '/carta/familias', { nombre: 'Otros' });
  const taper = await crearEnCarta(ctx, t.admin, '/carta/productos', {
    tipo: 'SIMPLE',
    nombre: 'Táper',
    familiaId: otros.id,
    precio: '1.00',
    estacionId: null,
    tipoControlStock: 'SIN_CONTROL',
  });
  const delivery = await crearEnCarta(ctx, t.admin, '/carta/productos', {
    tipo: 'SIMPLE',
    nombre: 'Delivery',
    familiaId: otros.id,
    seVendeSolo: false,
    afectacionIgv: 'GRAVADO',
    estacionId: null,
    tipoControlStock: 'SIN_CONTROL',
  });
  const sufijo = randomUUID().replace(/-/g, '').slice(0, 10);
  const empresaSlug = `${clave === 'A' ? 'sabor' : 'norte'}-${sufijo}`;
  await ponerOk(
    ctx,
    t.admin,
    'put',
    '/carta-web',
    {
      nombre: nombreCarta,
      slug: empresaSlug,
      colorPrincipal: clave === 'A' ? '#B3261E' : '#1D4A9E',
    },
    `configurar la carta web de ${clave} (005, criterio 2)`,
  );
  const e: EmpresaDelivery = {
    clave,
    base,
    empresaId: base.empresaId,
    empresaSlug,
    emisorId,
    nombreCarta,
    taper: taper.id,
    delivery: delivery.id,
    lugares: {},
  };
  await configurarLugar(
    ctx,
    e,
    'S1',
    sucursalSlug,
    configurar ? configDeEjemplo(e.delivery) : null,
  );
  return e;
}

/**
 * Las empresas A ("Sabor Norteño", S1 `miraflores`) y B ("Norte Chico", S1 `barranco`), cada una con la carta de
 * ejemplo, el stock inicial de 007, "Táper" y "Delivery", la carta web publicada, el WhatsApp, el horario y el delivery
 * configurado en S1 (`POR_DISTRITO`, mínimo `"30.00"`, 40 minutos).
 */
export async function prepararMundo(
  ctx: AppInventario,
  opciones: { configurarDelivery?: boolean } = {},
): Promise<MundoDelivery> {
  const configurar = opciones.configurarDelivery ?? true;
  const m = await crearMundo(ctx, { conB: true });
  const A = await prepararEmpresa(
    ctx,
    m.A,
    'A',
    m.e.A.base.emisores[0]!.id,
    'Sabor Norteño',
    'miraflores',
    configurar,
  );
  const B = await prepararEmpresa(
    ctx,
    m.B!,
    'B',
    m.e.B.base.emisores[0]!.id,
    'Norte Chico',
    'barranco',
    configurar,
  );
  return { ctx, m, A, B, cierres: new Cierres() };
}

/** El lugar S1 (siempre existe). */
export const s1 = (e: EmpresaDelivery): Lugar => e.lugares.S1!;

/** La fecha de Lima (`AAAA-MM-DD`) de un instante. */
export const fechaDeLima = (instante: Date): string =>
  new Date(instante.getTime() - 5 * HORA).toISOString().slice(0, 10);

/** La hora de Lima (0 a 23) de un instante. */
export const horaDeLima = (instante: Date): number =>
  new Date(instante.getTime() - 5 * HORA).getUTCHours();

/** El mismo día de Lima del reloj de la API, a esa hora (`'HH:MM'` o `'HH:MM:SS'`). Puede ir hacia atrás dentro del día. */
export function enElDia(ctx: AppInventario, hora: string): Date {
  const completa = hora.length === 5 ? `${hora}:00` : hora;
  const instante = new Date(`${fechaDeLima(ctx.reloj.ahora())}T${completa}-05:00`);
  ctx.reloj.fijar(instante);
  return instante;
}

/** Salta al día siguiente de Lima a las 12:30 y abre de nuevo las sesiones de A (todo lo anterior ya venció). */
export async function diaNuevo(w: MundoDelivery): Promise<void> {
  const manana = new Date(w.ctx.reloj.ahora().getTime() + 24 * HORA);
  w.ctx.reloj.fijar(new Date(`${fechaDeLima(manana)}T12:30:00-05:00`));
  await w.A.base.refrescarSesiones();
}

/**
 * Pasa a una ventana nueva: 31 minutos después (así todo pedido pendiente anterior ya venció y no cuenta para el
 * tope ni para "uno pendiente por teléfono") y, si eso cae fuera de 12:00 a 22:00 de Lima, al día siguiente. El reloj
 * solo avanza. Abre de nuevo las sesiones de A.
 */
export async function ventanaNueva(w: MundoDelivery): Promise<void> {
  const siguiente = new Date(w.ctx.reloj.ahora().getTime() + 31 * MINUTO);
  const hora = horaDeLima(siguiente);
  if (hora < 12 || hora >= 22) {
    await diaNuevo(w);
    return;
  }
  w.ctx.reloj.fijar(siguiente);
  await w.A.base.refrescarSesiones();
}

/** Abre una sesión nueva del superadministrador (la anterior caduca al mover el reloj) y devuelve su token. */
export async function renovarSuperadmin(w: MundoDelivery): Promise<string> {
  const sa = w.m.e.sa;
  const res = await w.ctx
    .http()
    .post('/plataforma/sesiones')
    .send({ usuario: sa.usuario, contrasena: sa.contrasena });
  exigirEstado(res, 201, 'ingreso del superadministrador');
  sa.token = res.body.token as string;
  return sa.token;
}

/** Cambia el plan de una sucursal de A o B a uno con exactamente esos módulos (con una sesión nueva del superadministrador). */
export async function cambiarPlan(
  w: MundoDelivery,
  empresa: 'A' | 'B',
  sucursalId: string,
  modulos: readonly string[],
): Promise<void> {
  await renovarSuperadmin(w);
  await cambiarPlanBase(w.m, empresa, sucursalId, modulos);
}

/** Abre de nuevo las sesiones de las dos empresas (después de mover el reloj más de 25 minutos). */
export async function renovarSesiones(w: MundoDelivery): Promise<void> {
  await w.A.base.refrescarSesiones();
  await w.B.base.refrescarSesiones();
}

// ------------------------------------------------------------------------------------------------
// Rutas públicas
// ------------------------------------------------------------------------------------------------

export const rutaCarta = (l: Pick<Lugar, 'empresaSlug' | 'sucursalSlug'>): string =>
  `/publico/cartas/${l.empresaSlug}/${l.sucursalSlug}`;
export const rutaCondiciones = (l: Lugar): string => `${rutaCarta(l)}/condiciones-pedido`;
export const rutaPedidos = (l: Lugar): string => `${rutaCarta(l)}/pedidos`;
export const rutaEstado = (l: Lugar, id: string): string => `${rutaCarta(l)}/pedidos/${id}`;

/** Un celular peruano de prueba distinto cada vez, escrito como lo teclea una persona: `9XX XXX XXX`. */
export function celularNuevo(): string {
  const dig = (n: number): string =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
  return `9${dig(2)} ${dig(3)} ${dig(3)}`;
}

/** El teléfono en la forma de la base: `+51` y los 9 dígitos. */
export const e164 = (telefono: string): string => `+51${telefono.replace(/\D/g, '').slice(-9)}`;

export type CuerpoWeb = Libre & { id: string; lineas: LineaCuerpo[] };

/** Las líneas de W1: Combo hamburguesa (Inca Kola, Papas) × 2 y Gaseosa 1 L × 1. */
export const lineasW1 = (e: EmpresaDelivery): LineaCuerpo[] => {
  const L = lineasDe(e.base.carta);
  return [L.combo(['Inca Kola', 'Papas'], 2), L.gaseosa(1)];
};

/** El pedido W1 (delivery, web) de los datos de ejemplo: Rosa Quispe, Av. Larco 345, Miraflores, efectivo con 100.00. */
export function cuerpoW1(e: EmpresaDelivery, cambios: Libre = {}): CuerpoWeb {
  return {
    id: randomUUID(),
    tipo: 'ENVIO',
    lineas: lineasW1(e),
    cliente: { nombre: 'Rosa Quispe', telefono: celularNuevo() },
    entrega: {
      direccion: 'Av. Larco 345, dpto. 502',
      referencia: 'Frente al parque',
      distrito: 'Miraflores',
    },
    pago: { forma: 'EFECTIVO', pagaCon: '100.00' },
    consentimiento: true,
    ...cambios,
  } as CuerpoWeb;
}

/** El pedido W2 (recojo, web): Lomo saltado (3/4) × 1, Juan Pérez, Yape. */
export function cuerpoW2(e: EmpresaDelivery, cambios: Libre = {}): CuerpoWeb {
  const L = lineasDe(e.base.carta);
  return {
    id: randomUUID(),
    tipo: 'RECOJO',
    lineas: [L.lomo(['3/4'], 1)],
    cliente: { nombre: 'Juan Pérez', telefono: celularNuevo() },
    pago: { forma: 'YAPE' },
    consentimiento: true,
    ...cambios,
  } as CuerpoWeb;
}

/** Envía un pedido web (cualquier cuerpo) con un cliente nuevo (o el dado). */
export function enviarPedido(
  ctx: AppInventario,
  l: Lugar,
  cuerpo: unknown,
  cliente: ClientePublico = clienteNuevo(ctx),
) {
  return cliente.post(rutaPedidos(l), cuerpo);
}

/** Envía y exige 201; devuelve el cuerpo ya validado con el esquema estricto `pedidoPublico` (criterio 31). */
export async function crearOk(
  ctx: AppInventario,
  l: Lugar,
  cuerpo: unknown,
  cliente: ClientePublico = clienteNuevo(ctx),
): Promise<PedidoPublico> {
  const res = await enviarPedido(ctx, l, cuerpo, cliente);
  exigirEstado(res, 201, 'crear el pedido web (008, criterio 16)');
  return pedidoPublicoSchema.parse(res.body);
}

/** `GET .../pedidos/:id` con un cliente nuevo (o el dado). */
export const verEstado = (
  ctx: AppInventario,
  l: Lugar,
  id: string,
  cliente: ClientePublico = clienteNuevo(ctx),
) => cliente.get(rutaEstado(l, id));

// ------------------------------------------------------------------------------------------------
// Rutas de la PWA
// ------------------------------------------------------------------------------------------------

export const bandeja = (ctx: AppInventario, token: string, cabeceras?: Record<string, string>) =>
  llamar(ctx, token, { metodo: 'get', ruta: '/pedidos', ...(cabeceras ? { cabeceras } : {}) });

export const detalle = (ctx: AppInventario, token: string, ordenId: string) =>
  llamar(ctx, token, { metodo: 'get', ruta: `/pedidos/${ordenId}` });

/** Las líneas de la confirmación "tal cual": cada posición con la cantidad del cuerpo original. */
export const lineasTalCual = (cuerpo: CuerpoWeb): { posicion: number; cantidad: number }[] =>
  cuerpo.lineas.map((l, posicion) => ({ posicion, cantidad: l.cantidad }));

/** `POST /pedidos/:id/confirmacion` con una clave nueva (o la dada). */
export function confirmar(
  ctx: AppInventario,
  token: string,
  ordenId: string,
  cuerpo: Libre,
  k: string = randomUUID(),
) {
  return llamar(ctx, token, {
    metodo: 'post',
    ruta: `/pedidos/${ordenId}/confirmacion`,
    cuerpo,
    cabeceras: clave(k),
  });
}

/** Confirma tal cual (o con los cambios dados) y exige 200. */
export async function confirmarOk(
  ctx: AppInventario,
  token: string,
  ordenId: string,
  cuerpo: Libre,
): Promise<Libre> {
  const res = await confirmar(ctx, token, ordenId, cuerpo);
  exigirEstado(res, 200, 'confirmar el pedido (008, criterio 36)');
  return res.body as Libre;
}

/** `POST /pedidos/:id/rechazo` con una clave nueva (o la dada). */
export function rechazar(
  ctx: AppInventario,
  token: string,
  ordenId: string,
  cuerpo: Libre = { motivo: 'No llegamos a esa zona' },
  k: string = randomUUID(),
) {
  return llamar(ctx, token, {
    metodo: 'post',
    ruta: `/pedidos/${ordenId}/rechazo`,
    cuerpo,
    cabeceras: clave(k),
  });
}

export async function rechazarOk(
  ctx: AppInventario,
  token: string,
  ordenId: string,
  motivo = 'No llegamos a esa zona',
): Promise<Libre> {
  const res = await rechazar(ctx, token, ordenId, { motivo });
  exigirEstado(res, 200, 'rechazar el pedido (008, criterio 47)');
  return res.body as Libre;
}

/** `POST /pedidos` (pedido por teléfono) con una clave nueva (o la dada). */
export function registrarPorTelefono(
  ctx: AppInventario,
  token: string,
  cuerpo: unknown,
  k: string = randomUUID(),
) {
  return llamar(ctx, token, { metodo: 'post', ruta: '/pedidos', cuerpo, cabeceras: clave(k) });
}

/** T1: lo mismo que W1, registrado por el Cajero (con consentimiento). */
export function cuerpoT1(e: EmpresaDelivery, cambios: Libre = {}): CuerpoWeb {
  return cuerpoW1(e, { consentimiento: true, ...cambios });
}

export const costoEnvioDespues = (
  ctx: AppInventario,
  token: string,
  ordenId: string,
  cuerpo: unknown,
  k: string = randomUUID(),
) =>
  llamar(ctx, token, {
    metodo: 'post',
    ruta: `/pedidos/${ordenId}/costo-envio`,
    cuerpo,
    cabeceras: clave(k),
  });

export const buscarCliente = (ctx: AppInventario, token: string, telefono: string) =>
  llamar(ctx, token, { metodo: 'get', ruta: `/clientes?telefono=${encodeURIComponent(telefono)}` });

export const cuentaDe = (ctx: AppInventario, token: string, ordenId: string) =>
  llamar(ctx, token, { metodo: 'get', ruta: `/cuentas/${ordenId}` });

/** El detalle ya validado a mano: solo lo que las pruebas leen (el esquema completo lo valida el contrato). */
export interface DetalleDePrueba {
  ordenId: string;
  numero: number;
  tipo: string;
  canal: string;
  estado: string;
  creadoEn: string;
  venceEn: string | null;
  entrega: Libre;
  clienteConocido: Libre | null;
  lineas: Libre[];
  subtotalCliente: string | null;
  totalCliente: string | null;
  subtotalActual: string;
  totalActual: string;
  confirmado: { por: { id: string; nombre: string } | null; en: string } | null;
  rechazado: { por: { id: string; nombre: string } | null; en: string; motivo: string } | null;
  cuenta: { total: string; saldo: string; cobrado: string } | null;
  creadoPor: Libre | null;
}

export async function detalleOk(
  ctx: AppInventario,
  token: string,
  ordenId: string,
): Promise<DetalleDePrueba> {
  const res = await detalle(ctx, token, ordenId);
  exigirEstado(res, 200, 'el detalle del pedido (008, criterio 34)');
  return res.body as DetalleDePrueba;
}

// ------------------------------------------------------------------------------------------------
// Caja: turno y cobro
// ------------------------------------------------------------------------------------------------

/** Las funciones de 006 piden el tipo `AppP5`; en lo que usan (`http`) la aplicación de prueba es la misma. */
export const comoCaja = (ctx: AppInventario): AppP5 => ctx as unknown as AppP5;

export interface CajaAbierta {
  cajaId: string;
  turnoId: string;
}

/** Una caja con serie de boletas y facturas en el lugar y un turno abierto por el Cajero (con la tasa de IGV de 18 %). */
export async function abrirCajaEn(
  w: MundoDelivery,
  e: EmpresaDelivery,
  lugar: Lugar,
  tokenCajero: string,
): Promise<CajaAbierta> {
  const c = comoCaja(w.ctx);
  exigirEstado(
    await ponerTasa(c, e.base.t.admin, e.emisorId, '2026-01-01', '18.00'),
    200,
    'la tasa de IGV (006)',
  );
  // Las series son únicas por emisor y las sucursales de una empresa comparten el suyo: una por lugar.
  const n = lugar.nombre.slice(1).padStart(3, '0');
  const cajaId = await caja(c, e.base.t.admin, lugar.sucursalId, 'Caja 1', {
    boleta: `B${n}`,
    factura: `F${n}`,
  });
  const turnoId = await abrirTurno(c, tokenCajero, cajaId, '200.00');
  return { cajaId, turnoId };
}

export { efectivo as pagoEfectivo };

// ------------------------------------------------------------------------------------------------
// Impresora de caja
// ------------------------------------------------------------------------------------------------

/** Crea una impresora de red (emulada) y la fija como impresora de caja de la sucursal (3b). */
export async function ponerImpresoraDeCaja(
  w: MundoDelivery,
  e: EmpresaDelivery,
  lugar: Lugar,
): Promise<void> {
  const imp = await crearImpresora(
    comoCaja(w.ctx),
    w.cierres,
    e.base.t.admin,
    lugar.sucursalId,
    nombreUnico('Impresora de caja'),
  );
  const res = await llamar(w.ctx, e.base.t.admin, {
    metodo: 'put',
    ruta: `/sucursales/${lugar.sucursalId}/impresion`,
    cuerpo: { impresoraCajaId: imp.id },
  });
  exigirEstado(res, 200, 'fijar la impresora de caja (3b)');
}

// ------------------------------------------------------------------------------------------------
// Personas con otro rol en S1 de A
// ------------------------------------------------------------------------------------------------

/** Una persona nueva con ese rol en S1, con su sesión de contraseña (S1 activa). */
export async function personaConRol(
  w: MundoDelivery,
  e: EmpresaDelivery,
  rol: 'MOZO' | 'CAJERO' | 'COCINA_BARRA' | 'SUPERVISOR',
  lugar: { sucursalId: string } = s1(e),
) {
  const persona = await crearPersona(w.ctx, e.base.t.admin, [
    { sucursalId: lugar.sucursalId, rol },
  ]);
  const token = await sesionContrasena(w.ctx, persona, lugar.sucursalId);
  return { persona, token };
}

// ------------------------------------------------------------------------------------------------
// Inspección de la base (cliente administrador, solo lectura)
// ------------------------------------------------------------------------------------------------

export async function fila(
  admin: Client,
  tabla: string,
  donde: string,
  parametros: unknown[],
): Promise<Libre | null> {
  // Las columnas NUMERIC se devuelven como texto con sus decimales exactos ('54.80', no 54.8): to_jsonb las deja
  // como números y node-postgres los lee como coma flotante. El resto de columnas conserva su tipo.
  const posicionTabla = parametros.length + 1;
  const { rows } = await admin.query(
    `SELECT to_jsonb(t) || coalesce(
              (SELECT jsonb_object_agg(a.attname, to_jsonb(to_jsonb(t) ->> a.attname::text))
                 FROM pg_attribute a
                WHERE a.attrelid = to_regclass($${posicionTabla})
                  AND a.attnum > 0 AND NOT a.attisdropped
                  AND a.atttypid = 'numeric'::regtype
                  AND to_jsonb(t) ->> a.attname::text IS NOT NULL),
              '{}'::jsonb) AS fila
       FROM ${tabla} t WHERE ${donde}`,
    [...parametros, `public.${tabla}`],
  );
  return (rows[0]?.fila as Libre | undefined) ?? null;
}

export const filaOrden = (admin: Client, ordenId: string) =>
  fila(admin, 'orden', 'id = $1', [ordenId]);
export const filaPedidoWeb = (admin: Client, ordenId: string) =>
  fila(admin, 'pedido_web', 'orden_id = $1', [ordenId]);
export const filaEntrega = (admin: Client, ordenId: string) =>
  fila(admin, 'entrega', 'orden_id = $1', [ordenId]);

export async function estadoDeOrden(admin: Client, ordenId: string): Promise<string | null> {
  const { rows } = await admin.query<{ estado: string }>(`SELECT estado FROM orden WHERE id = $1`, [
    ordenId,
  ]);
  return rows[0]?.estado ?? null;
}

export async function contar(
  admin: Client,
  sql: string,
  parametros: unknown[] = [],
): Promise<number> {
  const { rows } = await admin.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (${sql}) q`,
    parametros,
  );
  return rows[0]!.n;
}

export interface ConteoDeOrdenDePedido {
  envios: number;
  items: number;
  comandas: number;
  trabajos: number;
}

/** Cuántos envíos, ítems, comandas y trabajos de impresión tiene una orden. */
export async function conteoDeOrden(
  admin: Client,
  ordenId: string,
): Promise<ConteoDeOrdenDePedido> {
  const { rows } = await admin.query<ConteoDeOrdenDePedido>(
    `SELECT (SELECT count(*)::int FROM envio WHERE orden_id = $1) AS envios,
            (SELECT count(*)::int FROM item WHERE orden_id = $1) AS items,
            (SELECT count(*)::int FROM comanda WHERE orden_id = $1) AS comandas,
            (SELECT count(*)::int FROM trabajo_impresion WHERE orden_id = $1) AS trabajos`,
    [ordenId],
  );
  return rows[0]!;
}

/**
 * Cuántas filas tiene cada tabla que un pedido puede escribir (más los saldos de stock): para comprobar que un
 * rechazo o una réplica no dejó nada ("todo o nada"). Las tablas de delivery cuentan como 0 mientras no existan.
 */
export async function huellaDePedidos(
  admin: Client,
  empresaId: string,
): Promise<Record<string, string>> {
  const salida: Record<string, string> = {};
  const tablas = [
    'orden',
    'envio',
    'item',
    'comanda',
    'comanda_linea',
    'trabajo_impresion',
    'movimiento_kardex',
    'operacion_stock',
    'producto_agotado',
    'auditoria',
    'pedido_web',
    'entrega',
    'cliente',
    'cliente_direccion',
    'contador_pedido',
  ];
  for (const tabla of tablas) {
    const existe = await admin.query<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, [
      `public.${tabla}`,
    ]);
    if (existe.rows[0]!.t === null) {
      salida[tabla] = 'sin tabla';
      continue;
    }
    const { rows } = await admin.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${tabla} WHERE empresa_id = $1`,
      [empresaId],
    );
    salida[tabla] = rows[0]!.n;
  }
  const { rows } = await admin.query<{ s: string }>(
    `SELECT coalesce(string_agg(producto_id::text || ':' || sucursal_id::text || ':' || saldo::text || ':' ||
                                ultimo_numero::text, ',' ORDER BY producto_id, sucursal_id), '') AS s
       FROM stock_sucursal WHERE empresa_id = $1`,
    [empresaId],
  );
  salida.stock = rows[0]!.s;
  return salida;
}

/** Los pedidos y sus entregas de una empresa como JSON, para comparar el antes y el después. */
export async function fotoDePedidos(admin: Client, empresaId: string): Promise<unknown[]> {
  const { rows } = await admin.query(
    `SELECT jsonb_build_object('orden', to_jsonb(o), 'pedido', to_jsonb(p), 'entrega', to_jsonb(e)) AS fila
       FROM orden o
       LEFT JOIN pedido_web p ON p.orden_id = o.id AND p.empresa_id = o.empresa_id
       LEFT JOIN entrega e ON e.orden_id = o.id AND e.empresa_id = o.empresa_id
      WHERE o.empresa_id = $1
      ORDER BY o.id::text`,
    [empresaId],
  );
  return rows.map((r) => r.fila);
}

export interface TrabajoDeImpresion {
  id: string;
  tipo: string;
  orden_id: string | null;
  mesa: string | null;
  documento: unknown;
  estado: string;
}

export async function trabajosDeTipo(
  admin: Client,
  sucursalId: string,
  tipo: string,
  ordenId?: string,
): Promise<TrabajoDeImpresion[]> {
  const { rows } = await admin.query<TrabajoDeImpresion>(
    `SELECT id, tipo, orden_id, mesa, documento, estado FROM trabajo_impresion
      WHERE sucursal_id = $1 AND tipo = $2 AND ($3::uuid IS NULL OR orden_id = $3)
      ORDER BY creado_en, id`,
    [sucursalId, tipo, ordenId ?? null],
  );
  return rows;
}

/** Los trabajos de impresión de las comandas de una orden. */
export async function trabajosDeComandas(
  admin: Client,
  ordenId: string,
): Promise<TrabajoDeImpresion[]> {
  const { rows } = await admin.query<TrabajoDeImpresion>(
    `SELECT t.id, t.tipo, t.orden_id, t.mesa, t.documento, t.estado
       FROM trabajo_impresion t
       JOIN comanda c ON c.id = t.comanda_id AND c.empresa_id = t.empresa_id
      WHERE c.orden_id = $1 ORDER BY t.creado_en, t.id`,
    [ordenId],
  );
  return rows;
}

/** Las comandas de una orden con su estación, su tipo y el texto de su documento o ticket. */
export async function comandasDeOrden(
  admin: Client,
  ordenId: string,
): Promise<{ id: string; estacion: string; tipo: string; destino: string }[]> {
  const { rows } = await admin.query(
    `SELECT c.id, e.nombre AS estacion, c.tipo, c.destino
       FROM comanda c JOIN estacion e ON e.id = c.estacion_id AND e.empresa_id = c.empresa_id
      WHERE c.orden_id = $1 ORDER BY c.id`,
    [ordenId],
  );
  return rows as { id: string; estacion: string; tipo: string; destino: string }[];
}

export async function numeroDelDia(admin: Client, sucursalId: string): Promise<number> {
  const { rows } = await admin.query<{ n: number }>(
    `SELECT coalesce(max(numero_pedido), 0)::int AS n FROM orden WHERE sucursal_id = $1`,
    [sucursalId],
  );
  return rows[0]!.n;
}

// ------------------------------------------------------------------------------------------------
// Eventos
// ------------------------------------------------------------------------------------------------

/** Deja pasar los efectos de después de confirmar, borra lo publicado y ejecuta `hacer`; devuelve el resultado y los eventos. */
export async function conEventos<T>(ctx: AppInventario, hacer: () => Promise<T>) {
  await asentar();
  ctx.publicador.limpiar();
  const resultado = await hacer();
  return { resultado, eventos: await eventosPublicados(ctx) };
}

/** Los eventos publicados de ciertos nombres (por prefijo o exactos), después de dejar pasar los efectos. */
export async function eventosDe(ctx: AppInventario, ...nombres: string[]) {
  const todos = await eventosPublicados(ctx);
  return todos.filter((ev) => nombres.some((n) => ev.nombre === n || ev.nombre.startsWith(n)));
}

/** Los eventos de pedidos que nunca deben salir al crear un pedido web: cocina, salón y orden. */
export async function eventosDeCocinaYSalon(ctx: AppInventario): Promise<string[]> {
  const todos = await eventosPublicados(ctx);
  return todos
    .map((e) => e.nombre)
    .filter((n) => n.startsWith('cocina.') || n === 'salon.cambio' || n === 'orden.cambio');
}

// ------------------------------------------------------------------------------------------------
// Comprobaciones comunes
// ------------------------------------------------------------------------------------------------

/** El mismo 404 de todo lo que no se ve (criterio 14 de 005): estado, código y mensaje fijos. */
export function esperarNoDisponible(res: { status: number; body: unknown; text: string }): void {
  if (res.status !== 404 || JSON.stringify(res.body) !== JSON.stringify(CUERPO_404_PUBLICO)) {
    throw new Error(
      `Se esperaba el 404 "${MENSAJE_NO_DISPONIBLE}" y llegó ${res.status} ${res.text}`,
    );
  }
}

/** Todas las claves (a cualquier profundidad) de un valor JSON. */
export function clavesEn(valor: unknown, acumulado: Set<string> = new Set()): Set<string> {
  if (Array.isArray(valor)) {
    for (const x of valor) clavesEn(x, acumulado);
  } else if (valor !== null && typeof valor === 'object') {
    for (const [k, v] of Object.entries(valor)) {
      acumulado.add(k);
      clavesEn(v, acumulado);
    }
  }
  return acumulado;
}

/** Texto de un cuerpo con los ids dados reemplazados, para comparar errores de dos casos distintos. */
export function sinIds(res: Res, ids: string[]): unknown {
  let texto = JSON.stringify(res.body);
  for (const id of ids) texto = texto.split(id).join('<id>');
  return JSON.parse(texto);
}

/** Los nombres de campo (`campos[].campo`) de una respuesta 400 o 422. */
export const camposDe = (res: Res): string[] =>
  ((res.body as { campos?: { campo: string }[] }).campos ?? []).map((c) => c.campo);

/** Suma de dinero exacta en céntimos para armar totales esperados sin números de coma flotante. */
export function monto(...partes: string[]): string {
  const centimos = partes.reduce((suma, p) => suma + Math.round(Number(p) * 100), 0);
  return `${Math.floor(centimos / 100)}.${String(centimos % 100).padStart(2, '0')}`;
}

/** El texto de WhatsApp esperado para W1 con el número dado (criterio 13). */
export function textoW1(numero: number, telefonoLegible = '987 111 222'): string {
  return [
    'Hola, quiero hacer este pedido en Sabor Norteño · Miraflores.',
    `Pedido ${numero} · Delivery`,
    '2 × Combo hamburguesa (Inca Kola, Papas) · S/ 45.80',
    '1 × Gaseosa 1 L · S/ 9.00',
    'Subtotal: S/ 54.80',
    'Envío: S/ 5.00',
    'Total: S/ 59.80',
    'Pago: efectivo, pago con S/ 100.00 (vuelto S/ 40.20)',
    `Nombre: Rosa Quispe · ${telefonoLegible}`,
    'Dirección: Av. Larco 345, dpto. 502, Miraflores',
    'Referencia: Frente al parque',
  ].join('\n');
}

/** Decodifica el texto de un enlace de WhatsApp (`https://wa.me/<dígitos>?text=<texto>`). */
export function leerEnlaceWhatsapp(url: string): { numero: string; texto: string } {
  const m = /^https:\/\/wa\.me\/(\d+)\?text=(.*)$/s.exec(url);
  if (!m) throw new Error(`No es un enlace de WhatsApp: ${url}`);
  return { numero: m[1]!, texto: decodeURIComponent(m[2]!) };
}

// ------------------------------------------------------------------------------------------------
// Siembra de las tablas de 008 por HTTP (para las pruebas de aislamiento por SQL y por HTTP)
// ------------------------------------------------------------------------------------------------

export interface Sembrado {
  empresaId: string;
  sucursalId: string;
  lugar: Lugar;
  /** Un pedido web pendiente. */
  pendienteId: string;
  /** Un pedido web confirmado con una sesión de PIN (usuario, equipo y sesión guardados) y su ficha de cliente. */
  confirmadoId: string;
  /** Un pedido web rechazado con una sesión de PIN. */
  rechazadoId: string;
  /** Un pedido por teléfono (entrega sin `pedido_web`). */
  telefonicoId: string;
  clienteId: string;
  telefonoDelCliente: string;
  /** La persona que confirmó y rechazó, su equipo y las sesiones que quedaron guardadas. */
  usuarioId: string;
  equipoId: string;
  sesionConfirmoId: string;
  sesionRechazoId: string;
  tokenCajero: string;
}

/**
 * Deja filas en las ocho tablas nuevas de la empresa: la configuración (la de `prepararMundo`) con su tarifa, una
 * plantilla de mensaje propia, el contador del día, un pedido pendiente, uno confirmado y otro rechazado con PIN, uno por
 * teléfono, y la ficha del cliente con su dirección. Todo por las rutas de la historia (nunca por SQL).
 */
export async function sembrarDelivery(
  w: MundoDelivery,
  e: EmpresaDelivery,
  admin: Client,
): Promise<Sembrado> {
  const ctx = w.ctx;
  const lugar = s1(e);
  const persona = e.base.personas.cajero;
  const t = e.base.t;
  const mensajes = await llamar(ctx, t.admin, {
    metodo: 'put',
    ruta: '/delivery/mensajes',
    cuerpo: {
      plantillas: [{ tipo: 'EN_CAMINO', texto: `Hola {nombre}, ${e.clave} va en camino.` }],
    },
  });
  exigirEstado(mensajes, 200, 'guardar una plantilla de mensaje');
  const equipo = await equipoDe(ctx, persona);
  const tokenPin = await sesionPin(ctx, persona, equipo, lugar.sucursalId);
  const telefonoDelCliente = celularNuevo();
  const aConfirmar = cuerpoW1(e, {
    cliente: { nombre: `Cliente de ${e.clave}`, telefono: telefonoDelCliente },
  });
  const confirmado = await crearOk(ctx, lugar, aConfirmar);
  await confirmarOk(ctx, tokenPin, confirmado.id, {
    lineas: aConfirmar.lineas.map((l, posicion) => ({ posicion, cantidad: l.cantidad })),
  });
  const rechazado = await crearOk(ctx, lugar, cuerpoW2(e));
  await rechazarOk(ctx, tokenPin, rechazado.id, 'Pedido falso');
  const pendiente = await crearOk(ctx, lugar, cuerpoW2(e));
  const telefonico = cuerpoT1(e, { consentimiento: false });
  exigirEstado(
    await registrarPorTelefono(ctx, t.cajero, telefonico),
    201,
    'registrar por teléfono',
  );
  const cliente = await buscarCliente(ctx, t.cajero, telefonoDelCliente);
  exigirEstado(cliente, 200, 'la ficha del cliente sembrada');
  const confirmadoFila = (await filaPedidoWeb(admin, confirmado.id))!;
  const rechazadoFila = (await filaPedidoWeb(admin, rechazado.id))!;
  return {
    empresaId: e.empresaId,
    sucursalId: lugar.sucursalId,
    lugar,
    pendienteId: pendiente.id,
    confirmadoId: confirmado.id,
    rechazadoId: rechazado.id,
    telefonicoId: telefonico.id,
    clienteId: cliente.body.id as string,
    telefonoDelCliente,
    usuarioId: persona.id,
    equipoId: confirmadoFila.confirmado_por_equipo_id as string,
    sesionConfirmoId: confirmadoFila.confirmado_por_sesion_id as string,
    sesionRechazoId: rechazadoFila.rechazado_por_sesion_id as string,
    tokenCajero: t.cajero,
  };
}
