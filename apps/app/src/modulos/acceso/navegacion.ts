import type { SesionRespuesta } from '@restaurante/contratos';
import { alcanceReportes, type Accion, type Modulo } from '@restaurante/dominio';
import { requisitoDeSesion } from './permisos';

/**
 * Una sesión sin lo que no hace falta para decidir la navegación (sirve igual en las pruebas). `rol` es el de la
 * sucursal activa (`null` en el Administrador, que se reconoce por `esAdministrador`).
 */
type SesionDeNavegacion = Pick<SesionRespuesta, 'permisos' | 'modulos' | 'esAdministrador'> &
  Partial<Pick<SesionRespuesta, 'rol'>>;

export type IdDeDestino =
  | 'inicio'
  | 'salon'
  | 'caja'
  | 'cocina'
  | 'carta'
  | 'disponibilidad'
  | 'inventario'
  | 'reportes'
  | 'ajustes';

export interface Destino {
  id: IdDeDestino;
  a: string;
  etiqueta: string;
  /** El enlace está activo solo en esa ruta exacta (Inicio), no en las que cuelgan de ella. */
  fin: boolean;
}

/** `true` si la persona tiene la acción (como `permitido` o con `clave`) y el plan de la sucursal el módulo. */
function puede(sesion: SesionDeNavegacion, accion: Accion, modulo?: Modulo): boolean {
  if (requisitoDeSesion(sesion.permisos, accion) === 'prohibido') return false;
  return modulo === undefined || sesion.modulos.includes(modulo);
}

/** "Salón": quien atiende mesas, si la sucursal tiene el módulo de Salón. */
export function veElSalon(sesion: SesionDeNavegacion | null | undefined): boolean {
  return sesion ? puede(sesion, 'ATENDER_MESA', 'SALON') : false;
}

/** "Cocina": quien usa la pantalla de cocina, si la sucursal tiene el módulo de Cocina. */
export function veLaCocina(sesion: SesionDeNavegacion | null | undefined): boolean {
  return sesion ? puede(sesion, 'USAR_KDS', 'COCINA') : false;
}

/**
 * "Caja": quien cobra u opera la caja (`COBRAR` u `OPERAR_CAJA`), si la sucursal tiene el módulo de Caja
 * (criterio 108 de 006).
 */
export function veLaCaja(sesion: SesionDeNavegacion | null | undefined): boolean {
  return sesion ? puede(sesion, 'COBRAR', 'CAJA') || puede(sesion, 'OPERAR_CAJA', 'CAJA') : false;
}

/**
 * La cuenta con sus descuentos y cortesías (`/caja/cuentas/:id`, criterio 36 de 006): quien atiende mesas
 * (`ATENDER_MESA`), si la sucursal tiene el módulo de Caja, que es de donde sale `GET /cuentas/:ordenId`.
 */
export function veLaCuenta(sesion: SesionDeNavegacion | null | undefined): boolean {
  return sesion ? puede(sesion, 'ATENDER_MESA', 'CAJA') : false;
}

/** La sucursal tiene el módulo de Facturación en su plan: sin él no hay envío a SUNAT que mostrar (006, 6b). */
export function tieneFacturacion(
  sesion: Pick<SesionRespuesta, 'modulos'> | null | undefined,
): boolean {
  return sesion?.modulos.includes('FACTURACION') ?? false;
}

/**
 * El panel de comprobantes (006, 6b, criterio 174): quien puede cobrar (`COBRAR`: el Cajero con sus turnos, el
 * Supervisor y el Administrador, pregunta 40), si la sucursal tiene el módulo de Facturación. La API decide el alcance.
 */
export function veLosComprobantes(sesion: SesionDeNavegacion | null | undefined): boolean {
  return sesion ? puede(sesion, 'COBRAR', 'FACTURACION') : false;
}

/**
 * Los avisos de alertas, de modo simulado y de facturación no activada (criterio 175) son del Administrador y del
 * Supervisor; el Cajero se entera por el resultado de su cobro.
 */
export function veLosAvisosDeFacturacion(
  sesion: Pick<SesionRespuesta, 'rol' | 'esAdministrador' | 'modulos'> | null | undefined,
): boolean {
  if (!sesion || !tieneFacturacion(sesion)) return false;
  return sesion.esAdministrador || sesion.rol === 'ADMINISTRADOR' || sesion.rol === 'SUPERVISOR';
}

/**
 * "Reportes" (009, criterio 46): quien ve los reportes de su sucursal (Supervisor, `SUCURSAL`) o de todas (Administrador,
 * `EMPRESA`), si el plan de la sucursal activa incluye el módulo `REPORTES`. El Cajero (`TURNO`: solo el X de su turno,
 * que ya está en Caja), el Mozo y Cocina/Barra no lo ven. La API decide el alcance de cada petición.
 */
export function veLosReportes(sesion: SesionDeNavegacion | null | undefined): boolean {
  if (!sesion || !sesion.modulos.includes('REPORTES')) return false;
  const rol = sesion.esAdministrador ? 'ADMINISTRADOR' : sesion.rol;
  const alcance = rol ? alcanceReportes(rol) : null;
  return alcance === 'SUCURSAL' || alcance === 'EMPRESA';
}

/** El Supervisor y el Administrador reparten su barra de cinco destinos con Reportes: lo que sobra va dentro de otra pantalla. */
function esDeBarraCompleta(sesion: SesionDeNavegacion | null | undefined): boolean {
  return !!sesion && (sesion.esAdministrador || sesion.rol === 'SUPERVISOR');
}

/**
 * "Disponibilidad" va dentro de Cocina para el Administrador y el Supervisor (su barra se reparte entre Salón, Caja,
 * Cocina, Inventario o Carta, Reportes y Ajustes; criterios 108 de 006 y 46 de 009). Si el plan no les da Cocina, vuelve
 * a la barra: es la única puerta.
 */
export function disponibilidadVaEnCocina(sesion: SesionDeNavegacion | null | undefined): boolean {
  return esDeBarraCompleta(sesion) && veLaCocina(sesion);
}

/**
 * "Carta" va dentro de Ajustes para el Administrador (009, criterio 46): su barra ya tiene Reportes. El Cajero, que
 * también edita la carta, la sigue teniendo en la barra.
 */
export function cartaVaEnAjustes(sesion: SesionDeNavegacion | null | undefined): boolean {
  return (
    !!sesion?.esAdministrador && requisitoDeSesion(sesion.permisos, 'EDITAR_CARTA') === 'permitido'
  );
}

/**
 * "Inventario" (007, criterio 52): quien ajusta el stock (`AJUSTAR_STOCK`: Supervisor y Administrador), si la sucursal
 * tiene el módulo de Inventario en su plan. Cuenta el stock de la sucursal, registra mermas y muestra el kardex.
 */
export function veElInventario(sesion: SesionDeNavegacion | null | undefined): boolean {
  return sesion ? puede(sesion, 'AJUSTAR_STOCK', 'INVENTARIO') : false;
}

/**
 * "Mercadería" dentro de Caja (007, 7b, criterio 91): quien registra ingresos (`REGISTRAR_INGRESO_MERCADERIA`) y no tiene
 * "Inventario" (el Cajero), si la sucursal tiene el módulo de Inventario. El Supervisor y el Administrador entran a la
 * misma mercadería desde Inventario.
 */
export function veLaMercaderiaEnCaja(sesion: SesionDeNavegacion | null | undefined): boolean {
  return sesion
    ? puede(sesion, 'REGISTRAR_INGRESO_MERCADERIA', 'INVENTARIO') && !veElInventario(sesion)
    : false;
}

/**
 * Las alertas de stock bajo mínimo (007, 7b, criterio 90) son de quien ajusta el stock: el Supervisor y el Administrador,
 * con el módulo de Inventario. Los demás roles no las ven.
 */
export const veLasAlertasDeStock = veElInventario;

/**
 * El Administrador ya tiene cinco destinos en la barra, así que "Inventario" no va en ella: su puerta es un acceso en
 * Cocina (junto a "Disponibilidad") y, si el plan no incluye Cocina, el de Ajustes › Inventario. Al Supervisor le
 * queda un lugar: Salón, Caja, Cocina, Disponibilidad e Inventario.
 */
export function inventarioVaEnLaBarra(sesion: SesionDeNavegacion | null | undefined): boolean {
  return veElInventario(sesion) && !sesion?.esAdministrador;
}

/** El acceso a "Inventario" dentro de Cocina: el del Administrador, si su plan incluye Cocina (si no, va en Ajustes). */
export function inventarioVaEnCocina(sesion: SesionDeNavegacion | null | undefined): boolean {
  return !!sesion?.esAdministrador && veElInventario(sesion) && veLaCocina(sesion);
}

/**
 * La bandeja de pedidos web y por teléfono (008): quien gestiona pedidos (`GESTIONAR_PEDIDOS_WEB`), si la
 * sucursal tiene el módulo `PEDIDOS_WEB` en su plan. Vive como el segmento "Pedidos" dentro de Caja, no como
 * un destino propio (decisión del plan: ni el Supervisor ni el Administrador tienen un lugar libre en la barra).
 */
export function veLosPedidos(sesion: SesionDeNavegacion | null | undefined): boolean {
  return sesion ? puede(sesion, 'GESTIONAR_PEDIDOS_WEB', 'PEDIDOS_WEB') : false;
}

/**
 * A dónde se entra (criterio 87 de 004): "Salón" para quien atiende mesas, "Cocina" para quien solo usa
 * la pantalla de cocina y "Caja" para quien solo opera la caja. `null` si no tiene ninguna (por ejemplo, el plan
 * no incluye el módulo): entonces se queda en Inicio.
 */
export function destinoInicial(sesion: SesionDeNavegacion | null | undefined): string | null {
  if (veElSalon(sesion)) return '/salon';
  if (veLaCocina(sesion)) return '/cocina';
  if (veLaCaja(sesion)) return '/caja';
  return null;
}

/**
 * Navegación por rol (criterio 108 de 006, que cambia el 87 de 004), en este orden y como máximo cinco destinos.
 * Sale de `permisos` y `modulos` de `GET /sesion`, no del nombre del rol:
 *
 * - Mozo: Salón. Cajero: Salón, Caja y Carta. Cocina/Barra: Cocina y Disponibilidad.
 * - Supervisor: Salón, Caja, Cocina, Inventario (007) y Reportes (009); cada uno solo con su módulo en el plan.
 *   "Disponibilidad" es un acceso dentro de Cocina.
 * - Administrador: Salón, Caja, Cocina, Reportes (009) y Ajustes; "Disponibilidad" e "Inventario" son accesos dentro de
 *   Cocina y "Carta", uno dentro de Ajustes.
 *
 * "Caja" solo aparece con el módulo de Caja en el plan. "Inicio" solo aparece si la persona no tiene ni Salón ni
 * Cocina ni Caja, porque entonces es donde aterriza. Las acciones que no puede hacer no aparecen (no se muestran
 * apagadas).
 */
export function destinosDeNavegacion(sesion: SesionDeNavegacion | null | undefined): Destino[] {
  if (!sesion) return [];
  const destinos: Destino[] = [];
  if (destinoInicial(sesion) === null)
    destinos.push({ id: 'inicio', a: '/', etiqueta: 'Inicio', fin: true });
  if (veElSalon(sesion)) destinos.push({ id: 'salon', a: '/salon', etiqueta: 'Salón', fin: false });
  if (veLaCaja(sesion)) destinos.push({ id: 'caja', a: '/caja', etiqueta: 'Caja', fin: false });
  if (veLaCocina(sesion))
    destinos.push({ id: 'cocina', a: '/cocina', etiqueta: 'Cocina', fin: false });
  // La carta la edita quien tiene `EDITAR_CARTA` con su rol en la sucursal activa (Administrador y Cajero). Al
  // Administrador le queda en Ajustes › Carta (009).
  if (
    requisitoDeSesion(sesion.permisos, 'EDITAR_CARTA') === 'permitido' &&
    !cartaVaEnAjustes(sesion)
  )
    destinos.push({ id: 'carta', a: '/carta', etiqueta: 'Carta', fin: false });
  // La disponibilidad (agotados y menú del día): Cocina/Barra, Supervisor y Administrador. Los dos últimos la abren
  // desde Cocina (no cabría en su barra de cinco destinos).
  if (
    requisitoDeSesion(sesion.permisos, 'GESTIONAR_DISPONIBILIDAD') === 'permitido' &&
    !disponibilidadVaEnCocina(sesion)
  )
    destinos.push({
      id: 'disponibilidad',
      a: '/disponibilidad',
      etiqueta: 'Disponibilidad',
      fin: false,
    });
  // El stock de la sucursal (007): Supervisor. El Administrador entra por Cocina o por Ajustes (no cabe en su barra).
  if (inventarioVaEnLaBarra(sesion))
    destinos.push({ id: 'inventario', a: '/inventario', etiqueta: 'Inventario', fin: false });
  // Los reportes de ventas y de control (009): Supervisor y Administrador, con el módulo en el plan.
  if (veLosReportes(sesion))
    destinos.push({ id: 'reportes', a: '/reportes', etiqueta: 'Reportes', fin: false });
  // "Ajustes" agrupa Usuarios, Acceso, Mapa de mesas y, en 3b, Impresión.
  if (sesion.esAdministrador)
    destinos.push({ id: 'ajustes', a: '/administracion', etiqueta: 'Ajustes', fin: false });
  return destinos;
}
