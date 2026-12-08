import { CampoSeleccion, CampoTexto } from '@restaurante/ui';
import { useEffect, useState } from 'react';
import { formatearFecha } from '../../lib/formato';
import {
  OPCIONES_DE_PERIODO,
  erroresDeRango,
  periodoDe,
  rangoDePeriodo,
  type FiltrosDeReporte as Filtros,
  type PeriodoElegido,
} from './reportes';

const ES_DIA = /^\d{4}-\d{2}-\d{2}$/;

interface Props {
  filtros: Filtros;
  /** El día operativo actual de la sucursal activa: de él salen los periodos rápidos. */
  hoy: string;
  /** Las sucursales entre las que el Administrador elige; vacío para el Supervisor, que ve solo la suya. */
  sucursales: readonly { id: string; nombre: string }[];
  /** El nombre de la sucursal activa (lo que ve el Supervisor, sin selector). */
  nombreDeSucursal: string;
  /**
   * Qué se filtra: el periodo (Ventas, Control, Mermas), el mes (Comprobantes) o solo la sucursal (Stock, que es el saldo
   * de ahora y no tiene periodo).
   */
  modo?: 'periodo' | 'mes' | 'sucursal';
  /** Solo con `modo="mes"`: el mes elegido, los que se pueden elegir y qué hacer al cambiarlo. */
  mes?: {
    valor: string;
    opciones: readonly { valor: string; etiqueta: string }[];
    onCambio: (mes: string) => void;
  };
  /** Lo que no viene queda como estaba; `null` quita el parámetro de la dirección. */
  onCambio: (cambios: {
    desde?: string | null;
    hasta?: string | null;
    sucursal?: string | null;
  }) => void;
}

/** "Del 01/12/2026 al 07/12/2026", o solo el día si es uno. */
function textoDelRango(f: Pick<Filtros, 'desde' | 'hasta'>): string {
  return f.desde === f.hasta
    ? formatearFecha(f.desde)
    : `Del ${formatearFecha(f.desde)} al ${formatearFecha(f.hasta)}`;
}

/**
 * Los filtros de cada reporte (criterio 47): el periodo (Hoy, Ayer, Esta semana, Este mes, Mes anterior o
 * Personalizado, de a lo más 93 días) y, para el Administrador, la sucursal. Viven en la dirección para compartirlos y
 * volver a ellos. "Hoy" es el día operativo de la sucursal, no la fecha del calendario.
 */
export function FiltrosDeReporte({
  filtros,
  hoy,
  sucursales,
  nombreDeSucursal,
  modo = 'periodo',
  mes,
  onCambio,
}: Props) {
  const [personalizado, setPersonalizado] = useState(false);
  const [borrador, setBorrador] = useState({ desde: filtros.desde, hasta: filtros.hasta });
  // Lo que cambia la dirección desde fuera (un periodo rápido, atrás en el navegador) vuelve a los campos.
  useEffect(
    () => setBorrador({ desde: filtros.desde, hasta: filtros.hasta }),
    [filtros.desde, filtros.hasta],
  );

  const periodo: PeriodoElegido = personalizado ? 'PERSONALIZADO' : periodoDe(filtros, hoy);
  const errores = erroresDeRango(filtros.desde, filtros.hasta);

  const cambiarPeriodo = (valor: PeriodoElegido) => {
    if (valor === 'PERSONALIZADO') {
      setPersonalizado(true);
      return;
    }
    setPersonalizado(false);
    const rango = rangoDePeriodo(valor, hoy);
    // "Hoy" es lo que se ve sin parámetros: la dirección queda limpia.
    onCambio(
      valor === 'HOY' ? { desde: null, hasta: null } : { desde: rango.desde, hasta: rango.hasta },
    );
  };

  const escribir = (campo: 'desde' | 'hasta', valor: string) => {
    const siguiente = { ...borrador, [campo]: valor };
    setBorrador(siguiente);
    if (ES_DIA.test(siguiente.desde) && ES_DIA.test(siguiente.hasta))
      onCambio({ desde: siguiente.desde, hasta: siguiente.hasta });
  };

  return (
    <div className="reportes__filtros">
      {modo === 'mes' && mes ? (
        <CampoSeleccion
          etiqueta="Mes"
          value={mes.valor}
          onChange={(e) => mes.onCambio(e.target.value)}
          className="reportes__periodo"
          ayuda="Por fecha de emisión del comprobante"
        >
          {mes.opciones.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.etiqueta}
            </option>
          ))}
        </CampoSeleccion>
      ) : null}

      {modo === 'periodo' ? (
        <CampoSeleccion
          etiqueta="Periodo"
          value={periodo}
          onChange={(e) => cambiarPeriodo(e.target.value as PeriodoElegido)}
          ayuda={periodo === 'PERSONALIZADO' ? undefined : textoDelRango(filtros)}
          className="reportes__periodo"
        >
          {OPCIONES_DE_PERIODO.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.etiqueta}
            </option>
          ))}
        </CampoSeleccion>
      ) : null}

      {modo === 'periodo' && periodo === 'PERSONALIZADO' ? (
        <div className="reportes__fechas">
          <CampoTexto
            etiqueta="Desde"
            type="date"
            value={borrador.desde}
            onChange={(e) => escribir('desde', e.target.value)}
            error={errores.desde}
          />
          <CampoTexto
            etiqueta="Hasta"
            type="date"
            value={borrador.hasta}
            onChange={(e) => escribir('hasta', e.target.value)}
            error={errores.hasta}
          />
        </div>
      ) : null}

      {sucursales.length > 1 ? (
        <CampoSeleccion
          etiqueta="Sucursal"
          value={filtros.sucursalId ?? ''}
          onChange={(e) => onCambio({ sucursal: e.target.value || null })}
          className="reportes__sucursal"
        >
          <option value="">Todas las sucursales</option>
          {sucursales.map((s) => (
            <option key={s.id} value={s.id}>
              {s.nombre}
            </option>
          ))}
        </CampoSeleccion>
      ) : (
        <p className="reportes__sucursal-fija">
          <span className="texto-ayuda">Sucursal</span>
          <b>{sucursales[0]?.nombre ?? nombreDeSucursal}</b>
        </p>
      )}
    </div>
  );
}
