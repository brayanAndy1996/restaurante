import type { IngresoMercaderiaRespuesta } from '@restaurante/contratos';
import {
  ContenidoDeFila,
  EtiquetaDeEstado,
  IconoBloqueo,
  TablaResponsiva,
  claseFila,
} from '@restaurante/ui';
import { Link } from 'react-router-dom';
import { formatearFecha, fechaHoraDeLima } from '../../lib/formato';
import { textoDeDocumento, totalEnSoles } from './compras';

/** "2 productos" o "1 producto". */
export const textoDeProductos = (cantidad: number): string =>
  cantidad === 1 ? '1 producto' : `${cantidad} productos`;

/** La marca de un ingreso anulado: con palabras y con icono, nunca solo el color. */
export function EtiquetaDeAnulado() {
  return (
    <EtiquetaDeEstado tono="mal" icono={IconoBloqueo}>
      Anulado
    </EtiquetaDeEstado>
  );
}

/**
 * Los ingresos de mercadería, del más nuevo al más viejo (007, criterio 92). En celular, una baldosa por ingreso con el
 * proveedor, el documento y el total; desde 768 px, una tabla. Tocar uno abre su detalle.
 */
export function IngresosLista({
  ingresos,
  rutaDeIngreso,
}: {
  ingresos: readonly IngresoMercaderiaRespuesta[];
  rutaDeIngreso: (id: string) => string;
}) {
  return (
    <TablaResponsiva
      etiqueta="Ingresos de mercadería"
      filas={[...ingresos]}
      clave={(i) => i.id}
      apagada={(i) => i.anulacion !== null}
      filaEnLista={(i) => (
        <Link
          to={rutaDeIngreso(i.id)}
          className={claseFila(i.anulacion !== null)}
          aria-label={`${i.proveedor.nombre}, ${textoDeDocumento(i.documento)}, ${totalEnSoles(i.total)}${i.anulacion ? ', anulado' : ''}. Ver ingreso`}
        >
          <ContenidoDeFila
            titulo={i.proveedor.nombre}
            ayuda={`${textoDeDocumento(i.documento)} · ${formatearFecha(i.fechaDocumento)} · ${textoDeProductos(i.lineas.length)}`}
            apagada={i.anulacion !== null}
            derecha={
              <span className="ingresos__total">
                <b>{totalEnSoles(i.total)}</b>
                {i.anulacion ? <EtiquetaDeAnulado /> : null}
              </span>
            }
          />
        </Link>
      )}
      columnas={[
        {
          id: 'fecha',
          encabezado: 'Fecha del documento',
          celda: (i) => (
            <span className="ingresos__celda">
              <b className="ingresos__fecha">{formatearFecha(i.fechaDocumento)}</b>
              <span className="texto-ayuda">
                Registrado {fechaHoraDeLima(i.registradoEn)} · {i.registradoPor.nombre}
              </span>
            </span>
          ),
        },
        {
          id: 'proveedor',
          encabezado: 'Proveedor y documento',
          celda: (i) => (
            <span className="ingresos__celda">
              <Link to={rutaDeIngreso(i.id)} className="enlace-texto inventario__nombre">
                {i.proveedor.nombre}
              </Link>
              <span className="texto-ayuda">
                {textoDeDocumento(i.documento)} · {textoDeProductos(i.lineas.length)}
              </span>
            </span>
          ),
        },
        {
          id: 'total',
          encabezado: 'Total',
          alinear: 'derecha',
          sinSaltos: true,
          celda: (i) => <b>{totalEnSoles(i.total)}</b>,
        },
        {
          id: 'estado',
          encabezado: 'Estado',
          celda: (i) =>
            i.anulacion ? (
              <EtiquetaDeAnulado />
            ) : (
              <EtiquetaDeEstado tono="ok">Vigente</EtiquetaDeEstado>
            ),
        },
      ]}
    />
  );
}
