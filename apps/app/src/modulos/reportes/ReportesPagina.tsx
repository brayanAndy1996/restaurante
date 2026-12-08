import { diaOperativo } from '@restaurante/dominio';
import { TIPOS_EVENTO_CONTROL, type TipoEventoControl } from '@restaurante/dominio/reportes';
import { Aviso, EsqueletoDeLista, Segmentos, type OpcionDeSegmento } from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { ahoraDelServidor } from '../../lib/api';
import { diaDeLima } from '../../lib/formato';
import { useSesionActiva } from '../acceso/sesion';
import { veLosComprobantes } from '../acceso/navegacion';
import { CLAVES_DISPONIBILIDAD } from '../disponibilidad/disponibilidad';
import { BotonExportar } from './BotonExportar';
import { ComprobantesReporte } from './ComprobantesReporte';
import { ControlReporte } from './ControlReporte';
import { FiltrosDeReporte as FiltrosDeReporteVista } from './FiltrosDeReporte';
import { KardexReporte } from './KardexReporte';
import { MermasReporte } from './MermasReporte';
import { StockReporte } from './StockReporte';
import { VentasMozos } from './VentasMozos';
import { VentasProductos } from './VentasProductos';
import { VentasResumen } from './VentasResumen';
import { VentasTurnos } from './VentasTurnos';
import {
  conCambios,
  consultarCorteDeSucursal,
  controlPedido,
  direccionDelPanel,
  erroresDeRango,
  esSeccionDeInventario,
  filtrosDeLaDireccion,
  grupoDe,
  mesDeLima,
  mesPedido,
  nombreDeSucursal,
  opcionesDeMes,
  origenPedido,
  seccionPedida,
  type AgruparProductos,
  type FiltrosDeControl,
  type GrupoDeReporte,
  type SeccionDeReporte,
  type SeccionDeVentas,
  type VistaDeInventario,
} from './reportes';
import './reportes.css';

const GRUPOS: readonly OpcionDeSegmento<GrupoDeReporte>[] = [
  { valor: 'ventas', etiqueta: 'Ventas' },
  { valor: 'control', etiqueta: 'Control' },
  { valor: 'inventario', etiqueta: 'Inventario' },
  { valor: 'comprobantes', etiqueta: 'Comprobantes' },
];

/** La primera vista de cada grupo, a la que se llega al tocarlo arriba. */
const PRIMERA_VISTA: Record<GrupoDeReporte, SeccionDeReporte> = {
  ventas: 'resumen',
  control: 'control',
  inventario: 'stock',
  comprobantes: 'comprobantes',
};

const VISTAS_DE_INVENTARIO: readonly OpcionDeSegmento<VistaDeInventario>[] = [
  { valor: 'stock', etiqueta: 'Stock' },
  { valor: 'mermas', etiqueta: 'Mermas' },
];

const VISTAS_DE_VENTAS: readonly OpcionDeSegmento<SeccionDeVentas>[] = [
  { valor: 'resumen', etiqueta: 'Resumen' },
  { valor: 'turnos', etiqueta: 'Turnos' },
  { valor: 'productos', etiqueta: 'Productos' },
  { valor: 'mozos', etiqueta: 'Mozos' },
];

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Los filtros de Control que trae la dirección: `?usuario=` y `?tipo=` (uno por cada tipo elegido). */
function controlDeLaDireccion(parametros: URLSearchParams): FiltrosDeControl {
  const usuario = parametros.get('usuario');
  const tipos = parametros
    .getAll('tipo')
    .filter((t): t is TipoEventoControl => (TIPOS_EVENTO_CONTROL as readonly string[]).includes(t));
  return {
    usuarioId: usuario !== null && ES_UUID.test(usuario) ? usuario : null,
    tipos: [...new Set(tipos)],
  };
}

/**
 * `/reportes` (HU-35 a HU-37, criterios 46 a 51 y 74 a 76): Ventas (Resumen, Turnos, Productos y Mozos), Control,
 * Inventario (Stock, Mermas y el kardex de un producto) y Comprobantes (el estado del mes, la cuota y el Excel), con el
 * periodo y, para el Administrador, la sucursal. Todo el módulo se baja al abrir la pantalla y nada se guarda en el equipo: los
 * reportes necesitan conexión. La dirección guarda la sección y los filtros (`?ver&desde&hasta&sucursal…`).
 */
export function ReportesPagina() {
  const sesion = useSesionActiva();
  const ubicacion = useLocation();
  const [parametros, setParametros] = useSearchParams();
  const sucursalActivaId = sesion.sucursal?.id ?? '';

  // El día operativo de hoy depende de la hora de corte de la sucursal: el reporte espera a que llegue (una sola vez cada
  // 10 minutos) para no pedir un día y después otro. Es un dato de apoyo: si no llega, "hoy" es el día de Lima.
  const corte = useQuery({
    queryKey: CLAVES_DISPONIBILIDAD.corte(sucursalActivaId),
    queryFn: ({ signal }) => consultarCorteDeSucursal(sucursalActivaId, signal),
    enabled: sucursalActivaId !== '',
    staleTime: 10 * 60_000,
    select: (sucursal) => sucursal.horaCorte,
  });
  const horaDeCorte = corte.data ?? null;
  const hoy = useMemo(() => {
    const ahora = new Date(ahoraDelServidor());
    return horaDeCorte ? diaOperativo(ahora, horaDeCorte) : diaDeLima(ahora);
  }, [horaDeCorte]);

  // Solo el Administrador elige sucursal (el Supervisor mandaría un 400): las suyas son aquellas donde es Administrador.
  const elegibles = useMemo(
    () =>
      sesion.esAdministrador
        ? sesion.sucursales
            .filter((s) => s.rol === 'ADMINISTRADOR')
            .map((s) => ({ id: s.id, nombre: s.nombre }))
        : [],
    [sesion.esAdministrador, sesion.sucursales],
  );

  // Inventario es de la sucursal activa: sin el módulo en su plan, la pestaña no promete datos (criterio 54).
  const tieneInventario = sesion.modulos.includes('INVENTARIO');
  const pedida = seccionPedida(parametros.get('ver'));
  const productoPedido = parametros.get('producto');
  // Un kardex sin un producto que se entienda vuelve al stock.
  const seccion: SeccionDeReporte =
    pedida === 'kardex' && !(productoPedido !== null && ES_UUID.test(productoPedido))
      ? 'stock'
      : pedida;
  const grupo = grupoDe(seccion);
  const filtros = filtrosDeLaDireccion(
    parametros,
    hoy,
    elegibles.map((s) => s.id),
  );
  const errores = erroresDeRango(filtros.desde, filtros.hasta);
  const rangoValido = errores.desde === undefined && errores.hasta === undefined;
  const control = controlDeLaDireccion(parametros);
  const agrupar: AgruparProductos =
    parametros.get('agrupar') === 'FAMILIA' ? 'FAMILIA' : 'PRODUCTO';
  const mesActual = useMemo(() => mesDeLima(new Date(ahoraDelServidor())), []);
  const mes = mesPedido(parametros.get('mes'), mesActual);
  const sucursalElegida = elegibles.find((s) => s.id === filtros.sucursalId) ?? null;

  const cambiar = (cambios: Parameters<typeof conCambios>[1]) =>
    setParametros((previos) => conCambios(previos, cambios), { replace: true });

  const irA = (nueva: SeccionDeReporte) =>
    cambiar({
      ver: nueva === 'resumen' ? null : nueva,
      // Lo que solo vale para una sección no viaja a las otras.
      agrupar: nueva === 'productos' ? parametros.get('agrupar') : null,
      usuario: nueva === 'control' ? parametros.get('usuario') : null,
      tipo: nueva === 'control' ? parametros.getAll('tipo') : null,
      control: nueva === 'stock' ? parametros.get('control') : null,
      buscar: nueva === 'stock' ? parametros.get('buscar') : null,
      origen: nueva === 'mermas' ? parametros.get('origen') : null,
      mes: nueva === 'comprobantes' ? parametros.get('mes') : null,
      producto: null,
      en: null,
      de: null,
    });

  // Del stock o de las mermas al kardex de un producto de esa sucursal, y de vuelta al mismo lugar.
  const direccionDeKardex = (productoId: string, sucursalDelProducto: string) =>
    `?${conCambios(parametros, {
      ver: 'kardex',
      producto: productoId,
      // Solo el Administrador elige sucursal; el Supervisor mira siempre la suya (y mandarla sería un 400).
      en: sesion.esAdministrador ? sucursalDelProducto : null,
      de: seccion === 'mermas' ? 'mermas' : null,
    })}`;
  const haciaElStock = parametros.get('de') !== 'mermas';
  const volverDelKardex = {
    a: `?${conCambios(parametros, {
      ver: haciaElStock ? 'stock' : 'mermas',
      producto: null,
      en: null,
      de: null,
    })}`,
    etiqueta: haciaElStock ? 'Stock' : 'Mermas',
  };

  const usaPeriodo = seccion !== 'stock' && seccion !== 'kardex' && seccion !== 'comprobantes';

  if (sucursalActivaId === '') {
    return (
      <Pagina titulo="Reportes" ancho="ancho">
        <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
          Los reportes se piden con una sucursal activa.{' '}
          <Link to="/sucursal" className="enlace-texto">
            Elegir sucursal
          </Link>
        </Aviso>
      </Pagina>
    );
  }

  if (corte.isPending) {
    return (
      <Pagina titulo="Reportes" ancho="ancho">
        <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Preparando los reportes" />
      </Pagina>
    );
  }

  const sinInventario = esSeccionDeInventario(seccion) && !tieneInventario;
  // La dirección del panel de comprobantes de 006, solo para quien lo ve (criterio 64).
  const panel = veLosComprobantes(sesion)
    ? (cambios: Parameters<typeof direccionDelPanel>[1]) =>
        direccionDelPanel({ esAdministrador: sesion.esAdministrador }, cambios)
    : null;

  let cuerpo;
  if (sinInventario) {
    cuerpo = (
      <Aviso tipo="info" titulo="El inventario no está en el plan de esta sucursal">
        {sesion.sucursal?.nombre ?? 'Esta sucursal'} no tiene el módulo de Inventario, así que no
        hay stock, kardex ni mermas que mostrar aquí.
      </Aviso>
    );
  } else if (usaPeriodo && !rangoValido) {
    cuerpo = (
      <Aviso tipo="alerta" titulo="Corrige el periodo">
        {errores.desde ?? errores.hasta}. Elige fechas que existan, con «Desde» antes de «Hasta» y
        de a lo más 93 días.
      </Aviso>
    );
  } else if (seccion === 'resumen') {
    cuerpo = <VentasResumen alcance={sucursalActivaId} filtros={filtros} />;
  } else if (seccion === 'turnos') {
    cuerpo = (
      <VentasTurnos
        alcance={sucursalActivaId}
        filtros={filtros}
        sucursalActivaId={sucursalActivaId}
        volverA={`${ubicacion.pathname}${ubicacion.search}`}
      />
    );
  } else if (seccion === 'productos') {
    cuerpo = (
      <VentasProductos
        alcance={sucursalActivaId}
        filtros={filtros}
        agrupar={agrupar}
        onAgrupar={(valor) => cambiar({ agrupar: valor === 'PRODUCTO' ? null : valor })}
      />
    );
  } else if (seccion === 'mozos') {
    cuerpo = <VentasMozos alcance={sucursalActivaId} filtros={filtros} />;
  } else if (seccion === 'stock') {
    cuerpo = (
      <StockReporte
        alcance={sucursalActivaId}
        sucursalId={filtros.sucursalId}
        control={controlPedido(parametros.get('control'))}
        onControl={(valor) => cambiar({ control: valor === 'todos' ? null : valor })}
        buscar={parametros.get('buscar') ?? ''}
        onBuscar={(texto) => cambiar({ buscar: texto === '' ? null : texto })}
        nombreDe={(id) => nombreDeSucursal(id, sesion.sucursales, sesion.sucursal)}
        direccionDeKardex={direccionDeKardex}
      />
    );
  } else if (seccion === 'mermas') {
    cuerpo = (
      <MermasReporte
        alcance={sucursalActivaId}
        filtros={filtros}
        origen={origenPedido(parametros.get('origen'))}
        onOrigen={(origen) => cambiar({ origen })}
        direccionDeKardex={direccionDeKardex}
      />
    );
  } else if (seccion === 'kardex') {
    const en = sesion.esAdministrador ? parametros.get('en') : null;
    const sucursalDelKardex = en !== null && ES_UUID.test(en) ? en : null;
    cuerpo = (
      <KardexReporte
        alcance={sucursalActivaId}
        productoId={productoPedido ?? ''}
        sucursalId={sucursalDelKardex}
        nombreDeSucursal={
          sucursalDelKardex !== null && sesion.sucursales.length > 1
            ? nombreDeSucursal(sucursalDelKardex, sesion.sucursales, sesion.sucursal)
            : null
        }
        conEnlaces={sucursalDelKardex === null || sucursalDelKardex === sucursalActivaId}
        volver={volverDelKardex}
      />
    );
  } else if (seccion === 'comprobantes') {
    cuerpo = (
      <>
        {sesion.esAdministrador ? <BotonExportar mes={mes} sucursal={sucursalElegida} /> : null}
        <ComprobantesReporte
          alcance={sucursalActivaId}
          mes={mes}
          sucursalId={filtros.sucursalId}
          direccionDelPanel={
            panel
              ? ({ estado, alerta, sucursalId }) => panel({ mes, estado, alerta, sucursalId })
              : null
          }
        />
      </>
    );
  } else {
    cuerpo = (
      <ControlReporte
        alcance={sucursalActivaId}
        filtros={filtros}
        control={control}
        onControl={(cambios) =>
          cambiar({
            ...(cambios.usuario !== undefined ? { usuario: cambios.usuario } : {}),
            ...(cambios.tipo !== undefined ? { tipo: cambios.tipo } : {}),
          })
        }
      />
    );
  }

  const grupos =
    tieneInventario || grupo === 'inventario'
      ? GRUPOS
      : GRUPOS.filter((g) => g.valor !== 'inventario');

  return (
    <Pagina titulo="Reportes" ancho="ancho">
      <div className="reportes__secciones">
        <Segmentos<GrupoDeReporte>
          etiqueta="Tipo de reporte"
          opciones={grupos}
          valor={grupo}
          onCambio={(valor) => irA(PRIMERA_VISTA[valor])}
        />
        {grupo === 'ventas' ? (
          <div className="reportes__vistas reportes__vistas--4">
            <Segmentos<SeccionDeVentas>
              etiqueta="Reportes de ventas"
              opciones={VISTAS_DE_VENTAS}
              valor={seccion as SeccionDeVentas}
              onCambio={irA}
            />
          </div>
        ) : null}
        {grupo === 'inventario' && !sinInventario ? (
          <div className="reportes__vistas reportes__vistas--2">
            <Segmentos<VistaDeInventario>
              etiqueta="Reportes de inventario"
              opciones={VISTAS_DE_INVENTARIO}
              // El kardex es un producto de la lista de stock o de mermas: con él abierto no queda marcada ninguna
              // vista, y tocar una vuelve a su lista.
              valor={seccion as VistaDeInventario}
              onCambio={irA}
            />
          </div>
        ) : null}
      </div>

      {sinInventario || seccion === 'kardex' ? null : (
        <FiltrosDeReporteVista
          filtros={filtros}
          hoy={hoy}
          sucursales={elegibles}
          nombreDeSucursal={sesion.sucursal?.nombre ?? ''}
          modo={seccion === 'stock' ? 'sucursal' : seccion === 'comprobantes' ? 'mes' : 'periodo'}
          mes={{
            valor: mes,
            opciones: opcionesDeMes(mesActual, mes),
            onCambio: (valor) => cambiar({ mes: valor === mesActual ? null : valor }),
          }}
          onCambio={(cambios) =>
            cambiar({
              ...(cambios.desde !== undefined ? { desde: cambios.desde } : {}),
              ...(cambios.hasta !== undefined ? { hasta: cambios.hasta } : {}),
              ...(cambios.sucursal !== undefined ? { sucursal: cambios.sucursal } : {}),
            })
          }
        />
      )}

      {cuerpo}
    </Pagina>
  );
}
