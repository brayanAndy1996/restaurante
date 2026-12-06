export { SeguridadModule } from './seguridad.module';
export {
  ALCANCE_DE_REPORTES,
  AlcanceDeReportes,
  CLAVE_DIFERIDA,
  ClaveDespuesDeValidar,
  PERMISO,
  PERMITE_CONTRASENA_TEMPORAL,
  PUBLICA,
  Permiso,
  PermiteContrasenaTemporal,
  Publica,
  REQUIERE_MODULO,
  REQUIERE_SUCURSAL,
  RequiereModulo,
  RequiereSucursal,
  SOLO_ADMINISTRADOR,
  SoloAdministrador,
} from './decoradores';
export {
  AlcanceReportesInterceptor,
  CACHE_CONTROL_DE_REPORTES,
} from './alcance-reportes.interceptor';
export { ResolutorDeAlcanceDeReportes } from './alcance-de-reportes';
export type { AlcanceResuelto, SucursalDeAlcance } from './alcance-de-reportes';
export type { AlcanceMinimoDeReportes } from './alcance-reportes.interceptor';
export { IDEMPOTENTE, Idempotente } from '../../nucleo/idempotencia';
export { AutenticacionGuard } from './autenticacion.guard';
export { Credenciales } from './credenciales';
export { HorarioService } from './horario.service';
export type { UsuarioConHorario } from './horario.service';
export {
  armarTokenEquipo,
  armarTokenPuente,
  armarTokenSesion,
  armarTokenSuperadministrador,
  armarTokenVinculacion,
  parsearTokenEquipo,
  parsearTokenPuente,
  parsearTokenSesion,
  parsearTokenSuperadministrador,
  parsearTokenVinculacion,
} from './tokens';
export type { TokenPuente, TokenVinculacion } from './tokens';
export { ResolutorEmpresaSesion, actorDePrincipal } from './resolutor-empresa-sesion';
export { SesionActual } from './sesion-actual';
export { AutorizacionService, autorizacionInvalida } from './autorizacion.service';
export { exigirObjetivo, normalizarValor } from './objetivo-autorizacion';
export { ClaveSupervisorService } from './clave-supervisor.service';
export { PermisoInterceptor, requisitoDeLaPeticion } from './permiso.interceptor';
export { ClaveDiferidaInterceptor } from './clave-diferida.interceptor';
export type { ReplicaDeClave, ValidacionPrevia } from './clave-diferida.interceptor';
export type { AutorizacionConsumida, ConsumirAutorizacion } from './autorizacion.service';
export type { Principal, TipoPrincipal } from '../../nucleo/principal';
export { AccesoSucursalController } from './acceso-sucursal.controller';
export { AutorizacionesController } from './autorizaciones.controller';
export { EquipoController } from './equipo.controller';
export { SesionController } from './sesion.controller';
export { SesionesController } from './sesiones.controller';
export { UsuariosController } from './usuarios.controller';
export {
  BloqueosService,
  VIGENCIA_RESERVA_MS,
  decidirReserva,
  resolverFalloEnFila,
  segundosHasta,
} from './bloqueos.service';
export type {
  AdaptadorDeFallo,
  AmbitoBloqueo,
  EstadoBloqueo,
  FilaBloqueo,
  FilaDeFallo,
  ResultadoFallo,
  ResultadoFalloAcumulado,
  ReservaIntento,
} from './bloqueos.service';
export {
  TopeDeIntentos,
  claveDeIngresoSuperadministrador,
  claveDeIngresoUsuario,
  demasiadosALaVez,
} from './tope-de-intentos';
export { bloqueoTemporal, credencialesInvalidas, errorDeReserva } from './errores-acceso';
export {
  CupoScrypt,
  GRUPO_PLATAFORMA,
  GRUPO_SIN_CUENTA,
  GRUPO_SIN_CUENTA_PLATAFORMA,
} from './cupo-scrypt';
export { SesionesService } from './sesiones.service';
export { EquiposService, equipoNoReconocido, tokenEquipoDeCabecera } from './equipos.service';
export type { EquipoRevocado } from './equipos.service';
export { EquiposConsultaService } from './equipos-consulta.service';
export { IngresoPinService } from './ingreso-pin.service';
export { AccesoSucursalService } from './acceso-sucursal.service';
export * from './constantes-acceso';
export { UsuariosService } from './usuarios.service';
export { UsuariosConsultaService } from './usuarios-consulta.service';
export { ValidadorDeSesion } from './validador-de-sesion';
export type { OpcionesValidacion, SesionValidada } from './validador-de-sesion';
export { hashContrasenaScrypt } from './credenciales';
export { administradoresDeEmpresa, insertarAdministradorInicial } from './usuarios-plataforma';
export type { AdministradorDeEmpresa, DatosAdministradorInicial } from './usuarios-plataforma';
export {
  HORAS_MAXIMAS_SOPORTE,
  MINUTOS_INACTIVIDAD_SOPORTE,
  cerrarSesionesDeSuperadministrador,
  insertarSesionSoporte,
} from './sesion-soporte';
export type { DatosSesionSoporte } from './sesion-soporte';
