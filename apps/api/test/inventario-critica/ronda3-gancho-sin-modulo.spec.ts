// spec: 007-inventario (pruebas protegidas)
//
// Ronda 3 de ataque adversarial contra 7a (ruta crítica P2), falla 2 (criterio 10): el gancho del `PATCH` de `tipoControlStock`
// (registrar el cierre vencido y limpiar el día del saldo, decisiones de las rondas 1 y 2) no debe tocar nada en una sucursal sin
// el módulo `INVENTARIO`. Plan, "Decisiones tras la ronda 3": sin el módulo "el stock guardado no cambia" y, al volver el
// módulo, rige con los saldos que había; la fila queda exactamente como estaba (como hace el barrido) y el cierre que corresponda
// se resuelve cuando el módulo vuelva a estar activo y algo toque la fila.
// Hoy falla: el `PATCH` registra la MERMA del cierre vencido (y limpia el día del saldo) aunque la sucursal no tenga el módulo.
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEnCarta, modificarEnCarta, simpleNuevo } from '../salon-critica/fabrica-p2';
import { abrirCliente } from '../utilidades';
import {
  ajustarOk,
  arrancarInventario,
  cambiarPlan,
  cargarOk,
  crearMundo,
  fallasDelKardex,
  filaDeStock,
  huella,
  kardexDe,
  saldoDe,
  TODOS_LOS_MODULOS,
  type AppInventario,
  type FilaKardex,
  type Mundo,
  type MundoEmpresa,
} from './fabrica-inventario';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let ctx: AppInventario;
let admin: Client;
let mundo: Mundo;
const A = (): MundoEmpresa => mundo.A;
const c = () => A().carta;

beforeAll(async () => {
  admin = await abrirCliente('admin');
  ctx = await arrancarInventario({ puerto: 'real', poolMax: 5 });
  mundo = await crearMundo(ctx);
});
afterAll(async () => {
  await ctx?.cerrar();
  await admin?.end();
});

/** El superadministrador abre una sesión nueva: el reloj de la prueba se mueve días y la anterior expira. */
async function renovarSuperadmin(): Promise<void> {
  const { usuario, contrasena } = mundo.e.sa;
  const res = await ctx.http().post('/plataforma/sesiones').send({ usuario, contrasena });
  expect(res.status, res.text).toBe(201);
  mundo.e.sa.token = res.body.token as string;
}

const forma = (f: FilaKardex) => [f.tipo, f.cantidad, f.saldo, f.origen, f.dia_operativo] as const;

describe('falla 2 · el PATCH de tipoControlStock no toca el stock de una sucursal sin el módulo INVENTARIO', () => {
  it.each([
    { tipo: 'UNIDADES' as const, dia: '2026-11-03', siguiente: '2026-11-04' },
    { tipo: 'SIN_CONTROL' as const, dia: '2026-11-05', siguiente: '2026-11-06' },
  ])(
    'una porción con carga y cierre vencido, sin el módulo, pasa a $tipo: el saldo y el día del saldo quedan como estaban, sin MERMA de cierre; al volver el módulo una operación normal sigue cuadrando',
    async ({ tipo, dia, siguiente }) => {
      ctx.reloj.fijar(`${dia}T10:00:00-05:00`);
      await A().refrescarSesiones();
      const p = await crearEnCarta(
        ctx,
        A().t.admin,
        '/carta/productos',
        simpleNuevo(c(), {
          nombre: `Sin módulo ${randomUUID().slice(0, 8)}`,
          precio: '3.00',
          tipoControlStock: 'PORCIONES',
        }),
      );
      await cargarOk(ctx, A().t.cocina, [{ productoId: p.id, cantidad: 5 }]);
      const antesFila = await filaDeStock(admin, A().S1, p.id);
      expect(antesFila).toMatchObject({ saldo: 5, dia_saldo: dia });

      // Se apaga el módulo y pasa la hora de corte: el cierre del día de la carga ya estaría vencido.
      let moduloApagado = true;
      try {
        await renovarSuperadmin();
        await cambiarPlan(
          mundo,
          'A',
          A().S1,
          TODOS_LOS_MODULOS.filter((x) => x !== 'INVENTARIO'),
        );
        ctx.reloj.fijar(`${siguiente}T05:30:00-05:00`);
        await A().refrescarSesiones();
        const huellaAntes = await huella(admin, A().empresaId);
        await modificarEnCarta(ctx, A().t.admin, `/carta/productos/${p.id}`, {
          tipoControlStock: tipo,
        });

        // La fila queda exactamente como estaba: el saldo, el día del saldo y el último movimiento; ningún movimiento nuevo.
        expect(await filaDeStock(admin, A().S1, p.id)).toEqual(antesFila);
        expect(await saldoDe(admin, A().S1, p.id)).toBe(5);
        const kardex = await kardexDe(admin, A().S1, p.id);
        expect(kardex.map(forma)).toEqual([['CARGA', 5, 5, 'CARGA', dia]]);
        expect(kardex.filter((f) => f.origen === 'CIERRE_DIA')).toEqual([]);
        expect(await huella(admin, A().empresaId)).toMatchObject({
          movimiento_kardex: huellaAntes.movimiento_kardex,
          operacion_stock: huellaAntes.operacion_stock,
          stock: huellaAntes.stock,
        });

        // Vuelve el módulo y una operación normal resuelve la fila con el tipo vigente: el kardex cuadra y la fila ya no guarda
        // un día de saldo (no es una porción).
        await renovarSuperadmin();
        await cambiarPlan(mundo, 'A', A().S1, TODOS_LOS_MODULOS);
        moduloApagado = false;
        if (tipo === 'UNIDADES') {
          await ajustarOk(
            ctx,
            A().t.supervisor,
            [{ productoId: p.id, cantidadContada: 4 }],
            'Conteo',
          );
          expect(await saldoDe(admin, A().S1, p.id)).toBe(4);
          expect((await filaDeStock(admin, A().S1, p.id))?.dia_saldo).toBeNull();
          expect((await kardexDe(admin, A().S1, p.id)).at(-1)).toMatchObject({
            tipo: 'AJUSTE',
            saldo: 4,
          });
        } else {
          // Sin control solo se cierra a cero (ronda 2).
          await ajustarOk(
            ctx,
            A().t.supervisor,
            [{ productoId: p.id, cantidadContada: 0 }],
            'Cierre',
          );
          expect(await saldoDe(admin, A().S1, p.id)).toBe(0);
        }
      } finally {
        // Aunque una aserción falle, el módulo vuelve para no contaminar las demás pruebas.
        if (moduloApagado) {
          await renovarSuperadmin();
          await cambiarPlan(mundo, 'A', A().S1, TODOS_LOS_MODULOS);
        }
      }
      expect(await fallasDelKardex(admin, A().empresaId)).toEqual([]);
    },
  );
});
