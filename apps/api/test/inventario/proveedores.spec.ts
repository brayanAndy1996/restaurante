// Historia 007, entrega 7b (T28 y T29, criterios 63 a 65 y 96 a 97): pruebas del desarrollador (no protegidas) de los
// proveedores y de las restricciones de la migración de compras. La clasificación por rol, la auditoría exacta, el
// aislamiento entre empresas y los privilegios los cubren las pruebas protegidas de `inventario-critica` (P5 y P6);
// aquí, las formas de la respuesta, la unicidad del nombre y del RUC, la lista, las réplicas, la concurrencia y las
// reglas de las tres tablas (documento único entre no anulados, ingreso inmutable salvo su anulación, autor de la
// anulación) con filas escritas por SQL.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { abrirCliente } from '../utilidades';
import { conActor, errorDe } from '../aislamiento/fabrica';
import {
  arrancarInventario,
  auditoriaDe,
  crearMundo,
  esperarError,
  exigirEstado,
  llamar,
  type AppInventario,
  type Mundo,
  type MundoEmpresa,
} from '../inventario-critica/fabrica-inventario';
import {
  listarProveedoresCrudo,
  modificarProveedorCrudo,
  modificarProveedorOk,
  nombreUnico,
  proveedorCrudo,
  proveedorOk,
  rucAleatorio,
} from '../inventario-critica/fabrica-compras';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 600_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 6 });
  mundo = await crearMundo(ctx, { conB: true });
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

const filasDeProveedor = async (empresaId: string, nombre: string) =>
  (
    await admin.query(
      `SELECT id, nombre, nombre_normalizado, ruc, telefono, activo, creado_por_usuario_id,
              actualizado_por_usuario_id
         FROM proveedor WHERE empresa_id = $1 AND nombre = $2`,
      [empresaId, nombre],
    )
  ).rows;

const nombresDe = (cuerpo: unknown): string[] =>
  (cuerpo as { nombre: string }[]).map((p) => p.nombre);

describe('criterio 63 · crear un proveedor', () => {
  it('responde 201 con la forma de proveedorRespuesta y guarda el nombre normalizado y al autor', async () => {
    const nombre = nombreUnico('  Distribuidora   Lima ').trim();
    const res = await proveedorCrudo(ctx, A().t.cajero, {
      nombre: `  ${nombre}  `,
      ruc: '20123456786',
      telefono: '+51 987 654 321',
    });
    exigirEstado(res, 201, 'crear un proveedor');
    expect(res.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      nombre,
      ruc: '20123456786',
      telefono: '+51 987 654 321',
      activo: true,
    });
    const filas = await filasDeProveedor(A().empresaId, nombre);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      id: res.body.id,
      nombre_normalizado: nombre.replace(/\s+/g, ' ').toLowerCase(),
      ruc: '20123456786',
      activo: true,
      creado_por_usuario_id: A().personas.cajero.id,
    });
  });

  it('el RUC y el teléfono son opcionales y quedan en null', async () => {
    const res = await proveedorCrudo(ctx, A().t.supervisor, { nombre: nombreUnico() });
    exigirEstado(res, 201, 'crear sin RUC ni teléfono');
    expect(res.body).toMatchObject({ ruc: null, telefono: null, activo: true });
  });

  it('un mismo nombre en otra mayúscula o con espacios repetidos es un 409 con campos.nombre', async () => {
    const original = await proveedorOk(ctx, A().t.cajero, { nombre: nombreUnico('Alimentos Sur') });
    const nombre = original.nombre as string;
    for (const repetido of [nombre.toUpperCase(), `  ${nombre.replace(' ', '    ')}  `]) {
      const res = await proveedorCrudo(ctx, A().t.cajero, { nombre: repetido });
      esperarError(res, 409, 'CONFLICTO');
      expect(res.body.campos).toEqual([{ campo: 'nombre', mensaje: expect.any(String) }]);
    }
    expect(await filasDeProveedor(A().empresaId, nombre)).toHaveLength(1);
  });

  it('un mismo RUC es un 409 con campos.ruc; con el nombre y el RUC repetidos, los dos campos', async () => {
    const ruc = rucAleatorio();
    const original = await proveedorOk(ctx, A().t.cajero, { ruc });
    const soloRuc = await proveedorCrudo(ctx, A().t.cajero, { nombre: nombreUnico(), ruc });
    esperarError(soloRuc, 409, 'CONFLICTO');
    expect(soloRuc.body.campos).toEqual([{ campo: 'ruc', mensaje: expect.any(String) }]);
    const ambos = await proveedorCrudo(ctx, A().t.cajero, {
      nombre: (original.nombre as string).toLowerCase(),
      ruc,
    });
    esperarError(ambos, 409, 'CONFLICTO');
    expect(ambos.body.campos).toEqual([
      { campo: 'nombre', mensaje: expect.any(String) },
      { campo: 'ruc', mensaje: expect.any(String) },
    ]);
  });

  it.each([
    ['un RUC con dígito verificador inválido', { ruc: '20123456780' }],
    ['un RUC de 10 dígitos', { ruc: '2012345678' }],
    ['un teléfono corto', { telefono: '12345' }],
    ['un teléfono con letras', { telefono: '987abc321' }],
    ['un campo desconocido', { activo: false }],
  ])('%s es un 400', async (_titulo, extra) => {
    const res = await proveedorCrudo(ctx, A().t.cajero, {
      nombre: nombreUnico(),
      ...extra,
    } as never);
    esperarError(res, 400, 'DATOS_INVALIDOS');
  });

  it('un nombre vacío o de más de 120 caracteres es un 400', async () => {
    esperarError(
      await proveedorCrudo(ctx, A().t.cajero, { nombre: '   ' }),
      400,
      'DATOS_INVALIDOS',
    );
    esperarError(
      await proveedorCrudo(ctx, A().t.cajero, { nombre: 'x'.repeat(121) }),
      400,
      'DATOS_INVALIDOS',
    );
    exigirEstado(
      await proveedorCrudo(ctx, A().t.cajero, {
        nombre: `${nombreUnico()}`.padEnd(120, 'z').slice(0, 120),
      }),
      201,
      'un nombre de exactamente 120 caracteres',
    );
  });

  it('la misma Idempotency-Key devuelve el mismo proveedor sin repetir el alta ni la auditoría', async () => {
    const clave = randomUUID();
    const cuerpo = { nombre: nombreUnico('Replica') };
    const antes = (await auditoriaDe(admin, A().empresaId, 'crear_proveedor')).length;
    const primero = await proveedorCrudo(ctx, A().t.cajero, cuerpo, { clave });
    const segundo = await proveedorCrudo(ctx, A().t.cajero, cuerpo, { clave });
    exigirEstado(primero, 201, 'primera');
    exigirEstado(segundo, 201, 'réplica');
    expect(segundo.body).toEqual(primero.body);
    expect(await filasDeProveedor(A().empresaId, cuerpo.nombre)).toHaveLength(1);
    expect((await auditoriaDe(admin, A().empresaId, 'crear_proveedor')).length).toBe(antes + 1);
    // La misma clave con otro cuerpo no es una réplica.
    const otro = await proveedorCrudo(ctx, A().t.cajero, { nombre: nombreUnico() }, { clave });
    esperarError(otro, 422, 'CLAVE_IDEMPOTENCIA_REUTILIZADA');
  });

  it('sin Idempotency-Key el alta funciona (la clave es opcional)', async () => {
    exigirEstado(
      await proveedorCrudo(ctx, A().t.cajero, { nombre: nombreUnico() }),
      201,
      'sin clave',
    );
  });

  it('diez altas simultáneas con el mismo nombre dejan un solo proveedor: una 201 y nueve 409', async () => {
    const nombre = nombreUnico('Carrera');
    const respuestas = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        proveedorCrudo(ctx, A().t.cajero, { nombre: i % 2 === 0 ? nombre : nombre.toUpperCase() }),
      ),
    );
    expect(respuestas.filter((r) => r.status === 201)).toHaveLength(1);
    const rechazadas = respuestas.filter((r) => r.status !== 201);
    expect(rechazadas).toHaveLength(9);
    for (const r of rechazadas) esperarError(r, 409, 'CONFLICTO');
    expect(
      (
        await admin.query(
          `SELECT count(*)::int AS n FROM proveedor WHERE empresa_id = $1 AND nombre_normalizado = $2`,
          [A().empresaId, nombre.toLowerCase()],
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('diez altas simultáneas con el mismo RUC dejan un solo proveedor', async () => {
    const ruc = rucAleatorio();
    const respuestas = await Promise.all(
      Array.from({ length: 10 }, () =>
        proveedorCrudo(ctx, A().t.cajero, { nombre: nombreUnico(), ruc }),
      ),
    );
    expect(respuestas.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of respuestas.filter((x) => x.status !== 201)) {
      esperarError(r, 409, 'CONFLICTO');
      expect(r.body.campos).toEqual([{ campo: 'ruc', mensaje: expect.any(String) }]);
    }
  });
});

describe('criterio 64 · listar y editar', () => {
  it('lista por nombre, solo activos por defecto, y con incluirInactivos también los inactivos', async () => {
    const prefijo = nombreUnico('Orden');
    const c = await proveedorOk(ctx, A().t.cajero, { nombre: `${prefijo} c` });
    const a = await proveedorOk(ctx, A().t.cajero, { nombre: `${prefijo} A` });
    const b = await proveedorOk(ctx, A().t.cajero, { nombre: `${prefijo} b` });
    await modificarProveedorOk(ctx, A().t.cajero, b.id as string, { activo: false });
    const activos = await listarProveedoresCrudo(
      ctx,
      A().t.cajero,
      `?buscar=${encodeURIComponent(prefijo)}`,
    );
    exigirEstado(activos, 200, 'lista de activos');
    expect(nombresDe(activos.body)).toEqual([`${prefijo} A`, `${prefijo} c`]);
    expect(activos.body[0]).toEqual({
      id: a.id,
      nombre: `${prefijo} A`,
      ruc: null,
      telefono: null,
      activo: true,
    });
    const todos = await listarProveedoresCrudo(
      ctx,
      A().t.cajero,
      `?buscar=${encodeURIComponent(prefijo)}&incluirInactivos=true`,
    );
    expect(nombresDe(todos.body)).toEqual([`${prefijo} A`, `${prefijo} b`, `${prefijo} c`]);
    expect((todos.body as { id: string; activo: boolean }[]).map((p) => [p.id, p.activo])).toEqual([
      [a.id, true],
      [b.id, false],
      [c.id, true],
    ]);
  });

  it('buscar no distingue mayúsculas ni tildes y también encuentra por el comienzo del RUC', async () => {
    const marca = randomUUID().slice(0, 8);
    const ruc = rucAleatorio();
    const creado = await proveedorOk(ctx, A().t.cajero, {
      nombre: `Panadería Ñandú ${marca}`,
      ruc,
    });
    for (const buscar of [
      `PANADERIA ñandu ${marca}`,
      `nandu ${marca.toUpperCase()}`,
      ruc.slice(0, 6),
    ]) {
      const res = await listarProveedoresCrudo(
        ctx,
        A().t.cajero,
        `?buscar=${encodeURIComponent(buscar)}`,
      );
      exigirEstado(res, 200, `buscar ${buscar}`);
      expect(
        (res.body as { id: string }[]).map((p) => p.id),
        buscar,
      ).toContain(creado.id);
    }
    const ninguno = await listarProveedoresCrudo(ctx, A().t.cajero, '?buscar=zzzz-no-existe-zzzz');
    expect(ninguno.body).toEqual([]);
  });

  it.each(['?incluirInactivos=1', '?buscar=', '?otro=1'])(
    'la consulta %s es un 400',
    async (consulta) => {
      esperarError(
        await listarProveedoresCrudo(ctx, A().t.cajero, consulta),
        400,
        'DATOS_INVALIDOS',
      );
    },
  );

  it('PATCH cambia el nombre, quita el RUC y el teléfono con null y desactiva', async () => {
    const creado = await proveedorOk(ctx, A().t.cajero, {
      ruc: rucAleatorio(),
      telefono: '987 654 321',
    });
    const id = creado.id as string;
    const nombre = nombreUnico('Nuevo');
    const res = await modificarProveedorOk(ctx, A().t.supervisor, id, {
      nombre,
      ruc: null,
      telefono: null,
      activo: false,
    });
    expect(res).toEqual({ id, nombre, ruc: null, telefono: null, activo: false });
    const fila = (await filasDeProveedor(A().empresaId, nombre))[0];
    expect(fila).toMatchObject({
      ruc: null,
      telefono: null,
      activo: false,
      nombre_normalizado: nombre.toLowerCase(),
      actualizado_por_usuario_id: A().personas.supervisor.id,
      creado_por_usuario_id: A().personas.cajero.id,
    });
    // Un RUC liberado puede usarlo otro proveedor.
    const ruc = creado.ruc as string;
    exigirEstado(
      await proveedorCrudo(ctx, A().t.cajero, { nombre: nombreUnico(), ruc }),
      201,
      'RUC liberado',
    );
    // Reactivar.
    expect((await modificarProveedorOk(ctx, A().t.supervisor, id, { activo: true })).activo).toBe(
      true,
    );
  });

  it('cambiar solo las mayúsculas del propio nombre no choca con él mismo', async () => {
    const creado = await proveedorOk(ctx, A().t.cajero, { nombre: nombreUnico('Mayusculas') });
    const nuevo = (creado.nombre as string).toUpperCase();
    const res = await modificarProveedorOk(ctx, A().t.cajero, creado.id as string, {
      nombre: nuevo,
    });
    expect(res.nombre).toBe(nuevo);
  });

  it('el nombre o el RUC de otro proveedor de la empresa es un 409 y no cambia nada', async () => {
    const uno = await proveedorOk(ctx, A().t.cajero, { ruc: rucAleatorio() });
    const otro = await proveedorOk(ctx, A().t.cajero, { ruc: rucAleatorio() });
    const id = otro.id as string;
    const porNombre = await modificarProveedorCrudo(ctx, A().t.cajero, id, {
      nombre: `  ${(uno.nombre as string).toUpperCase()} `,
    });
    esperarError(porNombre, 409, 'CONFLICTO');
    expect(porNombre.body.campos).toEqual([{ campo: 'nombre', mensaje: expect.any(String) }]);
    const porRuc = await modificarProveedorCrudo(ctx, A().t.cajero, id, { ruc: uno.ruc });
    esperarError(porRuc, 409, 'CONFLICTO');
    expect(porRuc.body.campos).toEqual([{ campo: 'ruc', mensaje: expect.any(String) }]);
    const sigue = await filasDeProveedor(A().empresaId, otro.nombre as string);
    expect(sigue[0]).toMatchObject({ ruc: otro.ruc, nombre: otro.nombre });
  });

  it('un cuerpo sin campos, con un RUC inválido o con un campo desconocido es un 400; un id inexistente, 404', async () => {
    const creado = await proveedorOk(ctx, A().t.cajero);
    const id = creado.id as string;
    esperarError(await modificarProveedorCrudo(ctx, A().t.cajero, id, {}), 400, 'DATOS_INVALIDOS');
    esperarError(
      await modificarProveedorCrudo(ctx, A().t.cajero, id, { ruc: '20123456780' }),
      400,
      'DATOS_INVALIDOS',
    );
    esperarError(
      await modificarProveedorCrudo(ctx, A().t.cajero, id, { id: randomUUID() }),
      400,
      'DATOS_INVALIDOS',
    );
    esperarError(
      await modificarProveedorCrudo(ctx, A().t.cajero, randomUUID(), { activo: false }),
      404,
      'NO_ENCONTRADO',
    );
    esperarError(
      await llamar(ctx, A().t.cajero, {
        metodo: 'patch',
        ruta: '/inventario/proveedores/no-es-uuid',
        cuerpo: { activo: false },
      }),
      400,
      'DATOS_INVALIDOS',
    );
  });

  it('dos cambios simultáneos del mismo proveedor se turnan y la auditoría guarda el antes exacto de cada uno', async () => {
    const creado = await proveedorOk(ctx, A().t.cajero, { telefono: '111 111 111' });
    const id = creado.id as string;
    const antes = new Set(
      (await auditoriaDe(admin, A().empresaId, 'modificar_proveedor')).map((f) => String(f.id)),
    );
    const telefonos = ['222 222 222', '333 333 333', '444 444 444', '555 555 555'];
    const respuestas = await Promise.all(
      telefonos.map((telefono) => modificarProveedorCrudo(ctx, A().t.cajero, id, { telefono })),
    );
    for (const r of respuestas) exigirEstado(r, 200, 'cambio simultáneo');
    const filas = (await auditoriaDe(admin, A().empresaId, 'modificar_proveedor')).filter(
      (f) => !antes.has(String(f.id)),
    );
    expect(filas).toHaveLength(4);
    // Cada "antes" es el "después" de otro cambio (una cadena sin saltos que empieza en el teléfono original).
    const despuesDe = new Map(
      filas.map((f) => [f.detalle.antes.telefono as string, f.detalle.despues.telefono as string]),
    );
    let actual = '111 111 111';
    const recorridos: string[] = [];
    while (despuesDe.has(actual)) {
      recorridos.push(actual);
      actual = despuesDe.get(actual)!;
    }
    expect(recorridos).toHaveLength(4);
    expect(new Set([...recorridos.slice(1), actual])).toEqual(new Set(telefonos));
  });
});

describe('criterio 65 · auditoría', () => {
  it('el antes y el después llevan nombre, RUC, teléfono y activo; el alta lleva antes null', async () => {
    const ruc = rucAleatorio();
    const creado = await proveedorOk(ctx, A().t.cajero, { ruc, telefono: '987 654 321' });
    const id = creado.id as string;
    const alta = (await auditoriaDe(admin, A().empresaId, 'crear_proveedor')).find(
      (f) => f.entidad_id === id,
    )!;
    expect(alta.detalle).toEqual({
      antes: null,
      despues: { nombre: creado.nombre, ruc, telefono: '987 654 321', activo: true },
    });
    await modificarProveedorOk(ctx, A().t.cajero, id, { ruc: null });
    const cambio = (await auditoriaDe(admin, A().empresaId, 'modificar_proveedor')).find(
      (f) => f.entidad_id === id,
    )!;
    expect(cambio.detalle).toEqual({
      antes: { nombre: creado.nombre, ruc, telefono: '987 654 321', activo: true },
      despues: { nombre: creado.nombre, ruc: null, telefono: '987 654 321', activo: true },
    });
  });
});

describe('rutas con id y nombres de otra empresa', () => {
  it('un proveedor de B en la ruta es un 404; el mismo nombre y RUC existen en A y en B', async () => {
    const B = mundo.B!;
    const ruc = rucAleatorio();
    const nombre = nombreUnico('Compartido');
    const enA = await proveedorOk(ctx, A().t.cajero, { nombre, ruc });
    const enB = await proveedorOk(ctx, B.t.cajero, { nombre, ruc });
    expect(enA.id).not.toBe(enB.id);
    esperarError(
      await modificarProveedorCrudo(ctx, A().t.cajero, enB.id as string, { activo: false }),
      404,
      'NO_ENCONTRADO',
    );
    expect(
      (await listarProveedoresCrudo(ctx, B.t.cajero, `?buscar=${encodeURIComponent(nombre)}`)).body,
    ).toEqual([enB]);
  });
});

// ------------------------------------------------------------------------------------------------
// Restricciones de la migración 202612060001 (filas escritas por SQL con un actor de prueba)
// ------------------------------------------------------------------------------------------------

describe('migración de compras · ingreso_mercaderia e ingreso_mercaderia_linea', () => {
  let proveedor: string;
  let otroProveedor: string;
  const huellaVacia = '\\x00';

  async function insertarIngreso(
    cliente: Client,
    campos: Partial<{
      id: string;
      proveedorId: string;
      tipo: string;
      numero: string | null;
      anuladoEn: string | null;
      motivo: string | null;
      anuladoPor: string | null;
    }> = {},
  ): Promise<string> {
    const id = campos.id ?? randomUUID();
    await cliente.query(
      `INSERT INTO ingreso_mercaderia
         (id, empresa_id, sucursal_id, proveedor_id, documento_tipo, documento_numero, fecha_documento,
          total, dia_operativo, huella_entrada, anulado_en, motivo_anulacion, anulado_por_usuario_id)
       VALUES ($1, $2, $3, $4, $5, $6, '2026-11-03', 10, '2026-11-03', $7, $8, $9, $10)`,
      [
        id,
        A().empresaId,
        A().S1,
        campos.proveedorId ?? proveedor,
        campos.tipo ?? 'FACTURA',
        campos.numero === undefined
          ? `F001-${randomUUID().slice(0, 8).toUpperCase()}`
          : campos.numero,
        huellaVacia,
        campos.anuladoEn ?? null,
        campos.motivo ?? null,
        campos.anuladoPor ?? null,
      ],
    );
    return id;
  }

  beforeAll(async () => {
    proveedor = (await proveedorOk(ctx, A().t.cajero)).id as string;
    otroProveedor = (await proveedorOk(ctx, A().t.cajero)).id as string;
  });

  const conActorDePrueba = <T>(fn: () => Promise<T>) => conActor(admin, fn, { confirmar: true });

  it('el mismo proveedor, tipo y número no se repiten entre ingresos no anulados; otro proveedor o tipo, sí; SIN_DOCUMENTO no se compara', async () => {
    const numero = `F777-${randomUUID().slice(0, 6).toUpperCase()}`;
    await conActorDePrueba(async () => {
      await insertarIngreso(admin, { numero });
    });
    const repetido = await errorDe(conActorDePrueba(() => insertarIngreso(admin, { numero })));
    expect(repetido.code).toBe('23505');
    expect(repetido.constraint).toBe('ingreso_mercaderia_documento_unico');
    await conActorDePrueba(async () => {
      await insertarIngreso(admin, { numero, proveedorId: otroProveedor });
      await insertarIngreso(admin, { numero, tipo: 'BOLETA' });
      await insertarIngreso(admin, { tipo: 'SIN_DOCUMENTO', numero: null });
      await insertarIngreso(admin, { tipo: 'SIN_DOCUMENTO', numero: null });
    });
  });

  it('un documento anulado queda libre para registrarse otra vez', async () => {
    const numero = `F888-${randomUUID().slice(0, 6).toUpperCase()}`;
    const id = await conActorDePrueba(() => insertarIngreso(admin, { numero }));
    await conActorDePrueba(async () => {
      await admin.query(
        `UPDATE ingreso_mercaderia SET anulado_en = now(), motivo_anulacion = 'Error', anulado_por_usuario_id = $2
          WHERE empresa_id = $3 AND id = $1`,
        [id, A().personas.supervisor.id, A().empresaId],
      );
    });
    await conActorDePrueba(async () => {
      await insertarIngreso(admin, { numero });
    });
  });

  it('SIN_DOCUMENTO prohíbe el número y los demás tipos lo exigen, en mayúsculas, dígitos y guiones', async () => {
    for (const [tipo, numero] of [
      ['SIN_DOCUMENTO', 'F001-1'],
      ['FACTURA', null],
      ['FACTURA', 'f001-1'],
      ['FACTURA', 'F001 1'],
      ['FACTURA', 'F'.repeat(31)],
      ['OTRO', 'F001-1'],
    ] as const) {
      const error = await errorDe(conActorDePrueba(() => insertarIngreso(admin, { tipo, numero })));
      expect(error.code, `${tipo} ${String(numero)}`).toBe('23514');
    }
  });

  it('un ingreso no se edita: solo se anula, una vez, y con el autor identificado', async () => {
    const id = await conActorDePrueba(() => insertarIngreso(admin));
    const actualizar = (sql: string, ...valores: unknown[]) =>
      conActorDePrueba(() =>
        admin.query(`UPDATE ingreso_mercaderia SET ${sql} WHERE empresa_id = $1 AND id = $2`, [
          A().empresaId,
          id,
          ...valores,
        ]),
      );
    for (const cambio of [
      'total = 11',
      "documento_numero = 'F999-1'",
      "observacion = 'x'",
      'sucursal_id = sucursal_id',
      `proveedor_id = '${otroProveedor}'`,
    ]) {
      if (cambio === 'sucursal_id = sucursal_id') {
        await actualizar(cambio); // sin cambio real: permitido
        continue;
      }
      const error = await errorDe(actualizar(cambio));
      expect(error.code, cambio).toBe('23514');
      expect(error.message, cambio).toMatch(/no se edita/);
    }
    // La fecha sin el motivo, o el motivo sin la fecha, no se aceptan.
    expect((await errorDe(actualizar('anulado_en = now()'))).code).toBe('23514');
    expect((await errorDe(actualizar("motivo_anulacion = 'x'"))).code).toBe('23514');
    // Anulado por un usuario de la empresa.
    await actualizar(
      "anulado_en = now(), motivo_anulacion = 'Duplicado', anulado_por_usuario_id = $3",
      A().personas.supervisor.id,
    );
    // Ya anulado: no se puede anular otra vez ni cambiar la anulación.
    const otraVez = await errorDe(actualizar("motivo_anulacion = 'Otro motivo'"));
    expect(otraVez.code).toBe('23514');
    expect(otraVez.message).toMatch(/ya está anulado/);
  });

  it('una anulación sin usuario solo se acepta con el superadministrador de una sesión de soporte', async () => {
    const id = await conActorDePrueba(() => insertarIngreso(admin));
    const anular = () =>
      admin.query(
        `UPDATE ingreso_mercaderia SET anulado_en = now(), motivo_anulacion = 'Soporte'
          WHERE empresa_id = $1 AND id = $2`,
        [A().empresaId, id],
      );
    // Con un actor de sistema y sin usuario: sin autor, la fila se rechaza.
    expect((await errorDe(conActorDePrueba(anular))).code).toBe('23514');
    // Con el superadministrador como actor: queda en la trazabilidad.
    await admin.query('BEGIN');
    try {
      await admin.query('SELECT fijar_contexto_actor(NULL, NULL, $1, NULL)', [mundo.e.sa.id]);
      await anular();
      const fila = await admin.query(
        `SELECT anulado_por_usuario_id, actualizado_por_superadministrador_id FROM ingreso_mercaderia
          WHERE empresa_id = $1 AND id = $2`,
        [A().empresaId, id],
      );
      expect(fila.rows).toEqual([
        { anulado_por_usuario_id: null, actualizado_por_superadministrador_id: mundo.e.sa.id },
      ]);
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  });

  it('una línea no repite el producto en su ingreso y exige cantidad de 1 a 99999 y costos no negativos', async () => {
    const id = await conActorDePrueba(() => insertarIngreso(admin));
    const linea = (
      producto: string,
      cantidad = 5,
      costoTotal = '10.00',
      costoUnitario = '2.000000',
    ) =>
      conActorDePrueba(() =>
        admin.query(
          `INSERT INTO ingreso_mercaderia_linea
             (empresa_id, ingreso_id, producto_id, posicion, cantidad, costo_total, costo_unitario)
           VALUES ($1, $2, $3, 0, $4, $5, $6)`,
          [A().empresaId, id, producto, cantidad, costoTotal, costoUnitario],
        ),
      );
    await linea(A().carta.gaseosa);
    expect((await errorDe(linea(A().carta.gaseosa))).constraint).toBe(
      'ingreso_mercaderia_linea_producto_unico',
    );
    await linea(A().carta.incaKola500, 99999, '0.00', '0.000000');
    for (const [cantidad, total, unitario] of [
      [0, '1.00', '1.000000'],
      [100000, '1.00', '1.000000'],
      [1, '-1.00', '1.000000'],
      [1, '1.00', '-1.000000'],
    ] as const) {
      expect(
        (await errorDe(linea(A().carta.cervezaPilsen, cantidad, total, unitario))).code,
        `${cantidad} ${total} ${unitario}`,
      ).toBe('23514');
    }
  });

  it('el proveedor y los productos de otra empresa no se aceptan (llave foránea compuesta)', async () => {
    const B = mundo.B!;
    const proveedorDeB = (await proveedorOk(ctx, B.t.cajero)).id as string;
    const error = await errorDe(
      conActorDePrueba(() => insertarIngreso(admin, { proveedorId: proveedorDeB })),
    );
    expect(error.code).toBe('23503');
    expect(error.constraint).toBe('ingreso_mercaderia_proveedor_fk');
  });
});
