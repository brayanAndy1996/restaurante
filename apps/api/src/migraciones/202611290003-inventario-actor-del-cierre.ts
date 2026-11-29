// Historia 007 · inventario, entrega 7a (criterios 28, 35, 36 y 57): el autor del cierre del día de las porciones.
//
// El cierre pendiente de una porción lo registra la primera operación que toca el producto el día siguiente (un
// envío, una anulación, una carga…) dentro de la transacción de esa operación, y la trazabilidad (002) pone como autor
// de toda fila al actor de la transacción: sin más, el cierre quedaría a nombre del mozo o de Cocina. Pero el cierre
// es del sistema, sin importar quién lo registre (`sistema:cierre-porciones`), y el resultado no debe depender de
// quién lo escribió (criterio 36). Como el actor de una transacción se fija una sola vez, el autor del cierre lo pone
// la base, por la propia naturaleza de la fila: un `INSERT` de `movimiento_kardex` con origen `CIERRE_DIA` queda a
// nombre del sistema (creado y actualizado por) y de nadie más. No hay forma de elegir el autor desde la API: lo que
// llegue en esas columnas ya lo descarta el trigger `trazabilidad`, y este corre después (por orden alfabético de
// nombre) y solo en esas filas.
//
// - `public.trazabilidad_cierre()`: función del trigger. No es `SECURITY DEFINER` (no lee nada de la base).
// - Trigger `trazabilidad_cierre` en `movimiento_kardex`: `BEFORE INSERT` por fila, `WHEN (NEW.origen = 'CIERRE_DIA')`.
//
// `down` quita el trigger y la función; los cierres quedarían entonces a nombre de quien los registre.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
CREATE FUNCTION public.trazabilidad_cierre() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $fn$
BEGIN
  NEW.creado_por_usuario_id := NULL;
  NEW.creado_por_equipo_id := NULL;
  NEW.creado_por_superadministrador_id := NULL;
  NEW.creado_por_sistema := 'sistema:cierre-porciones';
  NEW.actualizado_por_usuario_id := NULL;
  NEW.actualizado_por_equipo_id := NULL;
  NEW.actualizado_por_superadministrador_id := NULL;
  NEW.actualizado_por_sistema := 'sistema:cierre-porciones';
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.trazabilidad_cierre() FROM PUBLIC;

CREATE TRIGGER trazabilidad_cierre BEFORE INSERT ON movimiento_kardex
  FOR EACH ROW WHEN (NEW.origen = 'CIERRE_DIA')
  EXECUTE FUNCTION public.trazabilidad_cierre();
`;

const SQL_DOWN = `
DROP TRIGGER trazabilidad_cierre ON movimiento_kardex;
DROP FUNCTION public.trazabilidad_cierre();
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
