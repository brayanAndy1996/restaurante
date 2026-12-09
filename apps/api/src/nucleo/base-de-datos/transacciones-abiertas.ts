/**
 * Registro de las transacciones que abrió una instancia con guarda (criterio 22c y 32b, ronda 3).
 *
 * Las guardas tomaban como "transacción" cualquier objeto con `sequelize` y `connection`, y decidían con registros por objeto
 * (`autorizadas`, el cierre propio) que un objeto distinto de la transacción real no tiene: un módulo armaba
 * `{ sequelize, connection: <la conexión de la transacción real> }` y mandaba `COMMIT`/`START TRANSACTION` como si fuera una
 * transacción sin autorizar; en la base eran las de la transacción real (falla F3).
 *
 * Aquí, `instalarRegistroDeTransacciones` reemplaza `sequelize.transaction` por una versión que crea la `Transaction` real de
 * Sequelize y la anota ANTES de abrirla (antes del `START TRANSACTION`, que sale por la guarda como cualquier consulta). Las
 * guardas solo aceptan, para cualquier sentencia, una transacción anotada aquí: un objeto falso, un `Proxy` o una `Transaction`
 * armada a mano (`new Transaction(sequelize)`) no lo está y se rechaza.
 *
 * Que una transacción esté anotada NO la autoriza: la autorización sigue siendo la de `autorizacion-transaccion.ts` (solo
 * `ContextoEmpresa.ejecutar` o `ConexionPlataforma.abrirTransaccion`). Una transacción abierta con `sequelize.transaction()`
 * por un módulo queda anotada pero sin autorizar: solo puede mandar las sentencias de control de su propia conexión (abrirse y
 * cerrarse) y toda otra consulta recibe el rechazo de siempre.
 *
 * Transacción hija (alcance: la guarda protege contra errores y opciones ordinarias; el acceso crudo lo prohíbe la regla de lint,
 * ver spec 001): `sequelize.transaction({ transaction: padre })` crearía una `Transaction` con `parent` y la conexión del padre, que
 * además se anota en `padre.savepoints`; por ella pasarían `COMMIT`/`ROLLBACK` sobre la transacción del padre (la de otra petición,
 * incluso). Por eso se rechaza ANTES de crearla (nada queda en `padre.savepoints`) y no se anota ninguna que tenga `parent`. Los
 * `SAVEPOINT` ya los rechazaban las guardas: ninguna operación del núcleo anida transacciones.
 *
 * Estado propio del núcleo (ronda 3, fallas F1 a F4; alcance: la guarda protege contra errores y opciones ordinarias, el acceso crudo
 * lo prohíbe la regla de lint, ver spec 001). Cada transacción anotada lleva aquí un registro que un módulo no puede reescribir,
 * porque ni lo ve ni cuelga del objeto `Transaction`: `WeakMap` del núcleo.
 *   · `terminada`: la marca la pone la guarda al dejar pasar el `COMMIT`/`ROLLBACK` (el propio o el que mande Sequelize por
 *     `commit()`/`rollback()` sobre una transacción abierta que nadie autorizó). Desde ese instante toda sentencia se rechaza. La guarda
 *     NO mira `tx.finished`, que es una propiedad escribible: con `finished = undefined` sobre una transacción terminada cuya
 *     conexión ya volvió al pool, una consulta caería dentro de la transacción de otra petición (falla F4).
 *   · `dueno`: el estado de la operación (`estado-operacion.ts`) que abrió la transacción y `empresaId`, la empresa que fijó. La guarda
 *     solo acepta una `opciones.transaction` explícita si su dueño es el estado vigente; no compara con un objeto que se pueda armar.
 *   · `conexion` y `sequelize`: lo que la transacción tenía al abrirse. El cierre propio los usa para liberar la conexión (ver
 *     `cierre-propio.ts`) sin leer lo que un módulo haya reescrito en el objeto.
 *
 * Transacción nueva dentro de un contexto (criterio 22g): dentro de `ContextoEmpresa.ejecutar` o de una operación de plataforma ya hay una
 * transacción con una conexión del pool, y toda sentencia del módulo usa esa. Una transacción más (`sequelize.transaction()` o, lo
 * típico, `findOrCreate` sin `transaction`) pediría OTRA conexión al pool: con el pool agotado (con un pool de 1, siempre) esa conexión
 * no llega nunca porque la retiene la propia operación, que está esperando, y se cuelga hasta el tiempo de espera del pool. Por eso
 * `sequelize.transaction()` se rechaza ANTES de pedir la conexión mientras haya un estado de operación vigente (`estadoActual()`),
 * en cualquiera de las instancias con guarda (API, plataforma y el pool aparte). Fuera de todo contexto, y dentro de un efecto
 * posterior a la confirmación (su estado cuenta como ausente), sigue funcionando como siempre: la guarda rechaza después cualquier
 * consulta por una transacción sin autorizar.
 * Las aperturas legítimas del núcleo dentro de un contexto (la transacción propia de `ejecutar(…, { independiente: true })`, que sale del
 * pool aparte, y la de `ConexionPlataforma.abrirTransaccion`) se distinguen por una marca del núcleo, `abrirTransaccionDelNucleo`: un
 * indicador de módulo que vale solo durante esa llamada síncrona y que `abrir` consume en su primera línea. No se mira la pila.
 *
 * Este archivo no sale por el `index.ts` de la carpeta.
 */
import { Transaction, type Sequelize, type TransactionOptions } from 'sequelize';
import { ConsultaProhibidaError } from './errores';
import { estadoActual, type EstadoOperacion } from './estado-operacion';

interface RegistroDeTransaccion {
  readonly sequelize: Sequelize;
  conexion: unknown;
  terminada: boolean;
  dueno?: EstadoOperacion;
}

const registros = new WeakMap<object, RegistroDeTransaccion>();

/** `true` si el valor es una transacción que abrió una instancia con guarda, por la vía de `sequelize.transaction`. */
export function fueAbiertaPorElNucleo(transaccion: unknown): boolean {
  return typeof transaccion === 'object' && transaccion !== null && registros.has(transaccion);
}

/** `true` si el núcleo ya mandó el `COMMIT`/`ROLLBACK` de la transacción (o esta no es una del núcleo): no admite más sentencias. */
export function estaTerminada(transaccion: object): boolean {
  return registros.get(transaccion)?.terminada !== false;
}

/** La guarda marca la transacción como terminada, de forma síncrona, al dejar pasar su `COMMIT`/`ROLLBACK`. */
export function marcarTerminada(transaccion: object): void {
  const registro = registros.get(transaccion);
  if (registro !== undefined) registro.terminada = true;
}

/** Registra la operación dueña de la transacción (y su empresa). Una sola vez: quien la abrió la declara antes de usarla. */
export function registrarDueno(transaccion: object, dueno: EstadoOperacion): void {
  const registro = registros.get(transaccion);
  if (registro === undefined || registro.dueno !== undefined) {
    throw new Error('La transacción no es del núcleo o ya tiene dueño');
  }
  registro.dueno = dueno;
}

/** Operación dueña de la transacción, o `undefined` si no es del núcleo o nadie la declaró. */
export function duenoDe(transaccion: object): EstadoOperacion | undefined {
  return registros.get(transaccion)?.dueno;
}

/** Empresa que declaró la operación dueña, o `undefined`. */
export function empresaDeTransaccion(transaccion: object): string | undefined {
  return registros.get(transaccion)?.dueno?.empresaId;
}

/** Instancia y conexión con que se abrió la transacción (para el cierre propio), o `undefined` si no es del núcleo o no abrió. */
export function origenDeTransaccion(
  transaccion: object,
): { sequelize: Sequelize; conexion: unknown } | undefined {
  const registro = registros.get(transaccion);
  if (registro === undefined || registro.conexion === undefined) return undefined;
  return { sequelize: registro.sequelize, conexion: registro.conexion };
}

/** La llamada que está en curso a `sequelize.transaction()` la hace el núcleo (ver `abrirTransaccionDelNucleo`). */
let aperturaDelNucleo = false;

/**
 * Marca del núcleo: ejecuta `abrir` (que debe llamar a `sequelize.transaction()` de forma síncrona, como primera cosa) con la marca puesta,
 * de modo que `abrir` de este archivo no la trate como la transacción propia de un módulo. La marca solo vale durante esa llamada
 * síncrona; `abrir` la consume antes de leer nada del llamador. Solo la usan `ContextoEmpresa.ejecutar` y `ConexionPlataforma`.
 */
export function abrirTransaccionDelNucleo<T>(abrir: () => T): T {
  aperturaDelNucleo = true;
  try {
    return abrir();
  } finally {
    aperturaDelNucleo = false;
  }
}

/** Lo que de `Transaction` existe en Sequelize 6 en tiempo de ejecución pero no en sus tipos. */
type TransaccionAbrible = Transaction & { prepareEnvironment(usarCls: boolean): Promise<unknown> };

/**
 * Reemplaza `sequelize.transaction` por una versión que anota la transacción antes de abrirla. Mismo comportamiento que
 * `Sequelize#transaction` de Sequelize 6 (sin CLS, que la API no usa): sin función, devuelve la transacción abierta; con una
 * función (transacción gestionada), la confirma si termina bien y la revierte si falla.
 */
export function instalarRegistroDeTransacciones(sequelize: Sequelize): void {
  async function abrir(
    opciones?: TransactionOptions | ((transaccion: Transaction) => unknown),
    funcion?: (transaccion: Transaction) => unknown,
  ): Promise<unknown> {
    // Se consume antes de leer nada del llamador: la marca de una llamada no pasa a la siguiente.
    const delNucleo = aperturaDelNucleo;
    aperturaDelNucleo = false;
    if (!delNucleo && estadoActual() !== undefined) {
      throw new ConsultaProhibidaError(
        'Dentro de ContextoEmpresa.ejecutar (y de una operación de plataforma) no se abren transacciones propias: la operación ya tiene la ' +
          'suya y una más pediría otra conexión al pool (con el pool agotado, la operación se queda esperándola). Causa típica: ' +
          'findOrCreate sin transaction, que abre una transacción independiente; use un INSERT … ON CONFLICT o un SELECT seguido de INSERT',
      );
    }
    if (typeof opciones === 'function') {
      funcion = opciones;
      opciones = undefined;
    }
    // Una sola lectura de cada opción (un getter o un cambio posterior no deben cambiar lo que se revisó).
    const copia: TransactionOptions = { ...(opciones ?? {}) };
    if ((copia as { transaction?: unknown }).transaction) {
      throw new ConsultaProhibidaError(
        'No se puede abrir una transacción dentro de otra (transaction: padre, savepoint): cada operación usa una sola transacción, ' +
          'que abre y cierra ContextoEmpresa.ejecutar u OperacionPlataforma. Causa típica: findOrCreate (y otros métodos que abren su ' +
          'propia transacción hija); use un INSERT … ON CONFLICT o un SELECT seguido de INSERT',
      );
    }
    const transaccion = new Transaction(sequelize, copia) as TransaccionAbrible;
    if ((transaccion as unknown as { parent?: unknown }).parent) {
      throw new ConsultaProhibidaError(
        'Una transacción con padre (savepoint) no está permitida; causa típica: findOrCreate, que abre una transacción hija',
      );
    }
    const registro: RegistroDeTransaccion = { sequelize, conexion: undefined, terminada: false };
    registros.set(transaccion, registro);
    await transaccion.prepareEnvironment(false);
    registro.conexion = (transaccion as unknown as { connection?: unknown }).connection;
    if (funcion === undefined) return transaccion;
    let resultado: unknown;
    try {
      resultado = await funcion(transaccion);
    } catch (error) {
      try {
        await transaccion.rollback();
      } catch {
        // El error de `funcion` es el que importa.
      }
      throw error;
    }
    await transaccion.commit();
    return resultado;
  }
  sequelize.transaction = abrir as unknown as typeof sequelize.transaction;
}
