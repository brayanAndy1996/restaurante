import { Inject, Injectable } from '@nestjs/common';
import {
  LIMITE_PAGINA_REPORTE,
  type ReporteTurnos,
  type TurnosReporteEntradaValidada,
} from '@restaurante/contratos';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { CobrosConsultaService, type PosicionDeTurno } from '../caja';
import { ComprobantesConsultaService } from '../facturacion';
import { SesionActual, UsuariosConsultaService } from '../seguridad';
import type { AlcanceDeReporte } from './alcance';
import { CursorDeReportes, type FiltroDeCursor } from './cursor';
import { encabezadoDe } from './encabezado';
import { sumar } from './montos';

/**
 * Ventas por turno (historia 009, criterios 21 a 24): los turnos cuyo día operativo de apertura está en el rango, con las
 * cifras del X o de la Z de cada uno. No las recalcula: usa `resumenDeTurnos` de facturación, la misma consulta que arma
 * el X y la Z, y los pagos de los cobros que esa consulta devuelve (el mismo conjunto, así cada turno cuadra consigo
 * mismo). Páginas de 50 con un cursor firmado por (`abierto_en`, `id`).
 */
@Injectable()
export class ReporteTurnosService {
  constructor(
    @Inject(CobrosConsultaService) private readonly cobros: CobrosConsultaService,
    @Inject(ComprobantesConsultaService) private readonly comprobantes: ComprobantesConsultaService,
    @Inject(UsuariosConsultaService) private readonly usuarios: UsuariosConsultaService,
    @Inject(SesionActual) private readonly sesion: SesionActual,
    @Inject(CursorDeReportes) private readonly cursores: CursorDeReportes,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /** `GET /reportes/ventas/turnos`. */
  async lista(
    consulta: TurnosReporteEntradaValidada,
    alcance: AlcanceDeReporte,
  ): Promise<ReporteTurnos> {
    const generadoEn = this.reloj.ahora();
    const sucursalIds = alcance.sucursales.map((s) => s.id);
    const filtro: FiltroDeCursor = {
      lista: 'turnos',
      empresaId: this.sesion.principal().empresaId,
      sucursalIds,
      desde: alcance.desde,
      hasta: alcance.hasta,
    };
    let posicion: PosicionDeTurno | null = null;
    if (consulta.cursor !== undefined) {
      const { instante, id } = this.cursores.verificar(consulta.cursor, filtro);
      posicion = { abiertoEn: new Date(instante), id };
    }

    // Una de más para saber si hay página siguiente.
    const encontrados = await this.cobros.turnosDelRango(
      sucursalIds,
      alcance.desde,
      alcance.hasta,
      posicion,
      LIMITE_PAGINA_REPORTE + 1,
    );
    const turnos = encontrados.slice(0, LIMITE_PAGINA_REPORTE);
    const ultimo = turnos[turnos.length - 1];
    const siguiente =
      encontrados.length > LIMITE_PAGINA_REPORTE && ultimo !== undefined
        ? this.cursores.firmar(filtro, { instante: ultimo.abiertoEn.toISOString(), id: ultimo.id })
        : null;

    const resumenes = await this.comprobantes.resumenDeTurnos(turnos.map((t) => t.id));
    const pagos = await this.cobros.pagosPorGrupo(
      turnos.map((t) => ({ clave: t.id, cobroIds: resumenes.get(t.id)?.cobroIds ?? [] })),
    );
    const devuelto = await this.cobros.devueltoDeNotas(
      turnos.flatMap((t) => resumenes.get(t.id)?.idsDeDevolucion ?? []),
    );
    const nombres = await this.usuarios.nombres(
      turnos.flatMap((t) =>
        t.cerradoPorId === null ? [t.responsableId] : [t.responsableId, t.cerradoPorId],
      ),
    );
    const sucursales = new Map(alcance.sucursales.map((s) => [s.id, s.nombre]));
    const persona = (id: string) => ({ id, nombre: nombres.get(id) ?? '' });

    return {
      ...encabezadoDe(alcance, generadoEn),
      turnos: turnos.map((t) => {
        const resumen = resumenes.get(t.id)!;
        const pagosDelTurno = pagos.get(t.id)!;
        return {
          id: t.id,
          sucursal: { id: t.sucursalId, nombre: sucursales.get(t.sucursalId) ?? '' },
          caja: { id: t.cajaId, nombre: t.cajaNombre },
          responsable: persona(t.responsableId),
          diaOperativo: t.diaOperativo,
          estado: t.estado,
          abiertoEn: t.abiertoEn.toISOString(),
          cerradoEn: t.cerradoEn === null ? null : t.cerradoEn.toISOString(),
          cerradoPor: t.cerradoPorId === null ? null : persona(t.cerradoPorId),
          ventas: {
            total: resumen.total,
            cantidad: resumen.cantidad,
            porMedio: pagosDelTurno.porMedio,
            redondeos: pagosDelTurno.redondeos,
            vueltos: pagosDelTurno.vueltos,
          },
          notasCredito: {
            cantidad: resumen.notasCredito.cantidad,
            total: resumen.notasCredito.total,
            devuelto: sumar(resumen.idsDeDevolucion.map((id) => devuelto.get(id) ?? '0.00')),
          },
          diferencias: t.diferencias,
        };
      }),
      siguiente,
    };
  }
}
