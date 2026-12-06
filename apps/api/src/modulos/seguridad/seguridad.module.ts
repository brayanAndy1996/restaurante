import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ENTORNO, type Entorno } from '../../config/entorno';
import { RESOLUTOR_EMPRESA } from '../../nucleo/contexto-empresa';
import {
  ResolutorEmpresaPorCabecera,
  cabeceraHabilitada,
} from '../../nucleo/contexto-empresa/resolutor-empresa-por-cabecera';
import { AuditoriaModule } from '../auditoria';
import { AccesoSucursalController } from './acceso-sucursal.controller';
import { AccesoSucursalService } from './acceso-sucursal.service';
import { ResolutorDeAlcanceDeReportes } from './alcance-de-reportes';
import { AutenticacionGuard, MODO_PRUEBA } from './autenticacion.guard';
import { AutorizacionesController } from './autorizaciones.controller';
import { AutorizacionService } from './autorizacion.service';
import { BloqueosService } from './bloqueos.service';
import { ClaveSupervisorService } from './clave-supervisor.service';
import { VALIDADOR_DE_CONEXIONES } from '../../nucleo/tiempo-real';
import { Credenciales } from './credenciales';
import { DesconexionDeSesiones } from './desconexion-de-sesiones';
import { EquipoController } from './equipo.controller';
import { EquiposConsultaService } from './equipos-consulta.service';
import { EquiposService } from './equipos.service';
import { HorarioService } from './horario.service';
import { IngresoPinService } from './ingreso-pin.service';
import { CupoScrypt } from './cupo-scrypt';
import { TopeDeIntentos } from './tope-de-intentos';
import { ResolutorEmpresaSesion } from './resolutor-empresa-sesion';
import { SesionActual } from './sesion-actual';
import { SesionController } from './sesion.controller';
import { SesionesController } from './sesiones.controller';
import { SesionesService } from './sesiones.service';
import { UsuariosConsultaService } from './usuarios-consulta.service';
import { UsuariosController } from './usuarios.controller';
import { UsuariosService } from './usuarios.service';
import { ValidadorDeSesion } from './validador-de-sesion';

/**
 * Dueño de las tablas de acceso (`usuario`, `acceso_sucursal`, `sucursal_acceso`, `equipo`,
 * `equipo_recordado`, `sesion`, `autorizacion`, `bloqueo_intentos`) y del esquema `autenticacion`.
 *
 * Es global porque registra, para toda la aplicación: el guard de autenticación (`APP_GUARD`: toda ruta
 * exige sesión salvo las `@Publica()`) y el resolutor de empresa por sesión (`RESOLUTOR_EMPRESA`, que
 * lee el interceptor de contexto de empresa del núcleo). Provee también `Credenciales`, `HorarioService`
 * y `SesionActual`.
 */
@Global()
@Module({
  imports: [AuditoriaModule],
  controllers: [
    SesionesController,
    SesionController,
    EquipoController,
    UsuariosController,
    AutorizacionesController,
    AccesoSucursalController,
  ],
  providers: [
    Credenciales,
    HorarioService,
    BloqueosService,
    TopeDeIntentos,
    CupoScrypt,
    SesionesService,
    EquiposService,
    EquiposConsultaService,
    IngresoPinService,
    AccesoSucursalService,
    UsuariosService,
    UsuariosConsultaService,
    ValidadorDeSesion,
    { provide: VALIDADOR_DE_CONEXIONES, useExisting: ValidadorDeSesion },
    DesconexionDeSesiones,
    ResolutorEmpresaSesion,
    { provide: RESOLUTOR_EMPRESA, useExisting: ResolutorEmpresaSesion },
    {
      provide: MODO_PRUEBA,
      inject: [ENTORNO],
      useFactory: (entorno: Entorno): ResolutorEmpresaPorCabecera | null =>
        cabeceraHabilitada(entorno) ? new ResolutorEmpresaPorCabecera(entorno) : null,
    },
    AutenticacionGuard,
    { provide: APP_GUARD, useClass: AutenticacionGuard },
    SesionActual,
    AutorizacionService,
    ClaveSupervisorService,
    ResolutorDeAlcanceDeReportes,
  ],
  exports: [
    Credenciales,
    HorarioService,
    BloqueosService,
    TopeDeIntentos,
    CupoScrypt,
    SesionesService,
    EquiposService,
    EquiposConsultaService,
    IngresoPinService,
    AccesoSucursalService,
    UsuariosService,
    UsuariosConsultaService,
    ValidadorDeSesion,
    VALIDADOR_DE_CONEXIONES,
    ResolutorEmpresaSesion,
    RESOLUTOR_EMPRESA,
    AutenticacionGuard,
    SesionActual,
    AutorizacionService,
    ClaveSupervisorService,
    ResolutorDeAlcanceDeReportes,
  ],
})
export class SeguridadModule {}
