import type { CondicionesPedido } from '@restaurante/contratos';
import { validarRuc } from '@restaurante/dominio';
import { normalizarTelefono } from '@restaurante/dominio/delivery';
import {
  MENSAJES,
  montoEscrito,
  type DatosFormulario,
  type ErroresFormulario,
} from './formulario-pedido';

/**
 * Las reglas de cada campo del formulario de datos (criterio 97), las mismas de `packages/dominio`
 * (`normalizarTelefono`, `validarRuc`). Aparte de `lib/formulario-pedido.ts` a propósito: esas funciones comparten
 * archivos con `decimal.js` dentro del paquete, así que solo las usa `componentes/pedido/calculos.ts`, que se baja
 * después de la primera vista de `/pedido` (criterio 102).
 */

type CondicionesDelFormulario = Pick<CondicionesPedido, 'costoEnvio' | 'formasPago'>;

export interface ContextoDeValidacion {
  condiciones: CondicionesDelFormulario;
  /**
   * ¿Lo que el cliente dice que pagará alcanza para el total? (`vueltoEstimado` de `packages/dominio`, que trae
   * `decimal.js` y por eso se carga aparte: ver `calculos.ts`). `null` mientras no se pueda calcular.
   */
  pagaConAlcanza: ((pagaCon: string) => boolean) | null;
}

/** Los errores de cada campo (el mensaje que se dice debajo de él); vacío si el formulario está completo. */
export function validarFormulario(
  datos: DatosFormulario,
  { condiciones, pagaConAlcanza }: ContextoDeValidacion,
): ErroresFormulario {
  const errores: ErroresFormulario = {};
  const envio = datos.modalidad === 'ENVIO';

  if (datos.modalidad === null) errores.modalidad = MENSAJES.modalidad;
  if (datos.nombre.trim() === '') errores.nombre = MENSAJES.nombre;
  if (normalizarTelefono(datos.celular)?.celular !== true) errores.celular = MENSAJES.celular;

  if (envio) {
    if (datos.direccion.trim() === '') errores.direccion = MENSAJES.direccion;
    if (datos.referencia.trim() === '') errores.referencia = MENSAJES.referencia;
    if (
      condiciones.costoEnvio.modo === 'POR_DISTRITO' &&
      !condiciones.costoEnvio.distritos.some((d) => d.nombre === datos.distrito)
    ) {
      errores.distrito = MENSAJES.distrito;
    }
  }

  if (datos.formaPago === null || !condiciones.formasPago.includes(datos.formaPago)) {
    errores.formaPago = MENSAJES.formaPago;
  }

  if (datos.formaPago === 'EFECTIVO' && datos.pagaCon.trim() !== '') {
    const pagaCon = montoEscrito(datos.pagaCon);
    if (pagaCon === null) {
      errores.pagaCon = MENSAJES.pagaConFormato;
    } else if (pagaConAlcanza !== null && !pagaConAlcanza(pagaCon)) {
      errores.pagaCon = MENSAJES.pagaConInsuficiente;
    }
  }

  if (datos.conFactura && !validarRuc(datos.ruc)) errores.ruc = MENSAJES.ruc;
  if (!datos.consentimiento) errores.consentimiento = MENSAJES.consentimiento;
  return errores;
}

