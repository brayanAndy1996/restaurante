// Historia 007 · inventario, entrega 7a, ronda 13 (criterios 36, 56 y 57): en `producto_agotado`, `creado_por_*` es siempre igual
// a `actualizado_por_*` de la misma escritura.
//
// La migración 202611300003 solo reescribía `creado_por_*` cuando el agotado actual era del sistema. Cuando una fila que el
// sistema agotó se reutilizaba después para el agotado de una persona (la fila venció y se volvió a agotar, a mano o por una
// venta), el trigger genérico `trazabilidad` copiaba `creado_por_*` de la fila vieja y la columna quedaba "congelada" en el
// sistema aunque el agotado vigente fuera de una persona.
//
// Para esta tabla cada agotado es un episodio nuevo (agotar, vencer o reactivar, agotar de nuevo), no la edición continua de un
// mismo hecho: distinguir "quién creó la fila la primera vez" de "quién causó el agotado vigente" no tiene valor aquí. Por eso
// `public.trazabilidad_cierre_agotado()` hace, después de que `trazabilidad` resolvió el actor de la transacción:
//
// 1. Si `NEW.causado_por_sistema = 'sistema:cierre-porciones'`, fuerza `actualizado_por_*` a ese actor (sin usuario, equipo ni
//    superadministrador), como antes.
// 2. En todo caso, iguala `creado_por_*` a lo que acabó en `actualizado_por_*`.
//
// El trigger no cambia (mismo nombre, mismo momento, mismo orden): solo se reemplaza la función. `down` restaura la función de la
// migración 202611300003.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
CREATE OR REPLACE FUNCTION public.trazabilidad_cierre_agotado() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $fn$
BEGIN
  IF NEW.causado_por_sistema = 'sistema:cierre-porciones' THEN
    NEW.actualizado_por_usuario_id := NULL;
    NEW.actualizado_por_equipo_id := NULL;
    NEW.actualizado_por_superadministrador_id := NULL;
    NEW.actualizado_por_sistema := 'sistema:cierre-porciones';
  END IF;
  NEW.creado_por_usuario_id := NEW.actualizado_por_usuario_id;
  NEW.creado_por_equipo_id := NEW.actualizado_por_equipo_id;
  NEW.creado_por_superadministrador_id := NEW.actualizado_por_superadministrador_id;
  NEW.creado_por_sistema := NEW.actualizado_por_sistema;
  RETURN NEW;
END
$fn$;
`;

const SQL_DOWN = `
CREATE OR REPLACE FUNCTION public.trazabilidad_cierre_agotado() RETURNS trigger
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
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
