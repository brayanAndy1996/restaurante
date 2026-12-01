// spec: 008-para-llevar-y-delivery (pruebas protegidas)
//
// P1 (parte 4) · Aislamiento entre empresas por HTTP (ruta crítica), criterios 74, 84 y 85:
// - 84: en toda ruta de la sección, un id de B en la ruta responde 404 y en el cuerpo 422, con el mismo cuerpo que uno
//   inexistente y sin cambios en B; los ids que genera el cliente (`id` del pedido web y del pedido por teléfono) son
//   únicos por empresa: el mismo UUID usado en B crea su propia fila sin tocar ni revelar la de A; el estado público de
//   un pedido de B pedido con las direcciones de A responde 404;
// - 74: el mismo teléfono en A y en B son dos clientes distintos; desde A no se lee, busca ni olvida un cliente de B;
//   ninguna respuesta pública trae datos de un cliente guardado y un pedido web no cambia la ficha de nadie;
// - 85: con un pool de 2 conexiones, 100 peticiones simultáneas que alternan A y B entre crear un pedido web, ver su
//   estado, la bandeja, confirmar y registrar por teléfono devuelven y cambian solo datos de su empresa, cada número del
//   pedido es de su sucursal y cada evento llega solo a la sala de su sucursal.
// Hoy las rutas lanzan "No implementado" o responden 401: las pruebas fallan por eso.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import {
  arrancarDelivery,
  buscarCliente,
  celularNuevo,
  clienteNuevo,
  conEventos,
  configDeEjemplo,
  confirmar,
  confirmarOk,
  costoEnvioDespues,
  crearOk,
  cuerpoT1,
  cuerpoW1,
  cuerpoW2,
  detalle,
  enviarPedido,
  esperarError,
  exigirEstado,
  filaOrden,
  fotoDePedidos,
  huellaDePedidos,
  llamar,
  prepararMundo,
  rechazar,
  registrarPorTelefono,
  s1,
  sembrarDelivery,
  sinIds,
  ventanaNueva,
  verEstado,
  type AppInventario,
  type MundoDelivery,
  type Res,
  type Sembrado,
} from './fabrica-delivery';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundoPendiente: Promise<{ w: MundoDelivery; A: Sembrado; B: Sembrado }> | undefined;
function mundo() {
  mundoPendiente ??= (async () => {
    const w = await prepararMundo(ctx);
    const A = await sembrarDelivery(w, w.A, admin);
    const B = await sembrarDelivery(w, w.B, admin);
    return { w, A, B };
  })();
  return mundoPendiente;
}

beforeAll(async () => {
  ctx = await arrancarDelivery({ poolMax: 2 });
  admin = await abrirCliente('admin');
});

afterAll(async () => {
  await mundoPendiente?.then(({ w }) => w.cierres.cerrarTodo()).catch(() => undefined);
  await ctx?.cerrar();
  await admin?.end();
});

beforeEach(async () => {
  const { w } = await mundo();
  await ventanaNueva(w);
  await w.B.base.refrescarSesiones();
});

// ===================================================================================================
// Criterio 84 · ids de B por HTTP
// ===================================================================================================

describe('criterio 84 · un id de B responde igual que uno inexistente y no cambia nada en B', () => {
  it('en las rutas con :id de la PWA: 404 con el mismo cuerpo (ids aparte) que un id inexistente', async () => {
    const { w, B } = await mundo();
    const t = w.A.base.t;
    const antesB = await huellaDePedidos(admin, w.B.empresaId);
    const fotoB = await fotoDePedidos(admin, w.B.empresaId);
    const rutas: { que: string; hacer: (id: string) => Promise<Res> }[] = [
      { que: 'GET /pedidos/:id', hacer: (id) => detalle(ctx, t.cajero, id) },
      {
        que: 'POST /pedidos/:id/confirmacion',
        hacer: (id) => confirmar(ctx, t.cajero, id, { lineas: [{ posicion: 0, cantidad: 1 }] }),
      },
      {
        que: 'POST /pedidos/:id/rechazo',
        hacer: (id) => rechazar(ctx, t.cajero, id, { motivo: 'Pedido falso' }),
      },
      {
        que: 'POST /pedidos/:id/costo-envio',
        hacer: (id) => costoEnvioDespues(ctx, t.cajero, id, { costoEnvio: '4.00' }),
      },
      {
        que: 'POST /pedidos/:id/ticket',
        hacer: (id) =>
          llamar(ctx, t.cajero, {
            metodo: 'post',
            ruta: `/pedidos/${id}/ticket`,
            cabeceras: { 'Idempotency-Key': randomUUID() },
          }),
      },
      {
        que: 'GET /pedidos/:id/mensajes',
        hacer: (id) => llamar(ctx, t.cajero, { metodo: 'get', ruta: `/pedidos/${id}/mensajes` }),
      },
      {
        que: 'DELETE /clientes/:id',
        hacer: (id) => llamar(ctx, w.A.base.t.admin, { metodo: 'delete', ruta: `/clientes/${id}` }),
      },
    ];
    const ajenos = [B.pendienteId, B.confirmadoId, B.rechazadoId, B.telefonicoId, B.clienteId];
    for (const { que, hacer } of rutas) {
      const inexistente = randomUUID();
      const referencia = await hacer(inexistente);
      expect(referencia.status, `${que} con un id inexistente: ${referencia.text}`).toBe(404);
      for (const id of ajenos) {
        const res = await hacer(id);
        expect(res.status, `${que} con un id de B: ${res.text}`).toBe(404);
        expect(sinIds(res, [id]), `${que} con ${id}`).toEqual(sinIds(referencia, [inexistente]));
      }
    }
    expect(await huellaDePedidos(admin, w.B.empresaId)).toEqual(antesB);
    expect(await fotoDePedidos(admin, w.B.empresaId)).toEqual(fotoB);
    expect(
      (await admin.query(`SELECT 1 FROM cliente WHERE id = $1`, [B.clienteId])).rows,
    ).toHaveLength(1);
  });

  it('la configuración de delivery de una sucursal de B: GET y PUT responden 404 igual que una sucursal inexistente', async () => {
    const { w, B } = await mundo();
    const t = w.A.base.t.admin;
    const inexistente = randomUUID();
    const antes = await admin.query(
      `SELECT to_jsonb(d) AS f FROM delivery_sucursal d WHERE empresa_id = $1 ORDER BY id`,
      [w.B.empresaId],
    );
    for (const metodo of ['get', 'put'] as const) {
      const pedir = (id: string) =>
        llamar(ctx, t, {
          metodo,
          ruta: `/sucursales/${id}/delivery`,
          ...(metodo === 'put'
            ? { cuerpo: configDeEjemplo(w.A.delivery, { pedidoMinimo: '1.00' }) }
            : {}),
        });
      const referencia = await pedir(inexistente);
      expect(referencia.status, referencia.text).toBe(404);
      const res = await pedir(B.sucursalId);
      expect(res.status, res.text).toBe(404);
      expect(sinIds(res, [B.sucursalId])).toEqual(sinIds(referencia, [inexistente]));
    }
    const despues = await admin.query(
      `SELECT to_jsonb(d) AS f FROM delivery_sucursal d WHERE empresa_id = $1 ORDER BY id`,
      [w.B.empresaId],
    );
    expect(despues.rows).toEqual(antes.rows);
  });

  it('un producto de envío de B en la configuración de A es 422 REFERENCIA_INVALIDA con el mismo cuerpo que uno inexistente', async () => {
    const { w, A } = await mundo();
    const t = w.A.base.t.admin;
    const guardar = (productoEnvioId: string) =>
      llamar(ctx, t, {
        metodo: 'put',
        ruta: `/sucursales/${A.sucursalId}/delivery`,
        cuerpo: configDeEjemplo(productoEnvioId),
      });
    const inexistente = randomUUID();
    const referencia = await guardar(inexistente);
    esperarError(referencia, 422, 'REFERENCIA_INVALIDA');
    expect((referencia.body.campos as { campo: string }[]).map((c) => c.campo)).toContain(
      'productoEnvioId',
    );
    const res = await guardar(w.B.delivery);
    esperarError(res, 422, 'REFERENCIA_INVALIDA');
    expect(sinIds(res, [w.B.delivery])).toEqual(sinIds(referencia, [inexistente]));
    // La configuración de A no cambió.
    const fila = await admin.query(
      `SELECT producto_envio_id FROM delivery_sucursal WHERE sucursal_id = $1`,
      [A.sucursalId],
    );
    expect(fila.rows[0].producto_envio_id).toBe(w.A.delivery);
  });

  it('productos y modificadores de B en las líneas de un pedido (web o por teléfono) son 422 con el mismo cuerpo que unos inexistentes', async () => {
    const { w, A } = await mundo();
    const lineaDe = (productoId: string, modificadorIds: string[] = []) => ({
      productoId,
      modificadorIds,
      cantidad: 1,
    });
    const casosWeb = async (productoId: string, modificadorId: string) => [
      await enviarPedido(ctx, A.lugar, cuerpoW2(w.A, { lineas: [lineaDe(productoId)] })),
      await enviarPedido(
        ctx,
        A.lugar,
        cuerpoW2(w.A, { lineas: [lineaDe(w.A.base.carta.lomo, [modificadorId])] }),
      ),
    ];
    const ajenasWeb = await casosWeb(w.B.base.carta.lomo, w.B.base.carta.mod['3/4']);
    const inexistentesWeb = await casosWeb(randomUUID(), randomUUID());
    for (const [i, res] of ajenasWeb.entries()) {
      const referencia = inexistentesWeb[i]!;
      expect(res.status, res.text).toBe(422);
      expect(referencia.status, referencia.text).toBe(422);
      expect(res.body.codigo).toBe(referencia.body.codigo);
      expect((res.body.campos as { campo: string }[]).map((c) => c.campo)).toEqual(
        (referencia.body.campos as { campo: string }[]).map((c) => c.campo),
      );
      expect(res.text).not.toContain(w.B.base.carta.lomo);
      expect(res.text).not.toContain(w.B.base.carta.mod['3/4']);
    }
    // Por teléfono: lo mismo con la sesión de A.
    const tel = (productoId: string) =>
      registrarPorTelefono(
        ctx,
        w.A.base.t.cajero,
        cuerpoT1(w.A, { lineas: [lineaDe(productoId)] }),
      );
    const ajeno = await tel(w.B.base.carta.lomo);
    const inexistente = await tel(randomUUID());
    expect(ajeno.status, ajeno.text).toBe(422);
    expect(inexistente.status, inexistente.text).toBe(422);
    expect(ajeno.body.codigo).toBe(inexistente.body.codigo);
    expect(ajeno.text).not.toContain(w.B.base.carta.lomo);
  });

  it('el mismo id de pedido usado en B crea su propia fila sin tocar ni revelar la de A (web y por teléfono)', async () => {
    const { w, A, B } = await mundo();
    const id = randomUUID();
    const deA = cuerpoW2(w.A, { id });
    const pa = await crearOk(ctx, A.lugar, deA);
    const antesA = await fotoDePedidos(admin, w.A.empresaId);
    const deB = cuerpoW2(w.B, { id });
    const res = await enviarPedido(ctx, B.lugar, deB);
    exigirEstado(res, 201, 'el mismo id en B');
    expect(res.body.id).toBe(id);
    expect(res.text).not.toContain('CLAVE_IDEMPOTENCIA');
    const { rows } = await admin.query<{ empresa_id: string; numero_pedido: number }>(
      `SELECT empresa_id, numero_pedido FROM orden WHERE id = $1 ORDER BY empresa_id`,
      [id],
    );
    expect(rows.map((r) => r.empresa_id).sort()).toEqual([w.A.empresaId, w.B.empresaId].sort());
    expect(await fotoDePedidos(admin, w.A.empresaId)).toEqual(antesA);
    // Cada empresa ve solo lo suyo en su propia dirección.
    expect((await verEstado(ctx, A.lugar, id)).body.numero).toBe(pa.numero);
    expect((await verEstado(ctx, B.lugar, id)).body.numero).toBe(res.body.numero);
    // Por teléfono: el mismo UUID en las dos empresas.
    const idT = randomUUID();
    exigirEstado(
      await registrarPorTelefono(
        ctx,
        w.A.base.t.cajero,
        cuerpoW2(w.A, { id: idT, consentimiento: false }),
      ),
      201,
      'registrar en A',
    );
    exigirEstado(
      await registrarPorTelefono(
        ctx,
        w.B.base.t.cajero,
        cuerpoW2(w.B, { id: idT, consentimiento: false }),
      ),
      201,
      'registrar en B',
    );
    expect((await admin.query(`SELECT 1 FROM orden WHERE id = $1`, [idT])).rows).toHaveLength(2);
  });

  it('el estado público de un pedido de B pedido con las direcciones de A responde 404; con las de B, 200', async () => {
    const { w, A, B } = await mundo();
    const p = await crearOk(ctx, B.lugar, cuerpoW2(w.B));
    esperarNoDisponible404(await verEstado(ctx, A.lugar, p.id));
    exigirEstado(await verEstado(ctx, B.lugar, p.id), 200, 'con las direcciones de B');
    // La dirección de la empresa de A con la sucursal de B tampoco lo muestra.
    esperarNoDisponible404(
      await clienteNuevo(ctx).get(
        `/publico/cartas/${A.lugar.empresaSlug}/${B.lugar.sucursalSlug}/pedidos/${p.id}`,
      ),
    );
  });
});

function esperarNoDisponible404(res: Res): void {
  expect(res.status, res.text).toBe(404);
  expect(res.body).toEqual({ codigo: 'NO_ENCONTRADO', mensaje: 'La carta no está disponible' });
}

// ===================================================================================================
// Criterio 74 · los clientes nunca se comparten
// ===================================================================================================

describe('criterio 74 · el mismo teléfono en A y en B son dos clientes distintos', () => {
  it('cada empresa busca y ve su propia ficha; desde A no se lee, busca ni olvida la de B', async () => {
    const { w } = await mundo();
    const telefono = celularNuevo();
    const pedido = async (e: typeof w.A, nombre: string, direccion: string) => {
      const cuerpo = cuerpoW1(e, {
        cliente: { nombre, telefono },
        entrega: { direccion, referencia: 'Cerca', distrito: 'Miraflores' },
      });
      const p = await crearOk(ctx, s1(e), cuerpo);
      await confirmarOk(ctx, e.base.t.cajero, p.id, {
        lineas: cuerpo.lineas.map((l, posicion) => ({ posicion, cantidad: l.cantidad })),
      });
    };
    await pedido(w.A, 'Clienta de A', 'Calle de A 111');
    await pedido(w.B, 'Cliente de B', 'Calle de B 222');
    const deA = await buscarCliente(ctx, w.A.base.t.cajero, telefono);
    const deB = await buscarCliente(ctx, w.B.base.t.cajero, telefono);
    exigirEstado(deA, 200, 'la ficha en A');
    exigirEstado(deB, 200, 'la ficha en B');
    expect(deA.body.id).not.toBe(deB.body.id);
    expect(deA.body.nombre).toBe('Clienta de A');
    expect(deB.body.nombre).toBe('Cliente de B');
    expect(JSON.stringify(deA.body)).not.toContain('Calle de B');
    expect(JSON.stringify(deB.body)).not.toContain('Calle de A');
    const { rows } = await admin.query<{ empresa_id: string }>(
      `SELECT empresa_id FROM cliente WHERE telefono = $1 ORDER BY empresa_id`,
      [`+51${telefono.replace(/ /g, '')}`],
    );
    expect(rows.map((r) => r.empresa_id).sort()).toEqual([w.A.empresaId, w.B.empresaId].sort());

    // Olvidar desde A un cliente de B es 404 igual que uno inexistente, y B conserva su ficha.
    const inexistente = await llamar(ctx, w.A.base.t.admin, {
      metodo: 'delete',
      ruta: `/clientes/${randomUUID()}`,
    });
    const ajeno = await llamar(ctx, w.A.base.t.admin, {
      metodo: 'delete',
      ruta: `/clientes/${deB.body.id}`,
    });
    expect(ajeno.status, ajeno.text).toBe(404);
    expect(sinIds(ajeno, [deB.body.id])).toEqual(sinIds(inexistente, []));
    expect((await buscarCliente(ctx, w.B.base.t.cajero, telefono)).status).toBe(200);
    // Olvidar el de A no toca el de B.
    const olvidar = await llamar(ctx, w.A.base.t.admin, {
      metodo: 'delete',
      ruta: `/clientes/${deA.body.id}`,
    });
    expect(olvidar.status, olvidar.text).toBe(204);
    expect((await buscarCliente(ctx, w.A.base.t.cajero, telefono)).status).toBe(404);
    const sigue = await buscarCliente(ctx, w.B.base.t.cajero, telefono);
    exigirEstado(sigue, 200, 'la ficha de B sigue');
    expect(sigue.body.id).toBe(deB.body.id);
  });

  it('un cliente de B no se ve desde A buscando su teléfono: 404, igual que un teléfono que no existe', async () => {
    const { w, B } = await mundo();
    const deAjeno = await buscarCliente(ctx, w.A.base.t.cajero, B.telefonoDelCliente);
    const noExiste = await buscarCliente(ctx, w.A.base.t.cajero, celularNuevo());
    expect(deAjeno.status, deAjeno.text).toBe(404);
    expect(deAjeno.body).toEqual(noExiste.body);
  });
});

describe('criterio 74 · nada público trae datos de un cliente guardado y un pedido web no cambia la ficha', () => {
  it('un pedido web con el teléfono de un cliente guardado no muestra su nombre ni sus direcciones y deja la ficha igual', async () => {
    const { w, A } = await mundo();
    const antes = await buscarCliente(ctx, w.A.base.t.cajero, A.telefonoDelCliente);
    exigirEstado(antes, 200, 'la ficha sembrada');
    const cuerpo = cuerpoW2(w.A, {
      cliente: { nombre: 'Un Nombre Falso', telefono: A.telefonoDelCliente },
    });
    const res = await enviarPedido(ctx, A.lugar, cuerpo);
    exigirEstado(res, 201, 'pedido con el celular de una clienta guardada');
    expect(res.text).not.toContain(antes.body.nombre as string);
    for (const d of antes.body.direcciones as { direccion: string }[]) {
      expect(res.text).not.toContain(d.direccion);
    }
    const publico = await verEstado(ctx, A.lugar, res.body.id as string);
    expect(publico.text).not.toContain(antes.body.nombre as string);
    expect(publico.text).not.toContain('Un Nombre Falso');
    // La ficha no cambió: ni nombre, ni direcciones, ni conteos.
    const despues = await buscarCliente(ctx, w.A.base.t.cajero, A.telefonoDelCliente);
    expect(despues.body).toEqual(antes.body);
    // El detalle del pedido nuevo sí reconoce a la clienta (lo ve el cajero, no el público).
    const d = await detalle(ctx, w.A.base.t.cajero, res.body.id as string);
    exigirEstado(d, 200, 'detalle');
    expect(d.body.clienteConocido).toMatchObject({ id: antes.body.id });
  });
});

// ===================================================================================================
// Criterio 85 · 100 peticiones simultáneas con un pool de 2 conexiones
// ===================================================================================================

describe('criterio 85 · 100 peticiones simultáneas que alternan A y B', () => {
  it('cada una devuelve y cambia solo datos de su empresa, los números son de su sucursal y cada evento llega solo a su sala', async () => {
    const { w, A, B } = await mundo();
    await ventanaNueva(w);
    await w.B.base.refrescarSesiones();
    const empresas = [
      { e: w.A, s: A, nombre: 'A' as const },
      { e: w.B, s: B, nombre: 'B' as const },
    ];
    // Pendientes previos: 8 por empresa para ver y confirmar.
    const previos: Record<'A' | 'B', string[]> = { A: [], B: [] };
    for (const { e, s, nombre } of empresas) {
      for (let i = 0; i < 8; i += 1)
        previos[nombre].push((await crearOk(ctx, s.lugar, cuerpoW2(e))).id);
    }
    const porConfirmar: Record<'A' | 'B', string[]> = { A: [...previos.A], B: [...previos.B] };
    interface Resultado {
      tipo: 'crear' | 'estado' | 'lista' | 'confirmar' | 'telefono';
      empresa: 'A' | 'B';
      res: Res;
      pedirId?: string;
    }
    const tareas: (() => Promise<Resultado>)[] = [];
    for (let i = 0; i < 100; i += 1) {
      const { e, s, nombre } = empresas[i % 2]!;
      const tipo = (['crear', 'estado', 'lista', 'confirmar', 'telefono'] as const)[
        Math.floor(i / 2) % 5
      ]!;
      if (tipo === 'crear') {
        tareas.push(async () => ({
          tipo,
          empresa: nombre,
          res: await enviarPedido(ctx, s.lugar, cuerpoW2(e), clienteNuevo(ctx)),
        }));
      } else if (tipo === 'estado') {
        const id = previos[nombre][i % previos[nombre].length]!;
        tareas.push(async () => ({
          tipo,
          empresa: nombre,
          pedirId: id,
          res: await verEstado(ctx, s.lugar, id),
        }));
      } else if (tipo === 'lista') {
        tareas.push(async () => ({
          tipo,
          empresa: nombre,
          res: await llamar(ctx, e.base.t.cajero, { metodo: 'get', ruta: '/pedidos' }),
        }));
      } else if (tipo === 'confirmar') {
        const id = porConfirmar[nombre].pop();
        if (id === undefined) {
          tareas.push(async () => ({
            tipo: 'lista',
            empresa: nombre,
            res: await llamar(ctx, e.base.t.cajero, { metodo: 'get', ruta: '/pedidos' }),
          }));
        } else {
          tareas.push(async () => ({
            tipo,
            empresa: nombre,
            pedirId: id,
            res: await confirmar(ctx, e.base.t.cajero, id, {
              lineas: [{ posicion: 0, cantidad: 1 }],
            }),
          }));
        }
      } else {
        tareas.push(async () => ({
          tipo,
          empresa: nombre,
          res: await registrarPorTelefono(
            ctx,
            e.base.t.cajero,
            cuerpoW2(e, { consentimiento: false }),
          ),
        }));
      }
    }
    expect(tareas).toHaveLength(100);
    const { resultado, eventos } = await conEventos(ctx, () => Promise.all(tareas.map((t) => t())));

    const empresaDe = { A: w.A.empresaId, B: w.B.empresaId };
    const sucursalDe = { A: A.sucursalId, B: B.sucursalId };
    const problemas: string[] = [];
    for (const r of resultado) {
      const ok = r.tipo === 'crear' ? [201, 429] : r.tipo === 'telefono' ? [201] : [200];
      if (!ok.includes(r.res.status))
        problemas.push(`${r.tipo} ${r.empresa}: ${r.res.status} ${r.res.text}`);
      if (r.res.status === 429) {
        if (r.res.body.codigo !== 'DEMASIADOS_PEDIDOS')
          problemas.push(`429 sin código: ${r.res.text}`);
        continue;
      }
      if (r.tipo === 'crear' || r.tipo === 'telefono') {
        const id = (r.tipo === 'crear' ? r.res.body.id : r.res.body.pedido?.ordenId) as string;
        const { rows } = await admin.query<{
          empresa_id: string;
          sucursal_id: string;
          numero_pedido: number;
        }>(`SELECT empresa_id, sucursal_id, numero_pedido FROM orden WHERE id = $1`, [id]);
        const fila = rows[0];
        const numero = (
          r.tipo === 'crear' ? r.res.body.numero : r.res.body.pedido?.numero
        ) as number;
        if (
          !fila ||
          fila.empresa_id !== empresaDe[r.empresa] ||
          fila.sucursal_id !== sucursalDe[r.empresa]
        ) {
          problemas.push(`${r.tipo} ${r.empresa}: la orden ${id} no es de su empresa o sucursal`);
        } else if (fila.numero_pedido !== numero) {
          problemas.push(
            `${r.tipo} ${r.empresa}: el número ${numero} no es el de la orden (${fila.numero_pedido})`,
          );
        }
      } else if (r.tipo === 'estado') {
        if (r.res.body.id !== r.pedirId)
          problemas.push(`estado ${r.empresa}: devolvió otro pedido`);
      } else if (r.tipo === 'lista') {
        const filas = [
          ...(r.res.body.porConfirmar ?? []),
          ...(r.res.body.enCurso ?? []),
          ...(r.res.body.recientes ?? []),
        ] as { ordenId: string }[];
        const ids = [...new Set(filas.map((f) => f.ordenId))];
        const { rows } = await admin.query<{ id: string }>(
          `SELECT id FROM orden WHERE id = ANY($1::uuid[]) AND empresa_id = $2`,
          [ids, empresaDe[r.empresa]],
        );
        if (rows.length !== ids.length) {
          problemas.push(`lista ${r.empresa}: trae pedidos de otra empresa`);
        }
      } else if (r.tipo === 'confirmar') {
        const fila = (await filaOrden(admin, r.pedirId!))!;
        if (fila.empresa_id !== empresaDe[r.empresa] || fila.estado !== 'ABIERTA') {
          problemas.push(
            `confirmar ${r.empresa}: ${r.pedirId} quedó ${fila.estado} de ${fila.empresa_id}`,
          );
        }
      }
    }
    expect(problemas).toEqual([]);

    // Los números del día son únicos por sucursal.
    for (const nombre of ['A', 'B'] as const) {
      const { rows } = await admin.query<{ n: number }>(
        `SELECT count(*)::int - count(DISTINCT (dia_operativo_pedido, numero_pedido))::int AS n
           FROM orden WHERE sucursal_id = $1 AND numero_pedido IS NOT NULL`,
        [sucursalDe[nombre]],
      );
      expect(rows[0]!.n, `números repetidos en ${nombre}`).toBe(0);
    }

    // Cada evento sale a la sala de la sucursal de su empresa y habla de órdenes de esa empresa.
    for (const ev of eventos) {
      if (ev.sala.tipo !== 'sucursal') continue;
      const { rows } = await admin.query<{ empresa_id: string }>(
        `SELECT empresa_id FROM sucursal WHERE id = $1`,
        [ev.sala.sucursalId],
      );
      expect(rows[0]?.empresa_id, `${ev.nombre}: sala ${ev.sala.sucursalId}`).toBe(ev.empresaId);
      const ordenId = (ev.datos as { ordenId?: string }).ordenId;
      if (ordenId !== undefined) {
        const orden = await admin.query<{ empresa_id: string; sucursal_id: string }>(
          `SELECT empresa_id, sucursal_id FROM orden WHERE id = $1`,
          [ordenId],
        );
        expect(orden.rows[0]?.empresa_id, `${ev.nombre}: orden ${ordenId}`).toBe(ev.empresaId);
        expect(orden.rows[0]?.sucursal_id).toBe(ev.sala.sucursalId);
      }
    }
    expect(
      eventos.some((ev) => ev.nombre === 'pedido.nuevo' && ev.empresaId === w.A.empresaId),
    ).toBe(true);
    expect(
      eventos.some((ev) => ev.nombre === 'pedido.nuevo' && ev.empresaId === w.B.empresaId),
    ).toBe(true);
  });
});
