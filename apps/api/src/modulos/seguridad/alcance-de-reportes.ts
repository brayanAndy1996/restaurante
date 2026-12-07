import { Inject, Injectable } from '@nestjs/common';
import type { Modulo } from '@restaurante/dominio';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';
import { SucursalesConsultaService } from '../plataforma/sucursales-consulta.service';
import { SuscripcionService } from '../plataforma/suscripcion.service';
import { SesionActual } from './sesion-actual';
import { SesionesService } from './sesiones.service';

/** Una sucursal del alcance de un reporte, con la hora de corte que fija sus días operativos. */
export interface SucursalDeAlcance {
  id: string;
  nombre: string;
  horaCorte: string;
}

/** Las sucursales que una persona ve en un reporte (historia 009, criterios 4 y 5). */
export interface AlcanceResuelto {
  /** Las incluidas, por nombre. */
  sucursales: SucursalDeAlcance[];
  /** Las del alcance que se dejaron fuera porque su plan no incluye el módulo, por nombre. */
  sinModulo: SucursalDeAlcance[];
  /** `true` si es el consolidado del Administrador (sin `sucursalId`). */
  consolidado: boolean;
}

/**
 * El alcance de los reportes (historia 009, criterios 4 y 5), a partir del patrón del panel de comprobantes de 006:
 *
 * - **Supervisor:** la sucursal activa; con `sucursalId` (aunque sea la activa), 400 `DATOS_INVALIDOS` con
 *   `campos.sucursalId`.
 * - **Administrador** sin `sucursalId`: las sucursales en las que es Administrador (`sucursalesElegibles`) más la activa,
 *   separadas según su plan incluya o no el módulo. Con `sucursalId`: 404 `NO_ENCONTRADO` si no está entre ellas (de otra
 *   empresa, inexistente o en la que no es Administrador, con el mismo cuerpo) y 403 `MODULO_NO_INCLUIDO` si no tiene el
 *   módulo.
 *
 * La lista de sucursales y los módulos los dan seguridad y plataforma (`acceso_sucursal`, `sucursal`, `suscripcion`):
 * reportes no lee otras tablas que las suyas, y no tiene. No cambia la sucursal activa.
 */
@Injectable()
export class ResolutorDeAlcanceDeReportes {
  constructor(
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(SesionesService) private readonly sesiones: SesionesService,
    @Inject(SuscripcionService) private readonly suscripciones: SuscripcionService,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
  ) {}

  /**
   * `modulo` es el módulo del plan que la sucursal debe tener, o la lista de los que debe tener todos: stock, kardex y
   * mermas piden `REPORTES` **y** `INVENTARIO` en cada sucursal (pregunta 10).
   */
  async resolver(
    sucursalId: string | undefined,
    modulo: Modulo | readonly Modulo[] = 'REPORTES',
  ): Promise<AlcanceResuelto> {
    const requeridos = typeof modulo === 'string' ? [modulo] : modulo;
    const principal = this.sesion.principal();
    const activa = this.sesion.sucursalActiva();
    const esAdministrador = principal.esAdministrador || principal.rol === 'ADMINISTRADOR';

    let candidatas: Array<{ id: string; nombre: string }>;
    let consolidado = false;
    if (!esAdministrador) {
      if (sucursalId !== undefined) {
        throw new ErrorAplicacion(
          400,
          'DATOS_INVALIDOS',
          'Solo el Administrador puede elegir la sucursal',
          [{ campo: 'sucursalId', mensaje: 'Solo el Administrador puede elegir la sucursal' }],
        );
      }
      candidatas = await this.sucursales.listar([activa]);
    } else {
      const elegibles = await this.sesiones.sucursalesElegibles(
        principal.usuarioId,
        principal.esAdministrador,
      );
      const propias = new Map(
        elegibles.filter((s) => s.rol === 'ADMINISTRADOR').map((s) => [s.id, s.nombre]),
      );
      if (!propias.has(activa)) {
        for (const s of await this.sucursales.listar([activa])) propias.set(s.id, s.nombre);
      }
      if (sucursalId !== undefined) {
        const pedida = sucursalId.toLowerCase();
        const nombre = propias.get(pedida);
        if (nombre === undefined) {
          throw new ErrorAplicacion(404, 'NO_ENCONTRADO', 'La sucursal no existe');
        }
        candidatas = [{ id: pedida, nombre }];
      } else {
        consolidado = true;
        candidatas = [...propias].map(([id, nombre]) => ({ id, nombre }));
      }
    }
    candidatas.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id));

    const ids = candidatas.map((s) => s.id);
    const [modulos, horas] = await Promise.all([
      this.suscripciones.modulosDeSucursales(ids),
      this.sucursales.horasDeCorte(ids),
    ]);
    const conHora = (s: { id: string; nombre: string }): SucursalDeAlcance => ({
      id: s.id,
      nombre: s.nombre,
      horaCorte: horas.get(s.id) ?? '00:00',
    });
    const incluye = (id: string): boolean => {
      const delPlan = modulos.get(id) ?? [];
      return requeridos.every((requerido) => delPlan.includes(requerido));
    };
    const incluidas = candidatas.filter((s) => incluye(s.id));
    const sinModulo = candidatas.filter((s) => !incluye(s.id));
    // Una sucursal pedida por nombre (o la activa del Supervisor) que no tiene el módulo no es un reporte vacío: es 403.
    if (!consolidado && incluidas.length === 0) {
      throw new ErrorAplicacion(
        403,
        'MODULO_NO_INCLUIDO',
        'El plan de la sucursal no incluye esta función',
      );
    }
    return {
      sucursales: incluidas.map(conHora),
      sinModulo: sinModulo.map(conHora),
      consolidado,
    };
  }
}
