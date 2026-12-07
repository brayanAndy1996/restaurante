import { Inject, Injectable } from '@nestjs/common';
import {
  LIMITE_PAGINA_REPORTE,
  type ControlReporteEntradaValidada,
  type EventoDeControl,
  type ReporteControl,
} from '@restaurante/contratos';
import {
  ACCIONES_DE_CONTROL,
  TIPOS_EVENTO_CONTROL,
  accionDeTipo,
  accionesDeTipos,
  cantidadDeDetalle,
  descripcionDeDetalle,
  intervaloDeDiasOperativos,
  montoDeDetalle,
  tipoDeAccion,
} from '@restaurante/dominio/reportes';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { AuditoriaService, type FiltroDeControl, type FilaDeControl } from '../auditoria';
import { EquiposConsultaService, SesionActual, UsuariosConsultaService } from '../seguridad';
import type { AlcanceDeReporte } from './alcance';
import { CursorDeReportes, type FiltroDeCursor } from './cursor';
import { encabezadoDe } from './encabezado';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DESTINOS = ['VUELVE', 'MERMA'] as const;

type Objeto = Record<string, unknown>;

function comoObjeto(valor: unknown): Objeto | null {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor)
    ? (valor as Objeto)
    : null;
}

function comoUuid(valor: unknown): string | null {
  return typeof valor === 'string' && UUID.test(valor) ? valor.toLowerCase() : null;
}

/** Las mesas guardadas en el `detalle` de una anulación de orden (las que no tengan forma de mesa se descartan). */
function mesasDeDetalle(detalle: Objeto | null): { id: string; nombre: string }[] {
  const mesas = detalle?.mesas;
  if (!Array.isArray(mesas)) return [];
  return mesas.flatMap((mesa) => {
    const objeto = comoObjeto(mesa);
    const id = comoUuid(objeto?.id);
    return id !== null && typeof objeto?.nombre === 'string' ? [{ id, nombre: objeto.nombre }] : [];
  });
}

/** La orden del evento: la que guarda el `detalle`; en la anulación de una orden, la entidad de la fila. */
function ordenDeFila(fila: FilaDeControl): string | null {
  const deDetalle = comoUuid(fila.detalle?.ordenId);
  if (deDetalle !== null) return deDetalle;
  return fila.accion === 'anular_orden' && fila.entidad === 'orden'
    ? comoUuid(fila.entidadId)
    : null;
}

/**
 * Reporte de control (historia 009, criterios 33 a 41): los eventos de la auditoría (anulaciones, descuentos, cortesías y
 * notas de crédito) con los nombres vigentes de personas, equipos y sucursales. Sale de la auditoría, que es inmutable y
 * guarda solicitante, autorizador, motivo y monto del momento: no lee las tablas de pedidos ni recalcula nada. Sin SQL
 * propio: lee por `AuditoriaService`, `UsuariosConsultaService` y `EquiposConsultaService`. Páginas de 50 con un cursor
 * firmado por (`ocurrido_en`, `id`).
 *
 * - `eventos`: con todos los filtros (`usuarioId` como solicitante o autorizador, `tipo`).
 * - `totales`: todos los filtros salvo `tipo` (respeta `usuarioId`), sobre todo el filtro (no solo la página); siempre los
 *   siete tipos.
 * - `usuarios`: todos los filtros salvo `usuarioId` (respeta `tipo`), por nombre: las personas que aparecen como
 *   solicitante o autorizador de los eventos de esos tipos, así la pantalla cambia de persona sin perder la lista.
 */
@Injectable()
export class ReporteControlService {
  constructor(
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(UsuariosConsultaService) private readonly usuarios: UsuariosConsultaService,
    @Inject(EquiposConsultaService) private readonly equipos: EquiposConsultaService,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(CursorDeReportes) private readonly cursores: CursorDeReportes,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /** `GET /reportes/control`. */
  async control(
    consulta: ControlReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<ReporteControl> {
    const generadoEn = this.reloj.ahora();
    const sucursalIds = alcance.sucursales.map((s) => s.id);
    // Un UUID en mayúsculas o en minúsculas es el mismo filtro: se normaliza una vez, antes de la huella y de la consulta.
    const usuarioId = consulta.usuarioId?.toLowerCase();
    const filtroDeCursor: FiltroDeCursor = {
      lista: 'control',
      empresaId: this.sesion.principal().empresaId,
      sucursalIds,
      desde: alcance.desde,
      hasta: alcance.hasta,
      usuarioId,
      tipos: consulta.tipo,
    };
    // El cursor se verifica antes de leer nada: uno alterado o de otro filtro responde 400 sin tocar la base.
    const despuesDe =
      consulta.cursor === undefined
        ? undefined
        : (({ instante, id }) => ({ ocurridoEn: new Date(instante), id }))(
            this.cursores.verificar(consulta.cursor, filtroDeCursor),
          );

    // Cada sucursal con su propia hora de corte (criterio 37).
    const intervalos = alcance.sucursales.map((s) => ({
      sucursalId: s.id,
      ...intervaloDeDiasOperativos(alcance.desde, alcance.hasta, s.horaCorte),
    }));
    const todas: readonly string[] = ACCIONES_DE_CONTROL;
    const base: FiltroDeControl = {
      intervalos,
      acciones: consulta.tipo === undefined ? todas : accionesDeTipos(consulta.tipo),
      ...(usuarioId === undefined ? {} : { usuarioId }),
    };

    // Una más que la página para saber si hay siguiente.
    const encontradas = await this.auditoria.eventosDeControl({
      ...base,
      ...(despuesDe === undefined ? {} : { despuesDe }),
      limite: LIMITE_PAGINA_REPORTE + 1,
    });
    const filas = encontradas.slice(0, LIMITE_PAGINA_REPORTE);
    const ultima = filas[filas.length - 1];
    const siguiente =
      encontradas.length > LIMITE_PAGINA_REPORTE && ultima !== undefined
        ? this.cursores.firmar(filtroDeCursor, {
            instante: ultima.ocurridoEn.toISOString(),
            id: ultima.id,
          })
        : null;

    const totalesPorAccion = await this.auditoria.totalesDeControl({ ...base, acciones: todas });
    // Las personas respetan el rango, las sucursales y el tipo, pero no `usuarioId` (criterio 38).
    const idsDeUsuarios = await this.auditoria.usuariosDeControl({
      intervalos,
      acciones: base.acciones,
    });

    const nombres = await this.usuarios.nombres([
      ...idsDeUsuarios,
      ...filas.flatMap((f) => [f.actorUsuarioId, f.autorizadoPorId]).filter((id) => id !== null),
    ]);
    const equipos = await this.equipos.nombres(
      filas.map((f) => f.equipoId).filter((id) => id !== null),
    );
    const sucursales = new Map(alcance.sucursales.map((s) => [s.id, s.nombre]));
    const persona = (id: string) => ({ id, nombre: nombres.get(id) ?? '' });

    const eventos = filas.flatMap((fila): EventoDeControl[] => {
      const tipo = tipoDeAccion(fila.accion);
      if (tipo === null) return [];
      const detalle = comoObjeto(fila.detalle);
      const destino = fila.accion === 'anular_item' ? detalle?.destinoStock : null;
      return [
        {
          id: fila.id,
          tipo,
          ocurridoEn: fila.ocurridoEn.toISOString(),
          sucursal: {
            id: fila.sucursalId ?? '',
            nombre: sucursales.get(fila.sucursalId ?? '') ?? '',
          },
          solicitante:
            fila.actorUsuarioId !== null
              ? { tipo: 'PERSONA', ...persona(fila.actorUsuarioId) }
              : fila.actorSuperadministradorId !== null
                ? { tipo: 'SOPORTE' }
                : { tipo: 'SISTEMA' },
          autorizadoPor: fila.autorizadoPorId === null ? null : persona(fila.autorizadoPorId),
          conClave: fila.autorizacionId !== null,
          motivo: fila.motivo,
          descripcion: descripcionDeDetalle(fila.accion, detalle),
          cantidad: cantidadDeDetalle(fila.accion, detalle),
          monto: montoDeDetalle(fila.accion, detalle),
          destinoStock: DESTINOS.find((d) => d === destino) ?? null,
          mesas: fila.accion === 'anular_orden' ? mesasDeDetalle(detalle) : [],
          ordenId: ordenDeFila(fila),
          equipo:
            fila.equipoId === null
              ? null
              : { id: fila.equipoId, nombre: equipos.get(fila.equipoId) ?? '' },
        },
      ];
    });

    const totales = TIPOS_EVENTO_CONTROL.map((tipo) => {
      const total = totalesPorAccion.find((t) => t.accion === accionDeTipo(tipo));
      return { tipo, cantidad: total?.cantidad ?? 0, monto: total?.monto ?? '0.00' };
    });
    const personas = [...new Set(idsDeUsuarios)]
      .map(persona)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id));

    return {
      ...encabezadoDe(alcance, generadoEn),
      totales,
      usuarios: personas,
      eventos,
      siguiente,
    };
  }
}
