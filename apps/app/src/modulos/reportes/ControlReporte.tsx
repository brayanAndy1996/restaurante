import type { EventoDeControl } from '@restaurante/contratos';
import type { TipoEventoControl } from '@restaurante/dominio/reportes';
import { TIPOS_EVENTO_CONTROL } from '@restaurante/dominio/reportes';
import {
  Boton,
  CampoSeleccion,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  IconoControl,
  IconoOk,
  Icono,
  TablaResponsiva,
  type TonoEtiqueta,
} from '@restaurante/ui';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { fechaHoraDeLima } from '../../lib/formato';
import { montoEsCero } from '../../lib/monto';
import { soles } from '../caja/turno';
import {
  AvisoDeDatosViejos,
  AvisoDeSucursalesSinModulo,
  ErrorDeReporte,
  PieDeDatos,
} from './piezas';
import {
  CLAVES_REPORTES,
  ETIQUETA_DE_TIPO_EVENTO,
  NOMBRE_DE_TIPO_EVENTO,
  consultarControl,
  plural,
  textoDeAutorizador,
  textoDeDestinoDeStock,
  textoDeQueEs,
  textoDeSolicitante,
  type FiltrosDeControl,
  type FiltrosDeReporte,
} from './reportes';

const TONO_DE_TIPO: Record<TipoEventoControl, TonoEtiqueta> = {
  ANULACION_ITEM: 'mal',
  ANULACION_ORDEN: 'mal',
  DESCUENTO: 'alerta',
  DESCUENTO_QUITADO: 'neutro',
  CORTESIA: 'alerta',
  CORTESIA_QUITADA: 'neutro',
  NOTA_CREDITO: 'info',
};

/** Quién pidió y quién autorizó, en una línea: "Pidió Ana · Autorizó Carlos (con clave)". */
function textoDeQuien(e: EventoDeControl): string {
  const autorizo = e.autorizadoPor
    ? `Autorizó ${textoDeAutorizador(e)}${e.conClave ? ' (con clave)' : ''}`
    : 'Autorizó: con su rol';
  return `Pidió ${textoDeSolicitante(e)} · ${autorizo}`;
}

function Monto({ evento }: { evento: EventoDeControl }) {
  return evento.monto === null ? (
    <span className="texto-ayuda">Sin monto</span>
  ) : (
    <b className="reportes__monto">{soles(evento.monto)}</b>
  );
}

/** Los tipos de evento, con cuántos hay y cuánto suman en todo el filtro; tocar uno filtra la lista (tocarlo otra vez, lo quita). */
function TotalesPorTipo({
  totales,
  elegidos,
  onAlternar,
}: {
  totales: { tipo: TipoEventoControl; cantidad: number; monto: string }[];
  elegidos: readonly TipoEventoControl[];
  onAlternar: (tipo: TipoEventoControl) => void;
}) {
  return (
    <ul className="reportes__totales" aria-label="Eventos por tipo. Toca uno para filtrar la lista">
      {TIPOS_EVENTO_CONTROL.map((tipo) => {
        const total = totales.find((t) => t.tipo === tipo);
        const elegido = elegidos.includes(tipo);
        const cantidad = total?.cantidad ?? 0;
        return (
          <li key={tipo}>
            <button
              type="button"
              className={elegido ? 'reportes__tipo reportes__tipo--elegido' : 'reportes__tipo'}
              aria-pressed={elegido}
              aria-label={`${NOMBRE_DE_TIPO_EVENTO[tipo]}: ${plural(cantidad, 'evento', 'eventos')}, ${soles(total?.monto ?? '0.00')}`}
              onClick={() => onAlternar(tipo)}
            >
              <span className="reportes__tipo-nombre">
                {elegido ? <Icono icono={IconoOk} tamano={16} /> : null}
                {NOMBRE_DE_TIPO_EVENTO[tipo]}
              </span>
              <span
                className={
                  cantidad === 0
                    ? 'reportes__tipo-cifra reportes__tipo-cifra--cero'
                    : 'reportes__tipo-cifra'
                }
              >
                {cantidad}
              </span>
              <span
                className={
                  total && !montoEsCero(total.monto)
                    ? 'reportes__tipo-monto'
                    : 'reportes__tipo-monto reportes__tipo-monto--cero'
                }
              >
                {soles(total?.monto ?? '0.00')}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Reportes › Control (HU-36, criterio 50): cada anulación, descuento, cortesía y nota de crédito con quién la pidió y
 * quién la autorizó. Los totales por tipo cubren todo el filtro (no solo lo que ya se cargó) y la lista se pide de a 50
 * con "Cargar más". Todo sale de la auditoría tal como quedó guardada.
 */
export function ControlReporte({
  alcance,
  filtros,
  control,
  onControl,
}: {
  alcance: string;
  filtros: FiltrosDeReporte;
  control: FiltrosDeControl;
  onControl: (cambios: { usuario?: string | null; tipo?: readonly TipoEventoControl[] }) => void;
}) {
  const consulta = useInfiniteQuery({
    queryKey: CLAVES_REPORTES.control(alcance, filtros, control),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => consultarControl(filtros, control, pageParam, signal),
    getNextPageParam: (ultima) => ultima.siguiente,
    // Al cambiar de filtro, lo anterior se queda a la vista (atenuado) hasta que llega lo nuevo: los totales y las
    // personas no parpadean.
    placeholderData: keepPreviousData,
  });
  const paginas = consulta.data?.pages;
  // `usuarios` respeta el filtro de tipo: si la persona elegida no tiene eventos del tipo que se acaba de tocar, ya no
  // viene en la lista. Se recuerda su nombre de la última respuesta en que sí vino, sin pedir nada nuevo.
  const nombresVistos = useRef(new Map<string, string>());

  if (consulta.isPending)
    return (
      <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando el reporte de control" />
    );
  if (!paginas || !paginas[0])
    return (
      <ErrorDeReporte
        error={consulta.error}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      />
    );

  const primera = paginas[0];
  const eventos = paginas.flatMap((p) => p.eventos);
  const conSucursal = primera.sucursales.length > 1;
  const hayFiltros = control.usuarioId !== null || control.tipos.length > 0;
  for (const u of primera.usuarios) nombresVistos.current.set(u.id, u.nombre);
  const personas =
    primera.usuarios.some((u) => u.id === control.usuarioId) || control.usuarioId === null
      ? primera.usuarios
      : [
          ...primera.usuarios,
          {
            id: control.usuarioId,
            nombre: nombresVistos.current.get(control.usuarioId) ?? 'Persona elegida',
          },
        ];

  const alternarTipo = (tipo: TipoEventoControl) =>
    onControl({
      tipo: control.tipos.includes(tipo)
        ? control.tipos.filter((t) => t !== tipo)
        : [...control.tipos, tipo],
    });

  return (
    <>
      {consulta.isError && !consulta.isFetchNextPageError ? <AvisoDeDatosViejos /> : null}
      <PieDeDatos
        generadoEn={primera.generadoEn}
        actualizando={consulta.isRefetching}
        onActualizar={() => void consulta.refetch()}
      />
      <AvisoDeSucursalesSinModulo sucursales={primera.sucursalesSinModulo} />

      <TotalesPorTipo
        totales={primera.totales}
        elegidos={control.tipos}
        onAlternar={alternarTipo}
      />

      <div className="reportes__filtros-control">
        <CampoSeleccion
          etiqueta="Persona"
          value={control.usuarioId ?? ''}
          onChange={(e) => onControl({ usuario: e.target.value || null })}
          ayuda="Eventos que pidió o autorizó"
        >
          <option value="">Todas las personas</option>
          {personas.map((u) => (
            <option key={u.id} value={u.id}>
              {u.nombre}
            </option>
          ))}
        </CampoSeleccion>
        {hayFiltros ? (
          <Boton variante="texto" onClick={() => onControl({ usuario: null, tipo: [] })}>
            Quitar filtros
          </Boton>
        ) : null}
      </div>

      <div
        className={
          consulta.isPlaceholderData
            ? 'reportes__lista reportes__lista--cargando'
            : 'reportes__lista'
        }
        aria-busy={consulta.isPlaceholderData}
      >
        {eventos.length === 0 ? (
          <EstadoVacio icono={IconoControl} titulo="No hay eventos de control en este periodo">
            {hayFiltros
              ? 'Con estos filtros no hay anulaciones, descuentos ni cortesías. Quita un filtro o prueba con otro periodo.'
              : 'No hubo anulaciones, descuentos, cortesías ni notas de crédito. Prueba con otro periodo.'}
          </EstadoVacio>
        ) : (
          <>
            <TablaResponsiva
              etiqueta="Eventos de control"
              filas={eventos}
              clave={(e) => e.id}
              filaEnLista={(e) => (
                <article
                  className="reportes__evento"
                  aria-label={`${ETIQUETA_DE_TIPO_EVENTO[e.tipo]}: ${textoDeQueEs(e)}`}
                >
                  <div className="reportes__evento-cabecera">
                    <EtiquetaDeEstado tono={TONO_DE_TIPO[e.tipo]}>
                      {ETIQUETA_DE_TIPO_EVENTO[e.tipo]}
                    </EtiquetaDeEstado>
                    <span className="texto-ayuda">
                      {fechaHoraDeLima(e.ocurridoEn)}
                      {conSucursal ? ` · ${e.sucursal.nombre}` : ''}
                    </span>
                  </div>
                  <div className="reportes__evento-que">
                    <span className="reportes__evento-texto">{textoDeQueEs(e) || '—'}</span>
                    <Monto evento={e} />
                  </div>
                  {e.motivo ? <p className="reportes__evento-motivo">Motivo: {e.motivo}</p> : null}
                  {textoDeDestinoDeStock(e.destinoStock) ? (
                    <p className="texto-ayuda">{textoDeDestinoDeStock(e.destinoStock)}</p>
                  ) : null}
                  <p className="texto-ayuda">{textoDeQuien(e)}</p>
                  {e.equipo ? <p className="texto-ayuda">Equipo: {e.equipo.nombre}</p> : null}
                </article>
              )}
              columnas={[
                {
                  id: 'cuando',
                  encabezado: 'Cuándo',
                  sinSaltos: true,
                  celda: (e) => (
                    <span className="reportes__celda-doble">
                      <span>{fechaHoraDeLima(e.ocurridoEn)}</span>
                      {conSucursal ? (
                        <span className="texto-ayuda">{e.sucursal.nombre}</span>
                      ) : null}
                    </span>
                  ),
                },
                {
                  id: 'que',
                  encabezado: 'Qué',
                  celda: (e) => (
                    <span className="reportes__celda-doble">
                      <span>
                        <EtiquetaDeEstado tono={TONO_DE_TIPO[e.tipo]}>
                          {ETIQUETA_DE_TIPO_EVENTO[e.tipo]}
                        </EtiquetaDeEstado>
                      </span>
                      <span>{textoDeQueEs(e) || '—'}</span>
                      {e.motivo ? <span className="texto-ayuda">Motivo: {e.motivo}</span> : null}
                      {textoDeDestinoDeStock(e.destinoStock) ? (
                        <span className="texto-ayuda">{textoDeDestinoDeStock(e.destinoStock)}</span>
                      ) : null}
                    </span>
                  ),
                },
                {
                  id: 'monto',
                  encabezado: 'Monto',
                  alinear: 'derecha',
                  sinSaltos: true,
                  celda: (e) => <Monto evento={e} />,
                },
                {
                  id: 'pidio',
                  encabezado: 'Quién pidió',
                  celda: (e) => (
                    <span className="reportes__celda-doble">
                      <span>{textoDeSolicitante(e)}</span>
                      {e.equipo ? <span className="texto-ayuda">{e.equipo.nombre}</span> : null}
                    </span>
                  ),
                },
                {
                  id: 'autorizo',
                  encabezado: 'Quién autorizó',
                  celda: (e) => (
                    <span className="reportes__celda-doble">
                      <span>{textoDeAutorizador(e)}</span>
                      {e.conClave ? (
                        <span className="texto-ayuda">Con clave de supervisor</span>
                      ) : null}
                    </span>
                  ),
                },
              ]}
            />
            {consulta.hasNextPage ? (
              <Boton
                bloque
                onClick={() => void consulta.fetchNextPage()}
                cargando={consulta.isFetchingNextPage}
                textoCargando="Cargando…"
              >
                Cargar más eventos
              </Boton>
            ) : null}
            {consulta.isFetchNextPageError ? (
              <p className="texto-ayuda" role="alert">
                No pudimos cargar más eventos. Toca «Cargar más eventos» para intentarlo de nuevo.
              </p>
            ) : null}
            <p className="texto-ayuda">
              {plural(eventos.length, 'evento', 'eventos')} a la vista
              {consulta.hasNextPage ? '. Hay más por cargar.' : '.'}
            </p>
          </>
        )}
      </div>
    </>
  );
}
