import type { AlertaStock } from '@restaurante/contratos';
import {
  Aviso,
  ContenidoDeFila,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  IconoAlerta,
  IconoExito,
  TablaResponsiva,
  claseFila,
} from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { fechaHoraDeLima } from '../../lib/formato';
import { useIntervaloDeSondeo } from '../../lib/tiempo-real';
import { useSesionActiva } from '../acceso/sesion';
import { CLAVES_COMPRAS, consultarAlertas, textoDeProductosBajoMinimo } from './compras';
import { SeccionesDeInventario } from './SeccionesDeInventario';
import './inventario.css';

/** El saldo con palabras si está en cero o en negativo: nunca solo el color. */
function Saldo({ alerta }: { alerta: AlertaStock }) {
  return (
    <span className="inventario__saldo">
      <span
        className={
          alerta.saldo < 0
            ? 'inventario__cifra inventario__cifra--debe'
            : alerta.saldo === 0
              ? 'inventario__cifra inventario__cifra--cero'
              : 'inventario__cifra'
        }
      >
        {alerta.saldo < 0 ? `−${Math.abs(alerta.saldo)}` : alerta.saldo}
      </span>
      <span className="texto-ayuda">de {alerta.stockMinimo}</span>
    </span>
  );
}

/**
 * `/inventario/alertas` (007, criterios 88 y 90): los productos bajo su mínimo, del que bajó hace más tiempo al más
 * reciente, con lo que quedan y el mínimo. Tocar uno abre su kardex. La lista se vuelve a pedir al entrar y con cada aviso
 * `inventario.alerta`; si el tiempo real está caído, cada 30 s.
 */
export function AlertasLista() {
  const sucursalId = useSesionActiva().sucursal?.id ?? '';
  const sondeo = useIntervaloDeSondeo();
  const consulta = useQuery({
    queryKey: CLAVES_COMPRAS.alertas(sucursalId),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => consultarAlertas(signal),
    staleTime: 0,
    refetchInterval: sondeo,
  });
  const alertas = consulta.data?.alertas;

  let contenido;
  if (sucursalId === '') {
    contenido = (
      <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
        Las alertas son de una sucursal. Elígela arriba, junto a tu nombre.
      </Aviso>
    );
  } else if (consulta.isPending) {
    contenido = <EsqueletoDeLista filas={4} conInicial={false} etiqueta="Cargando las alertas" />;
  } else if (!alertas) {
    contenido = (
      <ErrorDeCarga
        titulo={
          consulta.error instanceof ErrorApi && consulta.error.sinConexion
            ? 'Sin conexión'
            : 'No pudimos cargar las alertas'
        }
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      >
        {mensajeDeError(consulta.error, {
          MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
          PROHIBIDO: 'Tu usuario no puede ver las alertas de stock.',
        })}
      </ErrorDeCarga>
    );
  } else if (alertas.length === 0) {
    contenido = (
      <EstadoVacio icono={IconoExito} titulo="Ningún producto está bajo su mínimo">
        Para recibir un aviso cuando un producto baje de cierta cantidad, fija su mínimo en el
        kardex del producto.
      </EstadoVacio>
    );
  } else {
    contenido = (
      <>
        {consulta.isError ? (
          <Aviso tipo="alerta" titulo="No pudimos actualizar la lista">
            Lo que ves puede estar desactualizado. Seguimos intentando.
          </Aviso>
        ) : null}
        <p className="texto-ayuda" role="status">
          {textoDeProductosBajoMinimo(alertas.length)}. Primero, los que bajaron hace más tiempo.
        </p>
        <TablaResponsiva
          etiqueta="Productos bajo su mínimo"
          filas={alertas}
          clave={(a) => a.productoId}
          filaEnLista={(a) => (
            <Link
              to={`/inventario/${a.productoId}`}
              className={claseFila()}
              aria-label={`${a.nombre}: ${a.saldo} de un mínimo de ${a.stockMinimo}. Ver movimientos`}
            >
              <ContenidoDeFila
                titulo={a.nombre}
                ayuda={`Mínimo ${a.stockMinimo} · desde ${fechaHoraDeLima(a.desde)}`}
                derecha={<Saldo alerta={a} />}
              />
            </Link>
          )}
          columnas={[
            {
              id: 'producto',
              encabezado: 'Producto',
              celda: (a) => (
                <Link
                  to={`/inventario/${a.productoId}`}
                  className="enlace-texto inventario__nombre"
                >
                  {a.nombre}
                </Link>
              ),
            },
            {
              id: 'estado',
              encabezado: 'Estado',
              celda: () => (
                <EtiquetaDeEstado tono="alerta" icono={IconoAlerta}>
                  Bajo su mínimo
                </EtiquetaDeEstado>
              ),
            },
            {
              id: 'desde',
              encabezado: 'Desde',
              sinSaltos: true,
              celda: (a) => fechaHoraDeLima(a.desde),
            },
            {
              id: 'minimo',
              encabezado: 'Mínimo',
              alinear: 'derecha',
              sinSaltos: true,
              celda: (a) => a.stockMinimo,
            },
            {
              id: 'saldo',
              encabezado: 'Saldo',
              alinear: 'derecha',
              sinSaltos: true,
              celda: (a) => <b>{a.saldo}</b>,
            },
          ]}
        />
      </>
    );
  }

  return (
    <Pagina titulo="Inventario" ancho="ancho">
      <SeccionesDeInventario actual="alertas" />
      {contenido}
    </Pagina>
  );
}
