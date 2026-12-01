import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AnchoPapelMm, DocumentoTicket, JuegoCaracteres } from '@restaurante/contratos';
import { diaOperativo } from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import type {
  DestinoDeEstacion,
  DestinoVisibleDeEstacion,
  ImpresoraDeCajaVisible,
  ImpresionPuerto,
  TrabajoParaEncolar,
} from '../pedidos/impresion';
import { SucursalesConsultaService } from '../plataforma';
import { errorDeDocumento, esIncompleto, renderizarTicketDetallado } from './escpos';
import { EventosImpresion } from './eventos-impresion';

/**
 * El puerto `IMPRESION` de 3b (historia 004, criterios 99 a 102, 112 y 114; plan "Impresión"): pedidos le pregunta
 * adónde sale cada estación y le pide encolar los trabajos, dentro de su transacción. Lo provee `ImpresionModule`.
 *
 * `destinos` lee `estacion_destino` en la transacción de la petición, bajo la RLS de la empresa: una estación sin
 * fila sale por el `KDS`, y una con destino `IMPRESORA` sale con su `impresoraId`. Pedidos guarda el destino en la
 * comanda al crearla, así cambiarlo después no mueve las comandas ya enviadas (criterio 100).
 *
 * `encolar` inserta los trabajos `PENDIENTE` en esa misma transacción (criterio 101): si el envío, la marcha, la
 * anulación o la pre-cuenta se revierten, no queda ningún trabajo, y una réplica nunca llega hasta aquí. El
 * índice único parcial por comanda es la red de seguridad contra un segundo trabajo de la misma comanda. La
 * fecha de creación es la del reloj de la API (nunca `now()` de la base), el día operativo sale de la hora de
 * corte de la sucursal (criterio 117) y el aviso `trabajo.nuevo` sale solo después de confirmar y solo si la
 * sucursal tiene un puente vinculado (criterio 112).
 *
 * `encolar` valida cada documento con `documentoTicketSchema` antes de guardarlo. Las plantillas garantizan un
 * documento válido, así que un documento inválido es un error de programación: el envío no se revierte por eso
 * (la comida tiene que salir), el error se registra y el trabajo se guarda con `error_render` para que se vea en
 * "Trabajos de hoy", no se entregue nunca y no ocupe lugar en la cola del puente. La columna `mesa` de la lista se
 * recorta con "…" a los 300 caracteres que admite.
 */
@Injectable()
export class ColaImpresionService implements ImpresionPuerto {
  private readonly logger = new Logger(ColaImpresionService.name);

  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(EventosImpresion) private readonly eventos: EventosImpresion,
  ) {}

  async destinos(
    sucursalId: string,
    estacionIds: readonly string[],
  ): Promise<ReadonlyMap<string, DestinoDeEstacion>> {
    const kds = { destino: 'KDS' } as const;
    if (estacionIds.length === 0) return new Map();
    const filas = await this.conexion.query<{ estacion_id: string; impresora_id: string }>(
      `SELECT estacion_id, impresora_id FROM estacion_destino
        WHERE sucursal_id = $1 AND estacion_id = ANY($2::uuid[])
          AND destino = 'IMPRESORA' AND impresora_id IS NOT NULL`,
      {
        bind: [sucursalId, [...new Set(estacionIds.map((id) => id.toLowerCase()))]],
        type: QueryTypes.SELECT,
      },
    );
    const impresoraDe = new Map(filas.map((f) => [f.estacion_id, f.impresora_id]));
    return new Map(
      estacionIds.map((id): [string, DestinoDeEstacion] => {
        const impresoraId = impresoraDe.get(id.toLowerCase());
        return [id, impresoraId === undefined ? kds : { destino: 'IMPRESORA', impresoraId }];
      }),
    );
  }

  /**
   * Criterio 138: el destino de cada estación con el nombre de su impresora, en una sola consulta. Las claves son
   * los ids pedidos, tal cual (igual que `destinos`).
   */
  async destinosVisibles(
    sucursalId: string,
    estacionIds: readonly string[],
  ): Promise<ReadonlyMap<string, DestinoVisibleDeEstacion>> {
    const kds = { destino: 'KDS' } as const;
    if (estacionIds.length === 0) return new Map();
    const filas = await this.conexion.query<{
      estacion_id: string;
      impresora_id: string;
      impresora_nombre: string;
    }>(
      `SELECT d.estacion_id, i.id AS impresora_id, i.nombre AS impresora_nombre
         FROM estacion_destino d
         JOIN impresora i ON i.id = d.impresora_id AND i.empresa_id = d.empresa_id
        WHERE d.sucursal_id = $1 AND d.estacion_id = ANY($2::uuid[]) AND d.destino = 'IMPRESORA'`,
      {
        bind: [sucursalId, [...new Set(estacionIds.map((id) => id.toLowerCase()))]],
        type: QueryTypes.SELECT,
      },
    );
    const impresoraDe = new Map(filas.map((f) => [f.estacion_id, f]));
    return new Map(
      estacionIds.map((id): [string, DestinoVisibleDeEstacion] => {
        const fila = impresoraDe.get(id.toLowerCase());
        return [
          id,
          fila === undefined
            ? kds
            : {
                destino: 'IMPRESORA',
                impresora: { id: fila.impresora_id, nombre: fila.impresora_nombre },
              },
        ];
      }),
    );
  }

  async encolar(trabajos: readonly TrabajoParaEncolar[]): Promise<string[]> {
    if (trabajos.length === 0) return [];
    const ahora = this.reloj.ahora();
    const empresaId = this.contexto.empresaActual();
    const dias = new Map<string, string>();
    for (const sucursalId of new Set(trabajos.map((t) => t.sucursalId))) {
      dias.set(sucursalId, await this.diaOperativoDe(sucursalId, ahora));
    }
    const filas = trabajos.map((t) => ({
      id: randomUUID(),
      sucursal_id: t.sucursalId,
      impresora_id: t.impresoraId,
      estacion_id: t.estacionId,
      tipo: t.tipo,
      documento: t.documento,
      comanda_id: t.comandaId,
      precuenta_id: t.precuentaId,
      comprobante_id: t.comprobanteId ?? null,
      turno_id: t.turnoId ?? null,
      reimpresion_de_id: t.reimpresionDeId ?? null,
      mesa: recortarMesa(t.mesa),
      orden_id: t.ordenId,
      envio_numero: t.envioNumero,
      dia_operativo: dias.get(t.sucursalId),
      error_render: this.errorDelDocumento(t.documento, t.tipo),
    }));
    await this.insertar(empresaId, filas, ahora);
    for (const sucursalId of dias.keys()) {
      await this.avisarTrabajos(
        sucursalId,
        filas.filter((f) => f.sucursal_id === sucursalId).map((f) => f.id),
      );
    }
    return filas.map((f) => f.id);
  }

  /** `trabajo.nuevo` de cada trabajo al puente de la sucursal, después de confirmar (criterio 112). */
  avisarTrabajos(sucursalId: string, trabajoIds: readonly string[]): Promise<void> {
    return this.eventos.trabajosNuevos(sucursalId, trabajoIds);
  }

  /** Inserta filas de `trabajo_impresion` en lote (una sentencia sin importar cuántas). */
  async insertar(
    empresaId: string,
    filas: ReadonlyArray<{
      id: string;
      sucursal_id: string;
      impresora_id: string;
      estacion_id: string | null;
      tipo: string;
      documento: unknown;
      comanda_id: string | null;
      precuenta_id: string | null;
      comprobante_id?: string | null;
      turno_id?: string | null;
      mesa: string | null;
      orden_id: string | null;
      envio_numero: number | null;
      dia_operativo: string | undefined;
      reimpresion_de_id?: string | null;
      error_render?: string | null;
    }>,
    ahora: Date,
  ): Promise<void> {
    // `incompleto` sale del documento (el aviso estructural de corte) o de que el ticket, armado para su impresora,
    // pase de `MAXIMO_BYTES_TICKET`; nunca de quien llama (ronda 2, F1; ronda 3).
    const cortados = await this.cortadosPorElTope(filas);
    const conIncompleto = filas.map((f) => ({
      ...f,
      incompleto: documentoIncompleto(f.documento) || cortados.has(f.id),
    }));
    await this.conexion.query(
      `INSERT INTO trabajo_impresion (id, empresa_id, sucursal_id, impresora_id, estacion_id, tipo, documento,
                                      comanda_id, precuenta_id, comprobante_id, turno_id, reimpresion_de_id, orden_id,
                                      envio_numero, mesa, estado, dia_operativo,
                                      error_render, incompleto, creado_en, actualizado_en)
       SELECT x.id, $2::uuid, x.sucursal_id, x.impresora_id, x.estacion_id, x.tipo, x.documento,
              x.comanda_id, x.precuenta_id, x.comprobante_id, x.turno_id, x.reimpresion_de_id, x.orden_id,
              x.envio_numero, x.mesa, 'PENDIENTE', x.dia_operativo,
              x.error_render, x.incompleto, $3::timestamptz, $3::timestamptz
         FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, sucursal_id uuid, impresora_id uuid,
              estacion_id uuid, tipo text, documento jsonb, comanda_id uuid, precuenta_id uuid,
              comprobante_id uuid, turno_id uuid, reimpresion_de_id uuid, orden_id uuid, envio_numero int,
              mesa text, dia_operativo date, error_render text, incompleto boolean)`,
      { bind: [JSON.stringify(conIncompleto), empresaId, ahora] },
    );
  }

  /**
   * Los ids de las filas cuyo ticket, armado con la configuración actual de su impresora, pasaría de
   * `MAXIMO_BYTES_TICKET` y saldría cortado. El armado está acotado (se detiene en el tope) y un documento que no se
   * puede armar no se cuenta aquí: queda con su `error_render`. Al entregar se vuelve a decidir con la configuración
   * vigente en ese momento (`TrabajosService.entregar`).
   */
  private async cortadosPorElTope(
    filas: ReadonlyArray<{
      id: string;
      impresora_id: string;
      documento: unknown;
      error_render?: string | null;
    }>,
  ): Promise<Set<string>> {
    const cortados = new Set<string>();
    const aArmar = filas.filter((f) => f.error_render === null || f.error_render === undefined);
    if (aArmar.length === 0) return cortados;
    const impresoras = await this.conexion.query<{
      id: string;
      ancho_mm: AnchoPapelMm;
      juego_caracteres: JuegoCaracteres;
    }>(`SELECT id, ancho_mm, juego_caracteres FROM impresora WHERE id = ANY($1::uuid[])`, {
      bind: [[...new Set(aArmar.map((f) => f.impresora_id))]],
      type: QueryTypes.SELECT,
    });
    const porId = new Map(impresoras.map((i) => [i.id, i]));
    for (const fila of aArmar) {
      const impresora = porId.get(fila.impresora_id);
      if (impresora === undefined) continue;
      try {
        const { recortado } = renderizarTicketDetallado(fila.documento as DocumentoTicket, {
          anchoMm: impresora.ancho_mm,
          juegoCaracteres: impresora.juego_caracteres,
        });
        if (recortado) cortados.add(fila.id);
      } catch {
        // No se pudo armar: ya lo dice `error_render`, y al entregar se registra.
      }
    }
    return cortados;
  }

  /**
   * El error de un documento que no se podría armar (o `null` si está bien). Se registra: es un error de las
   * plantillas, no de quien envía.
   */
  errorDelDocumento(documento: unknown, tipo: string): string | null {
    const error = errorDeDocumento(documento);
    if (error !== null) {
      this.logger.error(`Se guardó un trabajo ${tipo} sin ticket: ${error}`);
    }
    return error;
  }

  /** El día operativo de la sucursal en un instante, con su hora de corte (criterio 117). */
  async diaOperativoDe(sucursalId: string, instante: Date): Promise<string> {
    const horaCorte = await this.sucursales.horaCorte(sucursalId);
    return diaOperativo(instante, horaCorte ?? '00:00');
  }

  async impresoraDeCaja(sucursalId: string): Promise<{ id: string } | null> {
    const filas = await this.conexion.query<{ id: string }>(
      `SELECT i.id FROM impresion_sucursal s
         JOIN impresora i ON i.id = s.impresora_caja_id AND i.empresa_id = s.empresa_id
        WHERE s.sucursal_id = $1 AND i.activa`,
      { bind: [sucursalId], type: QueryTypes.SELECT },
    );
    return filas[0] ?? null;
  }

  async impresoraDeLaCaja(
    sucursalId: string,
    impresoraId: string | null,
  ): Promise<{ id: string; gaveta: boolean } | null> {
    if (impresoraId !== null) {
      const propias = await this.conexion.query<{ id: string; gaveta: boolean }>(
        'SELECT id, gaveta FROM impresora WHERE id = $1 AND sucursal_id = $2 AND activa',
        { bind: [impresoraId, sucursalId], type: QueryTypes.SELECT },
      );
      if (propias[0] !== undefined) return propias[0];
    }
    const deLaSucursal = await this.conexion.query<{ id: string; gaveta: boolean }>(
      `SELECT i.id, i.gaveta FROM impresion_sucursal s
         JOIN impresora i ON i.id = s.impresora_caja_id AND i.empresa_id = s.empresa_id
        WHERE s.sucursal_id = $1 AND i.activa`,
      { bind: [sucursalId], type: QueryTypes.SELECT },
    );
    return deLaSucursal[0] ?? null;
  }

  async impresorasDeLaSucursal(
    sucursalId: string,
    impresoraIds: readonly string[],
  ): Promise<ReadonlyMap<string, ImpresoraDeCajaVisible>> {
    if (impresoraIds.length === 0) return new Map();
    const filas = await this.conexion.query<ImpresoraDeCajaVisible>(
      `SELECT id, nombre, gaveta, activa FROM impresora
        WHERE sucursal_id = $1 AND id = ANY($2::uuid[])`,
      {
        bind: [sucursalId, [...new Set(impresoraIds.map((id) => id.toLowerCase()))]],
        type: QueryTypes.SELECT,
      },
    );
    return new Map(filas.map((f) => [f.id, f]));
  }

  async trabajoDeComprobante(
    comprobanteId: string,
  ): Promise<{ id: string; documento: DocumentoTicket } | null> {
    const filas = await this.conexion.query<{ id: string; documento: DocumentoTicket }>(
      `SELECT id, documento FROM trabajo_impresion
        WHERE comprobante_id = $1 AND tipo = 'COMPROBANTE'
        ORDER BY (reimpresion_de_id IS NULL) DESC, creado_en, id
        LIMIT 1`,
      { bind: [comprobanteId], type: QueryTypes.SELECT },
    );
    return filas[0] ?? null;
  }

  async trabajoDePedido(ordenId: string): Promise<string | null> {
    // El de la emisión: las reimpresiones llevan `reimpresion_de_id`.
    const filas = await this.conexion.query<{ id: string }>(
      `SELECT id FROM trabajo_impresion
        WHERE orden_id = $1 AND tipo = 'PEDIDO' AND reimpresion_de_id IS NULL
        ORDER BY creado_en, id LIMIT 1`,
      { bind: [ordenId], type: QueryTypes.SELECT },
    );
    return filas[0]?.id ?? null;
  }

  async trabajosDePrecuentas(
    precuentaIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (precuentaIds.length === 0) return new Map();
    // El trabajo de la emisión: los de reimpresión llevan `reimpresion_de_id`.
    const filas = await this.conexion.query<{ precuenta_id: string; id: string }>(
      `SELECT DISTINCT ON (precuenta_id) precuenta_id, id FROM trabajo_impresion
        WHERE precuenta_id = ANY($1::uuid[]) AND reimpresion_de_id IS NULL
        ORDER BY precuenta_id, creado_en, id`,
      { bind: [[...precuentaIds]], type: QueryTypes.SELECT },
    );
    return new Map(filas.map((f) => [f.precuenta_id, f.id]));
  }
}

/** `true` si el documento (de cualquier forma: puede estar mal armado) termina con el aviso de corte. */
function documentoIncompleto(documento: unknown): boolean {
  const bloques = (documento as { bloques?: unknown } | null)?.bloques;
  if (!Array.isArray(bloques)) return false;
  return esIncompleto({
    bloques: bloques.filter((b) => typeof b === 'object' && b !== null),
  });
}

/** Caracteres que admite la columna `trabajo_impresion.mesa`. */
export const LARGO_MESA_DE_TRABAJO = 300;

/** Los nombres de las mesas de la lista de trabajos: con más de 300 caracteres se recortan con "…". */
export function recortarMesa(mesa: string | null): string | null {
  if (mesa === null) return null;
  const caracteres = Array.from(mesa);
  return caracteres.length <= LARGO_MESA_DE_TRABAJO
    ? mesa
    : `${caracteres
        .slice(0, LARGO_MESA_DE_TRABAJO - 1)
        .join('')
        .trimEnd()}…`;
}
