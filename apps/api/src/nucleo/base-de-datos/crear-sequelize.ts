import { Sequelize } from 'sequelize';

export interface OpcionesConexion {
  url: string;
  /** Tamaño máximo del pool. */
  poolMax: number;
  /** Nombre que ve PostgreSQL en `pg_stat_activity`. */
  aplicacion: string;
  /** Espera máxima de una conexión del pool, en milisegundos (por defecto 30 000). */
  esperaMs?: number;
  /**
   * Límite de espera de un candado, en milisegundos (`lock_timeout` de PostgreSQL, enviado al abrir cada conexión del pool).
   * Sin él, la espera es indefinida. Se fija por conexión y no con `SET LOCAL` porque la guarda de la API rechaza `SET`
   * dentro de una transacción con contexto de empresa.
   */
  esperaCandadoMs?: number;
}

/**
 * Instancia de Sequelize para PostgreSQL con las opciones comunes de la API y de plataforma. Sin
 * `useCLS` (es global a toda la clase) y sin registro de consultas.
 */
export function crearSequelize({
  url,
  poolMax,
  aplicacion,
  esperaMs = 30_000,
  esperaCandadoMs,
}: OpcionesConexion): Sequelize {
  return new Sequelize(url, {
    dialect: 'postgres',
    logging: false,
    pool: { max: poolMax, min: 0, idle: 10_000, acquire: esperaMs },
    dialectOptions: {
      application_name: aplicacion,
      connectionTimeoutMillis: 5_000,
      ...(esperaCandadoMs === undefined ? {} : { lock_timeout: esperaCandadoMs }),
    },
    define: { underscored: true },
  });
}
