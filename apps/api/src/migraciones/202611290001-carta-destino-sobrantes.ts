// Historia 007 · inventario, entrega 7a (criterio 3, RF-73): el destino de los sobrantes por producto.
//
// - `producto.destino_sobrantes`: qué pasa con las porciones que sobran al cambiar el día operativo: `MERMA` (se
//   descartan) o `DIA_SIGUIENTE` (pasan al día nuevo). Se guarda para cualquier producto, pero solo se usa en los
//   `PORCIONES`. El valor por defecto (`MERMA`) rellena los productos existentes: la migración no mueve datos.
// - La tabla `producto` ya es de empresa trazable y ya tiene su política RLS y sus privilegios: la columna nueva
//   hereda todo (el `UPDATE` ya está concedido a `restaurante_api`).
//
// `down` quita la columna (el código de 007 ya no existiría).
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
ALTER TABLE producto
  ADD COLUMN destino_sobrantes text NOT NULL DEFAULT 'MERMA'
    CONSTRAINT producto_destino_sobrantes_ck CHECK (destino_sobrantes IN ('MERMA', 'DIA_SIGUIENTE'));
`;

const SQL_DOWN = `
ALTER TABLE producto DROP COLUMN destino_sobrantes;
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
