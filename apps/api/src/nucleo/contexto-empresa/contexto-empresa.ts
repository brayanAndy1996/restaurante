import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { uuidSchema } from '@restaurante/contratos';
import type { Sequelize } from 'sequelize';
import {
  descartarLimitePendiente,
  registrarActorPendiente,
  registrarLimitePendiente,
  registrarPendienteDeAutorizar,
  tieneLimiteFijado,
} from '../base-de-datos/autorizacion-transaccion';
import { confirmarPropia, enviarComoPropio, revertirPropia } from '../base-de-datos/cierre-propio';
import {
  crearEstado,
  ejecutarComoEfectos,
  ejecutarConEstado,
  empresaDeEfectosActual,
  estadoActual,
  terminarEstado,
} from '../base-de-datos/estado-operacion';
import {
  abrirTransaccionDelNucleo,
  duenoDe,
  estaTerminada,
  registrarDueno,
} from '../base-de-datos/transacciones-abiertas';
import { CONEXION_API, CONEXION_APARTE } from '../base-de-datos/token-api';
import { TransaccionAbortadaError, comoTransaccionAbortada } from '../base-de-datos/errores';
import { ErrorAplicacion } from '../errores/error-aplicacion';
import { ejecutarSinPrincipal } from '../principal/almacen';
import {
  LIMITE_DURACION_MS,
  SQL_FIJAR_ACTOR,
  SQL_FIJAR_CONTEXTO,
  SQL_LIMITAR_DURACION,
} from '../fijar-contexto';
import type { TransaccionInterna } from '../base-de-datos/transaccion-interna';
import { argumentosDeActor, type ActorTransaccion, type OpcionesEjecucion } from './actor';
import {
  ContextoEmpresaAusenteError,
  ContextoEmpresaConflictoError,
  EmpresaIdInvalidoError,
} from './errores';

/**
 * Contexto de empresa de la operación en curso: `AsyncLocalStorage` + la fila de la sesión en
 * `contexto.sesion_empresa` (la fija `fijar_contexto_empresa`, una sola vez por transacción). Sin
 * contexto, ninguna consulta de la API llega a la base.
 *
 * Alcance (la guarda protege en ejecución contra errores de un módulo y contra las opciones ordinarias de Sequelize; la regla de lint
 * prohíbe el acceso crudo y los patrones nombrados de manipulación, ver spec 001; un módulo que manipula a propósito objetos compartidos de una forma que el lint no ve queda como riesgo residual, cubierto por la revisión de código): el estado de la operación y su `Transaction` son del núcleo. Ninguno de los métodos de esta clase los
 * entrega a un módulo: solo devuelven la empresa (`empresaActual`) o registran trabajo para después de confirmar (`alConfirmar`,
 * `alConfirmarUnaVez`, `acumularAlConfirmar`). El núcleo registra, al abrir cada transacción, qué estado y qué empresa le
 * pertenecen (`transacciones-abiertas.ts`), y la guarda solo acepta consultas de la transacción cuyo dueño es el estado vigente. Si la
 * transacción terminó lo dice el registro del núcleo, no `tx.finished`; y la confirmación y la reversión de esta clase mandan el
 * `COMMIT`/`ROLLBACK` por la guarda sin leer `tx.options` (ver `cierre-propio.ts`).
 *
 * Si un módulo atrapa un error de la base dentro de `fn` y sigue, la transacción queda abortada y PostgreSQL contesta `ROLLBACK` al
 * `COMMIT` sin lanzar nada (falla F7): `ejecutar` lo detecta (`TransaccionAbortadaError`, ver `cierre-propio.ts`), no resuelve con
 * éxito y los efectos de `alConfirmar` no corren. Tras un error de la base no se puede seguir (no hay `SAVEPOINT`): se deja subir. Con un rechazo `conservarCambios` pasa
 * lo mismo: si el `COMMIT` del rechazo termina en `ROLLBACK`, `ejecutar` lanza `TransaccionAbortadaError` y no el `ErrorAplicacion`.
 * Los efectos posteriores a la confirmación corren en un estado de efectos de la empresa de la operación y solo pueden abrir esa
 * misma empresa, no otra (falla F8), también desde una operación que un efecto abre y cuya continuación sobrevive a su `fn` (el estado
 * hereda la marca de empresa de los efectos, ver `estado-operacion.ts`).
 */
@Injectable()
export class ContextoEmpresa {
  /** Transacciones que ya tienen su actor (se fija una sola vez; la base también lo exige). */
  private readonly conActor = new WeakSet<TransaccionInterna>();
  private readonly logger = new Logger(ContextoEmpresa.name);

  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Optional() @Inject(CONEXION_APARTE) private readonly aparte?: Sequelize,
  ) {}

  /**
   * Valida el UUID, abre una transacción en la conexión de la API, fija la empresa con
   * `fijar_contexto_empresa` como primera sentencia y corre `fn` con el contexto activo. Confirma si `fn` termina bien y revierte
   * si lanza; `fn` no puede controlar la transacción por SQL (la guarda de la API lo rechaza, criterio
   * 22b) ni autorizar otra transacción de la API (criterio 22c). Misma empresa dentro de un contexto
   * activo: reutiliza la transacción (salvo con `opciones.independiente`, que abre una propia en el pool separado
   * y pequeño, con una espera corta: si no consigue conexión a tiempo lanza el error de Sequelize y quien la pidió
   * decide qué hacer; además `fn` corre sin el principal de la petición, como un trabajo del sistema); otra empresa:
   * `ContextoEmpresaConflictoError`. Dentro de una
   * operación de plataforma también falla. Al terminar, el contexto termina también para el código que
   * siga corriendo con el almacén asíncrono (criterio 27b). `opciones.actor` es el actor de la
   * transacción para la trazabilidad (historia 002, criterio 117). Los efectos registrados con `alConfirmar`
   * corren al final, solo si el `COMMIT` volvió sin error (ver `alConfirmar`).
   */
  async ejecutar<T>(
    empresaId: string,
    fn: () => Promise<T>,
    opciones: OpcionesEjecucion = {},
  ): Promise<T> {
    if (typeof empresaId !== 'string' || !uuidSchema.safeParse(empresaId).success) {
      throw new EmpresaIdInvalidoError();
    }
    const empresa = empresaId.toLowerCase();

    const estado = estadoActual();
    if (estado?.plataforma) {
      throw new ContextoEmpresaConflictoError(
        'No se puede abrir un contexto de empresa dentro de una operación de plataforma',
      );
    }
    // F8: un efecto posterior a la confirmación de la empresa A (o lo que él lance) solo puede abrir A, no otra empresa.
    const empresaDeEfectos = empresaDeEfectosActual();
    if (estado === undefined && empresaDeEfectos !== undefined && empresaDeEfectos !== empresa) {
      throw new ContextoEmpresaConflictoError(
        'Un efecto posterior a la confirmación solo puede abrir el contexto de la empresa de su operación',
      );
    }
    if (estado?.empresaId !== undefined) {
      if (opciones.independiente === true && estado.empresaId === empresa) {
        // Transacción propia: sigue con la apertura normal, con el contexto nuevo dentro de `fn`.
      } else if (estado.empresaId === empresa) {
        return fn();
      } else {
        throw new ContextoEmpresaConflictoError();
      }
    }

    // Transacción no gestionada: no toca ningún CLS global; la guarda la toma del almacén.
    // La transacción independiente nunca pide una segunda conexión del pool principal mientras la de afuera retiene la suya
    // (historia 007, ronda 9): sale del pool separado. Sus sentencias pasan igual por la guarda de `conexion`.
    const abridora =
      opciones.independiente === true ? (this.aparte ?? this.conexion) : this.conexion;
    const transaccion = (await abrirTransaccionDelNucleo(() =>
      abridora.transaction(),
    )) as TransaccionInterna;
    const efectos: Array<() => void | Promise<void>> = [];
    const nuevoEstado = crearEstado({
      empresaId: empresa,
      transaccion,
      efectos,
      acumulados: new Map<string, unknown>(),
    });
    let confirmada = false;
    try {
      // Solo esta transacción, abierta aquí sin contexto vigente, puede autorizarse (criterio 22c), y su dueño y su empresa
      // quedan registrados en el núcleo antes de mandar nada por ella.
      registrarDueno(transaccion, nuevoEstado);
      registrarPendienteDeAutorizar(transaccion);
      await enviarComoPropio(transaccion, () =>
        this.conexion.query(SQL_FIJAR_CONTEXTO, { bind: [empresa], transaction: transaccion }),
      );
      if (opciones.actor !== undefined) await this.enviarActor(transaccion, opciones.actor);
      let resultado: T;
      try {
        // La transacción independiente es del sistema: no hereda el principal ni la sesión de la petición que la disparó,
        // así su auditoría queda con `sesion_id` nulo, como la del barrido (historia 007, ronda 11, falla 2).
        resultado = await ejecutarConEstado(
          nuevoEstado,
          opciones.independiente === true ? () => ejecutarSinPrincipal(fn) : fn,
        );
      } finally {
        // `fn` terminó (bien o mal): el código que siga vivo con este almacén ya no tiene contexto
        // (criterio 27b). Se marca antes de cerrar la transacción.
        terminarEstado(nuevoEstado);
      }
      await confirmarPropia(transaccion);
      confirmada = true;
      await this.correrEfectos(empresa, efectos);
      return resultado;
    } catch (error) {
      // Tras la confirmación `correrEfectos` no lanza; si algo lo hiciera, no hay nada que revertir.
      if (!confirmada && !estaTerminada(transaccion)) {
        // Un rechazo que debe dejar constancia (`conservarCambios`) confirma lo escrito y sigue lanzando el error;
        // los efectos de `alConfirmar` no corren: el rechazo no publica nada.
        const conservar = error instanceof ErrorAplicacion && error.conservarCambios;
        try {
          if (conservar) await confirmarPropia(transaccion);
          else await revertirPropia(transaccion);
        } catch (errorDeCierre) {
          // F7 con `conservarCambios`: si `fn` atrapó un error de la base, el `COMMIT` del rechazo termina en `ROLLBACK` sin avisar y
          // nada de lo escrito se guardó; se lanza `TransaccionAbortadaError` y no el `ErrorAplicacion`, para que el cliente no crea
          // que el rechazo dejó constancia.
          if (conservar && errorDeCierre instanceof TransaccionAbortadaError) throw errorDeCierre;
          // Sequelize ya destruye la conexión si el rollback falla; el error original es el que importa. Si el
          // `COMMIT` del rechazo falla, se intenta revertir y se responde igual el error original.
          if (conservar && !estaTerminada(transaccion)) {
            try {
              await revertirPropia(transaccion);
            } catch {
              // Nada más que hacer.
            }
          }
        }
      }
      // F7: si `fn` atrapó un error de la base y siguió, toda sentencia posterior que mande el núcleo (la respuesta de idempotencia,
      // por ejemplo) topa con `25P02`; sale igual que el `COMMIT` que termina en `ROLLBACK`: `TransaccionAbortadaError`.
      throw comoTransaccionAbortada(error);
    }
  }

  /**
   * Fija el actor de la transacción en curso, una sola vez, cuando se conoce más tarde que al abrir el
   * contexto (los ingresos lo fijan después de verificar las credenciales: el usuario si son correctas y
   * `{ sistema: 'autenticacion' }` si no). Exige un contexto activo; un segundo actor en la misma
   * transacción lanza `ContextoEmpresaConflictoError` (la base también lo rechaza, `42501`). Es la única
   * vía, junto con `opciones.actor` de `ejecutar`: la guarda rechaza el texto de la función en el código
   * de `fn`.
   */
  async fijarActor(actor: ActorTransaccion): Promise<void> {
    this.empresaActual(); // exige un contexto activo, como el resto de la API
    await this.enviarActor(this.transaccionDeLaOperacion(), actor);
  }

  /**
   * Fija el tiempo máximo de cada sentencia de la transacción en curso (`statement_timeout` local a la transacción,
   * historia 009, entrega 9c, criterio 91). Exige un contexto activo, un entero de 100 a 300 000 (`RangeError` si no) y se
   * usa una vez por transacción (`ContextoEmpresaConflictoError` la segunda vez). Es la única vía: la guarda rechaza
   * cualquier otro `SET` o `set_config` del código de los módulos.
   */
  async limitarDuracionDeSentencias(ms: number): Promise<void> {
    this.empresaActual(); // exige un contexto activo, como el resto de la API
    const transaccion = this.transaccionDeLaOperacion();
    if (
      typeof ms !== 'number' ||
      !Number.isInteger(ms) ||
      ms < LIMITE_DURACION_MS.minimo ||
      ms > LIMITE_DURACION_MS.maximo
    ) {
      throw new RangeError(
        `La duración máxima de una sentencia debe ser un entero de ${LIMITE_DURACION_MS.minimo} a ${LIMITE_DURACION_MS.maximo} milisegundos`,
      );
    }
    // "Una sola vez" es de la transacción, no de esta instancia: la marca la lleva la guarda (ronda 1 de 9c, F1).
    if (tieneLimiteFijado(transaccion)) {
      throw new ContextoEmpresaConflictoError(
        'El tope de duración de las sentencias de la transacción ya está fijado',
      );
    }
    // Se registra y se manda en el mismo instante: la guarda consume el registro de forma síncrona. `is_local` es siempre
    // `true`: el tope vale hasta el fin de la transacción y la conexión vuelve al pool sin él.
    registrarLimitePendiente(transaccion);
    try {
      await enviarComoPropio(transaccion, () =>
        this.conexion.query(SQL_LIMITAR_DURACION, {
          bind: [String(ms)],
          transaction: transaccion,
        }),
      );
    } finally {
      // Si la guarda no llegó a consumir el registro, no queda uno pendiente que otro código pueda aprovechar.
      descartarLimitePendiente(transaccion);
    }
  }

  /**
   * Transacción de la operación en curso, solo si el núcleo la registró como de ese estado y no terminó. Es de uso interno de esta
   * clase: nunca sale hacia un módulo.
   */
  private transaccionDeLaOperacion(): TransaccionInterna {
    const estado = estadoActual();
    const transaccion = estado?.transaccion as TransaccionInterna | undefined;
    if (
      estado === undefined ||
      transaccion === undefined ||
      duenoDe(transaccion) !== estado ||
      estaTerminada(transaccion)
    ) {
      throw new ContextoEmpresaAusenteError();
    }
    return transaccion;
  }

  /** Manda `fijar_contexto_actor` por la transacción; la guarda lo deja pasar solo si se registró aquí. */
  private async enviarActor(
    transaccion: TransaccionInterna,
    actor: ActorTransaccion,
  ): Promise<void> {
    if (this.conActor.has(transaccion)) {
      throw new ContextoEmpresaConflictoError('El actor de la transacción ya está fijado');
    }
    const argumentos = argumentosDeActor(actor);
    this.conActor.add(transaccion);
    // Se registra y se manda en el mismo instante: la guarda consume el registro de forma síncrona.
    registrarActorPendiente(transaccion);
    await enviarComoPropio(transaccion, () =>
      this.conexion.query(SQL_FIJAR_ACTOR, { bind: argumentos, transaction: transaccion }),
    );
  }

  /**
   * Registra un efecto secundario que debe correr **después** de confirmar la transacción en curso: no corre
   * si se revierte ni si el `COMMIT` falla (por ejemplo, una restricción diferida que se viola al confirmar).
   * Exige un contexto activo. Los efectos se guardan en el estado de la operación y `ejecutar` los corre, en
   * orden de registro, cuando su propio `COMMIT` vuelve sin error. Dentro de un contexto anidado (misma
   * empresa) el efecto queda en la operación dueña de la transacción y corre cuando esta confirma.
   *
   * Cada efecto corre aislado: si lanza (o rechaza), el error se registra en el log y no se propaga ni
   * impide los demás, porque la transacción ya está confirmada. Los efectos deben ser breves (encolar un
   * trabajo, avisar), pues `ejecutar` espera a que terminen antes de devolver. Corren sin el contexto de la
   * operación (ni su transacción): no pueden consultar la base con ella, y solo pueden abrir su propio contexto de la misma empresa
   * con `ejecutar` (no el de otra).
   */
  alConfirmar(efecto: () => void | Promise<void>): void {
    this.empresaActual(); // exige un contexto activo, como el resto de la API
    const estado = estadoActual();
    if (estado?.transaccion === undefined || estado.efectos === undefined) {
      throw new ContextoEmpresaAusenteError();
    }
    estado.efectos.push(efecto);
  }

  /**
   * Como `alConfirmar`, pero el efecto se registra una sola vez por operación y `clave`: la segunda llamada con la misma clave en
   * la misma operación no hace nada y devuelve `false` (la primera devuelve `true`). Sirve para publicar un solo evento por sala
   * aunque varias partes de un servicio lo pidan. La clave es de quien la elige (por ejemplo `carta.actualizada:*`).
   */
  alConfirmarUnaVez(clave: string, efecto: () => void | Promise<void>): boolean {
    let nuevo = false;
    this.acumularAlConfirmar(
      clave,
      () => {
        nuevo = true;
        return true;
      },
      efecto,
    );
    return nuevo;
  }

  /**
   * Un valor que se acumula durante la operación y se usa al confirmar: la primera llamada con esa `clave` crea el valor con
   * `crear` y registra `alConfirmar` con `efecto(valor)`; las siguientes, en la misma operación, devuelven el mismo valor sin
   * registrar otro efecto, para que el servicio le siga sumando. Así un servicio junta lo que tocó durante la operación y lo
   * publica una sola vez, sin guardar el estado ni la transacción (que no salen de aquí). Exige un contexto activo.
   */
  acumularAlConfirmar<T>(
    clave: string,
    crear: () => T,
    efecto: (acumulado: T) => void | Promise<void>,
  ): T {
    this.empresaActual(); // exige un contexto activo, como el resto de la API
    const estado = estadoActual();
    if (
      estado?.transaccion === undefined ||
      estado.efectos === undefined ||
      estado.acumulados === undefined
    ) {
      throw new ContextoEmpresaAusenteError();
    }
    if (estado.acumulados.has(clave)) return estado.acumulados.get(clave) as T;
    const valor = crear();
    estado.acumulados.set(clave, valor);
    estado.efectos.push(() => efecto(valor));
    return valor;
  }

  /**
   * Corre los efectos ya confirmados, cada uno en su try/catch; nunca lanza. Corren en un estado de efectos de la empresa de la
   * operación (`estado-operacion.ts`): fuera de todo contexto, y `ejecutar` solo les deja abrir esa misma empresa (falla F8).
   */
  private async correrEfectos(
    empresa: string,
    efectos: Array<() => void | Promise<void>>,
  ): Promise<void> {
    for (const efecto of efectos.splice(0)) {
      try {
        await ejecutarComoEfectos(empresa, async () => efecto());
      } catch (error) {
        this.logger.error(
          'Falló un efecto posterior a la confirmación; la transacción ya estaba confirmada',
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  /** Empresa del contexto activo; lanza `ContextoEmpresaAusenteError` si no hay contexto. */
  empresaActual(): string {
    const empresaId = estadoActual()?.empresaId;
    if (empresaId === undefined) throw new ContextoEmpresaAusenteError();
    return empresaId;
  }
}
