// Historia 009 · reportes, entrega 9b: solo un índice, sin escribir ni cambiar datos. El estado de los comprobantes del mes
// y la exportación a Excel (criterios 60, 61 y 66) leen los comprobantes de una o varias sucursales por **fecha de
// emisión** (la de Lima del cobro, la que ve SUNAT), no por día operativo; sin este índice cada petición recorrería todos
// los comprobantes de la empresa:
//
// - `comprobante (sucursal_id, fecha_emision)`: los comprobantes de un mes por sucursal.
//
// `down` borra el índice; ninguna fila cambia en ningún sentido.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
CREATE INDEX comprobante_sucursal_emision_idx ON comprobante (sucursal_id, fecha_emision);
`;

const SQL_DOWN = `
DROP INDEX comprobante_sucursal_emision_idx;
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
