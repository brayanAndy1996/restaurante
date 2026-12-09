import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Transaction } from 'sequelize';
import type { ActorTransaccion } from '../../nucleo/contexto-empresa';
import { CLAVE_HUELLA } from '../../nucleo/idempotencia/huella';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { insertarAuditoriaPlataforma } from '../auditoria';
import {
  CONEXION_PLATAFORMA,
  ConexionPlataforma,
} from '../../nucleo/base-de-datos/conexion-plataforma';
import { textoObligatorio, validarAuditoria } from './auditoria';
import { guardarRespuesta, reservarClave } from './idempotencia-plataforma';
import { OperacionPlataformaAnidadaError, OperacionPlataformaCerradaError } from './errores';
import type { ActorPlataforma, OpcionesOperacionPlataforma, TransaccionPlataforma } from './tipos';

/** Datos que una operación agrega a su fila de auditoría mientras corre. */
export interface DatosAuditoria {
  empresaId?: string;
  sucursalId?: string;
  entidad?: string;
  entidadId?: string;
  detalle?: unknown;
}

/** Actor de trazabilidad de la transacción: texto → sistema; `{ superadministradorId }` → superadministrador. */
function actorDeTransaccion(actor: ActorPlataforma): ActorTransaccion {
  return typeof actor === 'string' ? { sistema: actor } : actor;
}

/**
 * Operaciones del superadministrador que no pertenecen a una empresa. Usa la conexión de
 * `restaurante_plataforma`, abre una transacción explícita, fija su actor (historia 002, criterio 117: un
 * texto es un actor de sistema y `{ superadministradorId }`, el superadministrador), corre `fn` y escribe
 * la fila de auditoría en `auditoria` (origen plataforma, con la hora del reloj de la API) en esa misma
 * transacción antes de confirmar: o queda el cambio con su auditoría, o no queda nada. `fn` no puede confirmar ni revertir la transacción por su cuenta: si lo intenta, la
 * operación falla y no queda nada (criterio 32b). No se puede llamar dentro de un contexto de empresa ni de otra operación de plataforma.
 */
@Injectable()
export class OperacionPlataforma {
  private readonly datosDeAuditoria = new WeakMap<Transaction, DatosAuditoria>();

  constructor(
    @Inject(CONEXION_PLATAFORMA) private readonly conexion: ConexionPlataforma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    /** Clave secreta de la huella de idempotencia; solo hace falta si la operación trae `idempotencia`. */
    @Optional() @Inject(CLAVE_HUELLA) private readonly claveHuella?: Buffer,
  ) {}

  async ejecutar<T>(
    opciones: OpcionesOperacionPlataforma,
    fn: (transaccion: TransaccionPlataforma) => Promise<T>,
  ): Promise<T> {
    const { actor, motivo } = validarAuditoria(opciones);
    const operacion = textoObligatorio('operacion', opciones.operacion, 'La operación');
    this.exigirSinContexto();

    return this.enTransaccion(
      async (transaccion) => {
        // Idempotencia (criterio 85): una clave repetida con el mismo cuerpo devuelve la respuesta
        // guardada, sin repetir el efecto ni la auditoría.
        if (opciones.idempotencia !== undefined) {
          const previa = await reservarClave(
            transaccion,
            this.claveDeHuella(),
            opciones.idempotencia,
            this.reloj.ahora(),
          );
          if (previa !== null) return previa.respuesta as T;
        }
        const resultado = await fn(transaccion);
        this.exigirAbierta(transaccion);
        const datos = this.datosDeAuditoria.get(transaccion);
        await insertarAuditoriaPlataforma(transaccion, {
          accion: operacion,
          empresaId: opciones.empresaId ?? datos?.empresaId ?? null,
          sucursalId: datos?.sucursalId ?? null,
          motivo,
          entidad: datos?.entidad ?? null,
          entidadId: datos?.entidadId ?? null,
          sesionId: opciones.sesionId ?? null,
          detalle: datos?.detalle ?? {},
          ocurridoEn: this.reloj.ahora(),
        });
        if (opciones.idempotencia !== undefined) {
          await guardarRespuesta(
            transaccion,
            this.claveDeHuella(),
            opciones.idempotencia,
            resultado,
            this.reloj.ahora(),
          );
        }
        return resultado;
      },
      { confirmar: true, actor: actorDeTransaccion(actor) },
    );
  }

  /**
   * Agrega la empresa afectada y el detalle a la fila de auditoría de la operación en curso (por
   * ejemplo, el id de la empresa que acaba de crear `registrar_empresa`).
   */
  registrarDatosDeAuditoria(transaccion: TransaccionPlataforma, datos: DatosAuditoria): void {
    this.datosDeAuditoria.set(transaccion, { ...this.datosDeAuditoria.get(transaccion), ...datos });
  }

  /**
   * Lectura por la vía de plataforma, sin auditoría ni cambios: la transacción es de solo lectura y
   * siempre se revierte; `fn` no puede confirmarla (criterio 32b). Mismas restricciones de anidamiento que `ejecutar`.
   */
  async consultar<T>(fn: (transaccion: TransaccionPlataforma) => Promise<T>): Promise<T> {
    this.exigirSinContexto();
    return this.enTransaccion(fn, { confirmar: false });
  }

  private claveDeHuella(): Buffer {
    if (this.claveHuella === undefined) {
      throw new Error('OperacionPlataforma se creó sin la clave de huella: no admite idempotencia');
    }
    return this.claveHuella;
  }

  /** `fn` no puede haber cerrado la transacción (la guarda ya lo impide; esto cubre un error tragado). Lo dice el registro del núcleo. */
  private exigirAbierta(transaccion: Transaction): void {
    if (this.conexion.estaTerminada(transaccion)) throw new OperacionPlataformaCerradaError();
  }

  private exigirSinContexto(): void {
    if (this.conexion.hayOperacionEnCurso()) throw new OperacionPlataformaAnidadaError();
  }

  /**
   * La operación entera (estado, apertura, actor, `fn`, confirmación o reversión) la lleva el núcleo: este módulo no maneja el estado
   * de la operación ni abre ni cierra la transacción, solo recibe la que `fn` usa.
   */
  private enTransaccion<T>(
    fn: (transaccion: TransaccionPlataforma) => Promise<T>,
    { confirmar, actor }: { confirmar: boolean; actor?: ActorTransaccion } = { confirmar: true },
  ): Promise<T> {
    return this.conexion.ejecutarOperacion({ confirmar, actor }, async (transaccion) => {
      const resultado = await fn(transaccion);
      this.exigirAbierta(transaccion);
      return resultado;
    });
  }
}
