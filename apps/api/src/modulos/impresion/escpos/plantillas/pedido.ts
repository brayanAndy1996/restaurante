import {
  VERSION_DOCUMENTO_TICKET,
  type BloqueTicket,
  type DocumentoTicket,
} from '@restaurante/contratos';
import type { FormaPagoPedido, TipoOrden } from '@restaurante/dominio';
import { ajustarAlPresupuesto } from './presupuesto';
import { formatoMonto, juntarEnLineas, limpiarTexto } from './texto';

/**
 * Plantilla del ticket del pedido para llevar o delivery (historia 008, criterio 63): "DELIVERY 1" o "PARA LLEVAR 1" en
 * doble alto, la hora, el nombre y el teléfono, la dirección, la referencia y el distrito (en delivery), cada línea con
 * cantidad, nombre, modificadores, observación y total, el subtotal, el envío ("a coordinar" si falta), el total, la forma
 * de pago, "Paga con" y "Vuelto" estimados, el RUC si lo hay, la nota y la leyenda "No es un comprobante". Arma el documento
 * lógico con los bloques de 3b; los bytes los arma `renderizarTicket`. Los montos son los guardados: aquí solo se les da
 * formato, no se calcula nada.
 */

/** Una línea del ticket del pedido. */
export interface LineaDePedidoParaTicket {
  cantidad: number;
  nombre: string;
  modificadores: readonly string[];
  observacion: string | null;
  /** Total de la línea tal como se guardó ("45.80"). */
  total: string;
}

/** Lo que el ticket toma del pedido y de su cuenta; el detalle del pedido (`PedidoDetalle`) lo cumple casi tal cual. */
export interface PedidoParaTicket {
  numero: number;
  tipo: Extract<TipoOrden, 'PARA_LLEVAR' | 'DELIVERY'>;
  cliente: { nombre: string; telefono: string };
  /** Solo en un delivery. */
  direccion: string | null;
  referencia: string | null;
  distrito: string | null;
  lineas: readonly LineaDePedidoParaTicket[];
  subtotal: string;
  /** `null` si el envío está por coordinar. */
  costoEnvio: string | null;
  total: string;
  formaPago: FormaPagoPedido;
  pagaCon: string | null;
  vueltoEstimado: string | null;
  ruc: string | null;
  nota: string | null;
}

/** Lo que el ticket toma de la sucursal y del momento de la impresión. */
export interface ContextoDePedido {
  /** Nombre de la sucursal. */
  sucursal: string;
  /** Hora de emisión ya formateada en la hora local de la sucursal ("20:15"). */
  hora: string;
}

/** "Efectivo", "Yape"… como sale en el ticket. */
const ETIQUETA_PAGO: Readonly<Record<FormaPagoPedido, string>> = {
  EFECTIVO: 'Efectivo',
  YAPE: 'Yape',
  PLIN: 'Plin',
  TARJETA: 'Tarjeta',
};

function encabezadoDe(pedido: PedidoParaTicket, contexto: ContextoDePedido): BloqueTicket[] {
  const etiqueta = pedido.tipo === 'DELIVERY' ? 'DELIVERY' : 'PARA LLEVAR';
  const bloques: BloqueTicket[] = [
    { tipo: 'titulo', texto: limpiarTexto(contexto.sucursal) },
    // "DELIVERY 1" o "PARA LLEVAR 1" en doble alto.
    { tipo: 'titulo', texto: `${etiqueta} ${pedido.numero}` },
    {
      tipo: 'columnas',
      izquierda: limpiarTexto(pedido.cliente.nombre),
      derecha: limpiarTexto(contexto.hora),
    },
    { tipo: 'linea', texto: limpiarTexto(`Tel: ${pedido.cliente.telefono}`) },
  ];
  if (pedido.tipo === 'DELIVERY') {
    const direccion = limpiarTexto(pedido.direccion);
    if (direccion.length > 0) {
      bloques.push({ tipo: 'linea', texto: `Dirección: ${direccion}`, negrita: true });
    }
    const referencia = limpiarTexto(pedido.referencia);
    if (referencia.length > 0) bloques.push({ tipo: 'linea', texto: `Ref: ${referencia}` });
    const distrito = limpiarTexto(pedido.distrito);
    if (distrito.length > 0) bloques.push({ tipo: 'linea', texto: `Distrito: ${distrito}` });
  }
  bloques.push({ tipo: 'regla', caracter: '-' });
  return bloques;
}

function pieDe(pedido: PedidoParaTicket): BloqueTicket[] {
  const bloques: BloqueTicket[] = [
    { tipo: 'regla', caracter: '=' },
    {
      tipo: 'columnas',
      izquierda: 'Subtotal',
      derecha: `S/ ${formatoMonto(pedido.subtotal)}`,
    },
  ];
  if (pedido.tipo === 'DELIVERY') {
    bloques.push({
      tipo: 'columnas',
      izquierda: 'Envío',
      derecha: pedido.costoEnvio === null ? 'a coordinar' : `S/ ${formatoMonto(pedido.costoEnvio)}`,
    });
  }
  bloques.push({
    tipo: 'columnas',
    izquierda: 'TOTAL',
    derecha: `S/ ${formatoMonto(pedido.total)}`,
    negrita: true,
  });
  bloques.push({ tipo: 'linea', texto: `Pago: ${ETIQUETA_PAGO[pedido.formaPago]}` });
  if (pedido.pagaCon !== null) {
    bloques.push({ tipo: 'linea', texto: `Paga con: S/ ${formatoMonto(pedido.pagaCon)}` });
  }
  if (pedido.vueltoEstimado !== null) {
    bloques.push({ tipo: 'linea', texto: `Vuelto: S/ ${formatoMonto(pedido.vueltoEstimado)}` });
  }
  const ruc = limpiarTexto(pedido.ruc);
  if (ruc.length > 0) bloques.push({ tipo: 'linea', texto: `RUC: ${ruc}` });
  const nota = limpiarTexto(pedido.nota);
  if (nota.length > 0) bloques.push({ tipo: 'linea', texto: `Nota: ${nota}`, negrita: true });
  bloques.push({ tipo: 'espacio' });
  bloques.push({ tipo: 'linea', texto: 'No es un comprobante' });
  return bloques;
}

/** Las líneas del pedido, con todos los modificadores, con ellos juntos en pocas líneas, o sin ellos. */
function cuerpoDe(
  pedido: PedidoParaTicket,
  nivel: 'completo' | 'compacto' | 'sin-modificadores',
): BloqueTicket[] {
  const bloques: BloqueTicket[] = [];
  for (const l of pedido.lineas) {
    bloques.push({
      tipo: 'columnas',
      izquierda: limpiarTexto(`${l.cantidad} × ${l.nombre}`),
      derecha: formatoMonto(l.total),
      derechaAlFinal: true,
    });
    const modificadores = l.modificadores.map(limpiarTexto).filter((m) => m.length > 0);
    for (const texto of nivel === 'completo'
      ? modificadores
      : nivel === 'compacto'
        ? juntarEnLineas(modificadores)
        : []) {
      bloques.push({ tipo: 'linea', texto, sangria: 2 });
    }
    const observacion = limpiarTexto(l.observacion);
    if (observacion.length > 0) {
      bloques.push({ tipo: 'linea', texto: `Obs: ${observacion}`, negrita: true, sangria: 2 });
    }
  }
  return bloques;
}

/** Último recurso: cada línea con su monto en un texto, rellenando cada línea del ticket. */
function cuerpoEmpaquetado(pedido: PedidoParaTicket): BloqueTicket[] {
  return juntarEnLineas(
    pedido.lineas.map(
      (l) => `${limpiarTexto(`${l.cantidad} × ${l.nombre}`)}  ${formatoMonto(l.total)}`,
    ),
    ' | ',
  ).map((texto): BloqueTicket => ({ tipo: 'linea', texto }));
}

export function documentoDePedido(
  pedido: PedidoParaTicket,
  contexto: ContextoDePedido,
): DocumentoTicket {
  // Nunca pasa de `PRESUPUESTO_DE_BLOQUES`: los modificadores se juntan, luego se omiten y, en un caso extremo, cada línea
  // y su monto van en un texto. El pie (total, pago y "No es un comprobante") siempre sale completo.
  const bloques = ajustarAlPresupuesto(
    encabezadoDe(pedido, contexto),
    [
      () => cuerpoDe(pedido, 'completo'),
      () => cuerpoDe(pedido, 'compacto'),
      () => cuerpoDe(pedido, 'sin-modificadores'),
      () => cuerpoEmpaquetado(pedido),
    ],
    pieDe(pedido),
  );
  return { version: VERSION_DOCUMENTO_TICKET, tipo: 'PEDIDO', bloques };
}
