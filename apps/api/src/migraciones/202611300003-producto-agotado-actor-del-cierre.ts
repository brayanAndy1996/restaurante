// Historia 007 · inventario, entrega 7a, seguimiento de la ronda 12 (criterios 36, 56 y 57): el autor de la fila de
// `producto_agotado` cuando el agotado lo causa el cierre del día.
//
// La migración 202611300002 dejó la fila de AUDITORÍA `marcar_agotado` a nombre del sistema cuando el cierre se registra en
// línea, pero la fila de `producto_agotado` seguía a nombre de la persona de la transacción (la trazabilidad genérica pone al
// actor de la transacción). La auditoría decía "sistema" y la fila decía "el Supervisor". Se cierra con el mismo criterio:
// el autor de la fila lo decide la base por la naturaleza de la fila, no el actor de la transacción.
//
// La API no puede mandar la señal por una variable de la transacción (`set_config` está vedado dentro de la transacción de la
// empresa) y el trigger genérico `trazabilidad` descarta lo que llegue en las columnas de autor; por eso la señal es una
// columna propia de la fila:
//
// - Columna `producto_agotado.causado_por_sistema text NULL`, con `CHECK` que solo admite `NULL` o `sistema:cierre-porciones`:
//   el actor de sistema que causó este agotado (el cierre del día), o `NULL` si lo causó una persona o una venta. La API la
//   escribe siempre (también en el `DO UPDATE`), así que nunca queda un valor de un agotado anterior.
// - `public.trazabilidad_cierre_agotado()`: función del trigger. No es `SECURITY DEFINER` (no lee tablas). Si
//   `NEW.causado_por_sistema = 'sistema:cierre-porciones'`, `creado_por_*` y `actualizado_por_*` quedan a nombre de ese actor,
//   sin usuario, equipo ni superadministrador. Si es `NULL`, no hace nada y queda el resultado del trigger `trazabilidad`.
// - Trigger `trazabilidad_cierre_agotado` en `producto_agotado`: `BEFORE INSERT OR UPDATE` por fila. Corre después de
//   `trazabilidad` (orden alfabético de nombre), que sigue exigiendo el contexto de actor de la transacción y sigue siendo el
//   único trigger de trazabilidad genérica de la tabla.
//
// `down` quita el trigger, la función y la columna; esas filas volverían a quedar a nombre de quien las registre.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
ALTER TABLE producto_agotado
  ADD COLUMN causado_por_sistema text
  CONSTRAINT producto_agotado_causado_por_sistema_ck
    CHECK (causado_por_sistema IS NULL OR causado_por_sistema = 'sistema:cierre-porciones');

CREATE FUNCTION public.trazabilidad_cierre_agotado() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $fn$
BEGIN
  IF NEW.causado_por_sistema = 'sistema:cierre-porciones' THEN
    NEW.creado_por_usuario_id := NULL;
    NEW.creado_por_equipo_id := NULL;
    NEW.creado_por_superadministrador_id := NULL;
    NEW.creado_por_sistema := 'sistema:cierre-porciones';
    NEW.actualizado_por_usuario_id := NULL;
    NEW.actualizado_por_equipo_id := NULL;
    NEW.actualizado_por_superadministrador_id := NULL;
    NEW.actualizado_por_sistema := 'sistema:cierre-porciones';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.trazabilidad_cierre_agotado() FROM PUBLIC;

CREATE TRIGGER trazabilidad_cierre_agotado BEFORE INSERT OR UPDATE ON producto_agotado
  FOR EACH ROW EXECUTE FUNCTION public.trazabilidad_cierre_agotado();
`;

const SQL_DOWN = `
DROP TRIGGER trazabilidad_cierre_agotado ON producto_agotado;
DROP FUNCTION public.trazabilidad_cierre_agotado();
ALTER TABLE producto_agotado DROP COLUMN causado_por_sistema;
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
