import {
  VERSION_DOCUMENTO_TICKET,
  type BloqueTicket,
  type DocumentoTicket,
} from '@restaurante/contratos';
import type { TipoComanda } from '@restaurante/dominio';
import { ajustarAlPresupuesto } from './presupuesto';
import { juntarEnLineas, lineasDeMesas, limpiarTexto } from './texto';

/**
 * Plantilla de la comanda de una estación (historia 004, criterio 124). Arma el documento lógico; los bytes los
 * arma `renderizarTicket` al entregar el trabajo, con el ancho y el juego de caracteres vigentes.
 */

/** Una línea de la comanda: lo que `comanda_linea` guarda de cada parte (criterios 22, 24 y 74). */
export interface LineaDeComanda {
  /**
   * Cantidad de la línea en esta comanda: la del envío (`COMANDA`, `ADICION`), la marchada (`MARCHAR`) o la
   * anulada (`ANULACION`).
   */
  cantidad: number;
  nombre: string;
  /** El combo o el producto del que sale la parte ("Combo hamburguesa"); `null` si no tiene. */
  contexto: string | null;
  /** Nombres de los modificadores, en el orden elegido. */
  modificadores: readonly string[];
  observacion: string | null;
  paraLlevar: boolean;
  /** La línea es de segundo tiempo y todavía no se marcha (solo se muestra en `COMANDA` y `ADICION`). */
  esperar: boolean;
}

/** La comanda: de qué estación y de qué tipo es, y sus líneas. */
export interface ComandaParaTicket {
  tipo: TipoComanda;
  /** Nombre de la estación ("Cocina"); sale en mayúsculas. */
  estacion: string;
  /** En una `MARCHAR`, solo los ítems marchados; en una `ANULACION`, solo lo anulado. */
  lineas: readonly LineaDeComanda[];
  /** El motivo de la anulación; solo lo muestra una `ANULACION`. */
  motivo?: string | null;
}

/** Lo que la comanda toma de la orden y del envío. */
export interface ContextoDeComanda {
  /** Nombres de las mesas de la cuenta (varias si se unieron); vacío en una orden sin mesa. */
  mesas: readonly string[];
  /** Nombre del mozo. */
  mozo: string;
  /** Hora del envío ya formateada en la hora local de la sucursal ("20:15"). */
  hora: string;
  /** Número de envío de la orden; `null` en una marcha o una anulación, que no son un envío. */
  envioNumero?: number | null;
  /** Historia 006 (criterio 82): el número de llamado de una venta de mostrador; sale en lugar de la mesa y del mozo. */
  numeroLlamado?: number | null;
  /**
   * Historia 008 (criterio 64): en una orden `DELIVERY` o `PARA_LLEVAR`, el título sale "DELIVERY 1" o "PARA LLEVAR 1" en
   * doble alto en lugar de la mesa y, en lugar del mozo, "Cliente: Rosa Quispe". Las tres van juntas; sin ellas la comanda
   * es la de siempre (mesa o mostrador).
   */
  tipoOrden?: 'DELIVERY' | 'PARA_LLEVAR' | null;
  numeroPedido?: number | null;
  cliente?: string | null;
}

const ETIQUETA_TIPO: Readonly<Record<TipoComanda, string>> = {
  COMANDA: 'COMANDA',
  ADICION: 'ADICIÓN',
  MARCHAR: 'MARCHAR',
  ANULACION: 'ANULACIÓN',
};

function bloquesDeLinea(
  linea: LineaDeComanda,
  tipo: TipoComanda,
  compacto: boolean,
): BloqueTicket[] {
  const cantidad = `${linea.cantidad} × ${limpiarTexto(linea.nombre)}`;
  const bloques: BloqueTicket[] = [
    {
      tipo: 'linea',
      texto: tipo === 'ANULACION' ? `ANULADO ${cantidad}` : cantidad,
      negrita: true,
    },
  ];
  const contexto = limpiarTexto(linea.contexto);
  if (contexto.length > 0) {
    bloques.push({ tipo: 'linea', texto: `(${contexto})`, sangria: 2 });
  }
  const modificadores = linea.modificadores.map(limpiarTexto).filter((m) => m.length > 0);
  if (compacto && modificadores.length > 0) {
    for (const texto of juntarEnLineas(modificadores)) {
      bloques.push({ tipo: 'linea', texto, sangria: 2 });
    }
  } else {
    for (const m of modificadores) bloques.push({ tipo: 'linea', texto: m, sangria: 2 });
  }
  const observacion = limpiarTexto(linea.observacion);
  if (observacion.length > 0) {
    bloques.push({ tipo: 'linea', texto: `Obs: ${observacion}`, negrita: true, sangria: 2 });
  }
  if (linea.paraLlevar) bloques.push({ tipo: 'marca', texto: 'PARA LLEVAR' });
  if (linea.esperar && (tipo === 'COMANDA' || tipo === 'ADICION')) {
    bloques.push({ tipo: 'marca', texto: 'ESPERAR' });
  }
  return bloques;
}

/** Toda la parte en un texto: "3 × Hamburguesa (Combo) · Extra queso, Sin sal · Obs: bien cocida · PARA LLEVAR". */
function textoDeLinea(linea: LineaDeComanda, tipo: TipoComanda): string {
  const cantidad = `${linea.cantidad} × ${limpiarTexto(linea.nombre)}`;
  const partes = [tipo === 'ANULACION' ? `ANULADO ${cantidad}` : cantidad];
  const contexto = limpiarTexto(linea.contexto);
  if (contexto.length > 0) partes[0] += ` (${contexto})`;
  const modificadores = linea.modificadores.map(limpiarTexto).filter((m) => m.length > 0);
  if (modificadores.length > 0) partes.push(modificadores.join(', '));
  const observacion = limpiarTexto(linea.observacion);
  if (observacion.length > 0) partes.push(`Obs: ${observacion}`);
  if (linea.paraLlevar) partes.push('PARA LLEVAR');
  if (linea.esperar && (tipo === 'COMANDA' || tipo === 'ADICION')) partes.push('ESPERAR');
  return partes.join(' · ');
}

/** Los pedidos para llevar y delivery de la historia 008: "DELIVERY 1" o "PARA LLEVAR 1" y "Cliente: …". */
function pedidoDe(contexto: ContextoDeComanda): { titulo: string; cliente: string } | null {
  if (contexto.tipoOrden !== 'DELIVERY' && contexto.tipoOrden !== 'PARA_LLEVAR') return null;
  if (contexto.numeroPedido === undefined || contexto.numeroPedido === null) return null;
  const etiqueta = contexto.tipoOrden === 'DELIVERY' ? 'DELIVERY' : 'PARA LLEVAR';
  return { titulo: `${etiqueta} ${contexto.numeroPedido}`, cliente: contexto.cliente ?? '' };
}

function encabezadoDe(comanda: ComandaParaTicket, contexto: ContextoDeComanda): BloqueTicket[] {
  const esMostrador = contexto.numeroLlamado !== undefined && contexto.numeroLlamado !== null;
  const pedido = pedidoDe(contexto);
  const encabezado: BloqueTicket[] = [
    {
      tipo: 'titulo',
      texto: limpiarTexto(`${comanda.estacion.toUpperCase()} · ${ETIQUETA_TIPO[comanda.tipo]}`),
    },
    // La venta de mostrador no tiene mesa ni mozo: sale "LLAMADO 23" en doble alto (historia 006, criterio 82). Un pedido
    // para llevar o delivery tampoco: sale "DELIVERY 1" o "PARA LLEVAR 1" (historia 008, criterio 64).
    ...(pedido !== null
      ? [{ tipo: 'titulo', texto: limpiarTexto(pedido.titulo) } satisfies BloqueTicket]
      : esMostrador
        ? [{ tipo: 'titulo', texto: `LLAMADO ${contexto.numeroLlamado}` } satisfies BloqueTicket]
        : lineasDeMesas(contexto.mesas, true).map((texto): BloqueTicket => ({
            tipo: 'titulo',
            texto,
          }))),
    {
      tipo: 'columnas',
      izquierda:
        pedido !== null
          ? limpiarTexto(`Cliente: ${pedido.cliente}`)
          : esMostrador
            ? ''
            : limpiarTexto(`Mozo: ${contexto.mozo}`),
      derecha: limpiarTexto(contexto.hora),
    },
  ];
  if (contexto.envioNumero !== undefined && contexto.envioNumero !== null) {
    encabezado.push({ tipo: 'linea', texto: `Envío N.º ${contexto.envioNumero}` });
  }
  const motivo = limpiarTexto(comanda.motivo);
  if (comanda.tipo === 'ANULACION' && motivo.length > 0) {
    // Un motivo largo sale completo, en varias líneas (`aLargoValido` lo reparte).
    encabezado.push({ tipo: 'linea', texto: `Motivo: ${motivo}`, negrita: true });
  }
  encabezado.push({ tipo: 'regla', caracter: '-' });
  return encabezado;
}

function cuerpoCompleto(comanda: ComandaParaTicket, compacto: boolean): BloqueTicket[] {
  const cuerpo: BloqueTicket[] = [];
  comanda.lineas.forEach((linea, i) => {
    if (i > 0 && !compacto) cuerpo.push({ tipo: 'espacio' });
    cuerpo.push(...bloquesDeLinea(linea, comanda.tipo, compacto));
  });
  return cuerpo;
}

/** Una parte por línea de texto, sin líneas en blanco ni marcas aparte. */
function cuerpoDenso(comanda: ComandaParaTicket): BloqueTicket[] {
  return comanda.lineas.map((linea): BloqueTicket => ({
    tipo: 'linea',
    texto: textoDeLinea(linea, comanda.tipo),
    negrita: true,
  }));
}

/** Las partes una detrás de otra, rellenando cada línea hasta el máximo de un bloque. */
function cuerpoEmpaquetado(comanda: ComandaParaTicket): BloqueTicket[] {
  return juntarEnLineas(
    comanda.lineas.map((linea) => textoDeLinea(linea, comanda.tipo)),
    ' | ',
  ).map((texto): BloqueTicket => ({ tipo: 'linea', texto }));
}

/**
 * El documento lógico de la comanda de una estación (criterio 124): arriba la estación y el tipo ("COCINA ·
 * COMANDA", "ADICIÓN", "MARCHAR", "ANULACIÓN") y la mesa o mesas en doble alto, luego el mozo, la hora y el número
 * de envío; por cada línea, "3 × Hamburguesa clásica", el contexto ("(Combo hamburguesa)"), los modificadores
 * con sangría, "Obs: …", y las marcas "PARA LLEVAR" y "ESPERAR". En una `ANULACION`, cada línea sale como
 * "ANULADO 1 × …" con la cantidad anulada y el "Motivo: …" arriba.
 */
export function documentoDeComanda(
  comanda: ComandaParaTicket,
  contexto: ContextoDeComanda,
): DocumentoTicket {
  // Nunca pasa de `PRESUPUESTO_DE_BLOQUES`: del más completo al más denso, el primero que cabe (ver
  // `ajustarAlPresupuesto`); las marcas de retraso y de reimpresión siempre tienen lugar.
  const bloques = ajustarAlPresupuesto(encabezadoDe(comanda, contexto), [
    () => cuerpoCompleto(comanda, false),
    () => cuerpoCompleto(comanda, true),
    () => cuerpoDenso(comanda),
    () => cuerpoEmpaquetado(comanda),
  ]);
  return { version: VERSION_DOCUMENTO_TICKET, tipo: comanda.tipo, bloques };
}
