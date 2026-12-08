import { Inject, Injectable } from '@nestjs/common';
import { diaOperativo, type Modulo } from '@restaurante/dominio';
import { validarRango } from '@restaurante/dominio/reportes';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { SucursalesConsultaService } from '../plataforma';
import { ResolutorDeAlcanceDeReportes, SesionActual, type SucursalDeAlcance } from '../seguridad';

/** Lo común de la entrada de los reportes: el rango y la sucursal que pide el Administrador. */
export interface EntradaDeAlcance {
  desde?: string | undefined;
  hasta?: string | undefined;
  sucursalId?: string | undefined;
}

/**
 * Lo que un reporte necesita saber antes de consultar (historia 009, criterios 4 a 6): el rango ya completo y validado y
 * las sucursales del alcance con su hora de corte.
 */
export interface AlcanceDeReporte {
  /** Día operativo `AAAA-MM-DD` inicial, inclusive. */
  desde: string;
  /** Día operativo `AAAA-MM-DD` final, inclusive. */
  hasta: string;
  /** Las sucursales incluidas, por nombre. */
  sucursales: SucursalDeAlcance[];
  /** Las del alcance que se dejaron fuera por su plan, por nombre (criterio 5). */
  sucursalesSinModulo: SucursalDeAlcance[];
  /** `true` si es el consolidado del Administrador. */
  consolidado: boolean;
}

/**
 * Resuelve el alcance de un reporte (criterios 3 a 6), en este orden: rango (400), sucursal (400 para el Supervisor con
 * `sucursalId`, 404 de otra empresa o inexistente, 403 de módulo). Las guardas de rol y de módulo de la sucursal activa
 * (401, 409, 403) ya corrieron en los interceptores de la ruta.
 *
 * - Sin `desde` ni `hasta`, los dos son el día operativo actual de la sucursal activa, con su hora de corte.
 * - Con un solo extremo, el que falta toma ese mismo día y **después** se valida el rango completo (invertido o de más de
 *   93 días es 400), igual que cuando vienen los dos. Un rango en el futuro es válido (todo en cero).
 *
 * No consulta tablas: la sucursal y su hora de corte las da plataforma, el alcance y los módulos, seguridad.
 */
@Injectable()
export class AlcanceDeReporteService {
  constructor(
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(ResolutorDeAlcanceDeReportes) private readonly alcance: ResolutorDeAlcanceDeReportes,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  async resolver(
    entrada: EntradaDeAlcance,
    modulo: Modulo | readonly Modulo[] = 'REPORTES',
  ): Promise<AlcanceDeReporte> {
    const { desde, hasta } = await this.rango(entrada);
    const resuelto = await this.alcance.resolver(entrada.sucursalId, modulo);
    return {
      desde,
      hasta,
      sucursales: resuelto.sucursales,
      sucursalesSinModulo: resuelto.sinModulo,
      consolidado: resuelto.consolidado,
    };
  }

  private async rango(entrada: EntradaDeAlcance): Promise<{ desde: string; hasta: string }> {
    let { desde, hasta } = entrada;
    if (desde === undefined || hasta === undefined) {
      const horaCorte = await this.sucursales.horaCorte(this.sesion.sucursalActiva());
      const hoy = diaOperativo(this.reloj.ahora(), horaCorte ?? '00:00');
      desde ??= hoy;
      hasta ??= hoy;
    }
    const resultado = validarRango(desde, hasta);
    if (!resultado.valido) {
      throw new ErrorAplicacion(
        400,
        'DATOS_INVALIDOS',
        'Los datos enviados no son válidos',
        resultado.errores.map((e) => ({ campo: e.campo, mensaje: e.mensaje })),
      );
    }
    return { desde, hasta };
  }
}
