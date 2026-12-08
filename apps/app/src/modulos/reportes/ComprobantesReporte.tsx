import type { ComprobantesDeSucursal } from '@restaurante/contratos';
import {
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  Icono,
  IconoAlerta,
  IconoDerecha,
  IconoDocumento,
} from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { nombreDelMes } from '../../lib/formato';
import { soles } from '../caja/turno';
import { NOMBRE_DE_ESTADO, NOMBRE_DE_TIPO_DOCUMENTO } from '../facturacion/facturacion';
import {
  AvisoDeDatosViejos,
  AvisoDeSucursalesSinModulo,
  BloqueDeReporte,
  ErrorDeReporte,
  FilaDeLibro,
  Libro,
  PieDeDatos,
} from './piezas';
import {
  CLAVES_REPORTES,
  cantidadConMiles,
  consultarComprobantes,
  plural,
  textoDeCuota,
  usoDeLaCuota,
} from './reportes';

const ESTADOS = ['POR_ENVIAR', 'ENVIADO', 'ACEPTADO', 'RECHAZADO', 'ANULADO'] as const;

interface Props {
  alcance: string;
  mes: string;
  /** La sucursal que eligió el Administrador; `null` son todas las suyas. */
  sucursalId: string | null;
  /**
   * La dirección del panel de comprobantes de 006 para un estado (o los que tienen alerta) de una sucursal; `null` si esta
   * persona no ve el panel (criterio 64): entonces los estados son solo cifras.
   */
  direccionDelPanel:
    | ((cambios: {
        estado?: (typeof ESTADOS)[number];
        alerta?: boolean;
        sucursalId: string;
      }) => string)
    | null;
}

/**
 * Reportes › Comprobantes (criterio 75): el mes elegido, por sucursal, con la cuota del plan consumida, cuántos
 * comprobantes hay en cada estado ante SUNAT (cada uno lleva al panel de 006 ya filtrado), cuántos tienen alerta y el
 * total por tipo. Los simulados cuentan aquí (son de la sucursal) pero no van al Excel. Las cifras las suma la API.
 */
export function ComprobantesReporte({ alcance, mes, sucursalId, direccionDelPanel }: Props) {
  const consulta = useQuery({
    queryKey: CLAVES_REPORTES.comprobantes(alcance, mes, sucursalId),
    queryFn: ({ signal }) => consultarComprobantes(mes, sucursalId, signal),
  });
  const r = consulta.data;

  if (consulta.isPending)
    return (
      <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando los comprobantes del mes" />
    );
  if (!r)
    return (
      <ErrorDeReporte
        error={consulta.error}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      />
    );

  const variasSucursales = r.sucursales.length > 1;
  return (
    <>
      {consulta.isError ? <AvisoDeDatosViejos /> : null}
      <PieDeDatos
        generadoEn={r.generadoEn}
        actualizando={consulta.isFetching}
        onActualizar={() => void consulta.refetch()}
      />
      <AvisoDeSucursalesSinModulo sucursales={r.sucursalesSinModulo} />

      {r.totales.cantidad === 0 ? (
        <EstadoVacio
          icono={IconoDocumento}
          titulo={`No hay comprobantes en ${nombreDelMes(r.mes)}`}
        >
          Prueba con otro mes{variasSucursales || sucursalId === null ? ' o con otra sucursal' : ''}
          . Los comprobantes aparecen aquí apenas se emiten.
        </EstadoVacio>
      ) : (
        <>
          {variasSucursales ? (
            <Libro etiqueta="Todas las sucursales">
              <FilaDeLibro
                etiqueta="Comprobantes de todas las sucursales"
                ayuda={ESTADOS.filter((e) => r.totales.porEstado[e] > 0)
                  .map(
                    (e) =>
                      `${r.totales.porEstado[e]} ${NOMBRE_DE_ESTADO[e].toLocaleLowerCase('es-PE')}`,
                  )
                  .join(' · ')}
                valor={cantidadConMiles(r.totales.cantidad)}
                fuerte
              />
            </Libro>
          ) : null}
          {r.sucursales.map((s) => (
            <SucursalDelMes key={s.sucursal.id} datos={s} direccionDelPanel={direccionDelPanel} />
          ))}
        </>
      )}
    </>
  );
}

/** Lo de una sucursal en el mes: cuota, estados y tipos, cada uno en su baldosa. */
function SucursalDelMes({
  datos: s,
  direccionDelPanel,
}: {
  datos: ComprobantesDeSucursal;
  direccionDelPanel: Props['direccionDelPanel'];
}) {
  const cuota = textoDeCuota(s.cuota);
  const uso = usoDeLaCuota(s.cuota);
  const total = ESTADOS.reduce((suma, e) => suma + s.porEstado[e], 0);
  const enlace = (cambios: { estado?: (typeof ESTADOS)[number]; alerta?: boolean }) =>
    direccionDelPanel ? direccionDelPanel({ ...cambios, sucursalId: s.sucursal.id }) : null;

  return (
    <BloqueDeReporte
      titulo={s.sucursal.nombre}
      ayuda={[
        plural(total, 'comprobante', 'comprobantes'),
        s.simulados > 0 ? `${plural(s.simulados, 'simulado', 'simulados')} incluidos` : null,
      ]
        .filter(Boolean)
        .join(' · ')}
    >
      <div className="reportes__subbloque">
        <h3 className="reportes__rotulo">Cuota del plan</h3>
        <Libro etiqueta={`Cuota del plan de ${s.sucursal.nombre}`}>
          <FilaDeLibro
            etiqueta={cuota.principal}
            ayuda={
              cuota.excedente === null
                ? cuota.lineaDelPlan
                : `${cuota.lineaDelPlan} · La cuota no bloquea la emisión`
            }
            valor={
              cuota.excedente !== null ? (
                <EtiquetaDeEstado tono="alerta" icono={IconoAlerta}>
                  {cuota.excedente}
                </EtiquetaDeEstado>
              ) : uso !== null ? (
                `${uso}\u00a0%`
              ) : (
                ''
              )
            }
            {...(uso !== null ? { barra: uso } : {})}
          />
        </Libro>
      </div>

      <div className="reportes__subbloque">
        <h3 className="reportes__rotulo">Estado ante SUNAT</h3>
        <Libro etiqueta={`Estado de los comprobantes de ${s.sucursal.nombre}`}>
          {ESTADOS.map((e) => (
            <FilaDeEstado
              key={e}
              etiqueta={NOMBRE_DE_ESTADO[e]}
              cantidad={s.porEstado[e]}
              direccion={enlace({ estado: e })}
            />
          ))}
          <FilaDeEstado
            etiqueta="Con alerta"
            ayuda="Rechazados, demorados o detenidos en el envío"
            cantidad={s.alertas}
            direccion={enlace({ alerta: true })}
          />
        </Libro>
      </div>

      {s.porTipo.length > 0 ? (
        <div className="reportes__subbloque">
          <h3 className="reportes__rotulo">Por tipo de comprobante</h3>
          <Libro etiqueta={`Comprobantes de ${s.sucursal.nombre} por tipo`}>
            {s.porTipo.map((t) => (
              <FilaDeLibro
                key={t.tipo}
                etiqueta={NOMBRE_DE_TIPO_DOCUMENTO[t.tipo]}
                ayuda={plural(t.cantidad, 'comprobante', 'comprobantes')}
                valor={soles(t.total)}
              />
            ))}
          </Libro>
        </div>
      ) : null}
    </BloqueDeReporte>
  );
}

/**
 * Una fila de estado: con su cantidad y, si hay comprobantes y la persona ve el panel, un enlace a ese estado en el panel
 * de 006 (criterio 64). Sin enlace es una fila de cifras, en gris si está en cero.
 */
function FilaDeEstado({
  etiqueta,
  ayuda,
  cantidad,
  direccion,
}: {
  etiqueta: string;
  ayuda?: string;
  cantidad: number;
  direccion: string | null;
}) {
  if (direccion === null || cantidad === 0)
    return (
      <FilaDeLibro
        etiqueta={etiqueta}
        {...(ayuda ? { ayuda } : {})}
        valor={cantidad}
        apagada={cantidad === 0}
      />
    );
  return (
    <li className="reportes__fila reportes__fila--enlace">
      <Link
        to={direccion}
        className="reportes__fila-enlace"
        aria-label={`${etiqueta}: ${cantidad}. Ver en el panel de comprobantes`}
      >
        <span className="reportes__etiqueta">
          {etiqueta}
          {ayuda ? <span className="reportes__fila-ayuda">{ayuda}</span> : null}
        </span>
        <span className="reportes__valor">{cantidad}</span>
        <Icono icono={IconoDerecha} tamano={20} />
      </Link>
    </li>
  );
}
