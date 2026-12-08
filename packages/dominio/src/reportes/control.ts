/**
 * Reporte de control (historia 009, criterios 33 a 36): los siete tipos de evento que salen de la auditoría y las
 * funciones puras que leen su `detalle`. La auditoría es inmutable y guarda el monto y los datos del momento del evento:
 * el reporte no recalcula nada. Las funciones de lectura son tolerantes con las filas viejas: si falta un campo del
 * `detalle` devuelven `null`.
 */

/** Los tipos de evento del reporte de control, en el orden de `totales` (criterio 36). */
export const TIPOS_EVENTO_CONTROL = [
  'ANULACION_ITEM',
  'ANULACION_ORDEN',
  'DESCUENTO',
  'DESCUENTO_QUITADO',
  'CORTESIA',
  'CORTESIA_QUITADA',
  'NOTA_CREDITO',
] as const;
export type TipoEventoControl = (typeof TIPOS_EVENTO_CONTROL)[number];

/** Las acciones de auditoría que cuentan como eventos de control, en el mismo orden que `TIPOS_EVENTO_CONTROL`. */
export const ACCIONES_DE_CONTROL = [
  'anular_item',
  'anular_orden',
  'aplicar_descuento',
  'quitar_descuento',
  'aplicar_cortesia',
  'quitar_cortesia',
  'emitir_nota_credito',
] as const;
export type AccionDeControl = (typeof ACCIONES_DE_CONTROL)[number];

const TIPO_POR_ACCION: Readonly<Record<AccionDeControl, TipoEventoControl>> = {
  anular_item: 'ANULACION_ITEM',
  anular_orden: 'ANULACION_ORDEN',
  aplicar_descuento: 'DESCUENTO',
  quitar_descuento: 'DESCUENTO_QUITADO',
  aplicar_cortesia: 'CORTESIA',
  quitar_cortesia: 'CORTESIA_QUITADA',
  emitir_nota_credito: 'NOTA_CREDITO',
};

const ACCION_POR_TIPO: Readonly<Record<TipoEventoControl, AccionDeControl>> = {
  ANULACION_ITEM: 'anular_item',
  ANULACION_ORDEN: 'anular_orden',
  DESCUENTO: 'aplicar_descuento',
  DESCUENTO_QUITADO: 'quitar_descuento',
  CORTESIA: 'aplicar_cortesia',
  CORTESIA_QUITADA: 'quitar_cortesia',
  NOTA_CREDITO: 'emitir_nota_credito',
};

/** `true` si la acción de auditoría es una de las siete de control. */
export function esAccionDeControl(accion: string): accion is AccionDeControl {
  return Object.prototype.hasOwnProperty.call(TIPO_POR_ACCION, accion);
}

/** El tipo de evento de una acción de auditoría, o `null` si la acción no es de control. */
export function tipoDeAccion(accion: string): TipoEventoControl | null {
  return esAccionDeControl(accion) ? TIPO_POR_ACCION[accion] : null;
}

/** La acción de auditoría de un tipo de evento. */
export function accionDeTipo(tipo: TipoEventoControl): AccionDeControl {
  return ACCION_POR_TIPO[tipo];
}

/** Las acciones de auditoría de unos tipos (sin repetir, en el orden de `TIPOS_EVENTO_CONTROL`). */
export function accionesDeTipos(tipos: readonly TipoEventoControl[]): AccionDeControl[] {
  const pedidos = new Set(tipos);
  return TIPOS_EVENTO_CONTROL.filter((tipo) => pedidos.has(tipo)).map(
    (tipo) => ACCION_POR_TIPO[tipo],
  );
}

type Detalle = Record<string, unknown>;

function comoObjeto(detalle: unknown): Detalle | null {
  return typeof detalle === 'object' && detalle !== null && !Array.isArray(detalle)
    ? (detalle as Detalle)
    : null;
}

/**
 * El campo del `detalle` de la auditoría donde cada acción guarda su monto (criterio 36). Es la única correspondencia:
 * `montoDeDetalle` la lee y la API arma con ella la suma en SQL de `totales`, así las dos no pueden diferir.
 */
export const CAMPO_DE_MONTO_POR_ACCION: Readonly<Record<AccionDeControl, string>> = {
  anular_item: 'totalAnulado',
  anular_orden: 'totalAnulado',
  aplicar_descuento: 'monto',
  quitar_descuento: 'monto',
  aplicar_cortesia: 'valorReferencial',
  quitar_cortesia: 'valorReferencial',
  emitir_nota_credito: 'total',
};

const DECIMAL = /^-?\d+(\.\d+)?$/;

/** Normaliza un monto guardado como texto decimal a 2 decimales sin pasar por coma flotante. */
function aDosDecimales(texto: string): string {
  const negativo = texto.startsWith('-');
  const [enteros = '0', fraccion = ''] = (negativo ? texto.slice(1) : texto).split('.');
  const redondeable = fraccion.padEnd(3, '0');
  const dosDecimales = redondeable.slice(0, 2);
  // Los montos guardados ya traen 2 decimales; si traen más, se redondea hacia arriba desde el tercero (mitad hacia arriba).
  let centimos = BigInt(`${enteros}${dosDecimales}`);
  if (redondeable.charCodeAt(2) >= 53) centimos += 1n;
  const digitos = centimos.toString().padStart(3, '0');
  const resultado = `${digitos.slice(0, -2)}.${digitos.slice(-2)}`;
  return negativo && centimos !== 0n ? `-${resultado}` : resultado;
}

/** El `detalle.tipoNota` de la nota de crédito que emite un cambio de boleta a factura (criterio 83). */
export const TIPO_NOTA_CAMBIO_A_FACTURA = 'CAMBIO_A_FACTURA';

/**
 * `true` si la acción es `emitir_nota_credito` y su `detalle.tipoNota` es `TIPO_NOTA_CAMBIO_A_FACTURA`: la nota de un
 * cambio de boleta a factura, que es un hecho de control sin monto de pérdida (criterio 83).
 */
export function esCambioAFactura(accion: string, detalle: unknown): boolean {
  if (accion !== 'emitir_nota_credito') return false;
  return comoObjeto(detalle)?.tipoNota === TIPO_NOTA_CAMBIO_A_FACTURA;
}

/**
 * El monto del evento, tal como lo guardó la auditoría en el `detalle` (criterio 36): `totalAnulado` en las anulaciones,
 * `monto` en los descuentos, `valorReferencial` en las cortesías y `total` en las notas de crédito. Texto decimal con 2
 * decimales, o `null` si la acción no es de control o el `detalle` no trae el monto (filas viejas).
 */
export function montoDeDetalle(accion: string, detalle: unknown): string | null {
  if (!esAccionDeControl(accion)) return null;
  // El cambio de boleta a factura no devuelve dinero: es un hecho de control sin monto de pérdida (criterio 83).
  if (esCambioAFactura(accion, detalle)) return null;
  const objeto = comoObjeto(detalle);
  if (!objeto) return null;
  const valor = objeto[CAMPO_DE_MONTO_POR_ACCION[accion]];
  if (typeof valor !== 'string' || !DECIMAL.test(valor)) return null;
  return aDosDecimales(valor);
}

/**
 * La cantidad del evento (criterio 36): `cantidadAnulada` en la anulación de un ítem y `cantidad` en las cortesías;
 * `null` en los descuentos, la anulación de una orden y las notas de crédito, o si el `detalle` está incompleto.
 */
export function cantidadDeDetalle(accion: string, detalle: unknown): number | null {
  let campo: string;
  if (accion === 'anular_item') campo = 'cantidadAnulada';
  else if (accion === 'aplicar_cortesia' || accion === 'quitar_cortesia') campo = 'cantidad';
  else return null;
  const objeto = comoObjeto(detalle);
  if (!objeto) return null;
  const valor = objeto[campo];
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
}

function textoNoVacio(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim() !== '' ? valor : null;
}

/**
 * Lo que se muestra del evento (criterio 36): el nombre del producto; "Toda la cuenta" en un descuento por cuenta;
 * "Orden de Mesa 4" (con las mesas; si el nombre de la mesa ya empieza con "Mesa", no se repite) o "Venta de mostrador" en la anulación de una orden; el número de la nota
 * (`BC01-00000003`) en una nota de crédito; en la de un cambio de boleta a factura, `BC01-00000003 · Cambio a factura de
 * B001-00000124 por F001-00000010` (sin los números que falten, criterio 83). `null` si el `detalle` está incompleto.
 */
export function descripcionDeDetalle(accion: string, detalle: unknown): string | null {
  if (!esAccionDeControl(accion)) return null;
  const objeto = comoObjeto(detalle);
  if (!objeto) return null;
  switch (accion) {
    case 'anular_item':
    case 'aplicar_cortesia':
    case 'quitar_cortesia':
      return textoNoVacio(objeto.nombre);
    case 'aplicar_descuento':
    case 'quitar_descuento':
      return objeto.itemId === null ? 'Toda la cuenta' : textoNoVacio(objeto.nombre);
    case 'anular_orden': {
      const mesas = objeto.mesas;
      if (!Array.isArray(mesas)) return null;
      if (mesas.length === 0) return 'Venta de mostrador';
      const nombres = mesas
        .map((mesa) => textoNoVacio(comoObjeto(mesa)?.nombre))
        .filter((nombre): nombre is string => nombre !== null);
      // El nombre de una mesa puede ser solo el número ("4") o ya traer la palabra ("Mesa 9"): no se repite.
      const conPalabra = nombres.map((nombre) => nombre.replace(/^mesa\s+/i, ''));
      return conPalabra.length > 0 ? `Orden de Mesa ${conPalabra.join(', ')}` : 'Orden de Mesa';
    }
    case 'emitir_nota_credito': {
      const numero = textoNoVacio(objeto.numero);
      if (!esCambioAFactura(accion, objeto)) return numero;
      const original = textoNoVacio(comoObjeto(objeto.original)?.numero);
      const factura = textoNoVacio(comoObjeto(objeto.factura)?.numero);
      if (numero === null) return 'Cambio a factura';
      if (original === null || factura === null) return `${numero} · Cambio a factura`;
      return `${numero} · Cambio a factura de ${original} por ${factura}`;
    }
  }
}
