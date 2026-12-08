import type { ReporteVentas } from '@restaurante/contratos';
import { Aviso, Boton, ErrorDeCarga, IconoReintentar } from '@restaurante/ui';
import type { ReactNode } from 'react';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { fechaHoraDeLima } from '../../lib/formato';

/** Un bloque del reporte: su título y, debajo, una sola baldosa con las filas (nunca baldosas dentro de baldosas). */
export function BloqueDeReporte({
  titulo,
  ayuda,
  children,
}: {
  titulo: string;
  ayuda?: string;
  children: ReactNode;
}) {
  return (
    <section className="reportes__bloque">
      <h2 className="reportes__subtitulo">{titulo}</h2>
      {ayuda ? <p className="texto-ayuda reportes__ayuda">{ayuda}</p> : null}
      {children}
    </section>
  );
}

/** Filas de etiqueta y valor separadas por juntas, dentro de una sola baldosa. */
export function Libro({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <ul className="reportes__libro" aria-label={etiqueta}>
      {children}
    </ul>
  );
}

export function FilaDeLibro({
  etiqueta,
  ayuda,
  valor,
  fuerte,
  grande,
  apagada,
  barra,
}: {
  etiqueta: string;
  ayuda?: ReactNode;
  valor: ReactNode;
  fuerte?: boolean;
  /** La cifra que se lee de lejos (el total vendido): una sola por pantalla. */
  grande?: boolean;
  /** Un valor en cero se lee más bajo que los que tienen algo. */
  apagada?: boolean;
  /** Largo de la barra (0 a 100) bajo la fila; sin él, no hay barra. */
  barra?: number;
}) {
  const clases = ['reportes__fila'];
  if (fuerte || grande) clases.push('reportes__fila--fuerte');
  if (grande) clases.push('reportes__fila--grande');
  if (apagada) clases.push('reportes__fila--apagada');
  return (
    <li className={clases.join(' ')}>
      <span className="reportes__etiqueta">
        {etiqueta}
        {ayuda ? <span className="reportes__fila-ayuda">{ayuda}</span> : null}
      </span>
      <span className="reportes__valor">{valor}</span>
      {barra !== undefined ? <BarraCss porcentaje={barra} /> : null}
    </li>
  );
}

/** Barra horizontal hecha con CSS: el largo es un porcentaje del ancho; el valor siempre va escrito al lado. */
export function BarraCss({ porcentaje }: { porcentaje: number }) {
  return (
    <span className="reportes__barra" aria-hidden="true">
      <span className="reportes__barra-relleno" style={{ inlineSize: `${porcentaje}%` }} />
    </span>
  );
}

/**
 * "Generado hoy 15:40" y "Actualizar": los reportes no se refrescan solos (criterio 51). Mientras vuelve a pedir, el
 * botón dice "Actualizando…" y conserva su ancho.
 */
export function PieDeDatos({
  generadoEn,
  actualizando,
  onActualizar,
}: {
  generadoEn: string;
  actualizando: boolean;
  onActualizar: () => void;
}) {
  return (
    <div className="reportes__generado">
      <p className="texto-ayuda" role="status">
        Generado {fechaHoraDeLima(generadoEn)}
      </p>
      <Boton
        variante="texto"
        icono={IconoReintentar}
        onClick={onActualizar}
        cargando={actualizando}
        textoCargando="Actualizando…"
      >
        Actualizar
      </Boton>
    </div>
  );
}

/**
 * Las sucursales que el plan dejó fuera (criterio 5): se dicen, no se esconden. `modulo` es el que les falta: Reportes
 * en casi todos, Inventario en el stock, el kardex y las mermas (criterio 54).
 */
export function AvisoDeSucursalesSinModulo({
  sucursales,
  modulo = 'Reportes',
}: {
  sucursales: ReporteVentas['sucursalesSinModulo'];
  modulo?: 'Reportes' | 'Inventario';
}) {
  if (sucursales.length === 0) return null;
  const nombres = sucursales.map((s) => s.nombre).join(', ');
  return (
    <Aviso tipo="info" titulo="Faltan sucursales en este reporte">
      {sucursales.length === 1
        ? `${nombres} no tiene ${modulo} en su plan, así que sus cifras no suman aquí.`
        : `${nombres} no tienen ${modulo} en su plan, así que sus cifras no suman aquí.`}
    </Aviso>
  );
}

/** Error al cargar un reporte: sin conexión se dice con las palabras del criterio 51; lo demás nombra el problema. */
export function ErrorDeReporte({
  error,
  onReintentar,
  reintentando,
  porCodigo,
}: {
  error: unknown;
  onReintentar: () => void;
  reintentando: boolean;
  /** Lo que se dice distinto de lo habitual para un código (por ejemplo, el módulo que falta). */
  porCodigo?: Record<string, string>;
}) {
  const sinConexion = error instanceof ErrorApi && error.sinConexion;
  return (
    <ErrorDeCarga
      titulo={sinConexion ? 'Los reportes necesitan conexión' : 'No pudimos cargar el reporte'}
      onReintentar={onReintentar}
      reintentando={reintentando}
    >
      {sinConexion
        ? 'Los reportes no se guardan en este equipo. Vuelve a conectarte y toca Reintentar.'
        : mensajeDeError(error, {
            SUCURSAL_NO_ELEGIDA: 'Elige primero tu sucursal.',
            MODULO_NO_INCLUIDO: 'Los reportes no están incluidos en el plan de esta sucursal.',
            PROHIBIDO: 'Tu usuario no puede ver los reportes.',
            NO_ENCONTRADO: 'No encontramos esa sucursal. Elige otra.',
            ...porCodigo,
          })}
    </ErrorDeCarga>
  );
}

/** Aviso cuando una actualización falló pero todavía hay datos en pantalla. */
export function AvisoDeDatosViejos() {
  return (
    <Aviso tipo="alerta" titulo="No pudimos actualizar el reporte">
      Lo que ves puede estar desactualizado. Toca Actualizar para intentarlo de nuevo.
    </Aviso>
  );
}
