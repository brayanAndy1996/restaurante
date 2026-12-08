// Historia 009 · reportes, entrega 9a: solo índices, sin escribir ni cambiar datos. Los reportes leen lo que caja,
// facturación y auditoría ya guardaron; estos índices hacen que cada consulta por sucursal y rango de días operativos
// no recorra toda la tabla de la empresa:
//
// - `comprobante (sucursal_id, dia_operativo)`: ventas, notas de crédito y líneas de un rango por sucursal.
// - `turno (sucursal_id, dia_operativo)`: la lista de turnos por día operativo de apertura (criterio 21).
// - `auditoria (empresa_id, accion, ocurrido_en DESC, id DESC)`: los siete tipos de evento del reporte de control y su
//   paginado por (`ocurrido_en`, `id`) (criterios 34 y 40).
//
// `movimiento_caja (comprobante_id) WHERE comprobante_id IS NOT NULL` (lo devuelto por las notas de crédito, criterio
// 16) ya existe desde 6b (`movimiento_caja_comprobante_idx`, `202611060001-facturacion-electronica`): no se repite.
//
// `down` borra los tres índices; ninguna fila cambia en ningún sentido.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
CREATE INDEX comprobante_sucursal_dia_idx ON comprobante (sucursal_id, dia_operativo);
CREATE INDEX turno_sucursal_dia_idx ON turno (sucursal_id, dia_operativo);
CREATE INDEX auditoria_empresa_accion_ocurrido_idx
  ON auditoria (empresa_id, accion, ocurrido_en DESC, id DESC);
`;

const SQL_DOWN = `
DROP INDEX auditoria_empresa_accion_ocurrido_idx;
DROP INDEX turno_sucursal_dia_idx;
DROP INDEX comprobante_sucursal_dia_idx;
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
