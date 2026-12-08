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
 * Este archivo no sale por el `index.ts` de la carpeta.
 */
import { Transaction, type Sequelize, type TransactionOptions } from 'sequelize';
import { ConsultaProhibidaError } from './errores';

const abiertas = new WeakSet<object>();

/** `true` si el valor es una transacción que abrió una instancia con guarda, por la vía de `sequelize.transaction`. */
export function fueAbiertaPorElNucleo(transaccion: unknown): boolean {
  return typeof transaccion === 'object' && transaccion !== null && abiertas.has(transaccion);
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
    if (typeof opciones === 'function') {
      funcion = opciones;
      opciones = undefined;
    }
    // Una sola lectura de cada opción (un getter o un cambio posterior no deben cambiar lo que se revisó).
    const copia: TransactionOptions = { ...(opciones ?? {}) };
    if ((copia as { transaction?: unknown }).transaction) {
      throw new ConsultaProhibidaError(
        'No se puede abrir una transacción dentro de otra (transaction: padre, savepoint): cada operación usa una sola transacción, ' +
          'que abre y cierra ContextoEmpresa.ejecutar u OperacionPlataforma',
      );
    }
    const transaccion = new Transaction(sequelize, copia) as TransaccionAbrible;
    if ((transaccion as unknown as { parent?: unknown }).parent) {
      throw new ConsultaProhibidaError('Una transacción con padre (savepoint) no está permitida');
    }
    abiertas.add(transaccion);
    await transaccion.prepareEnvironment(false);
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
