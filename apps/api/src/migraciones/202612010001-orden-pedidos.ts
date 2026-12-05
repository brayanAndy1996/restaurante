// Historia 008 · para llevar y delivery, entrega 8a, grupo C1 (criterios 21, 22, 50 y 81; plan "Migraciones" 1): lo que
// pedidos guarda de un pedido que no va a una mesa. Dueño: pedidos.
//
// - `orden.estado` gana `PENDIENTE` (un pedido web que nadie confirmó), `RECHAZADA` y `VENCIDA`. Siguen sin ser
//   "abiertas" (`esOrdenAbierta` no cambia): salón, caja y cocina no las ven.
// - Columnas nuevas de `orden`: `vence_en` (creación más 30 minutos, solo de un pedido web), `descartada_en` (cuándo
//   quedó `RECHAZADA` o `VENCIDA`; en un vencido es el mismo `vence_en`, sin importar quién lo guarde), `cliente_nombre`
//   (copia del nombre para la comanda y los tickets, decisión 12), `numero_pedido` y `dia_operativo_pedido` (el número
//   del pedido de la sucursal en su día operativo, propio de los pedidos para llevar y delivery, decisión 20).
// - `CHECK`: un `PENDIENTE`, `RECHAZADA` o `VENCIDA` es canal `WEB`, tipo `PARA_LLEVAR` o `DELIVERY` y lleva `vence_en`;
//   `(estado IN ('RECHAZADA','VENCIDA')) = (descartada_en IS NOT NULL)`; `numero_pedido` y su día van juntos y solo en
//   `PARA_LLEVAR` y `DELIVERY`; `abierta_en` deja de ser obligatoria (decisión 18: la orden se "abre" al confirmarla; un pedido
//   `PENDIENTE`, `RECHAZADA` o `VENCIDA` nunca se abrió y su creación queda en `creado_en`) y un `CHECK` la exige en todo lo
//   demás. Cada uno deja pasar el valor nulo de lo que no es de pedidos (la prueba de catálogo de
//   002 inserta filas casi vacías en una copia).
// - Índices: único parcial del número por sucursal y día (la red de seguridad del contador) y el de los pendientes por
//   sucursal y vencimiento (el tope de la sucursal y la bandeja).
// - Trigger `orden_transiciones_pedido`: ninguna orden vuelve a `PENDIENTE` y ninguna sale de `RECHAZADA` o `VENCIDA`
//   (`23514`, también desde SQL directo; las demás transiciones de la tabla del criterio 7 las decide la API).
// - `contador_pedido`: el último número de pedido de cada sucursal y día operativo, con el patrón de `contador_llamado`
//   (006): una fila por sucursal y día, que se toma con un `INSERT … ON CONFLICT DO UPDATE`. Tabla de empresa trazable
//   con `llaveDeEquipo`; privilegios de `restaurante_api`: SELECT, INSERT y UPDATE.
//
// Ninguna migración de esta historia escribe datos. `down` se niega si hay órdenes en los estados nuevos o con número de
// pedido (como los `down` de 006 que no pueden perder información): no hay a qué estado devolverlas.
//
// Las migraciones están exentas de la regla de ESLint de los nombres de funciones del contexto.
import type { ContextoMigracion } from './tipos';
import { sqlTablaDeEmpresaTrazable } from './sql-tabla-de-empresa';

const SQL_UP = `
ALTER TABLE orden DROP CONSTRAINT orden_estado_check;
ALTER TABLE orden
  ADD CONSTRAINT orden_estado_check CHECK (estado IN (
    'ABIERTA', 'EN_PRECUENTA', 'ANULADA', 'UNIDA', 'CERRADA', 'PENDIENTE', 'RECHAZADA', 'VENCIDA')),
  ADD COLUMN vence_en timestamptz,
  ADD COLUMN descartada_en timestamptz,
  ADD COLUMN cliente_nombre text,
  ADD COLUMN numero_pedido integer,
  ADD COLUMN dia_operativo_pedido date,
  -- La orden se abre al confirmarla (decisión 18): un pedido que nadie confirmó (todavía o nunca) no tiene apertura.
  ALTER COLUMN abierta_en DROP NOT NULL,
  ADD CONSTRAINT orden_abierta_en_ck
    CHECK (abierta_en IS NOT NULL OR estado IN ('PENDIENTE', 'RECHAZADA', 'VENCIDA')),
  ADD CONSTRAINT orden_cliente_nombre_ck
    CHECK (cliente_nombre IS NULL OR char_length(cliente_nombre) BETWEEN 1 AND 80),
  -- Un pedido pendiente, rechazado o vencido es un pedido web para llevar o delivery con su vencimiento.
  ADD CONSTRAINT orden_pedido_web_ck CHECK (
    estado NOT IN ('PENDIENTE', 'RECHAZADA', 'VENCIDA')
    OR (canal = 'WEB' AND tipo IN ('PARA_LLEVAR', 'DELIVERY') AND vence_en IS NOT NULL)
  ),
  ADD CONSTRAINT orden_descartada_ck
    CHECK ((estado IN ('RECHAZADA', 'VENCIDA')) = (descartada_en IS NOT NULL)),
  ADD CONSTRAINT orden_numero_pedido_ck CHECK (
    (numero_pedido IS NULL) = (dia_operativo_pedido IS NULL)
    AND (numero_pedido IS NULL OR (numero_pedido >= 1 AND tipo IN ('PARA_LLEVAR', 'DELIVERY')))
  );
-- La red del contador: ni dos pedidos con el mismo número en la sucursal el mismo día (criterio 22).
CREATE UNIQUE INDEX orden_pedido_numero_unico
  ON orden (empresa_id, sucursal_id, dia_operativo_pedido, numero_pedido)
  WHERE numero_pedido IS NOT NULL;
-- Los pendientes de la sucursal: el tope (criterio 28), la bandeja (criterio 33) y los cierres de caja (criterio 65).
CREATE INDEX orden_pedidos_pendientes_idx ON orden (sucursal_id, estado, vence_en)
  WHERE estado = 'PENDIENTE';

CREATE FUNCTION orden_transiciones_pedido() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.estado IS DISTINCT FROM OLD.estado
     AND (NEW.estado = 'PENDIENTE' OR OLD.estado IN ('RECHAZADA', 'VENCIDA')) THEN
    RAISE EXCEPTION 'Transición de estado no permitida: % a %', OLD.estado, NEW.estado
      USING ERRCODE = '23514', CONSTRAINT = 'orden_transiciones_pedido';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER orden_transiciones_pedido BEFORE UPDATE OF estado ON orden
  FOR EACH ROW EXECUTE FUNCTION orden_transiciones_pedido();

CREATE TABLE contador_pedido (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  sucursal_id uuid NOT NULL,
  dia_operativo date NOT NULL,
  ultimo integer NOT NULL CHECK (ultimo >= 1),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT contador_pedido_sucursal_fk
    FOREIGN KEY (sucursal_id, empresa_id) REFERENCES sucursal (id, empresa_id),
  CONSTRAINT contador_pedido_id_empresa_unico UNIQUE (id, empresa_id)
);
CREATE INDEX contador_pedido_empresa_id_idx ON contador_pedido (empresa_id);
CREATE UNIQUE INDEX contador_pedido_dia_unico
  ON contador_pedido (empresa_id, sucursal_id, dia_operativo);
${sqlTablaDeEmpresaTrazable('contador_pedido', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}
`;

// El migrador es el dueño de la tabla y la RLS está forzada: sin política para él no vería ninguna fila. Se quita el
// `FORCE` solo mientras dura la comprobación (como la migración de trazabilidad con las filas existentes).
const SQL_DOWN = `
ALTER TABLE orden NO FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM orden
     WHERE estado IN ('PENDIENTE', 'RECHAZADA', 'VENCIDA') OR numero_pedido IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'No se puede revertir: hay pedidos para llevar o delivery (órdenes pendientes, rechazadas, vencidas o con número de pedido)';
  END IF;
END $$;
ALTER TABLE orden FORCE ROW LEVEL SECURITY;

DROP TABLE contador_pedido;

DROP TRIGGER orden_transiciones_pedido ON orden;
DROP FUNCTION orden_transiciones_pedido();
DROP INDEX orden_pedidos_pendientes_idx;
DROP INDEX orden_pedido_numero_unico;
ALTER TABLE orden
  DROP CONSTRAINT orden_abierta_en_ck,
  DROP CONSTRAINT orden_numero_pedido_ck,
  DROP CONSTRAINT orden_descartada_ck,
  DROP CONSTRAINT orden_pedido_web_ck,
  DROP CONSTRAINT orden_cliente_nombre_ck,
  DROP COLUMN dia_operativo_pedido,
  DROP COLUMN numero_pedido,
  DROP COLUMN cliente_nombre,
  DROP COLUMN descartada_en,
  DROP COLUMN vence_en,
  ALTER COLUMN abierta_en SET NOT NULL,
  DROP CONSTRAINT orden_estado_check;
ALTER TABLE orden ADD CONSTRAINT orden_estado_check
  CHECK (estado IN ('ABIERTA', 'EN_PRECUENTA', 'ANULADA', 'UNIDA', 'CERRADA'));
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
