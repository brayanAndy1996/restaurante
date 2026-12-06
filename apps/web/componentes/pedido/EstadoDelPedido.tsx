'use client';

import { useEffect, useState } from 'react';
import { ErrorApi } from '@/lib/api';
import {
  consultarEstadoPedido,
  esEstadoFinal,
  minutosHastaVencer,
  type EstadoPedido,
} from '@/lib/estado-pedido';
import { leerResumenWhatsapp } from '@/lib/pedido-web';
import { Icono, type NombreDeIcono } from '../Iconos';
import { IconoWhatsapp } from './IconoWhatsapp';

/** Cada cuánto se pregunta mientras el pedido espera (criterio 100). */
export const INTERVALO_ESTADO_PEDIDO_MS = 15_000;

interface Props {
  empresaSlug: string;
  sucursalSlug: string;
  /** El estado con el que el servidor armó la página. */
  inicial: EstadoPedido;
  /** La hora del servidor al armarla (epoch en ms): el HTML y la hidratación cuentan los minutos igual. */
  ahoraDelServidor: number;
  hrefCarta: string;
}

type Tono = 'info' | 'exito' | 'aviso' | 'error';

/**
 * Lo que se le dice al cliente de cada estado (criterio 100, `DESIGN.md`). Siempre con palabras y un icono, nunca solo
 * con color; "mozo" no aparece porque en este flujo no hay uno, y nunca el motivo del rechazo (el estado público no lo
 * trae).
 */
function vistaDelEstado(
  pedido: EstadoPedido,
  ahora: number,
): { tono: Tono; icono: NombreDeIcono; titulo: string } {
  switch (pedido.estado) {
    case 'PENDIENTE': {
      const minutos = minutosHastaVencer(pedido.venceEn, ahora);
      return {
        tono: 'info',
        icono: 'reloj',
        titulo:
          minutos > 0
            ? `Esperando confirmación del local · vence en ${minutos} min`
            : 'Esperando confirmación del local',
      };
    }
    case 'CONFIRMADO': {
      const minutos = pedido.tiempoEstimadoMinutos;
      return {
        tono: 'exito',
        icono: 'check',
        titulo:
          minutos === null || minutos <= 0
            ? '¡Confirmado! Ya lo estamos preparando'
            : minutos === 1
              ? '¡Confirmado! Estará listo en 1 minuto'
              : `¡Confirmado! Estará listo en unos ${minutos} minutos`,
      };
    }
    case 'RECHAZADO':
      return {
        tono: 'error',
        icono: 'alerta',
        titulo: 'El local no pudo aceptar tu pedido. Escríbele por WhatsApp',
      };
    case 'VENCIDO':
      return {
        tono: 'aviso',
        icono: 'reloj',
        titulo: 'El local no confirmó a tiempo. Escríbele por WhatsApp o vuelve a pedir',
      };
    case 'ANULADO':
      return { tono: 'aviso', icono: 'alerta', titulo: 'Tu pedido fue anulado' };
  }
}

/**
 * El estado del pedido web en `/pedido/<id>` (008, 8b, criterios 99 y 100). El servidor ya arma la primera vista; aquí
 * se pregunta de nuevo al montar, cada 15 segundos mientras siga pendiente y al volver a la pestaña, y se deja de
 * repetir cuando el estado ya es final. `CONFIRMADO` es el único final que todavía puede cambiar (un pedido ya
 * confirmado se puede anular): no se repite, pero al volver a la pestaña se pregunta una vez más.
 *
 * El botón "Enviar por WhatsApp" es un enlace: abre WhatsApp solo con un toque del cliente, nunca al cargar (los
 * navegadores lo bloquean y sería invasivo).
 */
export function EstadoDelPedido({
  empresaSlug,
  sucursalSlug,
  inicial,
  ahoraDelServidor,
  hrefCarta,
}: Props) {
  const [pedido, setPedido] = useState(inicial);
  const [ahora, setAhora] = useState(ahoraDelServidor);
  const [sinConexion, setSinConexion] = useState(false);
  // Un 404 (el local despublicó la carta, o el pedido ya no existe) no es una falla de red: no vale la pena
  // seguir reintentando cada 15 segundos.
  const [noEncontrado, setNoEncontrado] = useState(false);
  const [resumenUrl, setResumenUrl] = useState<string | null>(null);

  // El resumen del pedido viene en la respuesta 201 y `/pedido` lo dejó anotado en esta pestaña (después de montar,
  // para no desajustar el HTML del servidor).
  useEffect(() => {
    setResumenUrl(leerResumenWhatsapp(empresaSlug, sucursalSlug, inicial.id));
  }, [empresaSlug, sucursalSlug, inicial.id]);

  const estado = pedido.estado;
  useEffect(() => {
    // Rechazado, vencido o anulado ya no cambian: no se pregunta más.
    if (esEstadoFinal(estado) && estado !== 'CONFIRMADO') return;
    const control = new AbortController();
    let enVuelo = false;
    let detenido = false;

    async function consultar(): Promise<void> {
      if (enVuelo || detenido) return;
      enVuelo = true;
      try {
        const nuevo = await consultarEstadoPedido(
          empresaSlug,
          sucursalSlug,
          inicial.id,
          control.signal,
        );
        setPedido(nuevo);
        setAhora(Date.now());
        setSinConexion(false);
      } catch (error) {
        if (control.signal.aborted) {
          // cae al finally sin tocar el estado
        } else if (error instanceof ErrorApi && error.estado === 404) {
          // El pedido ya no existe en el servidor (o la carta se despublicó): no es una falla de red, así que no
          // tiene sentido seguir preguntando cada 15 segundos.
          detenido = true;
          setNoEncontrado(true);
          clearInterval(temporizador);
        } else {
          // Sin red o una respuesta rota: se queda lo último, se avisa y se vuelve a preguntar en el turno siguiente.
          setSinConexion(true);
        }
      } finally {
        enVuelo = false;
      }
    }

    const alTic = () => {
      if (document.visibilityState === 'visible') void consultar();
    };
    const esperando = estado === 'PENDIENTE';
    const temporizador = esperando ? setInterval(alTic, INTERVALO_ESTADO_PEDIDO_MS) : undefined;
    document.addEventListener('visibilitychange', alTic);
    if (esperando) alTic();
    return () => {
      clearInterval(temporizador);
      document.removeEventListener('visibilitychange', alTic);
      control.abort();
    };
  }, [estado, empresaSlug, sucursalSlug, inicial.id]);

  const vista = vistaDelEstado(pedido, ahora);
  const esperando = estado === 'PENDIENTE';
  // El resumen solo existe en la pestaña donde se envió; en cualquier otra se abre el chat con "consulto por mi pedido".
  const enlaceDelResumen = resumenUrl ?? pedido.whatsappUrl;

  return (
    <div className="estado-pedido">
      <div className={`aviso aviso--${vista.tono}`} role="status">
        <Icono nombre={vista.icono} />
        <div className="aviso__cuerpo">
          <p className="aviso__titulo">{vista.titulo}</p>
        </div>
      </div>
      {noEncontrado && estado === 'PENDIENTE' ? (
        <p className="aviso-lineal" role="status">
          <Icono nombre="alerta" pequeno />
          No encontramos tu pedido. Escríbele al local por WhatsApp.
        </p>
      ) : sinConexion && estado === 'PENDIENTE' ? (
        <p className="aviso-lineal" role="status">
          <Icono nombre="sin-red" pequeno />
          Sin conexión. Seguimos intentando.
        </p>
      ) : null}

      {esperando && enlaceDelResumen !== '' ? (
        <>
          <p className="estado-pedido__explica">
            Para confirmarlo, envíanos el resumen por WhatsApp
          </p>
          <a
            className="boton-principal boton-principal--centro"
            href={enlaceDelResumen}
            target="_blank"
            rel="noopener noreferrer"
          >
            <IconoWhatsapp />
            Enviar por WhatsApp
          </a>
        </>
      ) : null}

      {estado === 'VENCIDO' ? (
        <a className="boton-secundario boton-secundario--ancho" href={hrefCarta}>
          Volver a pedir
        </a>
      ) : null}

      {pedido.whatsappUrl !== '' ? (
        <a
          className="boton-texto estado-pedido__escribir"
          href={pedido.whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <IconoWhatsapp />
          Escribir al local
        </a>
      ) : null}
    </div>
  );
}
