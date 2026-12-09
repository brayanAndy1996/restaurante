import type { PedidoResumen } from '@restaurante/contratos';
import {
  ContenidoDeFila,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  Icono,
  IconoDelivery,
  IconoParaLlevar,
  IconoPedido,
  IconoTelefono,
  Segmentos,
  claseFila,
  type OpcionDeSegmento,
} from '@restaurante/ui';
import { Link, useSearchParams } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { mensajeDeError } from '../../lib/errores';
import { montoEnSoles } from '../../lib/monto';
import { useSesionActiva } from '../acceso/sesion';
import {
  ETIQUETA_DE_TIPO_PEDIDO,
  RUTA_DE_PEDIDO_TELEFONICO,
  rutaDePedido,
  textoDeVencimientoPedido,
} from './delivery';
import { useAhoraDeBandeja, useBandeja } from './useDelivery';
import './delivery.css';

type Segmento = 'por-confirmar' | 'en-curso' | 'recientes';

const SEGMENTOS: readonly OpcionDeSegmento<Segmento>[] = [
  { valor: 'por-confirmar', etiqueta: 'Por confirmar' },
  { valor: 'en-curso', etiqueta: 'En curso' },
  { valor: 'recientes', etiqueta: 'Recientes' },
];

const ESTADO_RECIENTE: Record<string, { texto: string; tono: 'ok' | 'mal' | 'neutro' }> = {
  CERRADA: { texto: 'Cobrado', tono: 'ok' },
  RECHAZADA: { texto: 'Rechazado', tono: 'mal' },
  VENCIDA: { texto: 'Venció', tono: 'neutro' },
  ANULADA: { texto: 'Anulado', tono: 'neutro' },
};

/** "Rosa Quispe" o, sin nombre, el teléfono legible. */
function nombreDeFila(pedido: PedidoResumen): string {
  return pedido.cliente.nombre.trim() !== '' ? pedido.cliente.nombre : pedido.cliente.telefono;
}

function IconoDeTipo({ tipo }: { tipo: PedidoResumen['tipo'] }) {
  return <Icono icono={tipo === 'DELIVERY' ? IconoDelivery : IconoParaLlevar} tamano={20} />;
}

function FilaDePedido({ pedido, ahoraMs }: { pedido: PedidoResumen; ahoraMs: number }) {
  const estadoReciente = ESTADO_RECIENTE[pedido.estado];
  const total = montoEnSoles(pedido.saldo ?? pedido.total) ?? '';
  return (
    <Link to={rutaDePedido(pedido.ordenId)} className={claseFila()}>
      <ContenidoDeFila
        izquierda={
          <span className="pedidos__fila-tipo">
            <IconoDeTipo tipo={pedido.tipo} />
          </span>
        }
        titulo={
          <span className="pedidos__fila-cabecera">
            <span className="pedidos__fila-titulo">
              Pedido {pedido.numero} · {ETIQUETA_DE_TIPO_PEDIDO[pedido.tipo] ?? pedido.tipo}
            </span>
          </span>
        }
        ayuda={[nombreDeFila(pedido), pedido.distrito].filter(Boolean).join(' · ')}
        derecha={
          <span className="pedidos__fila-vence">
            {estadoReciente ? (
              <EtiquetaDeEstado tono={estadoReciente.tono}>{estadoReciente.texto}</EtiquetaDeEstado>
            ) : pedido.venceEn ? (
              textoDeVencimientoPedido(pedido.venceEn, ahoraMs)
            ) : null}
          </span>
        }
        extra={<b>{total}</b>}
      />
    </Link>
  );
}

function ListaDeSegmento({
  pedidos,
  ahoraMs,
}: {
  pedidos: readonly PedidoResumen[];
  ahoraMs: number;
}) {
  if (pedidos.length === 0) {
    return (
      <EstadoVacio icono={IconoPedido} titulo="No hay nada aquí">
        Los pedidos que lleguen por la web o que registres por teléfono aparecerán en esta lista.
      </EstadoVacio>
    );
  }
  return (
    <ul className="ui-lista" aria-label="Pedidos">
      {pedidos.map((p) => (
        <li key={p.ordenId}>
          <FilaDePedido pedido={p} ahoraMs={ahoraMs} />
        </li>
      ))}
    </ul>
  );
}

/**
 * `/caja/pedidos` (criterios 86 a 88): la bandeja de pedidos web y por teléfono, con sus tres segmentos.
 * Se refresca con `pedido.nuevo`, `pedido.cambio` y `orden.cambio`, y sin conexión cada 30 s con `ETag`.
 */
export function BandejaPagina() {
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';
  const [parametros, ponerParametros] = useSearchParams();
  const bandeja = useBandeja(sucursalId);
  const ahoraMs = useAhoraDeBandeja(bandeja.data);
  const respuesta = bandeja.data?.respuesta;
  const porConfirmarCantidad = respuesta?.porConfirmar.length ?? 0;
  const pedido = parametros.get('ver');
  const segmento: Segmento =
    pedido === 'en-curso' || pedido === 'recientes'
      ? pedido
      : pedido === 'por-confirmar' || porConfirmarCantidad > 0
        ? 'por-confirmar'
        : 'en-curso';

  const pie = (
    <Link to={RUTA_DE_PEDIDO_TELEFONICO} className="ui-boton ui-boton--principal ui-boton--bloque">
      <Icono icono={IconoTelefono} tamano={20} />
      Nuevo pedido por teléfono
    </Link>
  );

  return (
    <Pagina titulo="Pedidos" atras={{ a: '/caja', etiqueta: 'Caja' }} pie={pie}>
      <div className="pedidos__bandeja">
        {bandeja.isPending ? (
          <EsqueletoDeLista etiqueta="Cargando los pedidos" filas={3} />
        ) : bandeja.isError && !respuesta ? (
          <ErrorDeCarga
            titulo="No pudimos cargar los pedidos"
            onReintentar={() => void bandeja.refetch()}
            reintentando={bandeja.isFetching}
          >
            {mensajeDeError(bandeja.error)}
          </ErrorDeCarga>
        ) : respuesta ? (
          <>
            <Segmentos
              etiqueta="Segmentos de la bandeja"
              opciones={SEGMENTOS.map((s) =>
                s.valor === 'por-confirmar' && porConfirmarCantidad > 0
                  ? { ...s, etiqueta: `Por confirmar (${porConfirmarCantidad})` }
                  : s,
              )}
              valor={segmento}
              onCambio={(valor) => ponerParametros({ ver: valor }, { replace: true })}
            />
            {segmento === 'por-confirmar' ? (
              <ListaDeSegmento pedidos={respuesta.porConfirmar} ahoraMs={ahoraMs} />
            ) : segmento === 'en-curso' ? (
              <ListaDeSegmento pedidos={respuesta.enCurso} ahoraMs={ahoraMs} />
            ) : (
              <ListaDeSegmento pedidos={respuesta.recientes} ahoraMs={ahoraMs} />
            )}
          </>
        ) : null}
      </div>
      {!sesion.sucursal ? (
        <EstadoVacio icono={IconoPedido} titulo="Elige una sucursal">
          Los pedidos son de una sucursal. Elígela arriba, junto a tu nombre.
        </EstadoVacio>
      ) : null}
    </Pagina>
  );
}
