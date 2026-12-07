// Historia 009, entrega 9b (ronda 1 de ataque, O6; no protegida) · la PWA lee el nombre del archivo de la exportación en la
// cabecera `Content-Disposition`; un navegador de otro origen solo la ve si la API la expone en las rutas con sesión.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { arrancar, type AppDePrueba } from '../acceso/fabrica-plataforma';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const ORIGEN = 'http://localhost:5173';

let ctx: AppDePrueba;

beforeAll(async () => {
  ctx = await arrancar({ inicio: '2026-12-07T10:00:00-05:00' });
});
afterAll(async () => {
  await ctx?.cerrar();
});

const expuestas = (cabecera: unknown): string[] =>
  String(cabecera ?? '')
    .split(',')
    .map((c) => c.trim().toLowerCase());

describe('CORS de las rutas con sesión (O6)', () => {
  it('expone Content-Disposition en la exportación, junto con las que ya exponía', async () => {
    const res = await ctx
      .http()
      .get('/reportes/comprobantes/exportacion')
      .set('Origin', ORIGEN);
    const lista = expuestas(res.headers['access-control-expose-headers']);
    expect(lista).toContain('content-disposition');
    for (const previa of ['retry-after', 'date', 'etag']) expect(lista).toContain(previa);
  });

  it('un origen ajeno no recibe permiso ni cabeceras expuestas', async () => {
    const res = await ctx
      .http()
      .get('/reportes/comprobantes/exportacion')
      .set('Origin', 'https://sitio-ajeno.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
