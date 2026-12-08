import type { KardexRespuesta, MovimientoKardex } from '@restaurante/contratos';
import {
  ContenidoDeFila,
  EstadoVacio,
  EtiquetaDeEstado,
  IconoHistorial,
  IconoReloj,
  TablaResponsiva,
  claseFila,
  clases,
} from '@restaurante/ui';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { costoEnSoles, textoDeDocumento, totalEnSoles } from './compras';
import {
  ETIQUETA_DE_CONTROL,
  ETIQUETA_DE_TIPO,
  cantidadConSigno,
  detalleDeMovimiento,
  fechaDeMovimiento,
  textoDeAutor,
} from './inventario';
import { rutaDeIngresoEnInventario } from './rutas';
import './inventario.css';

/**
 * Lo que comparten el kardex de Inventario (007, criterio 52) y el de Reportes (009, criterio 74): el saldo de arriba y
 * la lista de movimientos, en tabla desde 768 px y en filas en celular. Solo muestran; lo que cambia datos (fijar el
 * mínimo) lo pone `KardexPagina` como hijo de la cabecera.
 */

/** El saldo, el costo promedio y lo valorizado de un producto. `minimo` solo se pasa donde el mínimo es conocido. */
export function CabeceraDeKardex({
  kardex,
  minimo,
  children,
}: {
  kardex: Pick<KardexRespuesta, 'saldo' | 'producto' | 'costoPromedio' | 'valorizado'>;
  /** El mínimo del producto (`null` si no tiene); sin esta propiedad no se muestra la línea. */
  minimo?: { valor: number | null };
  /** Lo que va debajo (los botones del mínimo, en Inventario). */
  children?: ReactNode;
}) {
  const { saldo } = kardex;
  return (
    <section className="kardex__cabecera" aria-label="Saldo actual">
      <span className="kardex__saldo-etiqueta">Saldo ahora</span>
      <span
        className={
          saldo < 0
            ? 'kardex__saldo kardex__saldo--debe'
            : saldo === 0
              ? 'kardex__saldo kardex__saldo--cero'
              : 'kardex__saldo'
        }
      >
        {saldo < 0 ? `−${Math.abs(saldo)}` : saldo}
      </span>
      <span className="kardex__control">
        {ETIQUETA_DE_CONTROL[kardex.producto.tipoControlStock]}
        {saldo < 0 ? ' · Se vendió de más' : saldo === 0 ? ' · Sin stock' : ''}
      </span>
      <dl className="kardex__valores">
        <div>
          <dt>Costo promedio</dt>
          <dd>{costoEnSoles(kardex.costoPromedio)}</dd>
        </div>
        <div>
          <dt>Valorizado</dt>
          <dd>{totalEnSoles(kardex.valorizado)}</dd>
        </div>
        {minimo ? (
          <div>
            <dt>Mínimo</dt>
            <dd>{minimo.valor ?? 'Sin mínimo'}</dd>
          </div>
        ) : null}
      </dl>
      {children}
    </section>
  );
}

/**
 * La lista de movimientos de un producto, del más nuevo al más viejo. `conEnlaces` es `false` cuando el kardex es de otra
 * sucursal que la activa (el Administrador mirando desde Reportes): el ingreso de mercadería solo se abre en la activa.
 */
export function TablaDeKardex({
  nombre,
  movimientos,
  conEnlaces = true,
}: {
  nombre: string;
  movimientos: readonly MovimientoKardex[];
  conEnlaces?: boolean;
}) {
  if (movimientos.length === 0)
    return (
      <EstadoVacio icono={IconoHistorial} titulo="Sin movimientos todavía">
        Aquí aparecerán las cargas, ventas, ajustes y mermas de este producto.
      </EstadoVacio>
    );
  return (
    <TablaResponsiva
      etiqueta={`Movimientos de ${nombre}`}
      filas={[...movimientos]}
      clave={claveDeMovimiento}
      filaEnLista={(m) => <FilaDeMovimiento movimiento={m} conEnlaces={conEnlaces} />}
      columnas={[
        {
          id: 'fecha',
          encabezado: 'Fecha',
          sinSaltos: true,
          celda: (m) => (m.pendiente ? '—' : fechaDeMovimiento(m.fecha)),
        },
        {
          id: 'tipo',
          encabezado: 'Tipo',
          celda: (m) => (
            <span className="kardex__tipo">
              <b>{ETIQUETA_DE_TIPO[m.tipo]}</b>
              {m.pendiente ? <Pendiente /> : null}
              {detalleDeMovimiento(m) ? (
                <span className="texto-ayuda">{detalleDeMovimiento(m)}</span>
              ) : null}
              <span className="texto-ayuda">{textoDeAutor(m.autor)}</span>
              {conEnlaces ? <EnlaceAlIngreso movimiento={m} /> : null}
            </span>
          ),
        },
        {
          id: 'cantidad',
          encabezado: 'Cantidad',
          alinear: 'derecha',
          sinSaltos: true,
          celda: (m) => <Cantidad cantidad={m.cantidad} />,
        },
        {
          id: 'saldo',
          encabezado: 'Saldo',
          alinear: 'derecha',
          sinSaltos: true,
          celda: (m) => <span className="kardex__cifra">{m.saldo}</span>,
        },
        {
          id: 'costo',
          encabezado: 'Costo unitario',
          alinear: 'derecha',
          sinSaltos: true,
          celda: (m) => (
            <span className="kardex__costo-celda">
              {costoEnSoles(m.costoUnitario)}
              {m.costoTotal !== null ? (
                <span className="texto-ayuda">total {totalEnSoles(m.costoTotal)}</span>
              ) : null}
            </span>
          ),
        },
        {
          id: 'promedio',
          encabezado: 'Promedio después',
          alinear: 'derecha',
          celda: (m) => costoEnSoles(m.costoPromedio),
        },
      ]}
    />
  );
}

/**
 * De dónde viene un ingreso y a dónde lleva (007, criterio 84): el proveedor y el documento de un `INGRESO`, y el
 * enlace al ingreso de un `INGRESO` y de su `ANULACION_INGRESO`.
 */
function EnlaceAlIngreso({ movimiento: m }: { movimiento: MovimientoKardex }) {
  if ((m.tipo !== 'INGRESO' && m.tipo !== 'ANULACION_INGRESO') || m.origen.id === null) return null;
  const detalle = m.origen.detalle;
  return (
    <Link to={rutaDeIngresoEnInventario(m.origen.id)} className="enlace-texto kardex__ingreso">
      {detalle
        ? `${detalle.proveedor.nombre} · ${textoDeDocumento(detalle.documento)}`
        : 'Ver el ingreso'}
    </Link>
  );
}

/** El costo de un movimiento en celular: lo que valió cada unidad, el total y cómo quedó el promedio. */
function CostoDeMovimiento({
  movimiento: m,
  conEnlaces,
}: {
  movimiento: MovimientoKardex;
  conEnlaces: boolean;
}) {
  const conCosto = m.costoUnitario !== null;
  const enlace = conEnlaces && (m.tipo === 'INGRESO' || m.tipo === 'ANULACION_INGRESO');
  if (!conCosto && !enlace) return null;
  return (
    <span className="kardex__costos">
      {conCosto ? (
        <span>
          Costo {costoEnSoles(m.costoUnitario)} c/u · {totalEnSoles(m.costoTotal)} · Promedio{' '}
          {costoEnSoles(m.costoPromedio)}
        </span>
      ) : null}
      {conEnlaces ? <EnlaceAlIngreso movimiento={m} /> : null}
    </span>
  );
}

/** El cierre pendiente no tiene número: se identifica por lo que es. */
const claveDeMovimiento = (m: MovimientoKardex): string =>
  m.numero === null ? `pendiente-${m.origen.tipo}` : `m-${m.numero}`;

/** "Cierre pendiente": lo que va a pasar al empezar el día, dicho con palabras y con reloj. */
export function Pendiente() {
  return (
    <EtiquetaDeEstado tono="alerta" icono={IconoReloj}>
      Cierre pendiente
    </EtiquetaDeEstado>
  );
}

/** La cantidad con su signo: el color la refuerza, el signo la dice. */
function Cantidad({ cantidad }: { cantidad: number }) {
  return (
    <span className={cantidad < 0 ? 'kardex__cantidad kardex__cantidad--sale' : 'kardex__cantidad'}>
      {cantidadConSigno(cantidad)}
    </span>
  );
}

/** Un movimiento en celular: tipo y detalle a la izquierda, cantidad con el saldo a la derecha, y debajo fecha y autor. */
function FilaDeMovimiento({
  movimiento: m,
  conEnlaces,
}: {
  movimiento: MovimientoKardex;
  conEnlaces: boolean;
}) {
  const detalle = detalleDeMovimiento(m);
  return (
    <div className={clases(claseFila(), 'kardex__fila', m.pendiente && 'kardex__fila--pendiente')}>
      <ContenidoDeFila
        titulo={
          <span className="kardex__tipo">
            <b>{ETIQUETA_DE_TIPO[m.tipo]}</b>
            {m.pendiente ? <Pendiente /> : null}
          </span>
        }
        ayuda={[
          detalle,
          m.pendiente
            ? 'Se registra al empezar el día'
            : `${fechaDeMovimiento(m.fecha)} · ${textoDeAutor(m.autor)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        derecha={
          <span className="kardex__derecha">
            <Cantidad cantidad={m.cantidad} />
            <span className="kardex__saldo-chico">Saldo {m.saldo}</span>
          </span>
        }
        extra={<CostoDeMovimiento movimiento={m} conEnlaces={conEnlaces} />}
      />
    </div>
  );
}
