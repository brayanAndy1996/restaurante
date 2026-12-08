import type { QueryOptions, Sequelize, Transaction } from 'sequelize';

/**
 * Propiedades de `Transaction` que existen en tiempo de ejecución en Sequelize 6 pero no figuran en
 * sus tipos: la instancia dueña, el estado final (`'commit'` o `'rollback'` una vez terminada) y el padre (una transacción hija,
 * o savepoint, lo tiene y comparte la conexión del padre; las guardas no la aceptan).
 */
export type TransaccionInterna = Transaction & {
  readonly sequelize: Sequelize;
  readonly finished?: 'commit' | 'rollback';
  readonly parent?: Transaction | null;
};

/** Opción interna de las consultas que cierran una transacción (`COMMIT` / `ROLLBACK`). */
export type OpcionesConsultaInterna = QueryOptions & { completesTransaction?: boolean };
