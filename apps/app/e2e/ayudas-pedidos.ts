import type { APIRequestContext } from '@playwright/test';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { fechaDeLima, llamarApi } from './ayudas';
import { crearEscenarioDeInventario, type EscenarioDeInventario } from './ayudas-inventario';
import { tokenPorApi } from './ayudas-caja';

/**
 * Preparación del E2E de "para llevar y delivery" (historia 008, entrega 8a, criterio 94). La empresa, las
 * personas, la carta (con la Hamburguesa clásica por porciones) y el mapa de mesas salen de las ayudas del
 * inventario; aquí se agrega el producto "Delivery", la carta web publicada y la configuración de delivery de
 * S1. Configurar, confirmar, rechazar, cobrar y cerrar los hace la persona desde la PWA; el cliente se simula
 * con las peticiones que haría su navegador a la API pública.
 */

export interface EscenarioDePedidos extends EscenarioDeInventario {
  empresaSlug: string;
  sucursalSlug: string;
  productoDeliveryId: string;
  /** Para cobrar un pedido confirmado (006): "Caja 1" ya tiene su serie de boletas. */
  cajaNombre: string;
}

/**
 * Publica la carta web de S1, crea el producto "Delivery" (simple, sin estación, sin control de stock) y
 * configura delivery (recibe pedidos, recojo y envío, costo a coordinar, el producto de envío, dos formas de
 * pago) con las rutas públicas de la API, como pide la fase B de 008. El horario y el WhatsApp de la sucursal
 * los deja la propia prueba (dependen de la hora en que corre).
 */
export async function crearEscenarioDePedidos(
  request: APIRequestContext,
): Promise<EscenarioDePedidos> {
  const e = await crearEscenarioDeInventario(request);
  const token = await tokenPorApi(request, e.administrador);
  // El Administrador tiene varias sucursales: las rutas con módulo (cargas, cajas) exigen elegir una activa.
  const elegida = await llamarApi(request, '/sesion/sucursal', {
    metodo: 'PUT',
    token,
    cuerpo: { sucursalId: e.s1.id },
  });
  expect(elegida.estado, 'elegir S1 como sucursal activa').toBe(200);
  const sufijo = e.administrador.usuario.split('.').pop() ?? Date.now().toString(36);
  const empresaSlug = `e2e-pedidos-${sufijo}`;
  const sucursalSlug = 'miraflores';

  const carta = await llamarApi(request, '/carta-web', {
    metodo: 'PUT',
    token,
    cuerpo: { nombre: 'Sabor E2E', slug: empresaSlug, colorPrincipal: '#1D4A9E' },
  });
  expect(carta.estado, 'PUT /carta-web').toBe(200);
  const sucursalWeb = await llamarApi(request, `/carta-web/sucursales/${e.s1.id}`, {
    metodo: 'PUT',
    token,
    cuerpo: { slug: sucursalSlug, publicada: true },
  });
  expect(sucursalWeb.estado, 'PUT /carta-web/sucursales/:id').toBe(200);

  const familias = await llamarApi<{ id: string; nombre: string }[]>(request, '/carta/familias', {
    token,
  });
  const otros = familias.cuerpo.find((f) => f.nombre === 'Fondos') ?? familias.cuerpo[0];
  const producto = await llamarApi<{ id: string }>(request, '/carta/productos', {
    metodo: 'POST',
    token,
    idempotente: true,
    cuerpo: {
      tipo: 'SIMPLE',
      nombre: 'Delivery',
      familiaId: otros!.id,
      estacionId: null,
      seVendeSolo: false,
      tipoControlStock: 'SIN_CONTROL',
    },
  });
  expect(producto.estado, 'alta del producto Delivery').toBe(201);

  // El horario cubre todo el día de hoy en Lima (00:00 a 23:59), sin importar a qué hora corre la prueba.
  // `dia` va de 1 (lunes) a 7 (domingo); `Intl` con `weekday: 'short'` da "Mon".."Sun".
  const nombreCorto = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Lima',
    weekday: 'short',
  }).format(new Date());
  const ORDEN_DIAS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hoyLima = ORDEN_DIAS.indexOf(nombreCorto) + 1;
  const sucursalAjustada = await llamarApi(request, `/sucursales/${e.s1.id}`, {
    metodo: 'PATCH',
    token,
    cuerpo: {
      whatsapp: '+51987111000',
      horario: [{ dia: hoyLima, desde: '00:00', hasta: '23:59' }],
    },
  });
  expect(sucursalAjustada.estado, 'PATCH /sucursales/:id (whatsapp y horario)').toBe(200);

  // El Administrador activa delivery, elige el producto de envío y formas de pago desde la propia PWA (es lo
  // que prueba el E2E, criterio 94); aquí solo queda listo lo que no es parte de esa pantalla.

  // 4 porciones de Hamburguesa clásica: hay dos pedidos confirmados que la consumen (007) y, al final, uno
  // pendiente que la pide pero no llega a confirmarse (solo se valida que esté disponible al crearlo).
  const carga = await llamarApi(request, '/inventario/cargas', {
    metodo: 'POST',
    token,
    idempotente: true,
    cuerpo: { id: randomUUID(), lineas: [{ productoId: e.hamburguesaId, cantidad: 4 }] },
  });
  expect(carga.estado, 'carga de porciones').toBe(201);

  // Lo mínimo para cobrar (006): la tasa de IGV del emisor y una caja con su serie de boletas.
  const emisores = await llamarApi<{ id: string }[]>(request, '/emisores', { token });
  expect(emisores.estado, 'GET /emisores').toBe(200);
  const tasa = await llamarApi(
    request,
    `/emisores/${emisores.cuerpo[0]!.id}/tasas-igv/${fechaDeLima(-30)}`,
    {
      metodo: 'PUT',
      token,
      idempotente: true,
      cuerpo: { tasa: '18' },
    },
  );
  expect(tasa.estado, 'tasa de IGV').toBe(200);
  const cajaNombre = 'Caja 1';
  const caja = await llamarApi<{ id: string }>(request, `/sucursales/${e.s1.id}/cajas`, {
    metodo: 'POST',
    token,
    idempotente: true,
    cuerpo: { nombre: cajaNombre },
  });
  expect(caja.estado, 'alta de Caja 1').toBe(201);
  const serie = await llamarApi(
    request,
    `/sucursales/${e.s1.id}/cajas/${caja.cuerpo.id}/series/BOLETA`,
    {
      metodo: 'PUT',
      token,
      idempotente: true,
      cuerpo: { serie: 'B001' },
    },
  );
  expect(serie.estado, 'serie de boletas').toBe(200);

  await llamarApi(request, '/sesion', { metodo: 'DELETE', token });
  return { ...e, empresaSlug, sucursalSlug, productoDeliveryId: producto.cuerpo.id, cajaNombre };
}

// --- El cliente simulado (API pública) ----------------------------------------------------------------

export interface PedidoWebRespuesta {
  id: string;
  numero: number;
  tipo: string;
  estado: string;
  total: string;
  whatsapp: { url: string };
}

/** `GET /publico/cartas/:empresaSlug/:sucursalSlug` (para conseguir el id público de un producto). */
export async function productosPublicos(
  request: APIRequestContext,
  e: Pick<EscenarioDePedidos, 'empresaSlug' | 'sucursalSlug'>,
): Promise<Record<string, string>> {
  const r = await llamarApi<{ familias: { productos: { id: string; nombre: string }[] }[] }>(
    request,
    `/publico/cartas/${e.empresaSlug}/${e.sucursalSlug}`,
  );
  expect(r.estado, 'GET de la carta pública').toBe(200);
  const mapa: Record<string, string> = {};
  for (const producto of r.cuerpo.familias.flatMap((f) => f.productos))
    mapa[producto.nombre] = producto.id;
  return mapa;
}

/** El cliente simulado crea un pedido delivery (por defecto) o para recoger. */
export async function crearPedidoWeb(
  request: APIRequestContext,
  e: Pick<EscenarioDePedidos, 'empresaSlug' | 'sucursalSlug'>,
  datos: {
    tipo?: 'RECOJO' | 'ENVIO';
    productoId: string;
    cantidad: number;
    nombre: string;
    telefono: string;
    direccion?: string;
    referencia?: string;
  },
): Promise<{ estado: number; cuerpo: PedidoWebRespuesta }> {
  const tipo = datos.tipo ?? 'ENVIO';
  const cuerpo = {
    id: randomUUID(),
    tipo,
    lineas: [{ productoId: datos.productoId, modificadorIds: [], cantidad: datos.cantidad }],
    cliente: { nombre: datos.nombre, telefono: datos.telefono },
    ...(tipo === 'ENVIO'
      ? {
          entrega: {
            direccion: datos.direccion ?? 'Av. Larco 345',
            referencia: datos.referencia ?? 'Frente al parque',
          },
        }
      : {}),
    pago: { forma: 'EFECTIVO' },
    consentimiento: true,
  };
  return llamarApi<PedidoWebRespuesta>(
    request,
    `/publico/cartas/${e.empresaSlug}/${e.sucursalSlug}/pedidos`,
    { metodo: 'POST', cuerpo },
  );
}
