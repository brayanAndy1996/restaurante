// spec: 009-reportes (pruebas protegidas)
//
// Ronda 1 de ataque adversarial de 9a, falla F3 (009, criterio 38): lectura confirmada. "`totales` y `usuarios` se
// calculan con los mismos filtros salvo `tipo` y `usuarioId` respectivamente, para que la pantalla pueda cambiar de filtro
// sin perder las cifras":
// - `totales` aplica todos los filtros salvo `tipo` (por lo tanto **respeta `usuarioId`**);
// - `usuarios` aplica todos los filtros salvo `usuarioId` (por lo tanto **respeta `tipo`**): son las personas que aparecen
//   como solicitante o autorizador de los eventos de esos tipos, en el rango y las sucursales del filtro.
//
// Escenario: Ana anula 1 Lomo con la clave de Carlos (ANULACION_ITEM, 28.00); el Supervisor aplica un descuento por cuenta
// sin clave (DESCUENTO, sin autorizador). Con `?tipo=DESCUENTO`, `usuarios` trae solo al Supervisor.
//
// Lecturas de la especificación:
// - `usuarios` va por nombre y trae a cada persona una sola vez; con un tipo sin eventos, `usuarios` queda vacío.
// - El monto del descuento no se afirma aquí (lo cubre `control.spec.ts`); los `totales` se comparan entre sí.
// - La aserción de `control.spec.ts` que decía lo contrario (que `usuarios` no cambia con `tipo`) se corrigió allí.
import { randomUUID } from 'node:crypto';
import { reporteControlSchema, type ReporteControl } from '@restaurante/contratos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  anularItem,
  cerrarAdmin,
  claveDe,
  DIA,
  escribir,
  exigirEstado,
  leer,
  Mundo,
  pedir,
  RUTAS_9A,
  type Consulta,
} from './fabrica-reportes';

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

let m: Mundo;
let ana: { id: string; nombre: string };
let carlos: { id: string; nombre: string };
let supervisor: { id: string; nombre: string };

beforeAll(async () => {
  m = await Mundo.crear();
  const tokenAna = await m.tok('A', 'ana', 'S1');
  const tokenSupervisor = await m.tok('A', 'supervisor', 'S1');

  // Ana anula 1 Lomo con la clave de Carlos.
  const c1 = await m.cuentaC('A', 'S1', tokenAna);
  const clave = await claveDe(m, 'A', tokenAna, 'carlos', 'ANULAR_ITEM_ENVIADO');
  exigirEstado(
    await anularItem(m, tokenAna, c1.ordenId, c1.item.lomo!, {
      autorizacion: clave,
      motivo: 'Cliente se retiró',
    }),
    201,
    'Anular con clave (004, criterio 35)',
  );
  // El Supervisor aplica un descuento por cuenta sin clave.
  const c2 = await m.cuentaC('A', 'S1', tokenAna);
  exigirEstado(
    await escribir(m.ctx, tokenSupervisor, 'post', `/cuentas/${c2.ordenId}/descuentos`, {
      id: randomUUID(),
      itemId: null,
      tipo: 'PORCENTAJE',
      valor: '5.00',
      motivo: 'Descuento de la casa',
    }),
    201,
    'Descuento por cuenta (006, criterio 39)',
  );

  const todos = await control('supervisor', DIA);
  const anulacion = todos.eventos.find((e) => e.tipo === 'ANULACION_ITEM')!;
  const descuento = todos.eventos.find((e) => e.tipo === 'DESCUENTO')!;
  expect(anulacion.solicitante.tipo).toBe('PERSONA');
  expect(descuento.solicitante.tipo).toBe('PERSONA');
  if (anulacion.solicitante.tipo === 'PERSONA') {
    ana = { id: anulacion.solicitante.id, nombre: anulacion.solicitante.nombre };
  }
  carlos = { id: anulacion.autorizadoPor!.id, nombre: anulacion.autorizadoPor!.nombre };
  if (descuento.solicitante.tipo === 'PERSONA') {
    supervisor = { id: descuento.solicitante.id, nombre: descuento.solicitante.nombre };
  }
});

afterAll(async () => {
  await m?.cerrar();
  await cerrarAdmin();
});

async function control(quien: string, consulta: Consulta): Promise<ReporteControl> {
  const res = await pedir(m.ctx, await m.tok('A', quien, 'S1'), RUTAS_9A.control, consulta);
  return leer(res, reporteControlSchema, `GET ${RUTAS_9A.control}`);
}

/** Las personas por nombre, como las debe devolver `usuarios`. */
const porNombre = (...personas: Array<{ id: string; nombre: string }>) =>
  [...personas].sort((a, b) => a.nombre.localeCompare(b.nombre));

describe.each([
  ['Supervisor', 'supervisor'],
  ['Administrador', 'admin'],
] as const)(
  'F3 · criterio 38 · `usuarios` respeta `tipo` y `totales` no · %s',
  (_nombre, quien) => {
    it('el escenario trae a Ana, Carlos y al Supervisor, por nombre y cada uno una vez', async () => {
      expect(new Set([ana.id, carlos.id, supervisor.id]).size).toBe(3);
      const r = await control(quien, DIA);
      expect(r.usuarios).toEqual(porNombre(ana, carlos, supervisor));
      expect(r.eventos.map((e) => e.tipo).sort()).toEqual(['ANULACION_ITEM', 'DESCUENTO']);
    });

    it('?tipo=DESCUENTO: usuarios trae solo al Supervisor (quien aplicó el descuento) y los totales siguen mostrando la anulación', async () => {
      const sinFiltro = await control(quien, DIA);
      const r = await control(quien, { ...DIA, tipo: 'DESCUENTO' });
      expect(r.eventos.map((e) => e.tipo)).toEqual(['DESCUENTO']);
      expect(r.usuarios).toEqual([supervisor]);
      expect(r.totales).toEqual(sinFiltro.totales);
      expect(r.totales.find((t) => t.tipo === 'ANULACION_ITEM')).toEqual({
        tipo: 'ANULACION_ITEM',
        cantidad: 1,
        monto: '28.00',
      });
    });

    it('?tipo=ANULACION_ITEM: usuarios trae a Ana (solicitante) y a Carlos (autorizador), y no al Supervisor', async () => {
      const r = await control(quien, { ...DIA, tipo: 'ANULACION_ITEM' });
      expect(r.eventos.map((e) => e.tipo)).toEqual(['ANULACION_ITEM']);
      expect(r.usuarios).toEqual(porNombre(ana, carlos));
    });

    it('varios tipos (repetidos) suman las personas de todos ellos', async () => {
      const r = await control(quien, { ...DIA, tipo: ['DESCUENTO', 'ANULACION_ITEM'] });
      expect(r.usuarios).toEqual(porNombre(ana, carlos, supervisor));
    });

    it('un tipo sin eventos deja usuarios y eventos vacíos y los totales intactos', async () => {
      const sinFiltro = await control(quien, DIA);
      const r = await control(quien, { ...DIA, tipo: 'CORTESIA' });
      expect(r.eventos).toEqual([]);
      expect(r.usuarios).toEqual([]);
      expect(r.siguiente).toBeNull();
      expect(r.totales).toEqual(sinFiltro.totales);
    });

    it('?usuarioId=Ana: los eventos y los totales son de Ana, pero usuarios sigue trayendo a todos (usuarioId no lo filtra)', async () => {
      const sinFiltro = await control(quien, DIA);
      const r = await control(quien, { ...DIA, usuarioId: ana.id });
      expect(r.eventos.map((e) => e.tipo)).toEqual(['ANULACION_ITEM']);
      expect(r.usuarios).toEqual(sinFiltro.usuarios);
      expect(r.totales.find((t) => t.tipo === 'ANULACION_ITEM')).toEqual({
        tipo: 'ANULACION_ITEM',
        cantidad: 1,
        monto: '28.00',
      });
      expect(r.totales.find((t) => t.tipo === 'DESCUENTO')).toEqual({
        tipo: 'DESCUENTO',
        cantidad: 0,
        monto: '0.00',
      });
    });

    it('?usuarioId=Carlos (autorizador) deja la anulación que autorizó', async () => {
      const r = await control(quien, { ...DIA, usuarioId: carlos.id });
      expect(r.eventos.map((e) => e.tipo)).toEqual(['ANULACION_ITEM']);
      expect(r.usuarios).toEqual(porNombre(ana, carlos, supervisor));
    });

    it('?usuarioId=Ana y ?tipo=DESCUENTO juntos: sin eventos; usuarios respeta el tipo (solo el Supervisor) y los totales respetan al usuario y no al tipo', async () => {
      const deAna = await control(quien, { ...DIA, usuarioId: ana.id });
      const r = await control(quien, { ...DIA, usuarioId: ana.id, tipo: 'DESCUENTO' });
      expect(r.eventos).toEqual([]);
      expect(r.siguiente).toBeNull();
      expect(r.usuarios).toEqual([supervisor]);
      expect(r.totales).toEqual(deAna.totales);
    });
  },
);
