import {
  MAXIMO_CANTIDAD_INGRESO,
  MAXIMO_LINEAS_INGRESO,
  alertasStockRespuestaSchema,
  ingresoMercaderiaRespuestaSchema,
  ingresosRespuestaSchema,
  proveedorEntradaSchema,
  proveedorRespuestaSchema,
  proveedoresRespuestaSchema,
  stockProductoSchema,
  type AlertaStock,
  type IngresoEntrada,
  type IngresoMercaderiaRespuesta,
  type IngresosRespuesta,
  type ProveedorEntrada,
  type ProveedorModificarEntrada,
  type ProveedorRespuesta,
  type StockProducto,
} from '@restaurante/contratos';
import {
  LIMITE_SALDO,
  TIPOS_DOCUMENTO_INGRESO,
  costoUnitarioDeLinea,
  sumarTotales,
  type TipoDocumentoIngreso,
} from '@restaurante/dominio/inventario';
import { api } from '../../lib/api';
import type { ExtraDeEscritura } from '../../lib/envios';
import { ErrorApi, erroresPorCampo } from '../../lib/errores';
import { formatearMonto, montoComoTexto } from '../../lib/monto';
import { paraBuscar, sumarDiasAFecha } from '../../lib/formato';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';
import { listarProductos } from '../carta/carta';
import { consultarStock } from './inventario';

/**
 * Compras y costo promedio (historia 007, entrega 7b): proveedores, ingresos de mercadería, mínimos y alertas. Toda cifra
 * de dinero llega y viaja como texto decimal; aquí no hay un solo número de coma flotante: los costos unitarios y totales
 * salen de las reglas de `@restaurante/dominio/inventario` (`costoUnitarioDeLinea`, `sumarTotales`).
 */

// --- Claves de consulta (cuelgan de `['inventario']`: `inventario.stock` e `inventario.alerta` las renuevan) -----------

export const CLAVES_COMPRAS = {
  proveedores: (inactivos: boolean) =>
    [...CLAVES_TIEMPO_REAL.inventario, 'proveedores', inactivos] as const,
  ingresos: (sucursalId: string) =>
    [...CLAVES_TIEMPO_REAL.inventario, 'ingresos', sucursalId] as const,
  ingreso: (id: string) => [...CLAVES_TIEMPO_REAL.inventario, 'ingreso', id] as const,
  alertas: (sucursalId: string) =>
    [...CLAVES_TIEMPO_REAL.inventario, 'alertas', sucursalId] as const,
  productosDeIngreso: (sucursalId: string, conStock: boolean) =>
    [...CLAVES_TIEMPO_REAL.inventario, 'productos-de-ingreso', sucursalId, conStock] as const,
};

// --- Consultas y escrituras ------------------------------------------------------------------------------------------

const conSenal = (senal?: AbortSignal) => (senal ? { senal } : {});

/** `GET /inventario/proveedores` (criterio 64): por nombre; por defecto solo los activos. */
export const consultarProveedores = (
  { incluirInactivos = false }: { incluirInactivos?: boolean } = {},
  senal?: AbortSignal,
) =>
  api.get(`/inventario/proveedores${incluirInactivos ? '?incluirInactivos=true' : ''}`, {
    esquema: proveedoresRespuestaSchema,
    ...conSenal(senal),
  });

/** `POST /inventario/proveedores` (criterio 63): 409 `CONFLICTO` con `campos` `nombre` y/o `ruc`. */
export const crearProveedor = (
  entrada: ProveedorEntrada,
  extra?: ExtraDeEscritura,
): Promise<ProveedorRespuesta> =>
  api.post('/inventario/proveedores', entrada, { esquema: proveedorRespuestaSchema, ...extra });

/** `PATCH /inventario/proveedores/:id` (criterio 64): `ruc` y `telefono` aceptan `null` para quitarlos. */
export const modificarProveedor = (
  id: string,
  entrada: ProveedorModificarEntrada,
  extra?: ExtraDeEscritura,
): Promise<ProveedorRespuesta> =>
  api.patch(`/inventario/proveedores/${id}`, entrada, {
    esquema: proveedorRespuestaSchema,
    ...extra,
  });

export interface FiltroDeIngresos {
  desde?: string;
  hasta?: string;
  proveedorId?: string;
  /** El `siguiente` de la página anterior, tal como llegó. */
  antesDe?: string | null;
  limite?: number;
}

/** `GET /inventario/ingresos` (criterio 75): del más nuevo al más viejo. */
export function consultarIngresos(
  { desde, hasta, proveedorId, antesDe, limite }: FiltroDeIngresos = {},
  senal?: AbortSignal,
): Promise<IngresosRespuesta> {
  const parametros = new URLSearchParams();
  if (desde) parametros.set('desde', desde);
  if (hasta) parametros.set('hasta', hasta);
  if (proveedorId) parametros.set('proveedorId', proveedorId);
  if (antesDe) parametros.set('antesDe', antesDe);
  if (limite) parametros.set('limite', String(limite));
  const consulta = parametros.toString();
  return api.get(`/inventario/ingresos${consulta ? `?${consulta}` : ''}`, {
    esquema: ingresosRespuestaSchema,
    ...conSenal(senal),
  });
}

/** `GET /inventario/ingresos/:id` (criterio 75). */
export const consultarIngreso = (id: string, senal?: AbortSignal) =>
  api.get(`/inventario/ingresos/${id}`, {
    esquema: ingresoMercaderiaRespuestaSchema,
    ...conSenal(senal),
  });

/** `POST /inventario/ingresos` (criterio 71): el `id` lo genera la PWA y se conserva en los reintentos. */
export const registrarIngreso = (
  entrada: IngresoEntrada,
  extra?: ExtraDeEscritura,
): Promise<IngresoMercaderiaRespuesta> =>
  api.post('/inventario/ingresos', entrada, {
    esquema: ingresoMercaderiaRespuestaSchema,
    ...extra,
  });

/** `POST /inventario/ingresos/:id/anulacion` (criterio 82). */
export const anularIngreso = (
  id: string,
  motivo: string,
  extra?: ExtraDeEscritura,
): Promise<IngresoMercaderiaRespuesta> =>
  api.post(
    `/inventario/ingresos/${id}/anulacion`,
    { motivo },
    { esquema: ingresoMercaderiaRespuestaSchema, ...extra },
  );

/** `PUT /inventario/productos/:id/minimo` (criterio 86): `null` quita el mínimo. */
export const fijarMinimo = (
  productoId: string,
  stockMinimo: number | null,
  extra?: ExtraDeEscritura,
): Promise<StockProducto> =>
  api.put(
    `/inventario/productos/${productoId}/minimo`,
    { stockMinimo },
    { esquema: stockProductoSchema, ...extra },
  );

/** `GET /inventario/alertas` (criterio 88): del que bajó hace más tiempo al más reciente. */
export const consultarAlertas = (senal?: AbortSignal) =>
  api.get('/inventario/alertas', {
    esquema: alertasStockRespuestaSchema,
    ...conSenal(senal),
  });

// --- Productos que se pueden recibir ---------------------------------------------------------------------------------

/** Un producto por unidades que se puede recibir: lo que el buscador de un ingreso necesita para mostrarlo. */
export interface ProductoDeIngreso {
  productoId: string;
  nombre: string;
  /** Segunda línea: familia y saldo, si quien registra puede ver el stock. */
  detalle: string | null;
}

/**
 * Los productos por unidades de la empresa (criterio 73). Quien ve el stock (Supervisor y Administrador) los toma de
 * `GET /inventario/stock`, que trae familia y saldo; el Cajero no ve el stock, así que los toma de la carta, que sí puede
 * leer (`EDITAR_CARTA`). Los productos dados de baja no se ofrecen.
 */
export async function consultarProductosDeIngreso(
  conStock: boolean,
  senal?: AbortSignal,
): Promise<ProductoDeIngreso[]> {
  if (conStock) {
    const stock = await consultarStock({ control: 'UNIDADES', buscar: '' }, senal);
    return stock.productos
      .filter((p) => p.activo && p.tipoControlStock === 'UNIDADES')
      .map((p) => ({
        productoId: p.productoId,
        nombre: p.nombre,
        detalle: `${p.familia.nombre} · ${textoDeSaldoCorto(p.saldo)}`,
      }));
  }
  const productos = await listarProductos(senal);
  return productos
    .filter((p) => p.activo && p.tipoControlStock === 'UNIDADES')
    .map((p) => ({ productoId: p.id, nombre: p.nombre, detalle: null }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-PE'));
}

const textoDeSaldoCorto = (saldo: number): string =>
  saldo < 0 ? `vendido de más: ${Math.abs(saldo)}` : saldo === 0 ? 'sin stock' : `hay ${saldo}`;

/** Los productos cuyo nombre contiene el texto (sin tildes ni mayúsculas), sin los que ya están en el ingreso. */
export function buscarProductos(
  productos: readonly ProductoDeIngreso[],
  texto: string,
  yaAgregados: ReadonlySet<string>,
  maximo = 8,
): ProductoDeIngreso[] {
  const buscado = paraBuscar(texto);
  return productos
    .filter((p) => !yaAgregados.has(p.productoId) && paraBuscar(p.nombre).includes(buscado))
    .slice(0, maximo);
}

/** Los proveedores cuyo nombre o RUC contiene el texto (sin tildes ni mayúsculas). */
export function buscarProveedores(
  proveedores: readonly ProveedorRespuesta[],
  texto: string,
): ProveedorRespuesta[] {
  const buscado = paraBuscar(texto);
  if (buscado === '') return [...proveedores];
  return proveedores.filter(
    (p) => paraBuscar(p.nombre).includes(buscado) || (p.ruc ?? '').includes(buscado),
  );
}

// --- Documento ---------------------------------------------------------------------------------------------------

export const ETIQUETA_DE_DOCUMENTO: Record<TipoDocumentoIngreso, string> = {
  FACTURA: 'Factura',
  BOLETA: 'Boleta',
  GUIA_REMISION: 'Guía de remisión',
  NOTA_VENTA: 'Nota de venta',
  SIN_DOCUMENTO: 'Sin documento',
};

export const TIPOS_DE_DOCUMENTO = TIPOS_DOCUMENTO_INGRESO;

/** "Factura F001-123", o "Sin documento". */
export function textoDeDocumento(documento: {
  tipo: TipoDocumentoIngreso;
  numero: string | null;
}): string {
  const tipo = ETIQUETA_DE_DOCUMENTO[documento.tipo];
  return documento.numero ? `${tipo} ${documento.numero}` : tipo;
}

/**
 * Lo que se escribe como número de documento, ya limpio: mayúsculas, dígitos y guiones, hasta 30 (criterio 72). Lo que
 * no sirve se descarta al escribir, así que lo que ve la persona es lo que viaja.
 */
export function limpiarNumeroDeDocumento(texto: string): string {
  return texto
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 30);
}

// --- El borrador de un ingreso ---------------------------------------------------------------------------------------

/** Una línea tal como se escribe: la cantidad y el costo siguen siendo texto hasta que se validan. */
export interface LineaDeBorrador {
  productoId: string;
  nombre: string;
  detalle: string | null;
  cantidad: string;
  /** Lo que se pagó por la línea, en soles ("60", "60.5"). */
  costoTotal: string;
}

export interface BorradorDeIngreso {
  proveedor: ProveedorRespuesta | null;
  tipo: TipoDocumentoIngreso;
  numero: string;
  fecha: string;
  observacion: string;
  lineas: LineaDeBorrador[];
}

export function borradorNuevo(hoy: string): BorradorDeIngreso {
  return { proveedor: null, tipo: 'FACTURA', numero: '', fecha: hoy, observacion: '', lineas: [] };
}

/** La línea con lo que significa lo escrito: el costo unitario sale de la regla del dominio, no de una división aquí. */
export interface LineaCalculada {
  cantidad: number | null;
  costoTotal: string | null;
  /** Con 6 decimales (`costoUnitarioDeLinea`), o `null` si falta la cantidad o el costo. */
  costoUnitario: string | null;
  /** Por qué no se puede registrar, dicho con palabras; `null` si está bien o aún falta escribir. */
  problema: string | null;
}

/** Cantidad entera de 1 a 99 999 escrita como texto, o `null` si no lo es. */
export function cantidadEscrita(texto: string): number | null {
  if (!/^\d{1,5}$/.test(texto)) return null;
  const cantidad = Number(texto);
  return cantidad >= 1 && cantidad <= MAXIMO_CANTIDAD_INGRESO ? cantidad : null;
}

export function calcularLinea(
  linea: Pick<LineaDeBorrador, 'cantidad' | 'costoTotal'>,
): LineaCalculada {
  const cantidad = cantidadEscrita(linea.cantidad);
  const costoTotal =
    linea.costoTotal.trim() === ''
      ? null
      : montoComoTexto(linea.costoTotal, { permitirCero: true });
  let problema: string | null = null;
  if (linea.cantidad !== '' && cantidad === null) {
    problema = `La cantidad va de 1 a ${MAXIMO_CANTIDAD_INGRESO.toLocaleString('en-US')}.`;
  } else if (linea.costoTotal.trim() !== '' && costoTotal === null) {
    problema = 'Escribe el costo en soles, con hasta 2 decimales.';
  }
  const costoUnitario =
    cantidad !== null && costoTotal !== null ? costoUnitarioDeLinea(costoTotal, cantidad) : null;
  return { cantidad, costoTotal, costoUnitario, problema };
}

/** La suma de lo pagado por las líneas completas, con 2 decimales (`sumarTotales`). `null` si no hay ninguna. */
export function totalDelBorrador(lineas: readonly LineaDeBorrador[]): string | null {
  const totales = lineas.flatMap((l) => {
    const c = calcularLinea(l);
    return c.cantidad !== null && c.costoTotal !== null ? [c.costoTotal] : [];
  });
  return totales.length === 0 ? null : sumarTotales(totales);
}

export type CampoDeIngreso = 'proveedor' | 'numero' | 'fecha' | 'lineas' | 'observacion';

export interface RevisionDeIngreso {
  /** Por campo del encabezado. */
  errores: Partial<Record<CampoDeIngreso, string>>;
  /** Por producto: lo que impide registrar esa línea. */
  erroresDeLinea: Record<string, string>;
  /** Lo que se manda, o `null` si algo falta. */
  entrada: Omit<IngresoEntrada, 'id'> | null;
}

/** Los mismos límites que la API (criterios 72 y 73), con lo que falta dicho en palabras. */
export function revisarBorrador(borrador: BorradorDeIngreso, hoy: string): RevisionDeIngreso {
  const errores: RevisionDeIngreso['errores'] = {};
  const erroresDeLinea: Record<string, string> = {};

  if (!borrador.proveedor) errores.proveedor = 'Elige o crea el proveedor.';
  if (borrador.tipo !== 'SIN_DOCUMENTO' && borrador.numero === '') {
    errores.numero = 'Escribe el número del documento.';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(borrador.fecha)) {
    errores.fecha = 'Elige la fecha del documento.';
  } else if (borrador.fecha > hoy) {
    errores.fecha = 'La fecha del documento no puede ser de un día que aún no llega.';
  } else if (borrador.fecha < sumarDiasAFecha(hoy, -366)) {
    errores.fecha = 'La fecha del documento es de hace más de un año.';
  }
  if (borrador.lineas.length === 0) errores.lineas = 'Agrega al menos un producto.';
  else if (borrador.lineas.length > MAXIMO_LINEAS_INGRESO) {
    errores.lineas = `Un ingreso lleva hasta ${MAXIMO_LINEAS_INGRESO} productos. Quita ${borrador.lineas.length - MAXIMO_LINEAS_INGRESO} para continuar.`;
  }
  const observacion = borrador.observacion.trim();
  if (observacion.length > 300) errores.observacion = 'La observación pasa de 300 letras.';

  const lineas: IngresoEntrada['lineas'] = [];
  for (const linea of borrador.lineas) {
    const c = calcularLinea(linea);
    if (c.problema) erroresDeLinea[linea.productoId] = c.problema;
    else if (c.cantidad === null)
      erroresDeLinea[linea.productoId] = 'Escribe la cantidad que llegó.';
    else if (c.costoTotal === null)
      erroresDeLinea[linea.productoId] = 'Escribe cuánto costó (0 si fue regalo).';
    else
      lineas.push({ productoId: linea.productoId, cantidad: c.cantidad, costoTotal: c.costoTotal });
  }

  const hayErrores = Object.keys(errores).length > 0 || Object.keys(erroresDeLinea).length > 0;
  if (hayErrores || !borrador.proveedor) return { errores, erroresDeLinea, entrada: null };
  return {
    errores,
    erroresDeLinea,
    entrada: {
      proveedorId: borrador.proveedor.id,
      documento:
        borrador.tipo === 'SIN_DOCUMENTO'
          ? { tipo: 'SIN_DOCUMENTO' }
          : { tipo: borrador.tipo, numero: borrador.numero },
      fechaDocumento: borrador.fecha,
      lineas,
      ...(observacion !== '' ? { observacion } : {}),
    },
  };
}

// --- Documento ya registrado ---------------------------------------------------------------------------------------

/** `true` si el error es el 409 de un documento repetido (criterio 72): `campos` en `documento.numero`. */
export function esDocumentoRepetido(error: unknown): boolean {
  return (
    error instanceof ErrorApi &&
    error.codigo === 'CONFLICTO' &&
    error.campos.some((c) => c.campo.startsWith('documento'))
  );
}

/**
 * Busca, entre los ingresos no anulados del proveedor, el que ya tiene ese tipo y número de documento (criterio 91): el
 * 409 no trae su id. Recorre hasta `PAGINAS_PARA_BUSCAR` páginas de 200 desde el día anterior al del documento: el filtro
 * `desde` es el día operativo del registro, y un ingreso hecho de madrugada, antes de la hora de corte, cae en el día
 * operativo de ayer aunque el documento lleve la fecha de hoy. Devuelve `null` si no lo encuentra (por ejemplo, es de otra sucursal).
 */
const PAGINAS_PARA_BUSCAR = 5;
export async function buscarIngresoDelDocumento(
  {
    proveedorId,
    tipo,
    numero,
    desde,
  }: { proveedorId: string; tipo: TipoDocumentoIngreso; numero: string; desde: string },
  senal?: AbortSignal,
): Promise<IngresoMercaderiaRespuesta | null> {
  let cursor: string | null = null;
  for (let pagina = 0; pagina < PAGINAS_PARA_BUSCAR; pagina++) {
    const respuesta: IngresosRespuesta = await consultarIngresos(
      { proveedorId, desde: sumarDiasAFecha(desde, -1), limite: 200, antesDe: cursor },
      senal,
    );
    const coincide = respuesta.ingresos.find(
      (i) =>
        i.anulacion === null &&
        i.proveedor.id === proveedorId &&
        i.documento.tipo === tipo &&
        (i.documento.numero ?? '') === numero,
    );
    if (coincide) return coincide;
    if (respuesta.siguiente === null) return null;
    cursor = respuesta.siguiente;
  }
  return null;
}

// --- Proveedores: validación y errores -------------------------------------------------------------------------------

export interface FormularioDeProveedor {
  nombre: string;
  ruc: string;
  telefono: string;
}

export type ErroresDeProveedor = Partial<Record<keyof FormularioDeProveedor, string>>;

const MENSAJE_DE_CAMPO_DE_PROVEEDOR: Record<keyof FormularioDeProveedor, string> = {
  nombre: 'Escribe el nombre del proveedor (hasta 120 letras).',
  ruc: 'El RUC no es válido: son 11 dígitos y empieza con 10, 15, 16, 17 o 20.',
  telefono: 'El teléfono lleva de 6 a 20 caracteres: dígitos, espacios y +.',
};

/** Revisa lo escrito con el mismo esquema que la API; devuelve lo que falla por campo y, si todo está bien, lo que se manda. */
export function revisarProveedor(formulario: FormularioDeProveedor): {
  errores: ErroresDeProveedor;
  entrada: ProveedorEntrada | null;
} {
  const nombre = formulario.nombre.trim().replace(/\s+/g, ' ');
  const ruc = formulario.ruc.trim();
  const telefono = formulario.telefono.trim();
  const entrada: ProveedorEntrada = {
    nombre,
    ...(ruc !== '' ? { ruc } : {}),
    ...(telefono !== '' ? { telefono } : {}),
  };
  const analizado = proveedorEntradaSchema.safeParse(entrada);
  if (analizado.success) return { errores: {}, entrada };
  const errores: ErroresDeProveedor = {};
  for (const problema of analizado.error.issues) {
    const campo = problema.path[0];
    if (campo === 'nombre' || campo === 'ruc' || campo === 'telefono') {
      errores[campo] ??= MENSAJE_DE_CAMPO_DE_PROVEEDOR[campo];
    }
  }
  return { errores, entrada: null };
}

/** Lo que dijo la API de un proveedor repetido (409 con `campos` `nombre` y/o `ruc`), por campo. */
export function erroresDeProveedorRepetido(error: unknown): ErroresDeProveedor {
  if (!(error instanceof ErrorApi) || error.codigo !== 'CONFLICTO') return {};
  const campos = erroresPorCampo(error);
  return {
    ...('nombre' in campos ? { nombre: 'Ya tienes un proveedor con ese nombre.' } : {}),
    ...('ruc' in campos ? { ruc: 'Ya tienes un proveedor con ese RUC.' } : {}),
  };
}

/** "RUC 20123456789 · 987 654 321", o lo que haya. */
export function datosDeProveedor(p: Pick<ProveedorRespuesta, 'ruc' | 'telefono'>): string | null {
  const partes = [p.ruc ? `RUC ${p.ruc}` : null, p.telefono].filter(Boolean);
  return partes.length > 0 ? partes.join(' · ') : null;
}

// --- Costos y alertas, dichos en palabras ----------------------------------------------------------------------------

/** "S/ 2.50" o "S/ 2.7727": el costo unitario o promedio con hasta 4 decimales y al menos 2; `—` si no hay. */
export function costoEnSoles(valor: string | null | undefined): string {
  if (valor === null || valor === undefined) return '—';
  const texto = formatearMonto(valor, { minDecimales: 2, maxDecimales: 4 });
  return texto === null ? '—' : `S/\u00a0${texto}`;
}

/** "S/ 1,234.50" (2 decimales); `—` si no hay. */
export function totalEnSoles(valor: string | null | undefined): string {
  if (valor === null || valor === undefined) return '—';
  const texto = formatearMonto(valor);
  return texto === null ? '—' : `S/\u00a0${texto}`;
}

/** "1 producto bajo su mínimo" / "3 productos bajo su mínimo" (criterio 90). */
export const textoDeProductosBajoMinimo = (cantidad: number): string =>
  `${cantidad === 1 ? '1 producto' : `${cantidad} productos`} bajo su mínimo`;

/** "quedan 3", "queda 1", "no queda ninguno" o "se vendió de más: −2". */
export function textoDeLoQueQueda(saldo: number): string {
  if (saldo > 1) return `quedan ${saldo}`;
  if (saldo === 1) return 'queda 1';
  if (saldo === 0) return 'no queda ninguno';
  return `se vendió de más: −${Math.abs(saldo)}`;
}

/** "Inca Kola 500 ml bajó de su mínimo: quedan 3, mínimo 12" (criterio 90). */
export const textoDeAlerta = (a: Pick<AlertaStock, 'nombre' | 'saldo' | 'stockMinimo'>): string =>
  `${a.nombre} bajó de su mínimo: ${textoDeLoQueQueda(a.saldo)}, mínimo ${a.stockMinimo}`;

/** El mínimo que se escribe: entero de 1 a `LIMITE_SALDO`, o `null` si el texto no sirve. */
export function minimoEscrito(texto: string): number | null {
  if (!/^\d{1,7}$/.test(texto)) return null;
  const minimo = Number(texto);
  return minimo >= 1 && minimo <= LIMITE_SALDO ? minimo : null;
}
