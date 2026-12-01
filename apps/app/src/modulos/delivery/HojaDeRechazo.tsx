import type { RechazoRespuesta } from '@restaurante/contratos';
import { Aviso, Boton, CampoAreaTexto, Hoja, Segmentos } from '@restaurante/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { AvisoPendiente } from '../../componentes/PendienteDeEnvio';
import { nuevaClaveDeIdempotencia } from '../../lib/api';
import { useEnvioPendiente } from '../../lib/envios';
import { mensajeDeError } from '../../lib/errores';
import { claveBandeja, claveDetallePedido, rechazarPedido } from './delivery';

/** Atajos de motivo del rechazo (criterio 89). */
export const MOTIVOS_DE_RECHAZO = [
  'No llegamos a esa zona',
  'Se agotó',
  'No respondió por WhatsApp',
  'Pedido falso',
] as const;

const LARGO_MOTIVO = 140;

interface Props {
  pedidoId: string;
  sucursalId: string;
  onCerrar: () => void;
  onRechazado: (respuesta: RechazoRespuesta) => void;
}

/**
 * "Rechazar" un pedido pendiente (criterio 89, 47): el motivo con atajos frecuentes y un campo libre. Un
 * corte de red repite la misma `Idempotency-Key` (`enviarSinPerder`); un nuevo toque tras un fallo no
 * duplica el rechazo.
 */
export function HojaDeRechazo({ pedidoId, sucursalId, onCerrar, onRechazado }: Props) {
  const clientes = useQueryClient();
  const envio = useEnvioPendiente();
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [fallo, setFallo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const clave = useRef(nuevaClaveDeIdempotencia());

  const motivoLimpio = motivo.trim();

  async function rechazar() {
    if (enviando) return;
    if (motivoLimpio === '') {
      setError('Elige o escribe el motivo');
      return;
    }
    if (Array.from(motivoLimpio).length > LARGO_MOTIVO) {
      setError(`Usa ${LARGO_MOTIVO} caracteres como máximo`);
      return;
    }
    setError(undefined);
    setFallo(null);
    setEnviando(true);
    try {
      const respuesta = await envio.enviar(
        (extra) => rechazarPedido(pedidoId, { motivo: motivoLimpio }, extra),
        undefined,
        undefined,
        clave.current,
      );
      void clientes.invalidateQueries({ queryKey: claveBandeja(sucursalId) });
      void clientes.invalidateQueries({ queryKey: claveDetallePedido(pedidoId) });
      onRechazado(respuesta);
    } catch (e) {
      if (!envio.sigueMontada()) return;
      setFallo(
        mensajeDeError(e, {
          PEDIDO_VENCIDO: 'Este pedido ya venció: no se puede rechazar. Actualizamos la pantalla.',
          PEDIDO_CERRADO: 'Este pedido ya no está pendiente. Actualizamos la pantalla.',
        }),
      );
    } finally {
      if (envio.sigueMontada()) setEnviando(false);
    }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Rechazar pedido" className="hoja-rechazo">
      <div className="formulario">
        <Segmentos
          etiqueta="Motivos frecuentes"
          opciones={MOTIVOS_DE_RECHAZO.map((m) => ({ valor: m, etiqueta: m }))}
          valor={MOTIVOS_DE_RECHAZO.find((m) => m === motivo) ?? ''}
          onCambio={(valor) => {
            setMotivo(valor);
            setError(undefined);
          }}
        />
        <CampoAreaTexto
          etiqueta="Motivo"
          value={motivo}
          onChange={(e) => {
            setMotivo(e.target.value);
            setError(undefined);
          }}
          error={error}
          maxLength={LARGO_MOTIVO}
          rows={2}
        />
        <AvisoPendiente pendiente={envio.pendiente} />
        {fallo ? (
          <Aviso tipo="error" titulo="No pudimos rechazar el pedido">
            {fallo}
          </Aviso>
        ) : null}
        <Boton
          variante="peligro-lleno"
          bloque
          cargando={enviando}
          textoCargando={envio.pendiente ? 'Pendiente de envío' : 'Rechazando…'}
          onClick={() => void rechazar()}
        >
          Rechazar pedido
        </Boton>
      </div>
    </Hoja>
  );
}
