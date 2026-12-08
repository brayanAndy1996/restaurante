import { api } from '../../lib/api';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { paraBuscar } from '../../lib/formato';

/**
 * Exportar a Excel (historia 009, criterios 65 y 76): el archivo `.xlsx` lo arma la API y la PWA solo lo descarga con
 * la misma sesión de siempre. Aquí no hay ninguna librería de hojas de cálculo: el presupuesto del paquete inicial
 * (criterio 77) y el peso de la carga con datos móviles dependen de que sea así.
 */

export const TIPO_DEL_EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** `comprobantes-2026-12.xlsx`, o `comprobantes-miraflores-2026-12.xlsx` si se exporta una sucursal. */
export function nombreDelArchivo(mes: string, sucursal: string | null): string {
  const parte = sucursal === null ? '' : paraBuscar(sucursal).replace(/[^a-z0-9]+/g, '-');
  const limpia = parte.replace(/^-+|-+$/g, '');
  return limpia === '' ? `comprobantes-${mes}.xlsx` : `comprobantes-${limpia}-${mes}.xlsx`;
}

/**
 * El nombre que la API puso en `Content-Disposition` (`attachment; filename="comprobantes-2026-12.xlsx"`), o `null` si no
 * viene, no se puede leer (el navegador oculta esa cabecera entre orígenes distintos si el servidor no la expone) o
 * no es un nombre de archivo `.xlsx` sencillo.
 */
export function nombreDeLaCabecera(disposicion: string | null): string | null {
  if (!disposicion) return null;
  const coincide =
    /filename="([^"\\/]+)"/i.exec(disposicion) ?? /filename=([^;\s"\\/]+)/i.exec(disposicion);
  const nombre = coincide?.[1]?.trim();
  return nombre && /^[\w.-]+\.xlsx$/i.test(nombre) ? nombre : null;
}

/**
 * `GET /reportes/comprobantes/exportacion` (criterio 65): el archivo con su nombre. Va por el cliente de la API, así que
 * lleva la sesión y el equipo como cualquier otra llamada; sin `sucursalId`, todas las sucursales del Administrador.
 * Sin reintentos automáticos: cada respuesta 200 deja una fila de auditoría, así que un toque es una sola petición.
 */
export async function descargarExportacion(
  mes: string,
  sucursal: { id: string; nombre: string } | null,
  senal?: AbortSignal,
): Promise<{ archivo: Blob; nombre: string }> {
  const parametros = new URLSearchParams({ mes });
  if (sucursal) parametros.set('sucursalId', sucursal.id);
  let disposicion: string | null = null;
  const crudo = await api.get<Blob>(`/reportes/comprobantes/exportacion?${parametros}`, {
    comoBlob: true,
    aceptar: `${TIPO_DEL_EXCEL}, application/json;q=0.9`,
    // Un toque, una petición: cada 200 deja una fila de auditoría `exportar_comprobantes`, así que un reintento
    // automático tras un corte podría duplicarla. Si falla, la persona ve el error y vuelve a tocar el botón.
    reintentos: 0,
    alRespuesta: (respuesta) => {
      disposicion = respuesta.headers.get('Content-Disposition');
    },
    ...(senal ? { senal } : {}),
  });
  // Un archivo sin cuerpo no es un archivo: no se entrega a la persona como si fuera uno.
  if (crudo.size === 0)
    throw new ErrorApi({
      estado: 200,
      codigo: 'RESPUESTA_INVALIDA',
      mensaje: 'Archivo vacío',
    });
  return {
    archivo: crudo.type === TIPO_DEL_EXCEL ? crudo : new Blob([crudo], { type: TIPO_DEL_EXCEL }),
    nombre: nombreDeLaCabecera(disposicion) ?? nombreDelArchivo(mes, sucursal?.nombre ?? null),
  };
}

/** Entrega el archivo a la persona con su nombre (la descarga del navegador, sin abrir otra pestaña). */
export function guardarArchivo(archivo: Blob, nombre: string): void {
  const direccion = URL.createObjectURL(archivo);
  const enlace = document.createElement('a');
  enlace.href = direccion;
  enlace.download = nombre;
  enlace.rel = 'noopener';
  enlace.style.display = 'none';
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  // El navegador ya tomó el archivo; se suelta la memoria un minuto después.
  window.setTimeout(() => URL.revokeObjectURL(direccion), 60_000);
}

/** Lo que se dice cuando la exportación falla: el problema y qué hacer (criterio 76). */
export function mensajeDeExportacion(
  error: unknown,
  { conSucursal }: { conSucursal: boolean },
): { titulo: string; texto: string } {
  if (error instanceof ErrorApi) {
    if (error.codigo === 'EXPORTACION_DEMASIADO_GRANDE')
      return {
        titulo: 'Hay demasiados comprobantes para un solo archivo',
        // El mensaje de la API ya dice el tope y la salida; solo se completa si se pidió el consolidado y no lo dice.
        texto:
          error.message !== '' && /sucursal/i.test(error.message)
            ? error.message
            : conSucursal
              ? `${error.message} Prueba con otro mes.`
              : `${error.message} Elige una sucursal arriba y exporta de a una.`,
      };
    // 429 (criterio 92): ya hay dos exportaciones en curso en el servidor. No se reintenta sola; el botón queda listo.
    if (error.codigo === 'EXPORTACION_OCUPADA')
      return {
        titulo: 'Hay otra exportación en curso',
        texto: 'Inténtalo en unos segundos.',
      };
    // 503 (criterio 92): la consulta pasó del tope de tiempo. Con el consolidado se sugiere exportar de a una sucursal.
    if (error.codigo === 'EXPORTACION_DEMORADA')
      return {
        titulo: 'El archivo tardó demasiado en prepararse',
        texto: conSucursal
          ? 'Inténtalo en unos minutos.'
          : 'Inténtalo en unos minutos o elige una sucursal arriba para exportar de a una.',
      };
    if (error.sinConexion)
      return {
        titulo: 'No se descargó el archivo',
        texto:
          'No hay conexión con el servidor. Revisa tu internet y toca «Exportar a Excel» otra vez.',
      };
  }
  return {
    titulo: 'No pudimos exportar a Excel',
    texto: mensajeDeError(error, {
      PROHIBIDO: 'Solo el Administrador puede exportar los comprobantes a Excel.',
      MODULO_NO_INCLUIDO: 'Los reportes no están incluidos en el plan de esta sucursal.',
      NO_ENCONTRADO: 'No encontramos esa sucursal. Elige otra.',
      DATOS_INVALIDOS: 'El mes elegido no es válido. Elige otro mes.',
      SUCURSAL_NO_ELEGIDA: 'Elige primero tu sucursal.',
      RESPUESTA_INVALIDA: 'El archivo llegó vacío. Inténtalo de nuevo.',
    }),
  };
}
