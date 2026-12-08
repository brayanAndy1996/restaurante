// spec: 009-reportes (pruebas protegidas)
//
// P4a · Reporte de control (ruta crítica), 009 criterios 33 a 41: `GET /reportes/control`. Sale de la auditoría: cada
// anulación de ítem, anulación de orden, descuento, cortesía y nota de crédito aparece una vez, con quién la pidió, quién
// la autorizó, su motivo y su monto exactos, con los filtros y el paginado sin perder filas.
//
// - 33: forma (`reporteControlSchema`), siete tipos en `totales`, sin eventos al empezar.
// - 34: tras una secuencia al azar de acciones (con y sin clave, réplicas y rechazos), los ids de todas las páginas son
//   los de las filas de auditoría de esas acciones.
// - 35: solicitante, autorizador, clave, equipo y soporte (ejemplo de Ana y Carlos).
// - 36: monto, cantidad, descripción y destino de stock salen del `detalle`; `totales` cubre todo el filtro.
// - 37: rango por día operativo con la hora de corte de cada sucursal (borde de las 02:00).
// - 38: filtros de usuario (solicitante o autorizador), tipo y la lista `usuarios`.
// - 39: un `usuarioId` ajeno, inexistente o sin eventos da el mismo cuerpo vacío.
// - 40: paginado de 50 con cursor opaco, sin repetir ni perder aunque lleguen eventos nuevos; cursor alterado, 400.
// - 41: fiel a la auditoría: lo guardado en la fila manda aunque después cambie el usuario.
//
// Lecturas de la especificación:
// - El `monto` de una anulación de orden es el valor de lo que queda en la orden al anularla (un descuento por ítem de
//   10 % sobre 1 Lomo de 28.00 guarda 2.80; una cortesía de 1 Gaseosa guarda su valor referencial 9.00).
// - `usuarios` trae a las personas que aparecen como solicitante o autorizador, por nombre, con los filtros de sucursal y
//   rango pero sin el de `usuarioId`; `totales` usa los filtros de usuario pero no el de `tipo`.
// - Corrección de la ronda 1 (F3, lectura confirmada del criterio 38): la prueba de `tipo` de la fase B afirmaba que
//   `usuarios` no cambia con `tipo`. Es al revés: `usuarios` aplica todos los filtros salvo `usuarioId` (respeta `tipo`:
//   son las personas de los eventos de esos tipos) y `totales` aplica todos salvo `tipo` (respeta `usuarioId`). Ahora la
//   aserción compara `usuarios` con las personas de los eventos del tipo; el caso con un escenario controlado está en
//   `ronda1-f3-usuarios-tipo.spec.ts`.
// - El `equipo` de un evento hecho con la sesión de PIN de Ana es el equipo que ella recordó, con su nombre.
// - El solicitante `SISTEMA` no se prueba (ninguna acción de estas siete la hace el sistema).
import { randomUUID } from 'node:crypto';
import {
  reporteControlSchema,
  type EventoDeControl,
  type ReporteControl,
} from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sesionDeSoporte } from '../acceso/fabrica-equipos';
import {
  anularItem,
  api,
  aleatorio,
  auditoriaDe,
  cerrarAdmin,
  claveDe,
  DIA,
  DIA_D,
  elegir,
  emitirNota,
  escribir,
  exigirEstado,
  leer,
  Mundo,
  pedir,
  procesar,
  RUTAS_9A,
  sumarMontos,
  type Consulta,
  type Cuenta,
  type Libre,
  type NombreLinea,
  type Sucursal,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

const ACCIONES = [
  'anular_item',
  'anular_orden',
  'aplicar_descuento',
  'quitar_descuento',
  'aplicar_cortesia',
  'quitar_cortesia',
  'emitir_nota_credito',
] as const;
const TIPO_DE_ACCION: Record<string, string> = {
  anular_item: 'ANULACION_ITEM',
  anular_orden: 'ANULACION_ORDEN',
  aplicar_descuento: 'DESCUENTO',
  quitar_descuento: 'DESCUENTO_QUITADO',
  aplicar_cortesia: 'CORTESIA',
  quitar_cortesia: 'CORTESIA_QUITADA',
  emitir_nota_credito: 'NOTA_CREDITO',
};
const TIPOS = Object.values(TIPO_DE_ACCION);

let m: Mundo;

beforeAll(async () => {
  m = await Mundo.crear();
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

// ------------------------------------------------------------------------------------------------
// Ayudantes
// ------------------------------------------------------------------------------------------------

async function control(
  quien: string,
  sucursal: Sucursal,
  consulta: Consulta = DIA,
): Promise<ReporteControl> {
  const res = await pedir(m.ctx, await m.tok('A', quien, sucursal), RUTAS_9A.control, consulta);
  return leer(res, reporteControlSchema, `GET ${RUTAS_9A.control}`);
}
const verSupervisor = (consulta: Consulta = DIA) => control('supervisor', 'S1', consulta);
const verAdmin = (consulta: Consulta = DIA) => control('admin', 'S1', consulta);

/** Recorre todas las páginas con el cursor y devuelve cada evento en el orden en que salió (50 por página como máximo). */
async function todas(
  quien: string,
  sucursal: Sucursal,
  consulta: Consulta = DIA,
): Promise<EventoDeControl[]> {
  const eventos: EventoDeControl[] = [];
  let cursor: string | undefined;
  for (let pagina = 0; pagina < 100; pagina++) {
    const r = await control(quien, sucursal, { ...consulta, cursor });
    expect(r.eventos.length).toBeLessThanOrEqual(50);
    eventos.push(...r.eventos);
    if (r.siguiente === null) return eventos;
    expect(r.eventos).toHaveLength(50);
    cursor = r.siguiente;
  }
  throw new Error('El paginado no termina');
}

const idsDe = (eventos: readonly { id: string }[]) => eventos.map((e) => e.id);

const filasDeControl = () => auditoriaDe(m.A.id, ACCIONES);

/** Cada evento coincide con lo guardado en su fila de auditoría (criterios 34, 35 y 41). */
function coincideConLaFila(ev: EventoDeControl, fila: Libre): void {
  expect(ev.tipo, `tipo de ${ev.id}`).toBe(TIPO_DE_ACCION[fila.accion as string]);
  expect(Date.parse(ev.ocurridoEn)).toBe((fila.ocurrido_en as Date).getTime());
  expect(ev.sucursal.id).toBe(fila.sucursal_id);
  if (fila.actor_usuario_id) {
    expect(ev.solicitante).toMatchObject({ tipo: 'PERSONA', id: fila.actor_usuario_id });
  } else if (fila.actor_sistema) {
    expect(ev.solicitante).toEqual({ tipo: 'SISTEMA' });
  } else {
    expect(ev.solicitante).toEqual({ tipo: 'SOPORTE' });
  }
  expect(ev.autorizadoPor?.id ?? null).toBe(fila.autorizado_por_id ?? null);
  expect(ev.conClave).toBe(fila.autorizacion_id !== null);
  expect(ev.equipo?.id ?? null).toBe(fila.equipo_id ?? null);
  expect(ev.motivo).toBe(fila.motivo ?? null);
}

async function tokenS1(quien: string): Promise<string> {
  return m.tok('A', quien, 'S1');
}

/** Una cuenta de S1 del mozo (Ana por defecto) con las líneas dadas, ya enviadas. */
async function cuentaDe(
  lineas: Array<[NombreLinea, number]>,
  mesa?: string,
  mozo = 'ana',
): Promise<Cuenta> {
  return m.cuenta('A', 'S1', await tokenS1(mozo), lineas, mesa ? { mesa } : {});
}

const descuentoCuerpo = (o: Libre) => ({
  id: randomUUID(),
  itemId: null,
  tipo: 'PORCENTAJE',
  valor: '10.00',
  motivo: 'Cliente frecuente',
  ...o,
});

async function aplicarDescuento(token: string, cuenta: Cuenta, o: Libre = {}): Promise<string> {
  const res = await escribir(
    m.ctx,
    token,
    'post',
    `/cuentas/${cuenta.ordenId}/descuentos`,
    descuentoCuerpo(o),
  );
  exigirEstado(res, 201, 'Aplicar descuento (006, criterios 38 y 39)');
  return res.body.id as string;
}

async function quitarDe(token: string, ruta: string): Promise<void> {
  const res = await api(m.ctx, token, 'delete', ruta);
  exigirEstado(res, 204, `Quitar (${ruta})`);
}

async function aplicarCortesia(
  token: string,
  cuenta: Cuenta,
  itemId: string,
  cantidad = 1,
): Promise<string> {
  const res = await escribir(m.ctx, token, 'post', `/cuentas/${cuenta.ordenId}/cortesias`, {
    id: randomUUID(),
    itemId,
    cantidad,
    motivo: 'Atención de la casa',
  });
  exigirEstado(res, 201, 'Aplicar cortesía (006, criterio 43)');
  return res.body.id as string;
}

async function anularOrden(
  token: string,
  ordenId: string,
  extra: Record<string, string> = {},
): Promise<void> {
  const res = await escribir(
    m.ctx,
    token,
    'post',
    `/ordenes/${ordenId}/anulacion`,
    { motivo: 'Se fue', destinoStock: 'VUELVE' },
    extra,
  );
  exigirEstado(res, 200, 'Anular la orden (004)');
}

/** El evento de un tipo de una orden (exige que haya exactamente uno). */
function deLaOrden(eventos: readonly EventoDeControl[], ordenId: string, tipo: string) {
  const buscados = eventos.filter((e) => e.ordenId === ordenId && e.tipo === tipo);
  expect(buscados, `eventos ${tipo} de la orden ${ordenId}`).toHaveLength(1);
  return buscados[0]!;
}

// ------------------------------------------------------------------------------------------------
// Criterio 33 · forma
// ------------------------------------------------------------------------------------------------

describe('criterio 33 · forma', () => {
  it('sin acciones todavía: los siete tipos en cero, sin eventos ni cursor', async () => {
    const r = await verSupervisor();
    expect(Object.keys(r).sort()).toEqual(
      [
        'generadoEn',
        'desde',
        'hasta',
        'sucursales',
        'sucursalesSinModulo',
        'totales',
        'usuarios',
        'eventos',
        'siguiente',
      ].sort(),
    );
    expect(r.desde).toBe(DIA_D);
    expect(r.hasta).toBe(DIA_D);
    expect(r.sucursales.map((s) => s.id)).toEqual([m.A.S1]);
    expect(r.totales).toEqual(TIPOS.map((tipo) => ({ tipo, cantidad: 0, monto: '0.00' })));
    expect(r.usuarios).toEqual([]);
    expect(r.eventos).toEqual([]);
    expect(r.siguiente).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 35 · quién pidió y quién autorizó
// ------------------------------------------------------------------------------------------------

describe('criterio 35 · solicitante, autorizador, clave y equipo', () => {
  it('el Mozo Ana anula 1 Lomo con la clave del Supervisor Carlos y el motivo "Cliente se retiró": todo queda en el evento', async () => {
    const anaPin = await m.tokPin('A', 'ana', 'S1');
    const cuenta = await m.cuentaC('A', 'S1', anaPin);
    const clave = await claveDe(m, 'A', anaPin, 'carlos', 'ANULAR_ITEM_ENVIADO');
    exigirEstado(
      await anularItem(m, anaPin, cuenta.ordenId, cuenta.item.lomo!, {
        autorizacion: clave,
        motivo: 'Cliente se retiró',
      }),
      201,
      'Anular con clave (004, criterio 35)',
    );
    const r = await verSupervisor();
    const e = deLaOrden(r.eventos, cuenta.ordenId, 'ANULACION_ITEM');
    expect(e).toMatchObject({
      tipo: 'ANULACION_ITEM',
      solicitante: { tipo: 'PERSONA', id: m.persona('A', 'ana').id, nombre: 'Ana' },
      autorizadoPor: { id: m.persona('A', 'carlos').id, nombre: 'Carlos' },
      conClave: true,
      motivo: 'Cliente se retiró',
      descripcion: 'Lomo saltado',
      cantidad: 1,
      monto: '28.00',
      destinoStock: 'VUELVE',
      sucursal: { id: m.A.S1 },
      ordenId: cuenta.ordenId,
    });
    const { equipo } = await m.equipoDe('A', 'ana');
    expect(e.equipo).toEqual({ id: equipo.id, nombre: equipo.nombre });
    // Quienes aparecen en el evento salen en `usuarios`, por nombre.
    expect(r.usuarios.map((u) => u.nombre)).toEqual(['Ana', 'Carlos']);
    expect(r.totales.find((t) => t.tipo === 'ANULACION_ITEM')).toEqual({
      tipo: 'ANULACION_ITEM',
      cantidad: 1,
      monto: '28.00',
    });
  });

  it('sin clave, quien lo hizo con el permiso de su rol (el Supervisor) sale con autorizadoPor null y conClave false, y sin equipo si entró con contraseña', async () => {
    const cuenta = await cuentaDe([['lomo', 1]]);
    exigirEstado(
      await anularItem(m, await tokenS1('supervisor'), cuenta.ordenId, cuenta.item.lomo!, {
        motivo: 'Producto agotado',
      }),
      201,
      'Anular con el permiso del Supervisor (004)',
    );
    const e = deLaOrden((await verSupervisor()).eventos, cuenta.ordenId, 'ANULACION_ITEM');
    expect(e.solicitante).toMatchObject({
      tipo: 'PERSONA',
      id: m.persona('A', 'supervisor').id,
    });
    expect(e.autorizadoPor).toBeNull();
    expect(e.conClave).toBe(false);
    expect(e.equipo).toBeNull();
    expect(e.motivo).toBe('Producto agotado');
  });

  it('el Administrador sin clave también (solicitante Administrador, sin autorizador)', async () => {
    const cuenta = await cuentaDe([['pisco', 1]]);
    exigirEstado(
      await anularItem(m, await tokenS1('admin'), cuenta.ordenId, cuenta.item.pisco!, {
        motivo: 'Cliente cambió de idea',
      }),
      201,
      'Anular con el permiso del Administrador (004)',
    );
    const e = deLaOrden((await verAdmin()).eventos, cuenta.ordenId, 'ANULACION_ITEM');
    expect(e.solicitante).toMatchObject({ tipo: 'PERSONA', id: m.persona('A', 'admin').id });
    expect(e.autorizadoPor).toBeNull();
    expect(e.conClave).toBe(false);
  });

  it('una sesión de soporte sale como solicitante SOPORTE', async () => {
    const soporte = await sesionDeSoporte(m.ctx.app, m.esc.sa.token, m.A.id, m.A.S1);
    const cuenta = await cuentaDe([['lomo', 1]]);
    exigirEstado(
      await anularItem(m, soporte, cuenta.ordenId, cuenta.item.lomo!, { motivo: 'Soporte' }),
      201,
      'Anular desde una sesión de soporte (004)',
    );
    const e = deLaOrden((await verAdmin()).eventos, cuenta.ordenId, 'ANULACION_ITEM');
    expect(e.solicitante).toEqual({ tipo: 'SOPORTE' });
    expect(e.autorizadoPor).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 36 · montos, cantidades y descripciones
// ------------------------------------------------------------------------------------------------

describe('criterio 36 · monto y detalle salen de lo guardado', () => {
  it('descuentos por ítem y por cuenta, aplicados y quitados: monto del momento, descripción y cantidad', async () => {
    const supervisor = await tokenS1('supervisor');
    const cuenta = await cuentaDe([['lomo', 1]], 'Mesa 4');
    const porItem = await aplicarDescuento(supervisor, cuenta, {
      itemId: cuenta.item.lomo,
      tipo: 'PORCENTAJE',
      valor: '10.00',
    });
    await quitarDe(supervisor, `/cuentas/${cuenta.ordenId}/descuentos/${porItem}`);
    const porCuenta = await aplicarDescuento(supervisor, cuenta, {
      itemId: null,
      tipo: 'MONTO',
      valor: '3.50',
    });
    await quitarDe(supervisor, `/cuentas/${cuenta.ordenId}/descuentos/${porCuenta}`);

    const eventos = (await verSupervisor()).eventos.filter((e) => e.ordenId === cuenta.ordenId);
    const descuentos = eventos.filter((e) => e.tipo === 'DESCUENTO');
    const quitados = eventos.filter((e) => e.tipo === 'DESCUENTO_QUITADO');
    expect(descuentos).toHaveLength(2);
    expect(quitados).toHaveLength(2);
    const item = descuentos.find((e) => e.descripcion === 'Lomo saltado')!;
    const cuentaCompleta = descuentos.find((e) => e.descripcion === 'Toda la cuenta')!;
    expect(item.monto).toBe('2.80');
    expect(cuentaCompleta.monto).toBe('3.50');
    expect(cuentaCompleta.cantidad).toBeNull();
    expect(quitados.map((e) => e.monto).sort()).toEqual(['2.80', '3.50']);
    expect(quitados.map((e) => e.descripcion).sort()).toEqual(['Lomo saltado', 'Toda la cuenta']);
    expect(item.destinoStock).toBeNull();
    expect(item.solicitante).toMatchObject({
      tipo: 'PERSONA',
      id: m.persona('A', 'supervisor').id,
    });
  });

  it('una cortesía de 1 Gaseosa vale 9.00 de referencia, y quitarla también', async () => {
    const supervisor = await tokenS1('supervisor');
    const cuenta = await cuentaDe([['gaseosa', 2]]);
    const id = await aplicarCortesia(supervisor, cuenta, cuenta.item.gaseosa!);
    await quitarDe(supervisor, `/cuentas/${cuenta.ordenId}/cortesias/${id}`);
    const eventos = (await verSupervisor()).eventos.filter((e) => e.ordenId === cuenta.ordenId);
    const cortesia = eventos.find((e) => e.tipo === 'CORTESIA')!;
    const quitada = eventos.find((e) => e.tipo === 'CORTESIA_QUITADA')!;
    expect(cortesia).toMatchObject({ descripcion: 'Gaseosa 1 L', cantidad: 1, monto: '9.00' });
    expect(quitada).toMatchObject({ descripcion: 'Gaseosa 1 L', monto: '9.00' });
  });

  it('anular un ítem con destino MERMA guarda el destino, la cantidad y el monto anulados', async () => {
    const supervisor = await tokenS1('supervisor');
    const cuenta = await cuentaDe([['gaseosa', 2]]);
    exigirEstado(
      await anularItem(m, supervisor, cuenta.ordenId, cuenta.item.gaseosa!, {
        cantidad: 2,
        destinoStock: 'MERMA',
        motivo: 'Se cayó la botella',
      }),
      201,
      'Anular 2 Gaseosas (004, criterio 35)',
    );
    const e = deLaOrden((await verSupervisor()).eventos, cuenta.ordenId, 'ANULACION_ITEM');
    expect(e).toMatchObject({
      descripcion: 'Gaseosa 1 L',
      cantidad: 2,
      monto: '18.00',
      destinoStock: 'MERMA',
      motivo: 'Se cayó la botella',
    });
  });

  it('anular una orden de la Mesa 9 guarda "Orden de Mesa 9", sus mesas, el monto anulado y no tiene cantidad', async () => {
    const cuenta = await cuentaDe(
      [
        ['lomo', 1],
        ['gaseosa', 1],
      ],
      'Mesa 9',
    );
    await anularOrden(await tokenS1('supervisor'), cuenta.ordenId);
    const e = deLaOrden((await verSupervisor()).eventos, cuenta.ordenId, 'ANULACION_ORDEN');
    expect(e.descripcion).toBe('Orden de Mesa 9');
    expect(e.mesas).toEqual([{ id: cuenta.mesaId, nombre: 'Mesa 9' }]);
    expect(e.cantidad).toBeNull();
    expect(e.monto).toBe('37.00');
    expect(e.motivo).toBe('Se fue');
    expect(e.destinoStock).toBeNull();
  });

  it('una nota de crédito deja su total y su número como descripción', async () => {
    const cajero = await tokenS1('cajero');
    const turno = await m.abrirTurnoDe('A', 'cajero', 'S1', 'caja1');
    const cuenta = await cuentaDe([['lomo', 1]]);
    const cobro = await m.cobrarParte(cuenta, cajero, turno, { pagos: 'EFECTIVO' });
    await procesar(m.ctx, m.A.id, cobro.comprobanteId);
    const nota = await emitirNota(m.ctx, await tokenS1('supervisor'), {
      comprobanteId: cobro.comprobanteId,
      tipo: 'ANULACION',
      total: '28.00',
    });
    const numero = (nota.nota as Libre).numero as string;
    const e = (await verSupervisor()).eventos.find(
      (x) => x.tipo === 'NOTA_CREDITO' && x.descripcion === numero,
    );
    expect(e, `evento de la nota ${numero}`).toBeDefined();
    expect(e!.monto).toBe('28.00');
    expect(e!.solicitante).toMatchObject({ tipo: 'PERSONA', id: m.persona('A', 'supervisor').id });
  });

  it('totales trae los siete tipos en orden, con la cantidad y la suma de todos los eventos del filtro', async () => {
    const eventos = await todas('supervisor', 'S1');
    const r = await verSupervisor();
    expect(r.totales.map((t) => t.tipo)).toEqual(TIPOS);
    for (const t of r.totales) {
      const deTipo = eventos.filter((e) => e.tipo === t.tipo);
      expect(t.cantidad, `cantidad de ${t.tipo}`).toBe(deTipo.length);
      expect(t.monto, `monto de ${t.tipo}`).toBe(sumarMontos(deTipo.map((e) => e.monto ?? '0.00')));
    }
    expect(r.totales.every((t) => t.cantidad > 0)).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 34 · cada evento una vez (secuencia al azar)
// ------------------------------------------------------------------------------------------------

describe('criterio 34 · cada evento de la auditoría aparece una vez', () => {
  it('tras una secuencia al azar de acciones con y sin clave, réplicas y rechazos, los ids de todas las páginas son los de las filas de auditoría', async () => {
    const rng = aleatorio(9034);
    const supervisor = await tokenS1('supervisor');
    const admin = await tokenS1('admin');
    const tic = () => m.ctx.reloj.avanzar(1000);
    let rechazos = 0;
    let replicas = 0;

    for (let i = 0; i < 12; i++) {
      const mozo = elegir(rng, ['ana', 'luis']);
      const tokenMozo = await tokenS1(mozo);
      const cuenta = await cuentaDe(
        [
          ['lomo', 2],
          ['gaseosa', 2],
          ['pisco', 2],
        ],
        undefined,
        mozo,
      );
      tic();
      // El Lomo: un descuento por ítem, a veces quitado, a veces repetido por réplica.
      if (rng() < 0.7) {
        const cuerpo = descuentoCuerpo({ itemId: cuenta.item.lomo, valor: '5.00' });
        const clave = randomUUID();
        const dos = rng() < 0.5 ? 2 : 1;
        for (let k = 0; k < dos; k++) {
          const res = await escribir(
            m.ctx,
            supervisor,
            'post',
            `/cuentas/${cuenta.ordenId}/descuentos`,
            cuerpo,
            { 'Idempotency-Key': clave },
          );
          exigirEstado(res, 201, 'Descuento por ítem (y su réplica)');
          if (k === 1) replicas++;
        }
        tic();
        if (rng() < 0.5) {
          await quitarDe(supervisor, `/cuentas/${cuenta.ordenId}/descuentos/${cuerpo.id}`);
          tic();
        }
      }
      // La Gaseosa: una cortesía (a veces quitada) o una anulación sin clave del Supervisor o del Administrador.
      const g = rng();
      if (g < 0.4) {
        const id = await aplicarCortesia(supervisor, cuenta, cuenta.item.gaseosa!);
        tic();
        if (rng() < 0.5) {
          await quitarDe(supervisor, `/cuentas/${cuenta.ordenId}/cortesias/${id}`);
          tic();
        }
      } else if (g < 0.8) {
        exigirEstado(
          await anularItem(m, g < 0.6 ? supervisor : admin, cuenta.ordenId, cuenta.item.gaseosa!, {
            destinoStock: rng() < 0.5 ? 'VUELVE' : 'MERMA',
          }),
          201,
          'Anular la Gaseosa sin clave',
        );
        tic();
      }
      // El Pisco: una anulación con clave del Supervisor (con réplica), o un rechazo del Mozo sin clave.
      const p = rng();
      if (p < 0.5) {
        const clave = await claveDe(m, 'A', tokenMozo, 'carlos', 'ANULAR_ITEM_ENVIADO');
        const id = randomUUID();
        const ik = randomUUID();
        const veces = rng() < 0.4 ? 2 : 1;
        for (let k = 0; k < veces; k++) {
          exigirEstado(
            await anularItem(m, tokenMozo, cuenta.ordenId, cuenta.item.pisco!, {
              autorizacion: clave,
              id,
              clave: ik,
              motivo: 'Cliente se retiró',
            }),
            201,
            'Anular el Pisco con clave (y su réplica)',
          );
          if (k === 1) replicas++;
        }
        tic();
      } else if (p < 0.8) {
        const res = await anularItem(m, tokenMozo, cuenta.ordenId, cuenta.item.pisco!);
        expect(res.status, 'el Mozo sin clave no puede anular').toBe(403);
        rechazos++;
      }
      // Un descuento por cuenta (a veces quitado) y, al final, a veces la orden entera.
      if (rng() < 0.4) {
        const id = await aplicarDescuento(supervisor, cuenta, { valor: '5.00' });
        tic();
        if (rng() < 0.5) {
          await quitarDe(supervisor, `/cuentas/${cuenta.ordenId}/descuentos/${id}`);
          tic();
        }
      }
      if (rng() < 0.3) {
        await anularOrden(supervisor, cuenta.ordenId);
        tic();
      }
    }
    expect(rechazos + replicas).toBeGreaterThan(0);

    const filas = await filasDeControl();
    const eventos = await todas('admin', 'S1');
    // Cada fila de auditoría de estas acciones, una vez; ninguna otra cosa.
    expect(new Set(idsDe(eventos)).size).toBe(eventos.length);
    expect(idsDe(eventos).sort()).toEqual(filas.map((f) => f.id as string).sort());
    const porId = new Map(filas.map((f) => [f.id as string, f]));
    for (const e of eventos) coincideConLaFila(e, porId.get(e.id)!);
    // Del más nuevo al más antiguo.
    const instantes = eventos.map((e) => Date.parse(e.ocurridoEn));
    expect([...instantes].sort((a, b) => b - a)).toEqual(instantes);
    // Los totales son los de todo el filtro, no solo de la primera página.
    const r = await verAdmin();
    expect(r.totales.reduce((s, t) => s + t.cantidad, 0)).toBe(filas.length);
  });
});

// ------------------------------------------------------------------------------------------------
// Criterios 38 y 39 · filtros y usuario ajeno
// ------------------------------------------------------------------------------------------------

describe('criterio 38 · filtros', () => {
  it('usuarioId deja los eventos en los que esa persona es solicitante o autorizador', async () => {
    const carlos = m.persona('A', 'carlos').id;
    const ana = m.persona('A', 'ana').id;
    const todos = await todas('admin', 'S1');
    const deCarlos = await todas('admin', 'S1', { ...DIA, usuarioId: carlos });
    const esperadosCarlos = todos.filter(
      (e) =>
        e.autorizadoPor?.id === carlos ||
        (e.solicitante.tipo === 'PERSONA' && e.solicitante.id === carlos),
    );
    expect(deCarlos.length).toBeGreaterThan(0);
    expect(idsDe(deCarlos)).toEqual(idsDe(esperadosCarlos));
    const deAna = await todas('admin', 'S1', { ...DIA, usuarioId: ana });
    expect(idsDe(deAna)).toEqual(
      idsDe(
        todos.filter(
          (e) =>
            e.autorizadoPor?.id === ana ||
            (e.solicitante.tipo === 'PERSONA' && e.solicitante.id === ana),
        ),
      ),
    );
    // Los totales siguen el filtro de usuario.
    const r = await verAdmin({ ...DIA, usuarioId: carlos });
    expect(r.totales.reduce((s, t) => s + t.cantidad, 0)).toBe(deCarlos.length);
  });

  it('tipo (uno o varios, repetido) deja esos tipos; los totales no pierden las cifras de los demás y los usuarios son los de esos eventos', async () => {
    const todos = await todas('admin', 'S1');
    const uno = await todas('admin', 'S1', { ...DIA, tipo: 'CORTESIA' });
    expect(idsDe(uno)).toEqual(idsDe(todos.filter((e) => e.tipo === 'CORTESIA')));
    const dos = await todas('admin', 'S1', { ...DIA, tipo: ['DESCUENTO', 'ANULACION_ORDEN'] });
    expect(idsDe(dos)).toEqual(
      idsDe(todos.filter((e) => e.tipo === 'DESCUENTO' || e.tipo === 'ANULACION_ORDEN')),
    );
    const sinFiltro = await verAdmin();
    const conTipo = await verAdmin({ ...DIA, tipo: 'CORTESIA' });
    // `totales` aplica todos los filtros salvo `tipo`.
    expect(conTipo.totales).toEqual(sinFiltro.totales);
    // `usuarios` aplica todos los filtros salvo `usuarioId`: respeta `tipo` (ronda 1, F3).
    const personasDe = (eventos: readonly EventoDeControl[]) => {
      const personas = new Map<string, string>();
      for (const e of eventos) {
        if (e.solicitante.tipo === 'PERSONA') personas.set(e.solicitante.id, e.solicitante.nombre);
        if (e.autorizadoPor) personas.set(e.autorizadoPor.id, e.autorizadoPor.nombre);
      }
      return [...personas].map(([id, nombre]) => ({ id, nombre }));
    };
    const esperadosUno = personasDe(uno);
    expect(conTipo.usuarios.map((u) => u.id).sort()).toEqual(esperadosUno.map((u) => u.id).sort());
    const nombresUno = conTipo.usuarios.map((u) => u.nombre);
    expect([...nombresUno].sort((a, b) => a.localeCompare(b))).toEqual(nombresUno);
    const conDos = await verAdmin({ ...DIA, tipo: ['DESCUENTO', 'ANULACION_ORDEN'] });
    expect(conDos.totales).toEqual(sinFiltro.totales);
    expect(conDos.usuarios.map((u) => u.id).sort()).toEqual(
      personasDe(dos)
        .map((u) => u.id)
        .sort(),
    );
  });

  it('usuarios son las personas del rango y las sucursales del filtro, por nombre, aunque se filtre por usuarioId', async () => {
    const carlos = m.persona('A', 'carlos').id;
    const sinFiltro = await verAdmin();
    const conUsuario = await verAdmin({ ...DIA, usuarioId: carlos });
    expect(conUsuario.usuarios).toEqual(sinFiltro.usuarios);
    const nombres = sinFiltro.usuarios.map((u) => u.nombre);
    expect(nombres).toEqual(expect.arrayContaining(['Ana', 'Carlos']));
    expect([...nombres].sort((a, b) => a.localeCompare(b))).toEqual(nombres);
    const todos = await todas('admin', 'S1');
    const aparecen = new Set<string>();
    for (const e of todos) {
      if (e.solicitante.tipo === 'PERSONA') aparecen.add(e.solicitante.id);
      if (e.autorizadoPor) aparecen.add(e.autorizadoPor.id);
    }
    expect(sinFiltro.usuarios.map((u) => u.id).sort()).toEqual([...aparecen].sort());
  });

  it('un tipo desconocido o un parámetro desconocido responde 400', async () => {
    const token = await tokenS1('supervisor');
    for (const consulta of [
      { ...DIA, tipo: 'OTRA' },
      { ...DIA, empresaId: randomUUID() },
    ]) {
      const res = await pedir(m.ctx, token, RUTAS_9A.control, consulta);
      expect({ estado: res.status, codigo: res.body?.codigo }).toEqual({
        estado: 400,
        codigo: 'DATOS_INVALIDOS',
      });
    }
  });
});

describe('criterio 39 · usuario ajeno', () => {
  it('un usuarioId de B, inexistente o sin eventos responde 200 vacío con el mismo cuerpo, y uno que no es UUID responde 400', async () => {
    const deB = m.persona('B', 'cajero').id;
    const sinEventos = m.persona('A', 'cajero2').id;
    const cuerpos: unknown[] = [];
    for (const usuarioId of [deB, randomUUID(), sinEventos]) {
      const res = await pedir(m.ctx, await tokenS1('admin'), RUTAS_9A.control, {
        ...DIA,
        usuarioId,
      });
      exigirEstado(res, 200, 'Reporte de control con un usuario sin eventos');
      const r = reporteControlSchema.parse(res.body);
      expect(r.eventos).toEqual([]);
      expect(r.siguiente).toBeNull();
      expect(r.totales).toEqual(TIPOS.map((tipo) => ({ tipo, cantidad: 0, monto: '0.00' })));
      cuerpos.push(res.body);
    }
    expect(cuerpos[1]).toEqual(cuerpos[0]);
    expect(cuerpos[2]).toEqual(cuerpos[0]);
    const mal = await pedir(m.ctx, await tokenS1('admin'), RUTAS_9A.control, {
      ...DIA,
      usuarioId: 'no-es-uuid',
    });
    expect(mal.status).toBe(400);
    expect(mal.body.codigo).toBe('DATOS_INVALIDOS');
    expect(JSON.stringify(mal.body.campos)).toContain('usuarioId');
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 40 · paginado
// ------------------------------------------------------------------------------------------------

describe('criterio 40 · paginado de 50 con cursor', () => {
  it('con más de 50 eventos, recorrer las páginas da cada evento una vez aunque lleguen eventos nuevos mientras tanto', async () => {
    const supervisor = await tokenS1('supervisor');
    const cuenta = await cuentaDe([['lomo', 1]]);
    for (let i = 0; i < 28; i++) {
      const id = await aplicarDescuento(supervisor, cuenta, {
        itemId: cuenta.item.lomo,
        valor: '5.00',
      });
      await quitarDe(supervisor, `/cuentas/${cuenta.ordenId}/descuentos/${id}`);
      m.ctx.reloj.avanzar(1000);
    }
    const filas = await filasDeControl();
    expect(filas.length).toBeGreaterThan(100);
    const primera = await verAdmin();
    expect(primera.eventos).toHaveLength(50);
    expect(primera.siguiente).not.toBeNull();

    // Mientras se lee, llegan eventos nuevos: no repiten ni quitan nada de lo que ya estaba.
    m.ctx.reloj.avanzar(1000);
    const nuevo = await aplicarDescuento(supervisor, cuenta, { itemId: cuenta.item.lomo });
    m.ctx.reloj.avanzar(1000);
    await quitarDe(supervisor, `/cuentas/${cuenta.ordenId}/descuentos/${nuevo}`);
    const vistos = [...primera.eventos];
    let cursor = primera.siguiente;
    while (cursor !== null) {
      const pagina = await verAdmin({ ...DIA, cursor });
      expect(pagina.eventos.length).toBeLessThanOrEqual(50);
      vistos.push(...pagina.eventos);
      cursor = pagina.siguiente;
    }
    expect(new Set(idsDe(vistos)).size).toBe(vistos.length);
    expect(idsDe(vistos).sort()).toEqual(filas.map((f) => f.id as string).sort());

    // Al volver a la primera página aparecen los dos nuevos, arriba.
    const otraVez = await verAdmin();
    const ahora = await filasDeControl();
    expect(ahora.length).toBe(filas.length + 2);
    expect(otraVez.eventos.slice(0, 2).map((e) => e.tipo)).toEqual([
      'DESCUENTO_QUITADO',
      'DESCUENTO',
    ]);
    expect(idsDe(await todas('admin', 'S1')).sort()).toEqual(
      ahora.map((f) => f.id as string).sort(),
    );
  });

  it('un cursor alterado o de otra consulta responde 400 DATOS_INVALIDOS', async () => {
    const r = await verAdmin();
    const cursor = r.siguiente!;
    const alterado = `${cursor.slice(0, -2)}${cursor.endsWith('AA') ? 'BB' : 'AA'}`;
    const token = await tokenS1('admin');
    const malos: Consulta[] = [
      { ...DIA, cursor: alterado },
      { ...DIA, cursor: 'no-es-un-cursor' },
      // El cursor de una consulta sin filtro, usado con otro filtro.
      { ...DIA, cursor, tipo: 'DESCUENTO' },
      { ...DIA, cursor, usuarioId: m.persona('A', 'ana').id },
      { desde: '2026-12-02', hasta: '2026-12-03', cursor },
    ];
    for (const consulta of malos) {
      const res = await pedir(m.ctx, token, RUTAS_9A.control, consulta);
      expect({ estado: res.status, codigo: res.body?.codigo }, JSON.stringify(consulta)).toEqual({
        estado: 400,
        codigo: 'DATOS_INVALIDOS',
      });
    }
    // El cursor legítimo con su misma consulta sí sirve.
    const legitima = await pedir(m.ctx, token, RUTAS_9A.control, { ...DIA, cursor });
    exigirEstado(legitima, 200, 'El cursor de su propia consulta');
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 41 · fiel a la auditoría
// ------------------------------------------------------------------------------------------------

describe('criterio 41 · lo guardado en la fila manda', () => {
  it('después de desactivar al Supervisor autorizador y de cambiar el rol del Mozo, los eventos siguen con la misma persona', async () => {
    const antes = await todas('admin', 'S1');
    const deCarlos = antes.filter((e) => e.autorizadoPor?.id === m.persona('A', 'carlos').id);
    expect(deCarlos.length).toBeGreaterThan(0);
    const admin = await m.tok('A', 'admin', null);
    exigirEstado(
      await api(m.ctx, admin, 'patch', `/usuarios/${m.persona('A', 'carlos').id}`, {
        activo: false,
      }),
      200,
      'Desactivar a Carlos (002)',
    );
    exigirEstado(
      await api(m.ctx, admin, 'patch', `/usuarios/${m.persona('A', 'ana').id}`, {
        accesos: [{ sucursalId: m.A.S1, rol: 'CAJERO' }],
      }),
      200,
      'Cambiar el rol de Ana (002)',
    );
    const despues = await todas('admin', 'S1');
    expect(idsDe(despues)).toEqual(idsDe(antes));
    for (const e of despues) {
      const previo = antes.find((x) => x.id === e.id)!;
      expect(e.solicitante).toEqual(previo.solicitante);
      expect(e.autorizadoPor).toEqual(previo.autorizadoPor);
      expect(e.conClave).toBe(previo.conClave);
      expect(e.monto).toBe(previo.monto);
      expect(e.sucursal.id).toBe(previo.sucursal.id);
    }
    const filas = await filasDeControl();
    const porId = new Map(filas.map((f) => [f.id as string, f]));
    for (const e of despues) coincideConLaFila(e, porId.get(e.id)!);
    // La persona desactivada sigue con su nombre.
    expect(despues.find((e) => e.autorizadoPor?.nombre === 'Carlos')).toBeDefined();
  });
});

// ------------------------------------------------------------------------------------------------
// Criterio 37 · rango por día operativo (mueve el reloj: va al final)
// ------------------------------------------------------------------------------------------------

describe('criterio 37 · rango por día operativo con la hora de corte de cada sucursal', () => {
  it('una anulación de S1 a las 02:00 del 4 de diciembre aparece con el día D y no con el 4; a las 05:00 en punto, con el 4', async () => {
    await m.en('2026-12-04T02:00:00-05:00');
    const madrugada = await cuentaDe([['lomo', 1]]);
    exigirEstado(
      await anularItem(m, await tokenS1('supervisor'), madrugada.ordenId, madrugada.item.lomo!),
      201,
      'Anular a las 02:00',
    );
    const D = { desde: '2026-12-03', hasta: '2026-12-03' };
    const cuatro = { desde: '2026-12-04', hasta: '2026-12-04' };
    expect(
      (await verSupervisor(D)).eventos.some(
        (e) => e.ordenId === madrugada.ordenId && e.tipo === 'ANULACION_ITEM',
      ),
    ).toBe(true);
    expect((await verSupervisor(cuatro)).eventos.some((e) => e.ordenId === madrugada.ordenId)).toBe(
      false,
    );

    await m.en('2026-12-04T05:00:00-05:00');
    const alCorte = await cuentaDe([['lomo', 1]]);
    exigirEstado(
      await anularItem(m, await tokenS1('supervisor'), alCorte.ordenId, alCorte.item.lomo!),
      201,
      'Anular a las 05:00',
    );
    expect((await verSupervisor(D)).eventos.some((e) => e.ordenId === alCorte.ordenId)).toBe(false);
    expect(
      (await verSupervisor(cuatro)).eventos.some(
        (e) => e.ordenId === alCorte.ordenId && e.tipo === 'ANULACION_ITEM',
      ),
    ).toBe(true);
    // El rango de los dos días trae las dos, y sin repetir.
    const ambos = await todas('supervisor', 'S1', { desde: '2026-12-03', hasta: '2026-12-04' });
    expect(new Set(idsDe(ambos)).size).toBe(ambos.length);
    expect(
      ambos.filter((e) => e.ordenId === madrugada.ordenId || e.ordenId === alCorte.ordenId),
    ).toHaveLength(2);
  });

  it('cada sucursal usa su hora de corte: con S3 a las 00:00, su anulación de las 02:00 del 4 es del día 4 y la de S1 sigue en el día D', async () => {
    const admin = await m.tok('A', 'admin', 'S1');
    exigirEstado(
      await api(m.ctx, admin, 'patch', `/sucursales/${m.A.S3}`, { horaCorte: '00:00' }),
      200,
      'Cambiar la hora de corte de S3 (002)',
    );
    try {
      await m.en('2026-12-05T02:00:00-05:00');
      const s1 = await cuentaDe([['lomo', 1]]);
      exigirEstado(
        await anularItem(m, await tokenS1('supervisor'), s1.ordenId, s1.item.lomo!),
        201,
        'Anular en S1 a las 02:00 del 5',
      );
      const s3 = await m.cuenta('A', 'S3', await m.tok('A', 'supervisorS3', 'S3'), [['lomo', 1]]);
      exigirEstado(
        await anularItem(m, await m.tok('A', 'supervisorS3', 'S3'), s3.ordenId, s3.item.lomo!),
        201,
        'Anular en S3 a las 02:00 del 5',
      );
      const cuatro = { desde: '2026-12-04', hasta: '2026-12-04' };
      const cinco = { desde: '2026-12-05', hasta: '2026-12-05' };
      const conTodas = async (consulta: Consulta) =>
        (await todas('admin', 'S1', consulta)).map((e) => e.ordenId);
      // S1 (corte 05:00): las 02:00 del 5 son del día 4. S3 (corte 00:00): son del día 5.
      expect(await conTodas(cuatro)).toContain(s1.ordenId);
      expect(await conTodas(cuatro)).not.toContain(s3.ordenId);
      expect(await conTodas(cinco)).toContain(s3.ordenId);
      expect(await conTodas(cinco)).not.toContain(s1.ordenId);
    } finally {
      await api(m.ctx, await m.tok('A', 'admin', 'S1'), 'patch', `/sucursales/${m.A.S3}`, {
        horaCorte: '05:00',
      });
    }
  });
});
