// Historia 008 · para llevar y delivery, entrega 8a, grupo C1 (criterio 63; plan "Migraciones" 3): el ticket del pedido.
// Dueño: impresión.
//
// - `trabajo_impresion.tipo` gana `PEDIDO`: la hoja que sale en la impresora de caja al confirmar un pedido web o al
//   registrar uno por teléfono, con los datos de entrega y los montos (no es un comprobante). El trabajo usa la columna
//   `orden_id` que ya existe (`202610310002-puente`) y lleva en `mesa` el texto "Delivery 1" o "Para llevar 1" para la
//   lista de trabajos, sin cambiar su `CHECK` de largo. El `CHECK` vigente es el que dejó la migración de impresión de
//   caja de 006 (`202611040007-impresion-caja`); esta lo reemplaza con la lista ampliada.
// - Un trabajo `PEDIDO` siempre lleva su orden (no es de una comanda, de una pre-cuenta, de un comprobante ni de un
//   turno: `trabajo_impresion_origen_ck` no cambia).
//
// No cambia la RLS, el trigger de trazabilidad ni los privilegios (la tabla ya concede SELECT, INSERT y UPDATE a
// `restaurante_api`). No escribe datos. `down` se niega si ya hay trabajos `PEDIDO` (no hay a qué tipo devolverlos).
//
// Las migraciones están exentas de la regla de ESLint de los nombres de funciones del contexto.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
ALTER TABLE trabajo_impresion DROP CONSTRAINT trabajo_impresion_tipo_check;
ALTER TABLE trabajo_impresion ADD CONSTRAINT trabajo_impresion_tipo_check CHECK (tipo IN (
  'COMANDA', 'ADICION', 'MARCHAR', 'ANULACION', 'PRECUENTA', 'PRUEBA',
  'COMPROBANTE', 'REPORTE_X', 'REPORTE_Z', 'GAVETA', 'PEDIDO'));
ALTER TABLE trabajo_impresion ADD CONSTRAINT trabajo_impresion_pedido_ck
  CHECK (tipo <> 'PEDIDO' OR orden_id IS NOT NULL);
`;

// El migrador es el dueño de la tabla y la RLS está forzada: sin política para él no vería ninguna fila. Se quita el
// `FORCE` solo mientras dura la comprobación.
const SQL_DOWN = `
ALTER TABLE trabajo_impresion NO FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM trabajo_impresion WHERE tipo = 'PEDIDO') THEN
    RAISE EXCEPTION 'No se puede revertir: hay trabajos de impresión del tipo PEDIDO';
  END IF;
END $$;
ALTER TABLE trabajo_impresion FORCE ROW LEVEL SECURITY;

ALTER TABLE trabajo_impresion DROP CONSTRAINT trabajo_impresion_pedido_ck;
ALTER TABLE trabajo_impresion DROP CONSTRAINT trabajo_impresion_tipo_check;
ALTER TABLE trabajo_impresion ADD CONSTRAINT trabajo_impresion_tipo_check CHECK (tipo IN (
  'COMANDA', 'ADICION', 'MARCHAR', 'ANULACION', 'PRECUENTA', 'PRUEBA',
  'COMPROBANTE', 'REPORTE_X', 'REPORTE_Z', 'GAVETA'));
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
