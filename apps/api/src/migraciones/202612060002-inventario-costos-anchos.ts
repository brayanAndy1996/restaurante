// Historia 007 · inventario, entrega 7b, ronda 1 de ataque adversarial (falla F4): el costo nunca rechaza una operación
// de stock que el saldo admite.
//
// Las columnas de costo de 7a (`202611290002-inventario`) eran `numeric(14, 6)` para el promedio y el costo unitario y
// `numeric(14, 2)` para el costo total del movimiento: 8 y 12 enteros. Una salida de hasta 2 × 9 999 999 unidades (un
// conteo puede mover dos veces el límite del saldo) a un promedio de 8 enteros da un total de 16 enteros, y una anulación
// de ingreso puede dejar un promedio de más de 8 (criterio 69), así que el costo desbordaba la columna y la operación
// respondía 422 aunque el saldo era válido (o 500). Esta migración las ensancha para el peor caso real:
//
// - `stock_sucursal.costo_promedio`, `movimiento_kardex.costo_unitario` y `movimiento_kardex.costo_promedio`:
//   `numeric(22, 6)` (16 enteros: saldo × promedio de una anulación sobre un ingreso de 8 enteros).
// - `movimiento_kardex.costo_total`: `numeric(28, 2)` (26 enteros: 2 × 9 999 999 unidades × un promedio de 16 enteros).
//
// Ninguna fila cambia. La API sigue rechazando con 422 `CANTIDAD_FUERA_DE_RANGO` el único caso que no cabe ni aquí: una
// anulación cuyo promedio nuevo pasa de 16 enteros. Las columnas del ingreso (`total` y las de la línea) no cambian: sus
// entradas están acotadas por el contrato (8 enteros por línea, 100 líneas).
//
// `down` vuelve a los anchos de 7a; la base lo rechaza (y la migración se revierte entera) si hay un costo que ya no cabe.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
ALTER TABLE stock_sucursal ALTER COLUMN costo_promedio TYPE numeric(22, 6);
ALTER TABLE movimiento_kardex
  ALTER COLUMN costo_unitario TYPE numeric(22, 6),
  ALTER COLUMN costo_total TYPE numeric(28, 2),
  ALTER COLUMN costo_promedio TYPE numeric(22, 6);
`;

const SQL_DOWN = `
ALTER TABLE movimiento_kardex
  ALTER COLUMN costo_unitario TYPE numeric(14, 6),
  ALTER COLUMN costo_total TYPE numeric(14, 2),
  ALTER COLUMN costo_promedio TYPE numeric(14, 6);
ALTER TABLE stock_sucursal ALTER COLUMN costo_promedio TYPE numeric(14, 6);
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
