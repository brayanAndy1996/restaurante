// Historia 007 · inventario, entrega 7a (criterios 33, 39 y 43): las líneas de cada operación de stock.
//
// Una réplica de una carga, un ajuste o una merma devuelve la operación guardada. Casi todo se puede armar desde sus
// movimientos del kardex, pero una línea de un ajuste sin diferencia (`cantidad: 0`, criterio 39) no registra
// movimiento y no habría de dónde sacar su producto ni su saldo. La operación guarda entonces la respuesta de sus
// líneas tal como se dio (`productoId`, `nombre`, `cantidad`, `saldoAntes`, `saldoDespues`) y la réplica la devuelve
// sin recalcular nada. La fila sigue siendo inmutable (solo `SELECT` e `INSERT`).
//
// El valor por defecto `[]` es a propósito: la prueba de catálogo de trazabilidad (002, criterio 113) inserta filas
// casi vacías en una copia de la tabla y solo debe rechazar por la trazabilidad; la API siempre envía las líneas.
//
// `down` quita la columna.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
ALTER TABLE operacion_stock ADD COLUMN lineas jsonb NOT NULL DEFAULT '[]'::jsonb;
`;

const SQL_DOWN = `
ALTER TABLE operacion_stock DROP COLUMN lineas;
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
