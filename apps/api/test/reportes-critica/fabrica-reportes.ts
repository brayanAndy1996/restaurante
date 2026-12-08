// spec: 009-reportes (pruebas protegidas)
//
// Ayudantes de las pruebas protegidas de la entrega 9a (ventas y control) y, al final del archivo, de la entrega 9b
// (stock, comprobantes y exportación a Excel) de la historia 009. Solo usan contratos
// públicos y las fábricas protegidas de 006 (`fabrica-facturacion.ts`, que se importa y no se modifica): la API real con
// `RelojManual`, el `SimuladorPse`, las empresas dadas de alta con `POST /plataforma/empresas`, los usuarios con
// `POST /usuarios`, la carta de ejemplo de 004 (más la Bolsa plástica y la Mandarina de 006) por las rutas de `/carta`, y
// las cuentas de 004 y 006 creadas por las rutas de la API: los cobros, anulaciones, descuentos, cortesías y notas de
// crédito se hacen con las rutas de 004 y 006 (nunca por SQL). Para leer filas (auditoría, turnos) usan un cliente
// administrador de solo lectura. No leen la implementación de la historia.
//
// El reloj de la API arranca en el día D de "Datos de ejemplo" (`2026-12-03`, 12:00 en Lima) y no avanza solo; toda
// la empresa (altas, carta, sesiones) nace en ese instante. Quien mueva el reloj (`Mundo.en`) abre sesiones nuevas con
// `Mundo.tok`, que las pide y guarda hasta el siguiente movimiento.
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import type request from 'supertest';
import {
  cuentaRespuestaSchema,
  reporteCajaSchema,
  type CuentaRespuesta,
  type ReporteVentas,
} from '@restaurante/contratos';
import {
  calcularParte,
  redondeoEfectivo,
  type CuentaEntrada,
  type FormatoComprobante,
  type ParteEntrada,
} from '@restaurante/dominio/caja';
import {
  recordarEquipo,
  crearUsuarioConSesion,
  type UsuarioDePrueba,
} from '../acceso/fabrica-plataforma';
import { expect } from 'vitest';
import { llamar } from '../carta-critica/fabrica-permisos-carta';
import { emitirNota } from '../facturacion-critica/fabrica-notas';
import { crearZona } from '../salon-critica/fabrica-p0p1';
import {
  abrirTurno,
  activarSimulado,
  admin,
  agregar,
  api,
  arrancarFact,
  CLIENTE_RUC,
  cobrar,
  crearEscenarioFact,
  escribir,
  exigirEstado,
  filas,
  limitarBarrido,
  procesar,
  seriesDeNotas,
  sesionContrasena,
  sesionPin,
  type AppFact,
  type Cuenta,
  type EmpresaCaja,
  type Escenario,
  type Libre,
  type NombreLinea,
  type Res,
  type Sucursal,
} from '../facturacion-critica/fabrica-facturacion';

export {
  abrirTurno,
  api,
  CLIENTE_RUC,
  cobrar,
  escribir,
  exigirEstado,
  filas,
  procesar,
  type AppFact,
  type Cuenta,
  type EmpresaCaja,
  type Escenario,
  type Libre,
  type NombreLinea,
  type Res,
  type Sucursal,
};
export {
  esperarError,
  ik,
  autorizar,
  conteo,
  cerrarTurnoCrudo,
  cerrarAdmin,
} from '../facturacion-critica/fabrica-facturacion';
export { emitirNota } from '../facturacion-critica/fabrica-notas';

/** El día D de "Datos de ejemplo" (día operativo) y el instante en que arranca el reloj: 12:00 de Lima. */
export const DIA_D = '2026-12-03';
export const HORA_D = '2026-12-03T12:00:00-05:00';

export const MEDIOS = ['EFECTIVO', 'TARJETA_CREDITO', 'TARJETA_DEBITO', 'YAPE', 'PLIN'] as const;
export type Medio = (typeof MEDIOS)[number];

export const RUTAS_9A = {
  resumen: '/reportes/ventas/resumen',
  turnos: '/reportes/ventas/turnos',
  productos: '/reportes/ventas/productos',
  mozos: '/reportes/ventas/mozos',
  control: '/reportes/control',
} as const;
export const TODAS_LAS_RUTAS_9A = Object.values(RUTAS_9A);

// ------------------------------------------------------------------------------------------------
// Montos en céntimos (BigInt): lo esperado se calcula aparte de la API, sin coma flotante
// ------------------------------------------------------------------------------------------------

export const centimos = (monto: string): bigint => {
  const m = /^(-?)(\d+)\.(\d{2})$/.exec(monto);
  if (!m) throw new Error(`Monto con 2 decimales esperado y llegó "${monto}"`);
  const v = BigInt(m[2]!) * 100n + BigInt(m[3]!);
  return m[1] === '-' ? -v : v;
};

export const montoDe = (c: bigint): string => {
  const abs = c < 0n ? -c : c;
  return `${c < 0n ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
};

export const sumarMontos = (montos: readonly string[]): string =>
  montoDe(montos.reduce((s, m) => s + centimos(m), 0n));

/** Generador pseudoaleatorio con semilla (mulberry32): las pruebas de propiedad se repiten igual. */
export function aleatorio(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const entre = (rng: () => number, min: number, max: number): number =>
  min + Math.floor(rng() * (max - min + 1));
export const elegir = <T>(rng: () => number, lista: readonly T[]): T =>
  lista[Math.floor(rng() * lista.length)]!;

// ------------------------------------------------------------------------------------------------
// Peticiones a los reportes
// ------------------------------------------------------------------------------------------------

export type Consulta = Record<string, string | readonly string[] | undefined>;

/** La cadena de consulta (`?a=1&tipo=X&tipo=Y`), con los arreglos repetidos. */
export function cadena(consulta: Consulta = {}): string {
  const partes: string[] = [];
  for (const [k, v] of Object.entries(consulta)) {
    if (v === undefined) continue;
    for (const x of Array.isArray(v) ? v : [v as string]) {
      partes.push(`${encodeURIComponent(k)}=${encodeURIComponent(x)}`);
    }
  }
  return partes.length === 0 ? '' : `?${partes.join('&')}`;
}

export const pedir = (
  ctx: AppFact,
  token: string | undefined,
  ruta: string,
  consulta: Consulta = {},
  cabeceras?: Record<string, string>,
): Promise<Res> => api(ctx, token, 'get', `${ruta}${cadena(consulta)}`, undefined, cabeceras);

/** El día D del rango por defecto de los ejemplos. */
export const DIA = { desde: DIA_D, hasta: DIA_D } as const;

/** El cuerpo de un error `{ codigo, mensaje, campos? }` sin su texto variable, para comparar dos respuestas. */
export const cuerpoDeError = (res: Res): unknown => res.body;

// ------------------------------------------------------------------------------------------------
// El mundo de las pruebas: A (S1 a S4) y B, con el reloj en el día D
// ------------------------------------------------------------------------------------------------

type Empresa = 'A' | 'B';

const SUCURSAL_POR_DEFECTO: Record<string, Sucursal> = {
  supervisorS2: 'S2',
  supervisorS3: 'S3',
  cajeroS3: 'S3',
  supervisorS4: 'S4',
};

export interface OpcionesMundo {
  poolMax?: number;
  /** Deja el emisor E1 (S1 y S3) sin modo de facturación: sus comprobantes no son simulados. Por defecto, `SIMULADO`. */
  sinSimulado?: boolean;
}

export class Mundo {
  /** Sesiones abiertas desde el último movimiento del reloj. */
  private readonly sesiones = new Map<string, Promise<string>>();
  private readonly equipos = new Map<
    string,
    Promise<{ tokenEquipo: string; equipo: { id: string; nombre: string } }>
  >();
  private readonly sucursalesDe = new Map<string, Sucursal>(Object.entries(SUCURSAL_POR_DEFECTO));
  private readonly zonas = new Map<string, Promise<string>>();
  private readonly mesasCreadas = new Map<string, number>();
  private restaurarBarrido: () => void = () => undefined;

  private constructor(
    readonly ctx: AppFact,
    readonly esc: Escenario,
  ) {}

  static async crear(opciones: OpcionesMundo = {}): Promise<Mundo> {
    const ctx = await arrancarFact({ poolMax: opciones.poolMax ?? 6 });
    ctx.reloj.fijar(HORA_D);
    const esc = await crearEscenarioFact(ctx, { conPse: false });
    const m = new Mundo(ctx, esc);
    m.restaurarBarrido = limitarBarrido(ctx, [esc.A.id, esc.B.id]);
    await esc.A.cajas();
    await esc.B.cajas();
    await seriesDeNotas(ctx, esc.A);
    if (!opciones.sinSimulado) await activarSimulado(ctx, esc, esc.A);
    // Las personas con nombre de los ejemplos: los mozos Ana y Luis y el supervisor Carlos de S1.
    const admin = await m.tok('A', 'admin', null);
    esc.A.personas.ana = await crearUsuarioConSesion(ctx, admin, {
      nombre: 'Ana',
      accesos: [{ sucursalId: esc.A.S1, rol: 'MOZO' }],
    });
    esc.A.personas.luis = await crearUsuarioConSesion(ctx, admin, {
      nombre: 'Luis',
      accesos: [{ sucursalId: esc.A.S1, rol: 'MOZO' }],
    });
    esc.A.personas.carlos = await crearUsuarioConSesion(ctx, admin, {
      nombre: 'Carlos',
      accesos: [{ sucursalId: esc.A.S1, rol: 'SUPERVISOR' }],
    });
    return m;
  }

  get A(): EmpresaCaja {
    return this.esc.A;
  }
  get B(): EmpresaCaja {
    return this.esc.B;
  }
  empresa(e: Empresa): EmpresaCaja {
    return e === 'A' ? this.esc.A : this.esc.B;
  }

  async cerrar(): Promise<void> {
    this.restaurarBarrido();
    await this.ctx.cerrar();
  }

  /** Mueve el reloj de la API: las sesiones anteriores ya no sirven, `tok` abre otras. */
  async en(instante: string): Promise<void> {
    this.ctx.reloj.fijar(instante);
    this.sesiones.clear();
    // Y las sesiones del superadministrador, que también expiran (30 minutos de inactividad).
    const sa = this.esc.sa;
    const res = await this.ctx
      .http()
      .post('/plataforma/sesiones')
      .send({ usuario: sa.usuario, contrasena: sa.contrasena });
    exigirEstado(res, 201, 'Renovar la sesión del superadministrador');
    sa.token = res.body.token as string;
  }

  persona(e: Empresa, quien: string): UsuarioDePrueba {
    const empresa = this.empresa(e);
    const p =
      quien === 'admin'
        ? (empresa.base.admin as unknown as UsuarioDePrueba)
        : empresa.personas[quien];
    if (!p) throw new Error(`No hay una persona "${quien}" en ${e}`);
    return p;
  }

  /** La sucursal en que cada persona trabaja (S1 salvo las de S2, S3 y S4). */
  sucursalDe(quien: string): Sucursal {
    return this.sucursalesDe.get(quien) ?? 'S1';
  }

  /** Una sesión de contraseña de la persona con la sucursal activa (por defecto la suya; `null`, sin sucursal activa). */
  tok(e: Empresa, quien: string, sucursal?: Sucursal | null): Promise<string> {
    const s = sucursal === undefined ? this.sucursalDe(quien) : sucursal;
    const clave = `${e}:${quien}:${s}:contrasena`;
    let p = this.sesiones.get(clave);
    if (!p) {
      p = sesionContrasena(
        this.ctx,
        this.persona(e, quien),
        s === null ? null : this.empresa(e).sucursalId(s),
      );
      this.sesiones.set(clave, p);
    }
    return p;
  }

  /** El equipo recordado de la persona (se recuerda una sola vez) con su nombre. */
  equipoDe(e: Empresa, quien: string, nombre = `Tablet de ${quien}`) {
    const clave = `${e}:${quien}`;
    let p = this.equipos.get(clave);
    if (!p) {
      p = (async () => {
        const token = await this.tok(e, quien, null);
        return recordarEquipo(this.ctx, token, { nombre }) as Promise<{
          tokenEquipo: string;
          equipo: { id: string; nombre: string };
        }>;
      })();
      this.equipos.set(clave, p);
    }
    return p;
  }

  /** Una sesión de PIN en el equipo recordado de la persona, con la sucursal activa. */
  async tokPin(e: Empresa, quien: string, sucursal?: Sucursal | null): Promise<string> {
    const s = sucursal === undefined ? this.sucursalDe(quien) : sucursal;
    const clave = `${e}:${quien}:${s}:pin`;
    let p = this.sesiones.get(clave);
    if (!p) {
      p = (async () => {
        const { tokenEquipo } = await this.equipoDe(e, quien);
        return sesionPin(
          this.ctx,
          this.persona(e, quien),
          tokenEquipo,
          s === null ? null : this.empresa(e).sucursalId(s),
        );
      })();
      this.sesiones.set(clave, p);
    }
    return p;
  }

  /** Una persona nueva con acceso a las sucursales dadas (sesión de contraseña abierta). */
  async personaNueva(
    e: Empresa,
    accesos: Array<{ sucursal: Sucursal; rol: 'MOZO' | 'CAJERO' | 'COCINA_BARRA' | 'SUPERVISOR' }>,
    nombre?: string,
  ): Promise<UsuarioDePrueba> {
    const empresa = this.empresa(e);
    return crearUsuarioConSesion(this.ctx, await this.tok(e, 'admin', null), {
      ...(nombre ? { nombre } : {}),
      accesos: accesos.map((a) => ({ sucursalId: empresa.sucursalId(a.sucursal), rol: a.rol })),
    });
  }

  /** Registra una persona creada aparte para pedirle sesiones con `tok`. */
  registrar(e: Empresa, clave: string, persona: UsuarioDePrueba, sucursal?: Sucursal): void {
    this.empresa(e).personas[clave] = persona;
    if (sucursal) this.sucursalesDe.set(clave, sucursal);
  }

  // ----------------------------------------------------------------------------------------------
  // Mesas, cuentas y cobros por las rutas de 004 y 006
  // ----------------------------------------------------------------------------------------------

  /** Una mesa nueva de la sucursal (zona propia; `nombre` a gusto, o `M<n>`). */
  async mesaNueva(e: Empresa, sucursal: Sucursal, nombre?: string): Promise<string> {
    const empresa = this.empresa(e);
    const clave = `${e}:${sucursal}`;
    const admin = await this.tok(e, 'admin', null);
    let zona = this.zonas.get(clave);
    if (!zona) {
      zona = crearZona(this.ctx.app, admin, empresa.sucursalId(sucursal)).then((z) => z.zonaId);
      this.zonas.set(clave, zona);
    }
    const zonaId = await zona;
    const n = this.mesasCreadas.get(clave) ?? 0;
    this.mesasCreadas.set(clave, n + 1);
    const res = await api(
      this.ctx,
      admin,
      'post',
      `/sucursales/${empresa.sucursalId(sucursal)}/zonas/${zonaId}/mesas`,
      {
        nombre: nombre ?? `M${n + 1}`,
        capacidad: 4,
        forma: 'CUADRADA',
        columna: (n % 12) + 1,
        fila: Math.floor(n / 12) + 1,
      },
    );
    exigirEstado(res, 201, 'Crear la mesa (004, criterio 3)');
    return res.body.id as string;
  }

  /** Abre una mesa nueva con el token del mozo y envía las líneas (exige 201 en los dos pasos). */
  async cuenta(
    e: Empresa,
    sucursal: Sucursal,
    mozoToken: string,
    lineas: Array<[NombreLinea, number]>,
    opciones: { mesa?: string } = {},
  ): Promise<Cuenta> {
    const empresa = this.empresa(e);
    const mesaId = await this.mesaNueva(e, sucursal, opciones.mesa);
    const abrir = await escribir(this.ctx, mozoToken, 'post', '/ordenes', {
      id: randomUUID(),
      mesaId,
      comensales: 2,
    });
    exigirEstado(abrir, 201, 'Abrir la mesa (004)');
    const cuenta: Cuenta = {
      ordenId: abrir.body.id as string,
      mesaId,
      sucursal,
      token: mozoToken,
      item: {},
    };
    if (lineas.length > 0) await agregar(this.ctx, empresa, cuenta, lineas);
    return cuenta;
  }

  /** Igual que `cuenta`, pero con el `id` de la orden dado (el mismo UUID puede repetirse entre empresas). */
  async cuentaConId(
    e: Empresa,
    sucursal: Sucursal,
    mozoToken: string,
    ordenId: string,
    lineas: Array<[NombreLinea, number]>,
  ): Promise<Cuenta> {
    const empresa = this.empresa(e);
    const mesaId = await this.mesaNueva(e, sucursal);
    const abrir = await escribir(this.ctx, mozoToken, 'post', '/ordenes', {
      id: ordenId,
      mesaId,
      comensales: 2,
    });
    exigirEstado(abrir, 201, 'Abrir la mesa con un id dado (004)');
    const cuenta: Cuenta = { ordenId, mesaId, sucursal, token: mozoToken, item: {} };
    if (lineas.length > 0) await agregar(this.ctx, empresa, cuenta, lineas);
    return cuenta;
  }

  /** La cuenta C de la especificación: Lomo [3/4] × 2, Gaseosa × 1, Bolsa × 2 y Mandarina × 1 (`"69.20"`). */
  cuentaC(e: Empresa, sucursal: Sucursal, mozoToken: string): Promise<Cuenta> {
    return this.cuenta(e, sucursal, mozoToken, [
      ['lomo', 2],
      ['gaseosa', 1],
      ['bolsa', 2],
      ['mandarina', 1],
    ]);
  }

  async abrirTurnoDe(
    e: Empresa,
    quien: string,
    sucursal: Sucursal,
    caja: 'caja1' | 'caja2' | 'caja3',
    fondo = '200.00',
  ): Promise<string> {
    const cajas = await this.empresa(e).cajas();
    return abrirTurno(this.ctx, await this.tok(e, quien, sucursal), cajas[sucursal]![caja], fondo);
  }

  /** `GET /cuentas/:ordenId` (exige 200), con el esquema público. */
  async vistaDeCuenta(token: string, ordenId: string): Promise<CuentaRespuesta> {
    const res = await api(this.ctx, token, 'get', `/cuentas/${ordenId}`);
    exigirEstado(res, 200, 'GET /cuentas/:ordenId (006, criterio 36)');
    return cuentaRespuestaSchema.parse(res.body);
  }

  /** El total que cobra una parte: lo calcula la misma función pura de `packages/dominio` que usa la API al cobrar. */
  async totalDeParte(
    token: string,
    ordenId: string,
    parte: ParteEntrada,
    formato: FormatoComprobante = 'DETALLADO',
  ): Promise<string> {
    return (await this.totalYVersion(token, ordenId, parte, formato)).total;
  }

  /** El total de la parte y la versión de la cuenta que la API dijo (la misma con la que se cobra). */
  private async totalYVersion(
    token: string,
    ordenId: string,
    parte: ParteEntrada,
    formato: FormatoComprobante,
  ): Promise<{ total: string; version: number }> {
    const vista = await this.vistaDeCuenta(token, ordenId);
    const r = calcularParte(
      entradaDeCuenta(vista),
      vista.cobros.map((c) => c.detalleParte),
      parte,
      formato,
    );
    if (!r.valida) throw new Error(`La parte ${JSON.stringify(parte)} no es válida: ${r.codigo}`);
    return { total: r.totales.total, version: vista.version };
  }

  /**
   * Cobra una parte de la cuenta (exige 201): calcula el total, reparte los pagos como se pida (`medios`, o todo en
   * efectivo) y devuelve el comprobante y el cobro. La versión de la cuenta sale de la propia respuesta de la API (así no
   * se confunden dos órdenes con el mismo UUID de empresas distintas).
   */
  async cobrarParte(
    cuenta: Pick<Cuenta, 'ordenId'>,
    cajero: string,
    turnoId: string,
    o: {
      parte?: ParteEntrada;
      formato?: FormatoComprobante;
      tipo?: 'BOLETA' | 'FACTURA';
      pagos?: PlanDePagos;
      /** Pagos y redondeo exactos (por ejemplo, el débito de `"40.00"` más el Yape de `"29.20"`). */
      literal?: { pagos: Libre[]; redondeo: string };
      rng?: () => number;
      /** El cliente del comprobante (9b); sin él, una factura lleva `CLIENTE_RUC` y una boleta no lleva cliente. */
      cliente?: Libre;
    } = {},
  ): Promise<{ comprobanteId: string; cobroId: string; total: string; cuerpo: Libre }> {
    const parte = o.parte ?? { tipo: 'TOTAL' };
    const formato = o.formato ?? 'DETALLADO';
    const { total, version } = await this.totalYVersion(cajero, cuenta.ordenId, parte, formato);
    const { pagos, redondeo } = o.literal ?? armarPagos(total, o.pagos ?? 'EFECTIVO', o.rng);
    const tipo = o.tipo ?? 'BOLETA';
    const cuerpo = await cobrar(this.ctx, cajero, cuenta, {
      turnoId,
      version,
      total,
      parte,
      formato,
      tipo,
      ...(o.cliente ? { cliente: o.cliente } : tipo === 'FACTURA' ? { cliente: CLIENTE_RUC } : {}),
      pagos,
      redondeo,
    });
    return {
      comprobanteId: (cuerpo.comprobante as Libre).id as string,
      cobroId: cuerpo.id as string,
      total,
      cuerpo,
    };
  }

  /** `GET /turnos/:id/reporte` (el X de un turno abierto o la Z de uno cerrado), exige 200. */
  async reporteDeTurno(token: string, turnoId: string) {
    const res = await api(this.ctx, token, 'get', `/turnos/${turnoId}/reporte`);
    exigirEstado(res, 200, 'GET /turnos/:id/reporte (006, criterio 29)');
    return reporteCajaSchema.parse(res.body);
  }

  /** Cambia el plan de la sucursal por uno con exactamente esos módulos (rutas de plataforma de 002). */
  async cambiarPlan(e: Empresa, sucursal: Sucursal, modulos: readonly string[]): Promise<void> {
    const empresa = this.empresa(e);
    const plan = await api(this.ctx, this.esc.sa.token, 'post', '/plataforma/planes', {
      codigo: `P-${randomUUID().slice(0, 8)}`,
      nombre: 'Plan de prueba de reportes',
      diasGracia: 7,
      modulos,
      porDefecto: false,
      activo: true,
      motivo: 'Plan de prueba de reportes',
    });
    exigirEstado(plan, 201, 'crear el plan de prueba');
    const suscripcion = empresa.base.suscripciones[empresa.sucursalId(sucursal)];
    const cambio = await api(
      this.ctx,
      this.esc.sa.token,
      'patch',
      `/plataforma/suscripciones/${suscripcion!.id}`,
      { planId: plan.body.id, motivo: 'Cambio de plan de prueba de reportes' },
    );
    exigirEstado(cambio, 200, 'cambiar el plan de la sucursal');
  }

  /** Pone la suscripción de la sucursal vencida y fuera de la gracia: `SUSPENDIDA` (002). */
  async suspender(e: Empresa, sucursal: Sucursal): Promise<void> {
    const empresa = this.empresa(e);
    const res = await api(
      this.ctx,
      this.esc.sa.token,
      'patch',
      `/plataforma/suscripciones/${empresa.base.suscripciones[empresa.sucursalId(sucursal)]!.id}`,
      { vencimiento: '2026-10-01', motivo: 'Prueba de suspensión' },
    );
    exigirEstado(res, 200, 'Vencer la suscripción (002)');
  }
}

/** La `CuentaEntrada` de `packages/dominio` armada con lo que dijo `GET /cuentas/:ordenId` (como hace la PWA). */
export function entradaDeCuenta(cuenta: CuentaRespuesta): CuentaEntrada {
  return {
    lineas: cuenta.lineas.map((l) => ({
      itemId: l.itemId,
      precioUnitario: l.precioUnitario,
      cantidad: l.cantidad,
      cantidadCortesia: l.cantidadCortesia,
      afectacion: l.afectacion,
      aplicaIcbper: l.aplicaIcbper,
      descuento: l.descuento ? { tipo: l.descuento.tipo, valor: l.descuento.valor } : null,
    })),
    descuentoCuenta: cuenta.descuentoCuenta
      ? { tipo: cuenta.descuentoCuenta.tipo, valor: cuenta.descuentoCuenta.valor }
      : null,
    tasaIgv: cuenta.parametros.tasaIgv,
    montoIcbper: cuenta.parametros.montoIcbper,
  };
}

// ------------------------------------------------------------------------------------------------
// Pagos
// ------------------------------------------------------------------------------------------------

/** Cómo se paga una parte: todo en un medio, o una lista de medios (con el efectivo, si está, quedándose con el resto). */
export type PlanDePagos = Medio | 'AL_AZAR' | { medios: readonly Medio[]; recibido?: string };

let operacion = 0;
const codigoDeOperacion = (): string => `OP-${Date.now().toString(36)}-${++operacion}`;

/** Parte `total` céntimos en `n` montos de al menos un céntimo cada uno (con `n` ≤ `total`). */
function partir(total: bigint, n: number, rng: () => number): bigint[] {
  const partes: bigint[] = [];
  let resto = total;
  for (let i = 0; i < n; i++) {
    if (i === n - 1) {
      partes.push(resto);
    } else {
      const libre = Number(resto) - (n - 1 - i); // lo que deja al menos un céntimo a cada medio que falta
      const x = BigInt(1 + Math.floor(rng() * libre));
      partes.push(x);
      resto -= x;
    }
  }
  return partes;
}

/**
 * Los pagos y el redondeo de una parte. El efectivo es lo que queda del total tras los otros medios, truncado a la
 * décima, y el redondeo lo que sobra (criterio 21 de 006). `AL_AZAR` elige los medios, los montos y el `recibido` con
 * `rng` (un recibido mayor que el efectivo deja vuelto).
 */
export function armarPagos(
  total: string,
  plan: PlanDePagos,
  rng: () => number = Math.random,
): { pagos: Libre[]; redondeo: string } {
  const t = centimos(total);
  if (t === 0n) return { pagos: [], redondeo: '0.00' };
  let medios: readonly Medio[];
  let recibido: string | undefined;
  const alAzar = plan === 'AL_AZAR';
  if (alAzar) {
    const sinEfectivo = MEDIOS.filter((m) => m !== 'EFECTIVO').filter(() => rng() < 0.35);
    medios =
      rng() < 0.55 ? ['EFECTIVO', ...sinEfectivo] : sinEfectivo.length > 0 ? sinEfectivo : ['YAPE'];
  } else if (typeof plan === 'string') {
    medios = [plan];
  } else {
    medios = plan.medios;
    recibido = plan.recibido;
  }
  let otros = medios.filter((m) => m !== 'EFECTIVO');
  let conEfectivo = medios.includes('EFECTIVO');
  // El efectivo necesita al menos una décima; si no cabe, se paga todo con los otros medios (o con Yape).
  if (conEfectivo && t < 10n) {
    conEfectivo = false;
    if (otros.length === 0) otros = ['YAPE'];
  }
  let paraOtros = 0n;
  if (otros.length > 0) {
    if (!conEfectivo) {
      if (BigInt(otros.length) > t) otros = otros.slice(0, 1);
      paraOtros = t;
    } else {
      const maximo = t - 10n;
      if (maximo < BigInt(otros.length)) otros = [];
      else
        paraOtros =
          BigInt(otros.length) +
          BigInt(Math.floor(rng() * Number(maximo - BigInt(otros.length) + 1n)));
    }
  }
  const montos = otros.length > 0 ? partir(paraOtros, otros.length, rng) : [];
  const pagos: Libre[] = otros.map((medio, i) => ({
    medio,
    monto: montoDe(montos[i]!),
    operacion: codigoDeOperacion(),
  }));
  let redondeo = '0.00';
  if (conEfectivo) {
    const r = redondeoEfectivo(
      total,
      pagos.map((p) => ({ monto: p.monto as string })),
    );
    redondeo = r.redondeo;
    const efectivo = centimos(r.efectivo);
    const dado =
      alAzar && rng() < 0.6 ? montoDe(efectivo + BigInt(Math.floor(rng() * 2000))) : recibido;
    pagos.unshift({ medio: 'EFECTIVO', monto: r.efectivo, ...(dado ? { recibido: dado } : {}) });
  }
  return { pagos, redondeo };
}

// ------------------------------------------------------------------------------------------------
// Ventas al azar (propiedades) y un turno de S3
// ------------------------------------------------------------------------------------------------

const PRODUCTOS_AL_AZAR: Array<[NombreLinea, number]> = [
  ['lomo', 3],
  ['gaseosa', 3],
  ['bolsa', 3],
  ['mandarina', 2],
  ['tostada', 2],
  ['pisco', 2],
];

export interface VentaAlAzar {
  ordenId: string;
  comprobantes: string[];
  total: string;
}

/**
 * Una cuenta al azar de la sucursal cobrada por completo: de 1 a 4 productos, a veces con un descuento (por ítem o por
 * cuenta) y una cortesía puestos por el supervisor, cobrada en `TOTAL`, en dos partes (`ITEMS` y el resto) o en dos
 * partes iguales, con boleta o factura, y con los medios de pago al azar. Todo por las rutas de 004 y 006.
 */
export async function ventaAlAzar(
  m: Mundo,
  e: Empresa,
  sucursal: Sucursal,
  rng: () => number,
  quien: { mozo: string; cajero: string; supervisor: string },
  turnoId: string,
  opciones: { soloBoletas?: boolean; sinDescuentos?: boolean } = {},
): Promise<VentaAlAzar> {
  const mozo = await m.tok(e, quien.mozo, sucursal);
  const cajero = await m.tok(e, quien.cajero, sucursal);
  const supervisor = await m.tok(e, quien.supervisor, sucursal);
  const elegidos = PRODUCTOS_AL_AZAR.filter(() => rng() < 0.5);
  if (elegidos.length === 0) elegidos.push(['lomo', 3]);
  const lineas = elegidos.map(([n, max]) => [n, entre(rng, 1, max)] as [NombreLinea, number]);
  const cuenta = await m.cuenta(e, sucursal, mozo, lineas);

  if (!opciones.sinDescuentos) {
    const lomo = cuenta.item.lomo;
    if (lomo && rng() < 0.4) {
      const porcentaje = rng() < 0.5;
      exigirEstado(
        await escribir(m.ctx, supervisor, 'post', `/cuentas/${cuenta.ordenId}/descuentos`, {
          id: randomUUID(),
          itemId: lomo,
          tipo: porcentaje ? 'PORCENTAJE' : 'MONTO',
          valor: porcentaje ? '10.00' : '3.50',
          motivo: 'Cliente frecuente',
        }),
        201,
        'Descuento por ítem (006, criterio 38)',
      );
    }
    for (const nombre of ['gaseosa', 'mandarina', 'tostada', 'pisco'] as const) {
      if (cuenta.item[nombre] && rng() < 0.3) {
        exigirEstado(
          await escribir(m.ctx, supervisor, 'post', `/cuentas/${cuenta.ordenId}/cortesias`, {
            id: randomUUID(),
            itemId: cuenta.item[nombre],
            cantidad: 1,
            motivo: 'Atención de la casa',
          }),
          201,
          'Cortesía (006, criterio 43)',
        );
        break;
      }
    }
    if (rng() < 0.25) {
      exigirEstado(
        await escribir(m.ctx, supervisor, 'post', `/cuentas/${cuenta.ordenId}/descuentos`, {
          id: randomUUID(),
          itemId: null,
          tipo: 'PORCENTAJE',
          valor: '5.00',
          motivo: 'Descuento de la casa',
        }),
        201,
        'Descuento por cuenta (006, criterio 39)',
      );
    }
  }

  const modo = rng();
  const comprobantes: string[] = [];
  let total = 0n;
  const cobrarUna = async (parte: ParteEntrada, formato: FormatoComprobante): Promise<boolean> => {
    const tipo =
      !opciones.soloBoletas && formato === 'DETALLADO' && rng() < 0.2 ? 'FACTURA' : 'BOLETA';
    const r = await m.cobrarParte(cuenta, cajero, turnoId, {
      parte,
      formato,
      tipo,
      pagos: 'AL_AZAR',
      rng,
    });
    comprobantes.push(r.comprobanteId);
    total += centimos(r.total);
    return (r.cuerpo.cuenta as Libre).estado === 'CERRADA';
  };
  const vista = await m.vistaDeCuenta(cajero, cuenta.ordenId);
  const cobrable = vista.lineas.filter(
    (l) => l.cantidad - l.cantidadCortesia - l.cantidadFacturada > 0,
  );
  const totalDeLaCuenta = await m.totalDeParte(cajero, cuenta.ordenId, { tipo: 'TOTAL' });
  if (modo < 0.6 || cobrable.length === 0) {
    await cobrarUna({ tipo: 'TOTAL' }, rng() < 0.7 ? 'DETALLADO' : 'CONSUMO');
  } else if (modo < 0.85 || centimos(totalDeLaCuenta) < 100n) {
    const una = elegir(rng, cobrable);
    const cerrada = await cobrarUna(
      { tipo: 'ITEMS', items: [{ itemId: una.itemId, cantidad: 1 }] },
      'DETALLADO',
    );
    if (!cerrada) await cobrarUna({ tipo: 'TOTAL' }, 'DETALLADO');
  } else {
    await cobrarUna({ tipo: 'IGUALES', partesRestantes: 2 }, 'CONSUMO');
    await cobrarUna({ tipo: 'IGUALES', partesRestantes: 1 }, 'CONSUMO');
  }
  return { ordenId: cuenta.ordenId, comprobantes, total: montoDe(total) };
}

/** Los turnos de la sucursal que hay en la base (lectura del administrador). */
export const turnosDeLaSucursal = async (sucursalId: string): Promise<string[]> =>
  (
    await filas('SELECT id FROM turno WHERE sucursal_id = $1 ORDER BY abierto_en, id', [sucursalId])
  ).map((f) => f.id as string);

/** Filas de `auditoria` de la empresa con esas acciones, vistas por el administrador. */
export const auditoriaDe = (empresaId: string, acciones: readonly string[]) =>
  filas(
    `SELECT * FROM auditoria WHERE empresa_id = $1 AND accion = ANY($2::text[]) ORDER BY ocurrido_en DESC, id DESC`,
    [empresaId, [...acciones]],
  );

export const CONTADORES_SIN_ESCRITURA = ['auditoria', 'idempotencia', 'turno'] as const;

/** Cuántas filas tiene cada tabla que un reporte no debe tocar (auditoría, idempotencia y turnos de la empresa). */
export async function huella(empresaId: string): Promise<Record<string, number>> {
  const r: Record<string, number> = {};
  for (const t of CONTADORES_SIN_ESCRITURA) {
    r[t] = Number(
      (await filas(`SELECT count(*)::int AS n FROM ${t} WHERE empresa_id = $1`, [empresaId]))[0]!.n,
    );
  }
  return r;
}

// ------------------------------------------------------------------------------------------------
// Anulaciones con y sin clave de supervisor
// ------------------------------------------------------------------------------------------------

/** `POST /autorizaciones` (exige 201): la clave que el supervisor da a quien la pide, con su PIN. */
export async function claveDe(
  m: Mundo,
  e: Empresa,
  solicitante: string,
  supervisor: string,
  accion: 'ANULAR_ITEM_ENVIADO' | 'ANULAR_ORDEN' | 'APLICAR_DESCUENTO' | 'APLICAR_CORTESIA',
  objetivo?: Libre,
): Promise<string> {
  const res = await api(m.ctx, solicitante, 'post', '/autorizaciones', {
    accion,
    motivo: 'Autoriza el supervisor',
    pin: m.persona(e, supervisor).pin,
    ...(objetivo ? { objetivo } : {}),
  });
  exigirEstado(res, 201, `POST /autorizaciones (${accion})`);
  return res.body.autorizacionId as string;
}

export interface OpcionesAnulacion {
  cantidad?: number;
  motivo?: string;
  destinoStock?: 'VUELVE' | 'MERMA';
  autorizacion?: string;
  /** El `id` de la anulación (por defecto uno nuevo). */
  id?: string;
  /** La `Idempotency-Key` (por defecto una nueva). */
  clave?: string;
}

/** `POST /ordenes/:ordenId/items/:itemId/anulaciones` con el token de quien anula. */
export function anularItem(
  m: Mundo,
  token: string,
  ordenId: string,
  itemId: string,
  o: OpcionesAnulacion = {},
): Promise<Res> {
  return escribir(
    m.ctx,
    token,
    'post',
    `/ordenes/${ordenId}/items/${itemId}/anulaciones`,
    {
      id: o.id ?? randomUUID(),
      cantidad: o.cantidad ?? 1,
      motivo: o.motivo ?? 'Error de toma',
      destinoStock: o.destinoStock ?? 'VUELVE',
    },
    {
      ...(o.autorizacion ? { 'X-Autorizacion': o.autorizacion } : {}),
      ...(o.clave ? { 'Idempotency-Key': o.clave } : {}),
    },
  );
}

// ------------------------------------------------------------------------------------------------
// El ejemplo de "Datos de ejemplo": T1 y T2 del día D y lo de B
// ------------------------------------------------------------------------------------------------

export interface Ejemplo {
  /** Turno T1: Caja 1 de S1, del Cajero, con las cinco boletas. */
  t1: string;
  /** Turno T2: Caja 1 de S2, una cuenta C en efectivo. */
  t2: string;
  /** Los comprobantes de T1 en el orden de la especificación: efectivo, mostrador, crédito, débito + Yape y Plin. */
  comprobantesT1: string[];
  ordenesDeAna: string[];
  ordenDeLuis: string;
  ordenDeMostrador: string;
  comprobanteT2: string;
  ordenT2: string;
  b: { turno: string; comprobante: string; ordenAnulada: string; itemAnulado: string };
}

const ejemplos = new WeakMap<Mundo, Promise<Ejemplo>>();

/** Arma una sola vez por mundo las ventas de T1 y T2 y la venta y la anulación con clave de B (todo en el día D). */
export function ejemplo(m: Mundo): Promise<Ejemplo> {
  let p = ejemplos.get(m);
  if (!p) {
    p = armarEjemplo(m);
    ejemplos.set(m, p);
  }
  return p;
}

async function armarEjemplo(m: Mundo): Promise<Ejemplo> {
  const A = m.A;
  const cajero = await m.tok('A', 'cajero', 'S1');
  const ana = await m.tok('A', 'ana', 'S1');
  const luis = await m.tok('A', 'luis', 'S1');
  const t1 = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja1', '200.00');
  const cobrarC = async (
    mozo: string,
    opciones: Parameters<Mundo['cobrarParte']>[3],
  ): Promise<{ orden: string; comprobante: string }> => {
    const cuenta = await m.cuentaC('A', 'S1', mozo);
    const r = await m.cobrarParte(cuenta, cajero, t1, opciones);
    return { orden: cuenta.ordenId, comprobante: r.comprobanteId };
  };
  const medio = (medio: string, monto: string, operacion: string) => ({ medio, monto, operacion });

  const b1 = await cobrarC(ana, {
    literal: {
      pagos: [{ medio: 'EFECTIVO', monto: '69.20', recibido: '100.00' }],
      redondeo: '0.00',
    },
  });
  // La venta de mostrador de `"33.34"`: Lomo y un producto gravado de `"5.34"`; efectivo `"33.30"` y redondeo `"0.04"`.
  const mostrador = await escribir(m.ctx, cajero, 'post', '/ventas-mostrador', {
    id: randomUUID(),
    turnoId: t1,
    lineas: [lineaDeCarta(A, 'lomo', 1), lineaDeCarta(A, 'tostada', 1)],
    total: '33.34',
    comprobante: { tipo: 'BOLETA', formato: 'DETALLADO' },
    pagos: [{ medio: 'EFECTIVO', monto: '33.30', recibido: '50.00' }],
    redondeo: '0.04',
  });
  exigirEstado(mostrador, 201, 'Venta de mostrador (006, criterio 79)');
  const b3 = await cobrarC(ana, {
    literal: { pagos: [medio('TARJETA_CREDITO', '69.20', 'VCH-1')], redondeo: '0.00' },
  });
  const b4 = await cobrarC(ana, {
    literal: {
      pagos: [medio('TARJETA_DEBITO', '40.00', 'VCH-2'), medio('YAPE', '29.20', 'YP-1')],
      redondeo: '0.00',
    },
  });
  const b5 = await cobrarC(luis, {
    literal: { pagos: [medio('PLIN', '69.20', 'PLN-1')], redondeo: '0.00' },
  });

  const supervisorS2 = await m.tok('A', 'supervisorS2', 'S2');
  const t2 = await abrirTurno(m.ctx, supervisorS2, (await A.cajas()).S2!.caja1, '100.00');
  const cuentaS2 = await m.cuentaC('A', 'S2', supervisorS2);
  const c2 = await m.cobrarParte(cuentaS2, supervisorS2, t2, {
    literal: {
      pagos: [{ medio: 'EFECTIVO', monto: '69.20', recibido: '70.00' }],
      redondeo: '0.00',
    },
  });

  // B: una venta de `"500.00"` (17 Lomos y 2 Piscos) y una anulación con clave del supervisor.
  const B = m.B;
  const cajeroB = await m.tok('B', 'cajero', 'S1');
  const mozoB = await m.tok('B', 'mozo', 'S1');
  const turnoB = await m.abrirTurnoDe('B', 'cajero', 'S1', 'caja1', '100.00');
  const grande = await m.cuenta('B', 'S1', mozoB, [
    ['lomo', 17],
    ['pisco', 2],
  ]);
  const venta = await m.cobrarParte(grande, cajeroB, turnoB, {
    literal: { pagos: [{ medio: 'EFECTIVO', monto: '500.00' }], redondeo: '0.00' },
    tipo: 'BOLETA',
    // Una boleta de más de `"700.00"` exige cliente; esta no.
  });
  const aAnular = await m.cuentaC('B', 'S1', mozoB);
  const clave = await claveDe(m, 'B', mozoB, 'supervisor', 'ANULAR_ITEM_ENVIADO');
  exigirEstado(
    await anularItem(m, mozoB, aAnular.ordenId, aAnular.item.lomo!, {
      autorizacion: clave,
      motivo: 'Cliente de B se retiró',
    }),
    201,
    'Anulación con clave de B (004, criterio 35)',
  );
  void B;
  return {
    t1,
    t2,
    comprobantesT1: [
      b1.comprobante,
      (mostrador.body.cobro.comprobante as Libre).id as string,
      b3.comprobante,
      b4.comprobante,
      b5.comprobante,
    ],
    ordenesDeAna: [b1.orden, b3.orden, b4.orden],
    ordenDeLuis: b5.orden,
    ordenDeMostrador: mostrador.body.cobro.ordenId as string,
    comprobanteT2: c2.comprobanteId,
    ordenT2: cuentaS2.ordenId,
    b: {
      turno: turnoB,
      comprobante: venta.comprobanteId,
      ordenAnulada: aAnular.ordenId,
      itemAnulado: aAnular.item.lomo!,
    },
  };
}

/** Una línea de la carta de la empresa (`{ productoId, modificadorIds, cantidad }`). */
export function lineaDeCarta(e: EmpresaCaja, nombre: NombreLinea, cantidad: number): Libre {
  return nombre === 'lomo'
    ? { productoId: e.carta.lomo.id, modificadorIds: [e.carta.lomo.tresCuartos], cantidad }
    : { productoId: e.carta[nombre], modificadorIds: [], cantidad };
}

// ------------------------------------------------------------------------------------------------
// Lecturas con su esquema público
// ------------------------------------------------------------------------------------------------

/** Exige 200 y valida el cuerpo con el esquema público del contrato. */
export function leer<T>(res: Res, esquema: { parse(valor: unknown): T }, contexto: string): T {
  exigirEstado(res, 200, contexto);
  return esquema.parse(res.body);
}

/** La posición de la línea de un comprobante (el cuerpo de un cobro o de una nota) cuya descripción cumple la expresión. */
export function posicionDe(comprobante: Libre, descripcion: RegExp): number {
  const lineas = comprobante.lineas as Libre[];
  const linea = lineas.find((l) => descripcion.test(String(l.descripcion)));
  if (!linea) throw new Error(`El comprobante no tiene una línea ${descripcion}`);
  return linea.posicion as number;
}

export const TIPOS_ORDEN_9A = ['MESA', 'MOSTRADOR', 'PARA_LLEVAR', 'DELIVERY'] as const;
export const CANALES_9A = ['SALON', 'WEB', 'TELEFONO'] as const;

/** Los días `AAAA-MM-DD` de un rango, inclusive (con aritmética de fechas en UTC). */
export function diasEntre(desde: string, hasta: string): string[] {
  const dias: string[] = [];
  const fin = Date.parse(`${hasta}T00:00:00Z`);
  for (let t = Date.parse(`${desde}T00:00:00Z`); t <= fin; t += 86_400_000) {
    dias.push(new Date(t).toISOString().slice(0, 10));
  }
  return dias;
}

/** Suma de montos en céntimos de un campo de cada elemento. */
export const sumaDe = <T>(lista: readonly T[], campo: (x: T) => string): string =>
  sumarMontos(lista.map(campo));

/**
 * Los cuadres que cumple toda respuesta del resumen (criterios 14 y 15): los cinco medios en orden, Σ de medios más
 * redondeos igual al total, Σ de cada desglose igual al total y a la cantidad, y las ventas netas.
 */
export function verificarCuadreDeVentas(r: ReporteVentas): void {
  const v = r.ventas;
  expect(v.porMedio.map((x) => x.medio)).toEqual([...MEDIOS]);
  expect(sumarMontos([sumaDe(v.porMedio, (x) => x.monto), v.redondeos])).toBe(v.total);
  expect(sumaDe(v.porTipo, (x) => x.total)).toBe(v.total);
  expect(v.porTipo.reduce((s, x) => s + x.cantidad, 0)).toBe(v.cantidad);
  expect(r.porDia.map((x) => x.dia)).toEqual(diasEntre(r.desde, r.hasta));
  expect(r.porSucursal.map((x) => x.sucursalId).sort()).toEqual(
    r.sucursales.map((x) => x.id).sort(),
  );
  expect(r.porTipoOrden.map((x) => x.tipo)).toEqual([...TIPOS_ORDEN_9A]);
  expect(r.porCanal.map((x) => x.canal)).toEqual([...CANALES_9A]);
  const desgloses = [r.porDia, r.porSucursal, r.porTipoOrden, r.porCanal] as ReadonlyArray<
    ReadonlyArray<{ cantidad: number; total: string }>
  >;
  for (const d of desgloses) {
    expect(sumaDe(d, (x) => x.total)).toBe(v.total);
    expect(d.reduce((s, x) => s + x.cantidad, 0)).toBe(v.cantidad);
  }
  expect(r.ventasNetas).toBe(montoDe(centimos(v.total) - centimos(r.notasCredito.total)));
  expect(sumaDe(r.porSucursal, (x) => x.notasCredito)).toBe(r.notasCredito.total);
}

// ================================================================================================
// Entrega 9b: stock, comprobantes y exportación a Excel
// ================================================================================================

export const RUTA_COMPROBANTES = '/reportes/comprobantes';
export const RUTA_EXPORTACION = '/reportes/comprobantes/exportacion';
export const RUTAS_9B = {
  stock: '/reportes/inventario/stock',
  kardex: '/reportes/inventario/kardex',
  mermas: '/reportes/inventario/mermas',
  comprobantes: RUTA_COMPROBANTES,
  exportacion: RUTA_EXPORTACION,
} as const;
/** Las cinco rutas de 9b tal como las registra Nest (el kardex lleva el `:productoId`). */
export const RUTAS_NEST_9B = [
  '/reportes/inventario/stock',
  '/reportes/inventario/kardex/:productoId',
  '/reportes/inventario/mermas',
  RUTA_COMPROBANTES,
  RUTA_EXPORTACION,
] as const;
export const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** El mes del día D (`2026-12`). */
export const MES_D = '2026-12';

// ------------------------------------------------------------------------------------------------
// Descargas y lectura del archivo con `exceljs`
// ------------------------------------------------------------------------------------------------

export interface Descarga {
  status: number;
  headers: Res['headers'];
  /** El cuerpo tal como llegó (el archivo `.xlsx` o el JSON de un error). */
  cuerpo: Buffer;
  /** El cuerpo como texto si es JSON; vacío si no. */
  texto: string;
  /** El cuerpo ya leído si es JSON; `null` si no. */
  json: Libre | null;
}

/** `GET` binario: devuelve el cuerpo sin interpretarlo (un `.xlsx` no es JSON). */
export async function descargar(
  ctx: AppFact,
  token: string | undefined,
  ruta: string,
  consulta: Consulta = {},
): Promise<Descarga> {
  const peticion = llamar(ctx, token, {
    metodo: 'get',
    ruta: `${ruta}${cadena(consulta)}`,
  }) as unknown as request.Test;
  const res = await peticion.buffer(true).parse((r, terminar) => {
    const trozos: Buffer[] = [];
    r.on('data', (trozo: Buffer) => trozos.push(trozo));
    r.on('end', () => terminar(null, Buffer.concat(trozos)));
  });
  const cuerpo = Buffer.isBuffer(res.body) ? (res.body as Buffer) : Buffer.alloc(0);
  const esJson = String(res.headers['content-type'] ?? '').includes('json');
  const texto = esJson ? cuerpo.toString('utf8') : '';
  return {
    status: res.status,
    headers: res.headers,
    cuerpo,
    texto,
    json: esJson && texto !== '' ? (JSON.parse(texto) as Libre) : null,
  };
}

/** Exige 200 con el tipo de contenido de un `.xlsx` y devuelve el libro leído de vuelta. */
export async function leerLibro(
  d: Descarga,
  contexto = 'la exportación',
): Promise<ExcelJS.Workbook> {
  if (d.status !== 200) {
    throw new Error(
      `${contexto} debía responder 200 y respondió ${d.status}: ${d.texto.slice(0, 300)}`,
    );
  }
  expect(String(d.headers['content-type']), contexto).toContain(TIPO_XLSX);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(d.cuerpo as unknown as ExcelJS.Buffer);
  return libro;
}

/** El texto de una celda (una fecha, en ISO; una celda vacía, `''`). */
export function textoDe(c: ExcelJS.Cell): string {
  const v = c.value;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return c.text;
  return String(v);
}

/** El valor de una celda de monto como texto con 2 decimales (`null` si está vacía); falla si no es numérica. */
export function montoDeCelda(c: ExcelJS.Cell): string | null {
  const v = c.value;
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'number') {
    throw new Error(
      `La celda ${c.address} debía ser un número y es ${typeof v}: ${JSON.stringify(v)}`,
    );
  }
  const texto = v.toFixed(2);
  return texto === '-0.00' ? '0.00' : texto;
}

export const HOJA_COMPROBANTES = 'Comprobantes';
export const HOJA_RESUMEN = 'Resumen';

/** Los 21 encabezados de la hoja "Comprobantes", en orden (criterio 66); el 18 se reconoce por su texto. */
export const ENCABEZADOS_EXCEL: ReadonlyArray<string | RegExp> = [
  'Fecha de emisión',
  'Tipo',
  'Serie',
  'Número',
  'Tipo de documento del cliente',
  'Número de documento',
  'Cliente',
  'Moneda',
  'Op. gravadas',
  'Op. exoneradas',
  'Op. inafectas',
  'Op. gratuitas',
  'Descuentos',
  'IGV',
  'ICBPER',
  'Total',
  'Estado ante SUNAT',
  /modifica|reemplaza/i,
  'Motivo',
  'Sucursal',
  'RUC del emisor',
];

export const CAMPOS_MONTO = [
  'op_gravadas',
  'op_exoneradas',
  'op_inafectas',
  'op_gratuitas',
  'descuentos',
  'igv',
  'icbper',
  'total',
] as const;
export type CampoMonto = (typeof CAMPOS_MONTO)[number];
/** La columna (desde 1) de cada monto en la hoja "Comprobantes". */
export const COLUMNA_DE_MONTO: Record<CampoMonto, number> = {
  op_gravadas: 9,
  op_exoneradas: 10,
  op_inafectas: 11,
  op_gratuitas: 12,
  descuentos: 13,
  igv: 14,
  icbper: 15,
  total: 16,
};

export const ETIQUETA_DE_TIPO: Record<string, string> = {
  BOLETA: 'Boleta',
  FACTURA: 'Factura',
  NOTA_CREDITO_BOLETA: 'Nota de crédito (boleta)',
  NOTA_CREDITO_FACTURA: 'Nota de crédito (factura)',
};
export const ETIQUETA_DE_ESTADO: Record<string, string> = {
  POR_ENVIAR: 'Por enviar',
  ENVIADO: 'Enviado',
  ACEPTADO: 'Aceptado',
  RECHAZADO: 'Rechazado',
  ANULADO: 'Anulado',
};

export interface FilaDeExcel {
  /** El número de fila en la hoja. */
  n: number;
  celdas: ExcelJS.Cell[];
  fecha: Date | null;
  tipo: string;
  serie: string;
  numero: number;
  tipoDocumento: string;
  numeroDocumento: string;
  cliente: string;
  moneda: string;
  montos: Record<CampoMonto, string | null>;
  formatos: Record<CampoMonto, string | undefined>;
  estado: string;
  documento: string;
  motivo: string;
  sucursal: string;
  ruc: string;
}

/** Los encabezados de la fila 1 y las filas de datos de la hoja "Comprobantes". */
export function leerComprobantes(libro: ExcelJS.Workbook): {
  hoja: ExcelJS.Worksheet;
  encabezados: string[];
  filas: FilaDeExcel[];
} {
  const hoja = libro.getWorksheet(HOJA_COMPROBANTES);
  if (!hoja) throw new Error(`El libro no tiene la hoja "${HOJA_COMPROBANTES}"`);
  const encabezados = ENCABEZADOS_EXCEL.map((_, i) => textoDe(hoja.getRow(1).getCell(i + 1)));
  const filas: FilaDeExcel[] = [];
  hoja.eachRow({ includeEmpty: false }, (fila, n) => {
    if (n === 1) return;
    const celdas = ENCABEZADOS_EXCEL.map((_, i) => fila.getCell(i + 1));
    const c = (i: number) => celdas[i - 1]!;
    const montos = {} as Record<CampoMonto, string | null>;
    const formatos = {} as Record<CampoMonto, string | undefined>;
    for (const campo of CAMPOS_MONTO) {
      montos[campo] = montoDeCelda(c(COLUMNA_DE_MONTO[campo]));
      formatos[campo] = c(COLUMNA_DE_MONTO[campo]).numFmt;
    }
    filas.push({
      n,
      celdas,
      fecha: c(1).value instanceof Date ? (c(1).value as Date) : null,
      tipo: textoDe(c(2)),
      serie: textoDe(c(3)),
      numero: Number(textoDe(c(4))),
      tipoDocumento: textoDe(c(5)),
      numeroDocumento: textoDe(c(6)),
      cliente: textoDe(c(7)),
      moneda: textoDe(c(8)),
      montos,
      formatos,
      estado: textoDe(c(17)),
      documento: textoDe(c(18)),
      motivo: textoDe(c(19)),
      sucursal: textoDe(c(20)),
      ruc: textoDe(c(21)),
    });
  });
  return { hoja, encabezados, filas };
}

export const claveDeFila = (f: { ruc: string; serie: string; numero: number }): string =>
  `${f.ruc}|${f.serie}|${f.numero}`;

/** El orden del archivo (criterio 66): RUC del emisor, serie y número, con comparación simple de texto. */
export const porRucSerieNumero = (
  a: { ruc: string; serie: string; numero: number },
  b: { ruc: string; serie: string; numero: number },
): number =>
  a.ruc < b.ruc
    ? -1
    : a.ruc > b.ruc
      ? 1
      : a.serie < b.serie
        ? -1
        : a.serie > b.serie
          ? 1
          : a.numero - b.numero;

/** Todo el texto de las celdas de las dos hojas del libro, para buscar lo que no debe estar. */
export function textoDelLibro(libro: ExcelJS.Workbook): string {
  const partes: string[] = [];
  libro.eachSheet((hoja) => {
    partes.push(hoja.name);
    hoja.eachRow({ includeEmpty: false }, (fila) => {
      fila.eachCell({ includeEmpty: false }, (celda) => partes.push(textoDe(celda)));
    });
  });
  return partes.join('\n');
}

// ------------------------------------------------------------------------------------------------
// Lo guardado: las filas de `comprobante` que el archivo debe reflejar (solo lectura)
// ------------------------------------------------------------------------------------------------

export type Guardado = {
  id: string;
  sucursal_id: string;
  tipo: string;
  serie: string;
  numero: number;
  fecha: string;
  cliente_tipo_documento: string | null;
  cliente_numero: string | null;
  cliente_nombre: string | null;
  moneda: string;
  op_gravadas: string | null;
  op_exoneradas: string | null;
  op_inafectas: string | null;
  op_gratuitas: string | null;
  descuentos: string;
  igv: string;
  icbper: string;
  total: string;
  estado: string;
  simulado: boolean;
  afecta_a_id: string | null;
  reemplaza_a_id: string | null;
  motivo_nota: string | null;
  motivo_reemplazo: string | null;
  ruc: string;
  sucursal_nombre: string;
  o_tipo: string | null;
  o_serie: string | null;
  o_numero: number | null;
};

/**
 * Los comprobantes de las sucursales con `fecha_emision` en el mes (`AAAA-MM`), tal como están guardados (montos como
 * texto de `NUMERIC`). Sin los simulados, salvo que se pidan.
 */
export async function comprobantesGuardados(
  empresaId: string,
  mes: string,
  sucursalIds: readonly string[],
  opciones: { conSimulados?: boolean } = {},
): Promise<Guardado[]> {
  const r = await filas<Guardado>(
    `SELECT c.id, c.sucursal_id, c.tipo, c.serie, c.numero::int AS numero, c.fecha_emision::text AS fecha,
            c.cliente_tipo_documento, c.cliente_numero, c.cliente_nombre, c.moneda::text AS moneda,
            c.op_gravadas::text AS op_gravadas, c.op_exoneradas::text AS op_exoneradas,
            c.op_inafectas::text AS op_inafectas, c.op_gratuitas::text AS op_gratuitas,
            c.descuentos::text AS descuentos, c.igv::text AS igv, c.icbper::text AS icbper, c.total::text AS total,
            c.estado, c.simulado, c.afecta_a_id, c.reemplaza_a_id, c.motivo_nota, c.motivo_reemplazo,
            c.emisor->>'ruc' AS ruc, c.sucursal->>'nombre' AS sucursal_nombre,
            o.tipo AS o_tipo, o.serie AS o_serie, o.numero::int AS o_numero
       FROM comprobante c
       LEFT JOIN comprobante o ON o.empresa_id = c.empresa_id AND o.id = COALESCE(c.afecta_a_id, c.reemplaza_a_id)
      WHERE c.empresa_id = $1
        AND to_char(c.fecha_emision, 'YYYY-MM') = $2
        AND c.sucursal_id = ANY($3::uuid[])
        AND ($4::boolean OR NOT c.simulado)`,
    [empresaId, mes, [...sucursalIds], opciones.conSimulados ?? false],
  );
  return r.sort(porRucSerieNumero);
}

/** El monto del archivo para un monto guardado: las notas de crédito van en negativo (criterio 67). */
export const montoEsperadoEnExcel = (tipo: string, guardado: string): string => {
  if (!tipo.startsWith('NOTA_CREDITO')) return guardado;
  if (/^0+\.00$/.test(guardado)) return '0.00';
  return `-${guardado}`;
};

/**
 * Compara fila por fila (en el mismo orden) lo leído del archivo con lo guardado: la fecha como fecha, el tipo, la serie, el
 * número, el cliente, los montos con su formato, el estado, el documento que modifica o reemplaza, el motivo, la
 * sucursal y el RUC.
 */
export function compararConGuardados(filasDelArchivo: FilaDeExcel[], guardados: Guardado[]): void {
  const esperados = [...guardados].sort(porRucSerieNumero);
  expect(filasDelArchivo.map(claveDeFila)).toEqual(esperados.map(claveDeFila));
  const CODIGO_SUNAT: Record<string, string> = { DNI: '1', CE: '4', RUC: '6', PASAPORTE: '7' };
  filasDelArchivo.forEach((f, i) => {
    const g = esperados[i]!;
    const nombre = `${g.tipo} ${g.serie}-${g.numero}`;
    expect(f.fecha, `${nombre}: la fecha es una fecha de Excel`).toBeInstanceOf(Date);
    expect(f.fecha!.toISOString().slice(0, 10), `${nombre}: fecha de emisión`).toBe(g.fecha);
    expect(f.celdas[0]!.numFmt, `${nombre}: formato de la fecha`).toMatch(/^dd\/mm\/yyyy$/i);
    expect(f.tipo, `${nombre}: tipo`).toBe(ETIQUETA_DE_TIPO[g.tipo]);
    expect(f.estado, `${nombre}: estado`).toBe(ETIQUETA_DE_ESTADO[g.estado]);
    expect(f.moneda, `${nombre}: moneda`).toMatch(/PEN|sol/i);
    expect(f.sucursal, `${nombre}: sucursal`).toBe(g.sucursal_nombre);
    expect(f.ruc, `${nombre}: RUC del emisor`).toBe(g.ruc);
    if (g.cliente_numero) {
      expect(f.numeroDocumento, `${nombre}: documento del cliente`).toBe(g.cliente_numero);
      expect(f.cliente, `${nombre}: nombre del cliente`).toBe(g.cliente_nombre);
      expect(
        [g.cliente_tipo_documento, CODIGO_SUNAT[g.cliente_tipo_documento!]],
        `${nombre}: tipo de documento del cliente (${f.tipoDocumento})`,
      ).toContain(f.tipoDocumento);
    }
    for (const campo of CAMPOS_MONTO) {
      const guardado = g[campo];
      if (guardado === null) {
        expect(
          [null, '0.00'],
          `${nombre}: ${campo} sin valor guardado (Nuevo RUS) sale vacío o en cero`,
        ).toContain(f.montos[campo]);
        continue;
      }
      expect(f.montos[campo], `${nombre}: ${campo}`).toBe(montoEsperadoEnExcel(g.tipo, guardado));
      expect(f.formatos[campo], `${nombre}: formato de ${campo}`).toBe('#,##0.00');
    }
    if (g.o_serie !== null) {
      expect(f.documento, `${nombre}: documento que modifica o reemplaza`).toMatch(
        new RegExp(`${g.o_serie}[^0-9]*0*${g.o_numero}(?![0-9])`),
      );
      expect(f.documento, `${nombre}: el tipo del documento`).toMatch(/boleta|factura/i);
    } else {
      expect(f.documento, `${nombre}: sin documento que modifique o reemplace`).toBe('');
    }
    if (g.motivo_nota !== null)
      expect(f.motivo, `${nombre}: motivo de la nota`).toBe(g.motivo_nota);
    if (g.motivo_nota === null && g.reemplaza_a_id === null) {
      expect(f.motivo, `${nombre}: sin motivo`).toBe('');
    }
  });
}

// ------------------------------------------------------------------------------------------------
// Escrituras por SQL (las únicas de la fase B de 9b): siempre con un actor fijado
// ------------------------------------------------------------------------------------------------

async function escribirComoAdmin(
  empresaId: string,
  sql: string,
  parametros: unknown[] = [],
  sinDisparadores = false,
): Promise<number> {
  const c = await admin();
  await c.query('BEGIN');
  try {
    await c.query('SELECT fijar_contexto_empresa($1)', [empresaId]);
    await c.query(`SELECT fijar_contexto_actor(NULL, NULL, NULL, 'prueba-reportes-9b')`);
    if (sinDisparadores) await c.query('SET LOCAL session_replication_role = replica');
    const r = await c.query(sql, parametros);
    await c.query('COMMIT');
    return r.rowCount ?? 0;
  } catch (error) {
    await c.query('ROLLBACK');
    throw error;
  }
}

/**
 * Deja como no simulados (`simulado = false`) los comprobantes de la empresa, salvo los dados. El modo de facturación de un
 * emisor solo pasa de "sin configurar" a `SIMULADO` y nunca vuelve (006, criterio 122), y sin `SIMULADO` el simulador del
 * PSE no acepta ni anula nada: el único modo de tener, en una prueba, notas de crédito, anulados, rechazados y
 * reemisiones que no sean simulados es declararlos así después de emitirlos por las rutas de la API.
 */
export async function declararNoSimulados(
  empresaId: string,
  excepto: readonly string[] = [],
): Promise<void> {
  await escribirComoAdmin(
    empresaId,
    'UPDATE comprobante SET simulado = false WHERE empresa_id = $1 AND simulado AND id <> ALL($2::uuid[])',
    [empresaId, [...excepto]],
  );
}

/**
 * Fabrica volumen: `cantidad` comprobantes de la fecha dada copiando el de `plantillaId` (sin cobro ni orden), con números
 * que empiezan en `base + 1`. Sin disparadores, como en la medición de 9a.
 */
export async function fabricarComprobantes(
  empresaId: string,
  plantillaId: string,
  cantidad: number,
  base: number,
  fecha: string,
): Promise<void> {
  const columnas = (
    await filas<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'comprobante' ORDER BY ordinal_position`,
    )
  ).map((c) => c.column_name);
  const cambios: Record<string, string> = {
    id: 'gen_random_uuid()',
    cobro_id: 'gen_random_uuid()',
    orden_id: 'NULL',
    numero_parte: 'NULL',
    numero: `${base} + g`,
    fecha_emision: `'${fecha}'::date`,
    dia_operativo: `'${fecha}'::date`,
    emitido_en: `('${fecha}'::date + time '12:00') AT TIME ZONE 'America/Lima'`,
  };
  const valores = columnas.map((c) => cambios[c] ?? `t.${c}`).join(', ');
  await escribirComoAdmin(
    empresaId,
    `INSERT INTO comprobante (${columnas.join(', ')})
     SELECT ${valores} FROM comprobante t CROSS JOIN generate_series(1, ${cantidad}) g WHERE t.id = '${plantillaId}'`,
    [],
    true,
  );
}

/** Quita los comprobantes fabricados con `fabricarComprobantes` (los de esa fecha, salvo los de las plantillas). */
export async function quitarFabricados(
  empresaId: string,
  fecha: string,
  plantillas: readonly string[],
): Promise<void> {
  await escribirComoAdmin(
    empresaId,
    'DELETE FROM comprobante WHERE empresa_id = $1 AND fecha_emision = $2::date AND id <> ALL($3::uuid[])',
    [empresaId, fecha, [...plantillas]],
    true,
  );
}

// ------------------------------------------------------------------------------------------------
// El libro de ejemplo de comprobantes de A en el mes de D (por las rutas de la API)
// ------------------------------------------------------------------------------------------------

export const CLIENTE_DNI_ALFA = {
  tipoDocumento: 'DNI',
  numero: '40000001',
  nombre: 'Cliente Alfa Uno',
};

export interface Libro9b {
  /** Los comprobantes por nombre: S1, S2 y S3, con sus notas, reemisión y factura de cambio. */
  ids: Record<string, string>;
  /** Los que se dejaron simulados (el modo del emisor E1 al emitirlos). */
  simulados: string[];
  turnoS1: string;
  turnoS2: string;
  turnoS3: string;
}

const libros = new WeakMap<Mundo, Promise<Libro9b>>();

/**
 * Arma una sola vez por mundo los comprobantes de A en diciembre de 2026 (el día D): en S1 una boleta aceptada, una con DNI,
 * una factura, una por enviar, una enviada, un rechazado con su reemisión, una anulada con su nota, una devolución parcial
 * y un cambio a factura; en S3, dos boletas; en S2 (otro emisor, Nuevo RUS), dos por enviar; más dos simulados (una boleta y
 * su nota). Todo lo demás de E1 queda declarado como no simulado (ver `declararNoSimulados`).
 */
export function libro9b(m: Mundo): Promise<Libro9b> {
  let p = libros.get(m);
  if (!p) {
    p = armarLibro9b(m);
    libros.set(m, p);
  }
  return p;
}

async function armarLibro9b(m: Mundo): Promise<Libro9b> {
  const A = m.A;
  const ids: Record<string, string> = {};
  const simulados: string[] = [];
  const supervisor = await m.tok('A', 'supervisor', 'S1');
  const mozo = await m.tok('A', 'mozo', 'S1');
  const cajero = await m.tok('A', 'cajero', 'S1');
  const turnoS1 = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja1');

  const vender = async (
    sucursal: Sucursal,
    mozoToken: string,
    cajeroToken: string,
    turno: string,
    o: { tipo?: 'BOLETA' | 'FACTURA'; cliente?: Libre; lineas?: Array<[NombreLinea, number]> } = {},
  ) => {
    const cuenta = o.lineas
      ? await m.cuenta('A', sucursal, mozoToken, o.lineas)
      : await m.cuentaC('A', sucursal, mozoToken);
    const r = await m.cobrarParte(cuenta, cajeroToken, turno, {
      pagos: 'EFECTIVO',
      ...(o.tipo ? { tipo: o.tipo } : {}),
      ...(o.cliente ? { cliente: o.cliente } : {}),
    });
    return {
      id: r.comprobanteId,
      total: r.total,
      numero: (r.cuerpo.comprobante as Libre).numero as string,
    };
  };
  const aceptar = (id: string) => procesar(m.ctx, A.id, id);
  const anular = async (token: string, id: string, total: string, motivo: string) => {
    await aceptar(id);
    const nota = await emitirNota(m.ctx, token, {
      comprobanteId: id,
      tipo: 'ANULACION',
      total,
      motivo,
    });
    const notaId = (nota.nota as Libre).id as string;
    await aceptar(notaId);
    return notaId;
  };
  const hijoDe = async (columna: 'afecta_a_id' | 'reemplaza_a_id', id: string): Promise<string> => {
    const r = await filas<{ id: string }>(`SELECT id FROM comprobante WHERE ${columna} = $1`, [id]);
    if (r.length !== 1) throw new Error(`Se esperaba un comprobante con ${columna} = ${id}`);
    return r[0]!.id;
  };

  // S1 (emisor E1, `SIMULADO` al emitir: se declaran no simulados al final)
  const aceptada = await vender('S1', mozo, cajero, turnoS1);
  await aceptar(aceptada.id);
  ids.s1Aceptada = aceptada.id;
  const conDni = await vender('S1', mozo, cajero, turnoS1, { cliente: CLIENTE_DNI_ALFA });
  await aceptar(conDni.id);
  ids.s1ConDni = conDni.id;
  const factura = await vender('S1', mozo, cajero, turnoS1, { tipo: 'FACTURA' });
  await aceptar(factura.id);
  ids.s1Factura = factura.id;
  ids.s1PorEnviar = (await vender('S1', mozo, cajero, turnoS1)).id;

  m.ctx.pse.reglas.responderPendiente(1);
  const enviado = await vender('S1', mozo, cajero, turnoS1);
  await aceptar(enviado.id);
  m.ctx.pse.reglas.limpiar();
  ids.s1Enviado = enviado.id;

  const rechazada = await vender('S1', mozo, cajero, turnoS1);
  m.ctx.pse.reglas.rechazarNumero(rechazada.numero, {
    codigo: '2800',
    mensaje: 'Rechazo de prueba',
  });
  await aceptar(rechazada.id);
  m.ctx.pse.reglas.limpiar();
  exigirEstado(
    await api(
      m.ctx,
      supervisor,
      'post',
      `/facturacion/comprobantes/${rechazada.id}/reemision`,
      { tipo: 'BOLETA' },
      { 'Idempotency-Key': randomUUID() },
    ),
    201,
    'Reemitir el rechazado (006)',
  );
  ids.s1Rechazada = rechazada.id;
  ids.s1Reemision = await hijoDe('reemplaza_a_id', rechazada.id);
  await aceptar(ids.s1Reemision);

  const anulada = await vender('S1', mozo, cajero, turnoS1);
  ids.s1Anulada = anulada.id;
  ids.s1NotaAnulacion = await anular(supervisor, anulada.id, anulada.total, 'Venta mal digitada');

  const devuelta = await vender('S1', mozo, cajero, turnoS1);
  await aceptar(devuelta.id);
  const detalle = await api(m.ctx, supervisor, 'get', `/facturacion/comprobantes/${devuelta.id}`);
  exigirEstado(detalle, 200, 'Detalle del comprobante (006)');
  const nota = await emitirNota(m.ctx, supervisor, {
    comprobanteId: devuelta.id,
    tipo: 'DEVOLUCION',
    motivo: 'El lomo llegó frío',
    total: '28.00',
    lineas: [{ posicion: posicionDe(detalle.body, /Lomo/), cantidad: 1 }],
    devolucion: {
      turnoId: turnoS1,
      pagos: [{ medio: 'EFECTIVO', monto: '28.00' }],
      redondeo: '0.00',
    },
  });
  ids.s1Devuelta = devuelta.id;
  ids.s1NotaDevolucion = (nota.nota as Libre).id as string;
  await aceptar(ids.s1NotaDevolucion);

  const cambiada = await vender('S1', mozo, cajero, turnoS1);
  await aceptar(cambiada.id);
  await emitirNota(m.ctx, supervisor, {
    comprobanteId: cambiada.id,
    tipo: 'CAMBIO_A_FACTURA',
    motivo: 'El cliente pidió factura',
    total: cambiada.total,
    cliente: CLIENTE_RUC,
  });
  ids.s1Cambiada = cambiada.id;
  ids.s1NotaCambio = await hijoDe('afecta_a_id', cambiada.id);
  ids.s1FacturaDeCambio = await hijoDe('reemplaza_a_id', cambiada.id);

  // Dos simulados: una boleta y su nota de crédito (se quedan con la marca con que se emitieron).
  const simulada = await vender('S1', mozo, cajero, turnoS1);
  ids.s1Simulada = simulada.id;
  ids.s1NotaSimulada = await anular(supervisor, simulada.id, simulada.total, 'Nota de un simulado');
  simulados.push(ids.s1Simulada, ids.s1NotaSimulada);

  // S3 (mismo emisor E1, otras series)
  const supervisorS3 = await m.tok('A', 'supervisorS3', 'S3');
  const cajeroS3 = await m.tok('A', 'cajeroS3', 'S3');
  const turnoS3 = await m.abrirTurnoDe('A', 'cajeroS3', 'S3', 'caja1');
  const s3a = await vender('S3', supervisorS3, cajeroS3, turnoS3);
  await aceptar(s3a.id);
  ids.s3Aceptada = s3a.id;
  ids.s3PorEnviar = (await vender('S3', supervisorS3, cajeroS3, turnoS3)).id;

  // S2 (emisor E2, Nuevo RUS, sin modo de facturación: nunca simulados, siempre por enviar)
  const supervisorS2 = await m.tok('A', 'supervisorS2', 'S2');
  const turnoS2 = await abrirTurno(m.ctx, supervisorS2, (await A.cajas()).S2!.caja1, '100.00');
  ids.s2Uno = (await vender('S2', supervisorS2, supervisorS2, turnoS2)).id;
  ids.s2Dos = (await vender('S2', supervisorS2, supervisorS2, turnoS2)).id;

  await declararNoSimulados(A.id, simulados);
  return { ids, simulados, turnoS1, turnoS2, turnoS3 };
}

/**
 * Dos cobros de S1 en el borde de dos meses, con el reloj de la API movido hacia adelante (por eso se arma al final): uno a las
 * 23:30 del 31 de diciembre (diciembre; en UTC ya es enero) y otro a las 00:30 del 1 de enero (enero de fecha de emisión, aunque
 * su día operativo es el 31 de diciembre por la hora de corte de las 05:00).
 */
export async function bordeDeMes(
  m: Mundo,
  simulados: readonly string[] = [],
): Promise<{ finDeDiciembre: string; inicioDeEnero: string }> {
  await m.en('2026-12-31T23:30:00-05:00');
  const turno = await m.abrirTurnoDe('A', 'cajero2', 'S1', 'caja2');
  const unaVenta = async () => {
    const cuenta = await m.cuentaC('A', 'S1', await m.tok('A', 'mozo', 'S1'));
    const r = await m.cobrarParte(cuenta, await m.tok('A', 'cajero2', 'S1'), turno, {
      pagos: 'EFECTIVO',
    });
    return r.comprobanteId;
  };
  const finDeDiciembre = await unaVenta();
  await m.en('2027-01-01T00:30:00-05:00');
  const inicioDeEnero = await unaVenta();
  await declararNoSimulados(m.A.id, simulados);
  return { finDeDiciembre, inicioDeEnero };
}

// ------------------------------------------------------------------------------------------------
// Productos con precio al azar (propiedad de montos) y una venta de un producto
// ------------------------------------------------------------------------------------------------

export interface ProductoAlAzar {
  id: string;
  precio: string;
  afectacion: 'GRAVADO' | 'EXONERADO' | 'INAFECTO';
}

/** `n` productos con precio entre `"0.01"` y `"99999.99"` (el primero y el segundo, justo los extremos) y afectación al azar. */
export async function crearProductosAlAzar(
  m: Mundo,
  rng: () => number,
  n: number,
): Promise<ProductoAlAzar[]> {
  const admin = await m.tok('A', 'admin', null);
  const familia = await api(m.ctx, admin, 'post', '/carta/familias', {
    nombre: `Precios al azar ${randomUUID().slice(0, 6)}`,
  });
  exigirEstado(familia, 201, 'Crear la familia (003)');
  const afectaciones = ['GRAVADO', 'EXONERADO', 'INAFECTO'] as const;
  const productos: ProductoAlAzar[] = [];
  for (let i = 0; i < n; i++) {
    const centimosDelPrecio =
      i === 0
        ? 1n
        : i === 1
          ? 9_999_999n
          : BigInt(entre(rng, 1, Math.min(9_999_999, 10 ** entre(rng, 1, 7) - 1)));
    const precio = montoDe(centimosDelPrecio);
    const afectacion = afectaciones[i < 2 ? 0 : entre(rng, 0, 2)]!;
    const res = await api(m.ctx, admin, 'post', '/carta/productos', {
      familiaId: familia.body.id,
      tipo: 'SIMPLE',
      nombre: `Producto ${i + 1} ${randomUUID().slice(0, 6)}`,
      precio,
      estacionId: null,
      tipoControlStock: 'SIN_CONTROL',
      afectacionIgv: afectacion,
    });
    exigirEstado(res, 201, `Crear el producto de ${precio} (003)`);
    productos.push({ id: res.body.id as string, precio, afectacion });
  }
  return productos;
}

/** Vende una unidad de un producto en una mesa nueva y la cobra en efectivo (una factura si pasa de `"700.00"`). */
export async function venderProducto(
  m: Mundo,
  sucursal: Sucursal,
  mozoToken: string,
  cajeroToken: string,
  turno: string,
  producto: ProductoAlAzar,
): Promise<{ comprobanteId: string; total: string }> {
  const mesaId = await m.mesaNueva('A', sucursal);
  const abrir = await escribir(m.ctx, mozoToken, 'post', '/ordenes', {
    id: randomUUID(),
    mesaId,
    comensales: 1,
  });
  exigirEstado(abrir, 201, 'Abrir la mesa (004)');
  const ordenId = abrir.body.id as string;
  exigirEstado(
    await escribir(m.ctx, mozoToken, 'post', `/ordenes/${ordenId}/envios`, {
      id: randomUUID(),
      lineas: [{ productoId: producto.id, modificadorIds: [], cantidad: 1 }],
    }),
    201,
    'Enviar la comanda (004)',
  );
  const r = await m.cobrarParte({ ordenId }, cajeroToken, turno, {
    pagos: 'EFECTIVO',
    tipo: centimos(producto.precio) > 70_000n ? 'FACTURA' : 'BOLETA',
  });
  return { comprobanteId: r.comprobanteId, total: r.total };
}

/** Emite la nota de crédito que anula un comprobante (lo acepta antes) y la acepta; devuelve el id de la nota. */
export async function anularConNota(
  m: Mundo,
  empresa: 'A' | 'B',
  supervisorToken: string,
  comprobanteId: string,
  total: string,
  motivo: string,
): Promise<string> {
  await procesar(m.ctx, m.empresa(empresa).id, comprobanteId);
  const nota = await emitirNota(m.ctx, supervisorToken, {
    comprobanteId,
    tipo: 'ANULACION',
    total,
    motivo,
  });
  const id = (nota.nota as Libre).id as string;
  await procesar(m.ctx, m.empresa(empresa).id, id);
  return id;
}
