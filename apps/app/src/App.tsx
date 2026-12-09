import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AppLayout } from './componentes/AppLayout';
import { AvisoDeEnvioCancelado } from './componentes/AvisoDeEnvioCancelado';
import { ErrorDeArranque, PantallaDeCarga } from './componentes/Pantallas';
import { instalarAvisoAlSalir } from './lib/envios';
import { CambiarContrasenaPagina } from './modulos/acceso/CambiarContrasenaPagina';
import { ElegirSucursalPagina } from './modulos/acceso/ElegirSucursalPagina';
import { IngresoPagina } from './modulos/acceso/IngresoPagina';
import { InicioPagina } from './modulos/acceso/InicioPagina';
import { PinPagina } from './modulos/acceso/PinPagina';
import { RecordarEquipoAutomatico } from './modulos/acceso/RecordarEquipo';
import {
  veElInventario,
  veElSalon,
  veLaCaja,
  veLaMercaderiaEnCaja,
  veLaCocina,
  veLaCuenta,
  veLosComprobantes,
  veLosPedidos,
  veLosReportes,
} from './modulos/acceso/navegacion';
import { usePermiso } from './modulos/acceso/permisos';
import { useSesion } from './modulos/acceso/sesion';
import { PlataformaIngresoPagina } from './modulos/plataforma/PlataformaIngresoPagina';
import { PlataformaLayout } from './modulos/plataforma/PlataformaLayout';

// La administración y el panel de plataforma se cargan bajo demanda: el paquete inicial queda liviano.
const UsuariosPagina = lazy(() =>
  import('./modulos/administracion/UsuariosPagina').then((m) => ({ default: m.UsuariosPagina })),
);
const UsuarioNuevoPagina = lazy(() =>
  import('./modulos/administracion/UsuarioFormularioPagina').then((m) => ({
    default: m.UsuarioNuevoPagina,
  })),
);
const UsuarioEditarPagina = lazy(() =>
  import('./modulos/administracion/UsuarioFormularioPagina').then((m) => ({
    default: m.UsuarioEditarPagina,
  })),
);
const MisEquiposPagina = lazy(() =>
  import('./modulos/acceso/MisEquiposPagina').then((m) => ({ default: m.MisEquiposPagina })),
);
const AccesoSucursalPagina = lazy(() =>
  import('./modulos/administracion/AccesoSucursalPagina').then((m) => ({
    default: m.AccesoSucursalPagina,
  })),
);
const ImpresionPagina = lazy(() =>
  import('./modulos/administracion/impresion/ImpresionPagina').then((m) => ({
    default: m.ImpresionPagina,
  })),
);
const MapaDeMesasPagina = lazy(() =>
  import('./modulos/administracion/mesas/MapaDeMesasPagina').then((m) => ({
    default: m.MapaDeMesasPagina,
  })),
);
// Cajas, series y tasa de IGV (006): cada pantalla es su bloque, que solo baja el Administrador al abrirla.
const CajasPagina = lazy(() =>
  import('./modulos/administracion/caja/CajasPagina').then((m) => ({ default: m.CajasPagina })),
);
const EmisoresPagina = lazy(() =>
  import('./modulos/administracion/caja/EmisoresPagina').then((m) => ({
    default: m.EmisoresPagina,
  })),
);
const CartaWebPagina = lazy(() =>
  import('./modulos/administracion/carta-web/CartaWebPagina').then((m) => ({
    default: m.CartaWebPagina,
  })),
);
// La hoja de QR de las mesas (con su `@media print`) también va aparte: solo se baja al abrirla.
const QrDeMesasPagina = lazy(() =>
  import('./modulos/administracion/mesas/qr/QrDeMesasPagina').then((m) => ({
    default: m.QrDeMesasPagina,
  })),
);
const CartaPagina = lazy(() =>
  import('./modulos/carta/CartaPagina').then((m) => ({ default: m.CartaPagina })),
);
const ProductoNuevoPagina = lazy(() =>
  import('./modulos/carta/ProductoFormularioPagina').then((m) => ({
    default: m.ProductoNuevoPagina,
  })),
);
const ProductoEditarPagina = lazy(() =>
  import('./modulos/carta/ProductoFormularioPagina').then((m) => ({
    default: m.ProductoEditarPagina,
  })),
);
const GrupoNuevoPagina = lazy(() =>
  import('./modulos/carta/GrupoFormularioPagina').then((m) => ({ default: m.GrupoNuevoPagina })),
);
const GrupoEditarPagina = lazy(() =>
  import('./modulos/carta/GrupoFormularioPagina').then((m) => ({ default: m.GrupoEditarPagina })),
);
const DisponibilidadPagina = lazy(() =>
  import('./modulos/disponibilidad/DisponibilidadPagina').then((m) => ({
    default: m.DisponibilidadPagina,
  })),
);
// El inventario (007): stock, contar, merma y kardex del Supervisor y del Administrador; todo bajo demanda.
const InventarioPagina = lazy(() =>
  import('./modulos/inventario/InventarioPagina').then((m) => ({ default: m.InventarioPagina })),
);
const ContarPagina = lazy(() =>
  import('./modulos/inventario/OperacionDeStockPagina').then((m) => ({ default: m.ContarPagina })),
);
const MermaPagina = lazy(() =>
  import('./modulos/inventario/OperacionDeStockPagina').then((m) => ({ default: m.MermaPagina })),
);
const KardexPagina = lazy(() =>
  import('./modulos/inventario/KardexPagina').then((m) => ({ default: m.KardexPagina })),
);
// La mercadería (7b): ingresos, proveedores, alertas. Las mismas pantallas viven en Inventario y, para el Cajero, en Caja.
const IngresosPagina = lazy(() =>
  import('./modulos/inventario/IngresosPagina').then((m) => ({ default: m.IngresosPagina })),
);
const IngresoDeMercaderiaPagina = lazy(() =>
  import('./modulos/inventario/IngresoDeMercaderiaPagina').then((m) => ({
    default: m.IngresoDeMercaderiaPagina,
  })),
);
const IngresoDetallePagina = lazy(() =>
  import('./modulos/inventario/IngresoDetallePagina').then((m) => ({
    default: m.IngresoDetallePagina,
  })),
);
const ProveedoresPagina = lazy(() =>
  import('./modulos/inventario/ProveedoresPagina').then((m) => ({ default: m.ProveedoresPagina })),
);
const AlertasLista = lazy(() =>
  import('./modulos/inventario/AlertasLista').then((m) => ({ default: m.AlertasLista })),
);
const ReglasInventarioPagina = lazy(() =>
  import('./modulos/administracion/inventario/ReglasInventario').then((m) => ({
    default: m.ReglasInventarioPagina,
  })),
);
const SalonPagina = lazy(() =>
  import('./modulos/salon/SalonPagina').then((m) => ({ default: m.SalonPagina })),
);
// El detalle de un llamado (revisar con el cliente, pasar a la cuenta o descartar) es otro bloque: solo se baja al abrirlo.
const LlamadoDetallePagina = lazy(() =>
  import('./modulos/llamados/LlamadoDetallePagina').then((m) => ({
    default: m.LlamadoDetallePagina,
  })),
);
const OrdenPagina = lazy(() =>
  import('./modulos/salon/OrdenPagina').then((m) => ({ default: m.OrdenPagina })),
);
// El comandero (carta, hoja de producto y borrador) es otro bloque: solo se baja al tocar «Agregar».
const ComanderoPagina = lazy(() =>
  import('./modulos/salon/ComanderoPagina').then((m) => ({ default: m.ComanderoPagina })),
);
// Mover y unir (el mapa en modo selección) también se baja solo al tocarlos.
const MoverCuentaPagina = lazy(() =>
  import('./modulos/salon/SeleccionDeMesasPagina').then((m) => ({ default: m.MoverCuentaPagina })),
);
const UnirMesasPagina = lazy(() =>
  import('./modulos/salon/SeleccionDeMesasPagina').then((m) => ({ default: m.UnirMesasPagina })),
);
// Caja (006): abrir, mi turno, movimientos, reporte X y cierre. Todo el módulo se baja al abrir la pantalla.
const CajaPagina = lazy(() =>
  import('./modulos/caja/CajaPagina').then((m) => ({ default: m.CajaPagina })),
);
// La cuenta con sus descuentos y cortesías (006): otro bloque, que solo se baja al abrirla desde la mesa o «Por cobrar».
const CuentaPagina = lazy(() =>
  import('./modulos/caja/CuentaPagina').then((m) => ({ default: m.CuentaPagina })),
);
// El cobro de una cuenta (006): otro bloque, con el cálculo de montos de `@restaurante/dominio/caja`.
const CobroPagina = lazy(() =>
  import('./modulos/caja/CobroPagina').then((m) => ({ default: m.CobroPagina })),
);
// La venta de mostrador (006): el comandero y el cobro en una pantalla; otro bloque que solo se baja al abrirla.
const MostradorPagina = lazy(() =>
  import('./modulos/caja/MostradorPagina').then((m) => ({ default: m.MostradorPagina })),
);
// El reporte X o Z de un turno (009): se abre desde Reportes › Ventas › Turnos, otro bloque que solo baja Caja.
const TurnoReportePagina = lazy(() =>
  import('./modulos/caja/TurnoReportePagina').then((m) => ({ default: m.TurnoReportePagina })),
);
// Los reportes de ventas y de control (009): todo el módulo, con sus filtros y su dominio, se baja al abrir la pantalla.
const ReportesPagina = lazy(() =>
  import('./modulos/reportes/ReportesPagina').then((m) => ({ default: m.ReportesPagina })),
);
// Los comprobantes ante SUNAT (006, 6b): el panel y el detalle, cada uno su bloque, para Caja y para Ajustes.
const ComprobantesEnCajaPagina = lazy(() =>
  import('./modulos/facturacion/ComprobantesPagina').then((m) => ({
    default: m.ComprobantesEnCajaPagina,
  })),
);
const ComprobantesEnAjustesPagina = lazy(() =>
  import('./modulos/facturacion/ComprobantesPagina').then((m) => ({
    default: m.ComprobantesEnAjustesPagina,
  })),
);
const ComprobanteDetalleEnCajaPagina = lazy(() =>
  import('./modulos/facturacion/ComprobanteDetallePagina').then((m) => ({
    default: m.ComprobanteDetalleEnCajaPagina,
  })),
);
const ComprobanteDetalleEnAjustesPagina = lazy(() =>
  import('./modulos/facturacion/ComprobanteDetallePagina').then((m) => ({
    default: m.ComprobanteDetalleEnAjustesPagina,
  })),
);
const CocinaPagina = lazy(() =>
  import('./modulos/cocina/CocinaPagina').then((m) => ({ default: m.CocinaPagina })),
);
// La bandeja de pedidos web y por teléfono (008): todo el módulo se baja al abrir la primera de sus pantallas.
const BandejaPagina = lazy(() =>
  import('./modulos/delivery/BandejaPagina').then((m) => ({ default: m.BandejaPagina })),
);
const PedidoDetallePagina = lazy(() =>
  import('./modulos/delivery/PedidoDetallePagina').then((m) => ({
    default: m.PedidoDetallePagina,
  })),
);
const PedidoTelefonicoPagina = lazy(() =>
  import('./modulos/delivery/PedidoTelefonicoPagina').then((m) => ({
    default: m.PedidoTelefonicoPagina,
  })),
);
const DeliveryAjustesPagina = lazy(() =>
  import('./modulos/administracion/delivery/DeliveryAjustesPagina').then((m) => ({
    default: m.DeliveryAjustesPagina,
  })),
);
const MensajesAlClientePagina = lazy(() =>
  import('./modulos/administracion/delivery/MensajesAlClientePagina').then((m) => ({
    default: m.MensajesAlClientePagina,
  })),
);
// Solo en desarrollo: la ruta y su código no llegan al paquete de producción.
const ClaveSupervisorDemo = import.meta.env.DEV
  ? lazy(() =>
      import('./modulos/demostracion/ClaveSupervisorDemo').then((m) => ({
        default: m.ClaveSupervisorDemo,
      })),
    )
  : null;
const EmpresasPagina = lazy(() =>
  import('./modulos/plataforma/EmpresasPagina').then((m) => ({ default: m.EmpresasPagina })),
);
const EmpresaNuevaPagina = lazy(() =>
  import('./modulos/plataforma/EmpresaNuevaPagina').then((m) => ({
    default: m.EmpresaNuevaPagina,
  })),
);
const EmpresaDetallePagina = lazy(() =>
  import('./modulos/plataforma/EmpresaDetallePagina').then((m) => ({
    default: m.EmpresaDetallePagina,
  })),
);
const EmisorNuevoPagina = lazy(() =>
  import('./modulos/plataforma/EmisorNuevoPagina').then((m) => ({ default: m.EmisorNuevoPagina })),
);
const SucursalNuevaPagina = lazy(() =>
  import('./modulos/plataforma/SucursalNuevaPagina').then((m) => ({
    default: m.SucursalNuevaPagina,
  })),
);
const SuscripcionesPagina = lazy(() =>
  import('./modulos/plataforma/SuscripcionesPagina').then((m) => ({
    default: m.SuscripcionesPagina,
  })),
);
const SuscripcionDetallePagina = lazy(() =>
  import('./modulos/plataforma/SuscripcionDetallePagina').then((m) => ({
    default: m.SuscripcionDetallePagina,
  })),
);
const PlanesPagina = lazy(() =>
  import('./modulos/plataforma/PlanesPagina').then((m) => ({ default: m.PlanesPagina })),
);
const PlanNuevoPagina = lazy(() =>
  import('./modulos/plataforma/PlanFormularioPagina').then((m) => ({ default: m.PlanNuevoPagina })),
);
const PlanEditarPagina = lazy(() =>
  import('./modulos/plataforma/PlanFormularioPagina').then((m) => ({
    default: m.PlanEditarPagina,
  })),
);

/** Rutas que exigen una sesión de empresa válida, con las reglas de contraseña temporal y sucursal. */
function RutaDeEmpresa() {
  const { sesion, hayToken, cargando, errorDeCarga, reintentarCarga, salir, salida } = useSesion();
  const ubicacion = useLocation();
  if (!hayToken) {
    // Si la sesión se cerró (salida, inactividad, 401), la redirección lleva el aviso a donde corresponde.
    // Sin sesión se pasa por la pantalla de PIN, que decide: PIN si el equipo recuerda a alguien y, si
    // no, el ingreso con usuario y contraseña (criterio 92).
    return salida ? (
      <Navigate to={salida.a} replace state={salida.estado} />
    ) : (
      <Navigate to="/pin" replace state={{ desde: ubicacion.pathname }} />
    );
  }
  if (cargando) return <PantallaDeCarga />;
  if (errorDeCarga)
    return (
      <ErrorDeArranque
        error={errorDeCarga}
        onReintentar={reintentarCarga}
        onSalir={() => void salir()}
      />
    );
  if (!sesion) return <Navigate to="/pin" replace />;

  const enCambio = ubicacion.pathname === '/cambiar-contrasena';
  if (sesion.debeCambiarContrasena && !enCambio)
    return <Navigate to="/cambiar-contrasena" replace />;
  const enSucursal = ubicacion.pathname === '/sucursal';
  if (
    !sesion.debeCambiarContrasena &&
    !sesion.sucursal &&
    sesion.sucursales.length > 0 &&
    !enSucursal &&
    !enCambio
  ) {
    return <Navigate to="/sucursal" replace />;
  }
  return (
    <>
      <RecordarEquipoAutomatico />
      <Outlet />
    </>
  );
}

/** Solo el Administrador entra a la administración; los demás roles ni la ven en la navegación. */
function RutaDeAdministrador() {
  const { sesion } = useSesion();
  if (!sesion?.esAdministrador) return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * La carta la edita quien tiene `EDITAR_CARTA` con su rol en la sucursal activa (Administrador y
 * Cajero). La guarda solo ordena la pantalla: la API decide.
 */
function RutaDeCarta() {
  const permiso = usePermiso('EDITAR_CARTA');
  if (permiso !== 'permitido') return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * La disponibilidad (agotados y menú del día) la gestiona quien tiene `GESTIONAR_DISPONIBILIDAD`
 * con su rol en la sucursal activa: Cocina/Barra, Supervisor y Administrador. La guarda solo ordena la
 * pantalla: la API decide.
 */
function RutaDeDisponibilidad() {
  const permiso = usePermiso('GESTIONAR_DISPONIBILIDAD');
  if (permiso !== 'permitido') return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * El inventario lo ve quien tiene `AJUSTAR_STOCK` con su rol en la sucursal activa y el módulo de Inventario en su plan
 * (007, criterio 52): Supervisor y Administrador. La guarda solo ordena la pantalla: la API decide.
 */
function RutaDeInventario() {
  const { sesion } = useSesion();
  if (!veElInventario(sesion)) return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * "Mercadería" en Caja (007, 7b, criterio 91) es del Cajero: quien registra ingresos y no tiene "Inventario". El
 * Supervisor y el Administrador usan las mismas pantallas desde Inventario. La guarda solo ordena la pantalla: la API decide.
 */
function RutaDeMercaderiaEnCaja() {
  const { sesion } = useSesion();
  if (!veLaMercaderiaEnCaja(sesion)) return <Navigate to="/caja" replace />;
  return <Outlet />;
}

/**
 * El salón lo ve quien tiene `ATENDER_MESA` con su rol en la sucursal activa y el módulo de Salón en su plan
 * (criterio 87 de 004). La guarda solo ordena la pantalla: la API decide.
 */
function RutaDeSalon() {
  const { sesion } = useSesion();
  if (!veElSalon(sesion)) return <Navigate to="/" replace />;
  return <Outlet />;
}

/** La cocina la ve quien tiene `USAR_KDS` con su rol en la sucursal activa y el módulo de Cocina en su plan. */
function RutaDeCocina() {
  const { sesion } = useSesion();
  if (!veLaCocina(sesion)) return <Navigate to="/" replace />;
  return <Outlet />;
}

/** La caja la ve quien tiene `COBRAR` u `OPERAR_CAJA` con su rol en la sucursal activa y el módulo de Caja en su plan. */
function RutaDeCaja() {
  const { sesion } = useSesion();
  if (!veLaCaja(sesion)) return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * La bandeja de pedidos (008) la ve quien tiene `GESTIONAR_PEDIDOS_WEB` con su rol en la sucursal activa y
 * el módulo `PEDIDOS_WEB` en su plan. La guarda solo ordena la pantalla: la API decide.
 */
function RutaDePedidos() {
  const { sesion } = useSesion();
  if (!veLosPedidos(sesion)) return <Navigate to="/caja" replace />;
  return <Outlet />;
}

/**
 * La cuenta con sus descuentos y cortesías la ve quien tiene `ATENDER_MESA` con su rol en la sucursal activa y el
 * módulo de Caja en su plan (el Mozo llega desde la cuenta de la mesa). La guarda solo ordena la pantalla: la API
 * decide.
 */
function RutaDeCuenta() {
  const { sesion } = useSesion();
  if (!veLaCuenta(sesion)) return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * Los reportes los ve quien tiene el alcance `SUCURSAL` o `EMPRESA` (Supervisor y Administrador) y el módulo `REPORTES`
 * en el plan de la sucursal activa (009, criterio 46). La guarda solo ordena la pantalla: la API decide.
 */
function RutaDeReportes() {
  const { sesion } = useSesion();
  if (!veLosReportes(sesion)) return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * Los comprobantes ante SUNAT los ve quien tiene `COBRAR` con su rol en la sucursal activa y el módulo de Facturación
 * en su plan (criterio 174 y pregunta 40). La guarda solo ordena la pantalla: la API decide el alcance de cada rol.
 */
function RutaDeComprobantes() {
  const { sesion } = useSesion();
  if (!veLosComprobantes(sesion)) return <Navigate to="/" replace />;
  return <Outlet />;
}

function Cargando() {
  return <PantallaDeCarga />;
}

export function App() {
  // La cola de envíos pendientes vive en memoria: recargar o cerrar la pestaña los perdería.
  useEffect(() => instalarAvisoAlSalir(), []);
  return (
    <>
      <AvisoDeEnvioCancelado />
      <Suspense fallback={<Cargando />}>
        <Routes>
          <Route path="/pin" element={<PinPagina />} />
          <Route path="/ingreso" element={<IngresoPagina />} />
          <Route path="/plataforma/ingreso" element={<PlataformaIngresoPagina />} />
          <Route path="/plataforma" element={<PlataformaLayout />}>
            <Route index element={<EmpresasPagina />} />
            <Route path="empresas/nueva" element={<EmpresaNuevaPagina />} />
            <Route path="empresas/:id" element={<EmpresaDetallePagina />} />
            <Route path="empresas/:id/emisores/nuevo" element={<EmisorNuevoPagina />} />
            <Route path="empresas/:id/sucursales/nueva" element={<SucursalNuevaPagina />} />
            <Route path="suscripciones" element={<SuscripcionesPagina />} />
            <Route path="suscripciones/:id" element={<SuscripcionDetallePagina />} />
            <Route path="planes" element={<PlanesPagina />} />
            <Route path="planes/nuevo" element={<PlanNuevoPagina />} />
            <Route path="planes/:id" element={<PlanEditarPagina />} />
          </Route>

          <Route element={<RutaDeEmpresa />}>
            <Route path="/cambiar-contrasena" element={<CambiarContrasenaPagina />} />
            <Route path="/sucursal" element={<ElegirSucursalPagina />} />
            <Route element={<AppLayout />}>
              <Route index element={<InicioPagina />} />
              <Route path="/mis-equipos" element={<MisEquiposPagina />} />
              {ClaveSupervisorDemo ? (
                <Route path="/demo/clave-supervisor" element={<ClaveSupervisorDemo />} />
              ) : null}
              <Route element={<RutaDeSalon />}>
                <Route path="/salon" element={<SalonPagina />} />
                <Route path="/salon/llamados/:id" element={<LlamadoDetallePagina />} />
                <Route path="/salon/ordenes/:id" element={<OrdenPagina />} />
                <Route path="/salon/ordenes/:id/agregar" element={<ComanderoPagina />} />
                <Route path="/salon/ordenes/:id/mover" element={<MoverCuentaPagina />} />
                <Route path="/salon/ordenes/:id/unir" element={<UnirMesasPagina />} />
              </Route>
              <Route element={<RutaDeCaja />}>
                <Route path="/caja" element={<CajaPagina />} />
                <Route path="/caja/cuentas/:id/cobrar" element={<CobroPagina />} />
                <Route path="/caja/mostrador" element={<MostradorPagina />} />
                <Route path="/caja/turnos/:id" element={<TurnoReportePagina />} />
                <Route element={<RutaDePedidos />}>
                  <Route path="/caja/pedidos" element={<BandejaPagina />} />
                  <Route path="/caja/pedidos/telefono" element={<PedidoTelefonicoPagina />} />
                  <Route path="/caja/pedidos/:id" element={<PedidoDetallePagina />} />
                </Route>
              </Route>
              <Route element={<RutaDeMercaderiaEnCaja />}>
                <Route path="/caja/mercaderia" element={<IngresosPagina lugar="caja" />} />
                <Route
                  path="/caja/mercaderia/nueva"
                  element={<IngresoDeMercaderiaPagina lugar="caja" />}
                />
                <Route
                  path="/caja/mercaderia/proveedores"
                  element={<ProveedoresPagina lugar="caja" />}
                />
                <Route
                  path="/caja/mercaderia/:id"
                  element={<IngresoDetallePagina lugar="caja" />}
                />
              </Route>
              <Route element={<RutaDeComprobantes />}>
                <Route path="/caja/comprobantes" element={<ComprobantesEnCajaPagina />} />
                <Route path="/caja/comprobantes/:id" element={<ComprobanteDetalleEnCajaPagina />} />
              </Route>
              <Route element={<RutaDeCuenta />}>
                <Route path="/caja/cuentas/:id" element={<CuentaPagina />} />
              </Route>
              <Route element={<RutaDeCocina />}>
                <Route path="/cocina" element={<CocinaPagina />} />
              </Route>
              <Route element={<RutaDeCarta />}>
                <Route path="/carta" element={<CartaPagina />} />
                <Route path="/carta/productos/nuevo" element={<ProductoNuevoPagina />} />
                <Route path="/carta/productos/:id" element={<ProductoEditarPagina />} />
                <Route path="/carta/grupos/nuevo" element={<GrupoNuevoPagina />} />
                <Route path="/carta/grupos/:id" element={<GrupoEditarPagina />} />
              </Route>
              <Route element={<RutaDeReportes />}>
                <Route path="/reportes" element={<ReportesPagina />} />
              </Route>
              <Route element={<RutaDeDisponibilidad />}>
                <Route path="/disponibilidad" element={<DisponibilidadPagina />} />
              </Route>
              <Route element={<RutaDeInventario />}>
                <Route path="/inventario" element={<InventarioPagina />} />
                <Route path="/inventario/contar" element={<ContarPagina />} />
                <Route path="/inventario/merma" element={<MermaPagina />} />
                <Route
                  path="/inventario/mercaderia"
                  element={<IngresosPagina lugar="inventario" />}
                />
                <Route
                  path="/inventario/mercaderia/nueva"
                  element={<IngresoDeMercaderiaPagina lugar="inventario" />}
                />
                <Route
                  path="/inventario/mercaderia/:id"
                  element={<IngresoDetallePagina lugar="inventario" />}
                />
                <Route path="/inventario/alertas" element={<AlertasLista />} />
                <Route
                  path="/inventario/proveedores"
                  element={<ProveedoresPagina lugar="inventario" />}
                />
                <Route path="/inventario/:productoId" element={<KardexPagina />} />
              </Route>
              <Route element={<RutaDeAdministrador />}>
                <Route
                  path="/administracion"
                  element={<Navigate to="/administracion/usuarios" replace />}
                />
                <Route path="/administracion/usuarios" element={<UsuariosPagina />} />
                <Route path="/administracion/usuarios/nuevo" element={<UsuarioNuevoPagina />} />
                <Route path="/administracion/usuarios/:id" element={<UsuarioEditarPagina />} />
                <Route path="/administracion/acceso" element={<AccesoSucursalPagina />} />
                <Route path="/administracion/mesas" element={<MapaDeMesasPagina />} />
                <Route path="/administracion/mesas/qr" element={<QrDeMesasPagina />} />
                <Route path="/administracion/impresion" element={<ImpresionPagina />} />
                <Route path="/administracion/carta-web" element={<CartaWebPagina />} />
                <Route path="/administracion/cajas" element={<CajasPagina />} />
                <Route path="/administracion/emisores" element={<EmisoresPagina />} />
                <Route path="/administracion/inventario" element={<ReglasInventarioPagina />} />
                <Route path="/administracion/delivery" element={<DeliveryAjustesPagina />} />
                <Route
                  path="/administracion/mensajes-delivery"
                  element={<MensajesAlClientePagina />}
                />
                <Route element={<RutaDeComprobantes />}>
                  <Route
                    path="/administracion/comprobantes"
                    element={<ComprobantesEnAjustesPagina />}
                  />
                  <Route
                    path="/administracion/comprobantes/:id"
                    element={<ComprobanteDetalleEnAjustesPagina />}
                  />
                </Route>
              </Route>
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}
