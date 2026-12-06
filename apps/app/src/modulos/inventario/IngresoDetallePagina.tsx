import type { IngresoMercaderiaRespuesta } from '@restaurante/contratos';
import {
  Aviso,
  Boton,
  CampoTexto,
  ContenidoDeFila,
  ErrorDeCarga,
  EsqueletoDeLista,
  Hoja,
  IconoBloqueo,
  Segmentos,
  TablaResponsiva,
  claseBoton,
  claseFila,
  clases,
} from '@restaurante/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { nuevaClaveDeIdempotencia } from '../../lib/api';
import { useEnvioPendiente } from '../../lib/envios';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { fechaHoraDeLima, formatearFecha } from '../../lib/formato';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';
import { usePermiso } from '../acceso/permisos';
import { useSesionActiva } from '../acceso/sesion';
import {
  CLAVES_COMPRAS,
  anularIngreso,
  consultarIngreso,
  costoEnSoles,
  datosDeProveedor,
  textoDeDocumento,
  totalEnSoles,
} from './compras';
import { EtiquetaDeAnulado } from './IngresosLista';
import { rutasDeMercaderia, type LugarDeMercaderia } from './rutas';
import { LARGO_DEL_MOTIVO } from './inventario';
import './inventario.css';

/** Atajos de motivo de una anulación, de un toque. */
const MOTIVOS_DE_ANULACION = [
  'Error al digitar',
  'Se registró dos veces',
  'Mercadería devuelta',
] as const;

interface EstadoDeLlegada {
  /** El ingreso se acaba de registrar: la pantalla lo celebra y muestra el saldo nuevo. */
  registrado?: boolean;
}

/**
 * `Mercadería › ingreso` (007, criterios 71, 82 y 92): el proveedor, el documento, cada producto con su costo y el saldo
 * y el promedio que quedaron, y quién lo registró. Recién registrado, dice el saldo nuevo de cada producto. El
 * Supervisor y el Administrador pueden anularlo con un motivo: la mercadería sale del stock y el documento queda libre para
 * registrarse otra vez; el Cajero lo ve, pero no lo anula.
 */
export function IngresoDetallePagina({ lugar }: { lugar: LugarDeMercaderia }) {
  const rutas = rutasDeMercaderia(lugar);
  const { id = '' } = useParams();
  const recienRegistrado = (useLocation().state as EstadoDeLlegada | null)?.registrado === true;
  const sucursalId = useSesionActiva().sucursal?.id ?? '';
  const puedeAnular = usePermiso('AJUSTAR_STOCK') === 'permitido';

  const consulta = useQuery({
    queryKey: CLAVES_COMPRAS.ingreso(id),
    enabled: sucursalId !== '' && id !== '',
    queryFn: ({ signal }) => consultarIngreso(id, signal),
    staleTime: 0,
  });
  const ingreso = consulta.data;

  let contenido;
  if (consulta.isPending) {
    contenido = <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando el ingreso" />;
  } else if (!ingreso) {
    const noExiste =
      consulta.error instanceof ErrorApi && consulta.error.codigo === 'NO_ENCONTRADO';
    contenido = (
      <ErrorDeCarga
        titulo={noExiste ? 'No encontramos este ingreso' : 'No pudimos cargar el ingreso'}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      >
        {noExiste
          ? 'No existe o es de otra sucursal. Vuelve a la lista de mercadería.'
          : mensajeDeError(consulta.error, {
              MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
              PROHIBIDO: 'Tu usuario no puede ver los ingresos de mercadería.',
            })}
      </ErrorDeCarga>
    );
  } else {
    contenido = (
      <Detalle
        ingreso={ingreso}
        recienRegistrado={recienRegistrado}
        puedeAnular={puedeAnular}
        rutaDeLista={rutas.lista}
        errorDeActualizacion={consulta.isError}
      />
    );
  }

  return (
    <Pagina titulo="Ingreso de mercadería" atras={rutas.atrasDeIngreso} ancho="ancho">
      {contenido}
    </Pagina>
  );
}

function Detalle({
  ingreso,
  recienRegistrado,
  puedeAnular,
  rutaDeLista,
  errorDeActualizacion,
}: {
  ingreso: IngresoMercaderiaRespuesta;
  recienRegistrado: boolean;
  puedeAnular: boolean;
  rutaDeLista: string;
  errorDeActualizacion: boolean;
}) {
  const [anulando, setAnulando] = useState(false);
  const anulado = ingreso.anulacion !== null;
  return (
    <>
      {errorDeActualizacion ? (
        <Aviso tipo="alerta" titulo="No pudimos actualizar el ingreso">
          Lo que ves puede estar desactualizado. Seguimos intentando.
        </Aviso>
      ) : null}
      {recienRegistrado && !anulado ? (
        <Aviso tipo="ok" titulo="Ingreso registrado">
          El stock y el costo promedio ya se actualizaron. Abajo ves cómo quedó cada producto.
        </Aviso>
      ) : null}
      {ingreso.anulacion ? (
        <Aviso tipo="error" titulo="Ingreso anulado" icono={IconoBloqueo}>
          {ingreso.anulacion.anuladoPor.nombre} lo anuló el{' '}
          {fechaHoraDeLima(ingreso.anulacion.anuladoEn)}. Motivo: {ingreso.anulacion.motivo}. La
          mercadería salió del stock y el documento puede registrarse otra vez.
        </Aviso>
      ) : null}

      <section className="ingreso__cabecera" aria-label="Datos del ingreso">
        <div className="ingreso__cabecera-titulo">
          <h2 className="ingreso__proveedor">{ingreso.proveedor.nombre}</h2>
          {anulado ? <EtiquetaDeAnulado /> : null}
        </div>
        <dl className="ingreso__datos">
          <div>
            <dt>Documento</dt>
            <dd>{textoDeDocumento(ingreso.documento)}</dd>
          </div>
          <div>
            <dt>Fecha del documento</dt>
            <dd>{formatearFecha(ingreso.fechaDocumento)}</dd>
          </div>
          {datosDeProveedor({ ruc: ingreso.proveedor.ruc, telefono: null }) ? (
            <div>
              <dt>Proveedor</dt>
              <dd>{datosDeProveedor({ ruc: ingreso.proveedor.ruc, telefono: null })}</dd>
            </div>
          ) : null}
          <div>
            <dt>Registrado</dt>
            <dd>
              {fechaHoraDeLima(ingreso.registradoEn)} · {ingreso.registradoPor.nombre}
            </dd>
          </div>
          {ingreso.observacion ? (
            <div>
              <dt>Observación</dt>
              <dd>{ingreso.observacion}</dd>
            </div>
          ) : null}
          <div className="ingreso__datos-total">
            <dt>Total</dt>
            <dd>{totalEnSoles(ingreso.total)}</dd>
          </div>
        </dl>
      </section>

      <TablaResponsiva
        etiqueta="Productos del ingreso"
        filas={ingreso.lineas}
        clave={(l) => l.productoId}
        filaEnLista={(l) => (
          <div className={clases(claseFila(anulado), 'ingreso__fila')}>
            <ContenidoDeFila
              titulo={l.nombre}
              ayuda={`${l.cantidad} × ${costoEnSoles(l.costoUnitario)} = ${totalEnSoles(l.costoTotal)}`}
              apagada={anulado}
              derecha={
                <span className="ingreso__saldo">
                  <b>{l.saldoDespues}</b>
                  <span className="texto-ayuda">saldo después</span>
                </span>
              }
              extra={
                <span className="texto-ayuda">
                  Costo promedio después: {costoEnSoles(l.costoPromedioDespues)}
                </span>
              }
            />
          </div>
        )}
        columnas={[
          { id: 'producto', encabezado: 'Producto', celda: (l) => <b>{l.nombre}</b> },
          {
            id: 'cantidad',
            encabezado: 'Cantidad',
            alinear: 'derecha',
            sinSaltos: true,
            celda: (l) => l.cantidad,
          },
          {
            id: 'unitario',
            encabezado: 'Costo unitario',
            alinear: 'derecha',
            sinSaltos: true,
            celda: (l) => costoEnSoles(l.costoUnitario),
          },
          {
            id: 'costo',
            encabezado: 'Costo total',
            alinear: 'derecha',
            sinSaltos: true,
            celda: (l) => totalEnSoles(l.costoTotal),
          },
          {
            id: 'saldo',
            encabezado: 'Saldo después',
            alinear: 'derecha',
            sinSaltos: true,
            celda: (l) => <b>{l.saldoDespues}</b>,
          },
          {
            id: 'promedio',
            encabezado: 'Promedio después',
            alinear: 'derecha',
            sinSaltos: true,
            celda: (l) => costoEnSoles(l.costoPromedioDespues),
          },
        ]}
      />

      <div className="ingreso__acciones">
        <Link to={rutaDeLista} className={claseBoton('secundario', true)}>
          Ver todos los ingresos
        </Link>
        {puedeAnular && !anulado ? (
          <div className="ui-acciones__separada">
            <p className="texto-ayuda">
              Un ingreso no se edita. Si hay un error, anúlalo y regístralo de nuevo.
            </p>
            <Boton variante="peligro" bloque onClick={() => setAnulando(true)}>
              Anular ingreso
            </Boton>
          </div>
        ) : null}
      </div>

      <AnularHoja ingreso={ingreso} abierta={anulando} onCerrar={() => setAnulando(false)} />
    </>
  );
}

function AnularHoja({
  ingreso,
  abierta,
  onCerrar,
}: {
  ingreso: IngresoMercaderiaRespuesta;
  abierta: boolean;
  onCerrar: () => void;
}) {
  return (
    <Hoja abierta={abierta} onCerrar={onCerrar} titulo="Anular ingreso">
      <FormularioDeAnulacion ingreso={ingreso} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDeAnulacion({
  ingreso,
  onCerrar,
}: {
  ingreso: IngresoMercaderiaRespuesta;
  onCerrar: () => void;
}) {
  const clientes = useQueryClient();
  const { enviar, pendiente } = useEnvioPendiente();
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  const motivoLimpio = motivo.trim();
  // La clave se conserva mientras el motivo no cambie: repetir el toque no anula dos veces.
  const intento = useRef<{ motivo: string; clave: string } | null>(null);

  async function anular() {
    if (guardando || motivoLimpio === '') return;
    setFallo(null);
    if (intento.current?.motivo !== motivoLimpio) {
      intento.current = { motivo: motivoLimpio, clave: nuevaClaveDeIdempotencia() };
    }
    setGuardando(true);
    try {
      const anulado = await enviar(
        (extra) => anularIngreso(ingreso.id, motivoLimpio, extra),
        undefined,
        undefined,
        intento.current.clave,
      );
      clientes.setQueryData(CLAVES_COMPRAS.ingreso(ingreso.id), anulado);
      void clientes.invalidateQueries({ queryKey: CLAVES_TIEMPO_REAL.inventario });
      onCerrar();
    } catch (error) {
      setGuardando(false);
      setFallo(
        error instanceof ErrorApi && error.codigo === 'CONFLICTO'
          ? 'Este ingreso ya estaba anulado. Actualizamos la pantalla.'
          : mensajeDeError(error, {
              PROHIBIDO: 'Tu usuario no puede anular ingresos.',
              NO_ENCONTRADO: 'Este ingreso ya no existe o es de otra sucursal.',
              MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
              CLAVE_IDEMPOTENCIA_REUTILIZADA:
                'Esta anulación ya se había enviado con otro motivo. Revisa el ingreso antes de repetirla.',
            }),
      );
      if (error instanceof ErrorApi && error.codigo === 'CONFLICTO') {
        void clientes.invalidateQueries({ queryKey: CLAVES_COMPRAS.ingreso(ingreso.id) });
      }
    }
  }

  return (
    <div className="operacion__confirmacion">
      {fallo ? (
        <Aviso tipo="error" titulo="No se anuló">
          {fallo}
        </Aviso>
      ) : null}
      <Aviso tipo="alerta" titulo="Qué pasará al anular">
        Se descuenta del stock lo que entró:{' '}
        {ingreso.lineas.map((l) => `${l.cantidad} de ${l.nombre}`).join(', ')}. Si ya se vendió
        parte, el saldo puede quedar en negativo. El documento queda libre para registrarse otra
        vez.
      </Aviso>
      <div className="operacion__motivo">
        <Segmentos<string>
          etiqueta="Motivo, de un toque"
          opciones={MOTIVOS_DE_ANULACION.map((m) => ({ valor: m, etiqueta: m }))}
          valor={motivoLimpio}
          onCambio={setMotivo}
        />
        <CampoTexto
          etiqueta="Motivo"
          value={motivo}
          maxLength={LARGO_DEL_MOTIVO}
          autoComplete="off"
          enterKeyHint="done"
          placeholder="Por qué se anula"
          ayuda="Queda en el kardex y en la auditoría."
          onChange={(e) => setMotivo(e.target.value)}
        />
      </div>
      <Boton
        variante="peligro-lleno"
        bloque
        cargando={guardando}
        textoCargando={pendiente ? 'Pendiente de envío' : 'Anulando…'}
        disabled={motivoLimpio === ''}
        onClick={() => void anular()}
      >
        Anular ingreso
      </Boton>
      <Boton variante="texto" bloque disabled={guardando} onClick={onCerrar} data-foco-inicial>
        No anular
      </Boton>
    </div>
  );
}
