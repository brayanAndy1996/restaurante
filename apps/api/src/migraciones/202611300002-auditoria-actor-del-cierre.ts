// Historia 007 · inventario, entrega 7a, ronda 12 (criterios 36, 56 y 57): el autor del agotado que dispara el cierre del día.
//
// El cierre pendiente de una porción puede registrarse EN LÍNEA, dentro de la transacción de una persona (junto con su ajuste,
// o porque la operación superó el tope del cierre aparte). Si el cierre deja el producto en 0, el agotado automático
// (`marcar_agotado`) es consecuencia del cierre y debe quedar a nombre del sistema (`sistema:cierre-porciones`), sin sesión,
// igual que si lo hubiera registrado el barrido: el mismo cierre no puede verse distinto en la auditoría según quién lo registre.
// Como el actor de una transacción se fija una sola vez (y el ajuste de esa persona sigue siendo suyo), el autor de esa fila lo
// decide la base por la naturaleza de la fila, como `trazabilidad_cierre` en el kardex (202611290003):
//
// - `public.auditoria_actor()` sigue poniendo el actor y el equipo desde el contexto de actor de la transacción, y exige ese
//   contexto (42501 si falta), con UNA excepción: una fila `marcar_agotado` de un producto que llega con `actor_sistema =
//   'sistema:cierre-porciones'` y sin ningún otro actor ni equipo queda a nombre de ese actor, sin sesión ni autorización.
//   Cualquier otro valor que llegue en las columnas del actor sigue descartándose (criterio 119).
//
// `down` devuelve la función a su definición de `202610280003-auditoria-general`.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
CREATE OR REPLACE FUNCTION public.auditoria_actor() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $fn$
DECLARE
  actor contexto.sesion_actor%ROWTYPE;
BEGIN
  SELECT s.* INTO actor
    FROM contexto.sesion_actor s
   WHERE s.pid = pg_catalog.pg_backend_pid()
     AND s.xid = pg_catalog.pg_current_xact_id_if_assigned();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contexto de actor ausente' USING ERRCODE = '42501';
  END IF;
  IF NEW.accion = 'marcar_agotado' AND NEW.entidad = 'producto'
     AND NEW.actor_sistema = 'sistema:cierre-porciones'
     AND NEW.actor_usuario_id IS NULL AND NEW.actor_superadministrador_id IS NULL
     AND NEW.equipo_id IS NULL THEN
    NEW.sesion_id := NULL;
    NEW.autorizado_por_id := NULL;
    NEW.autorizacion_id := NULL;
    RETURN NEW;
  END IF;
  NEW.actor_usuario_id := actor.usuario_id;
  NEW.equipo_id := actor.equipo_id;
  NEW.actor_superadministrador_id := actor.superadministrador_id;
  NEW.actor_sistema := actor.sistema;
  RETURN NEW;
END
$fn$;
`;

const SQL_DOWN = `
CREATE OR REPLACE FUNCTION public.auditoria_actor() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $fn$
DECLARE
  actor contexto.sesion_actor%ROWTYPE;
BEGIN
  SELECT s.* INTO actor
    FROM contexto.sesion_actor s
   WHERE s.pid = pg_catalog.pg_backend_pid()
     AND s.xid = pg_catalog.pg_current_xact_id_if_assigned();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contexto de actor ausente' USING ERRCODE = '42501';
  END IF;
  NEW.actor_usuario_id := actor.usuario_id;
  NEW.equipo_id := actor.equipo_id;
  NEW.actor_superadministrador_id := actor.superadministrador_id;
  NEW.actor_sistema := actor.sistema;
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
