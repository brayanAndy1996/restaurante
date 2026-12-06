// Historia 007 · inventario, entrega 7b (criterios 63 a 65, 71 a 75, 82, 95 a 97; plan "Migraciones" 9): las tres
// tablas de las compras. Dueño: el módulo `inventario`.
//
// - `proveedor`: los proveedores de la empresa (los ven todas sus sucursales). `nombre` de 1 a 120;
//   `nombre_normalizado` (minúsculas, sin espacios al borde ni repetidos) lo calcula la API y es único por empresa:
//   "Distribuidora  Lima" y "distribuidora lima" son el mismo proveedor (criterio 63). `ruc` (11 dígitos, el dígito
//   verificador lo valida la API) es único por empresa cuando no es nulo. Un proveedor no se borra: se desactiva
//   (`activo`). `SELECT`, `INSERT` y `UPDATE`.
// - `ingreso_mercaderia`: la cabecera de un ingreso. Clave `(empresa_id, id)` como `envio` y `operacion_stock`: el id
//   lo elige el cliente y puede repetirse entre empresas (criterios 74 y 98). Llaves foráneas compuestas con la
//   empresa al proveedor y a la sucursal (criterio 97). `documento_numero` en mayúsculas, dígitos y guiones (1 a 30),
//   obligatorio salvo con `SIN_DOCUMENTO`, donde está prohibido. Índice único parcial por proveedor, tipo y número
//   entre los no anulados y con documento: la red del 409 de "dos ingresos con la misma factura al mismo tiempo"
//   (criterio 72); anular un ingreso libera su documento. `dia_operativo` es el día operativo del registro (con la
//   hora de corte de la sucursal), para filtrar la lista (criterio 75). `huella_entrada` es el sha-256 de la
//   entrada normalizada para reconocer la réplica (criterio 74). `total` es la suma de `costo_total` de las líneas.
//   La anulación (`anulado_en`, `motivo_anulacion`, `anulado_por_usuario_id`) es lo único que se actualiza: un
//   trigger rechaza cualquier otro cambio y una segunda anulación (criterio 83, "sin edición"). `SELECT`, `INSERT`
//   y `UPDATE`.
// - `ingreso_mercaderia_linea`: las líneas, una por producto (único `(ingreso_id, producto_id)`), con llaves
//   foráneas compuestas al ingreso y al producto; el índice único lleva `empresa_id` primero para que una línea de A que
//   apunta a un ingreso de B falle por la llave foránea (23503) y no por unicidad (23505), que delataría la fila. `posicion` es el índice de la línea en la entrada (0 a 99), para
//   devolverlas en el mismo orden. El saldo y el promedio de después de cada línea no se guardan aquí: están en su
//   movimiento del kardex (origen `INGRESO`). Inmutable: `SELECT` e `INSERT`.
// - `stock_sucursal` y `movimiento_kardex` ya traen de 7a el costo promedio, el stock mínimo, `bajo_minimo_desde` y
//   las columnas de costo del movimiento (`202611290002-inventario`), y el índice único de la operación ya incluye
//   `INGRESO` y `ANULACION_INGRESO`. Esta migración solo agrega un índice parcial para `GET /inventario/alertas`
//   (los productos bajo mínimo de una sucursal, del más antiguo al más reciente).
//
// Anulación y soporte (criterio 95): `anulado_por_usuario_id` es una llave foránea compuesta a `usuario`, y una
// sesión de soporte (superadministrador) no tiene usuario. Como en las anulaciones de pedidos (la orden anulada
// guarda solo `anulada_en` y el motivo, y el autor queda en la trazabilidad), el autor de una anulación hecha por
// soporte queda en `actualizado_por_superadministrador_id` (lo llena el trigger `trazabilidad`). El `CHECK` exige
// que una anulación tenga siempre un autor: el usuario en `anulado_por_usuario_id` o, si no, el superadministrador
// de la trazabilidad; y que `anulado_en` y `motivo_anulacion` vayan juntos.
//
// Los `CHECK` aceptan `NULL` a propósito: la prueba de catálogo de trazabilidad (002, criterio 113) inserta filas casi
// vacías en una copia de la tabla y solo debe rechazar por la trazabilidad; la API siempre envía los campos.
// Tablas de empresa trazables (`sqlTablaDeEmpresaTrazable`, con `llaveDeEquipo`). Ninguna migración escribe datos.
//
// `down` borra las tablas con sus datos (y el trigger de inmutabilidad), en orden inverso a las llaves foráneas.
import type { ContextoMigracion } from './tipos';
import { sqlTablaDeEmpresaTrazable } from './sql-tabla-de-empresa';

const SQL_UP = `
CREATE TABLE proveedor (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  nombre text NOT NULL CHECK (char_length(nombre) BETWEEN 1 AND 120),
  -- Lo calcula la API: minúsculas, sin espacios al borde y con los repetidos en uno solo.
  nombre_normalizado text NOT NULL CHECK (char_length(nombre_normalizado) BETWEEN 1 AND 240),
  ruc char(11) CHECK (ruc ~ '^[0-9]{11}$'),
  telefono text CHECK (char_length(telefono) BETWEEN 6 AND 20),
  activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT proveedor_id_empresa_unico UNIQUE (id, empresa_id)
);
CREATE INDEX proveedor_empresa_id_idx ON proveedor (empresa_id);
CREATE UNIQUE INDEX proveedor_nombre_unico ON proveedor (empresa_id, nombre_normalizado);
CREATE UNIQUE INDEX proveedor_ruc_unico ON proveedor (empresa_id, ruc) WHERE ruc IS NOT NULL;
${sqlTablaDeEmpresaTrazable('proveedor', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE ingreso_mercaderia (
  -- El id lo elige el cliente: único por empresa, no en toda la base.
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  sucursal_id uuid NOT NULL,
  proveedor_id uuid NOT NULL,
  documento_tipo text NOT NULL
    CHECK (documento_tipo IN ('FACTURA', 'BOLETA', 'GUIA_REMISION', 'NOTA_VENTA', 'SIN_DOCUMENTO')),
  documento_numero text CHECK (documento_numero ~ '^[A-Z0-9-]{1,30}$'),
  fecha_documento date NOT NULL,
  observacion text CHECK (observacion IS NULL OR char_length(observacion) BETWEEN 1 AND 300),
  -- Suma de costo_total de las líneas.
  total numeric(12, 2) NOT NULL CHECK (total >= 0),
  -- Día operativo del registro (con la hora de corte de la sucursal): filtra la lista (criterio 75).
  dia_operativo date NOT NULL,
  -- SHA-256 de la entrada normalizada, para reconocer la réplica (criterio 74).
  huella_entrada bytea NOT NULL,
  anulado_en timestamptz,
  motivo_anulacion text CHECK (motivo_anulacion IS NULL OR char_length(motivo_anulacion) BETWEEN 1 AND 300),
  anulado_por_usuario_id uuid,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ingreso_mercaderia_pk PRIMARY KEY (empresa_id, id),
  CONSTRAINT ingreso_mercaderia_sucursal_fk
    FOREIGN KEY (sucursal_id, empresa_id) REFERENCES sucursal (id, empresa_id),
  CONSTRAINT ingreso_mercaderia_proveedor_fk
    FOREIGN KEY (proveedor_id, empresa_id) REFERENCES proveedor (id, empresa_id),
  CONSTRAINT ingreso_mercaderia_anulado_por_fk
    FOREIGN KEY (anulado_por_usuario_id, empresa_id) REFERENCES usuario (id, empresa_id),
  -- Con SIN_DOCUMENTO no hay número; con los demás tipos es obligatorio.
  CONSTRAINT ingreso_mercaderia_documento_ck
    CHECK ((documento_tipo = 'SIN_DOCUMENTO') = (documento_numero IS NULL)),
  -- La fecha y el motivo de la anulación van juntos; el usuario solo existe si hay anulación.
  CONSTRAINT ingreso_mercaderia_anulacion_ck
    CHECK ((anulado_en IS NULL) = (motivo_anulacion IS NULL)
           AND (anulado_por_usuario_id IS NULL OR anulado_en IS NOT NULL))
);
CREATE INDEX ingreso_mercaderia_empresa_id_idx ON ingreso_mercaderia (empresa_id);
-- La lista de la sucursal, del más nuevo al más viejo y por día operativo.
CREATE INDEX ingreso_mercaderia_sucursal_idx ON ingreso_mercaderia (sucursal_id, creado_en DESC, id DESC);
CREATE INDEX ingreso_mercaderia_sucursal_dia_idx ON ingreso_mercaderia (sucursal_id, dia_operativo);
CREATE INDEX ingreso_mercaderia_proveedor_idx ON ingreso_mercaderia (proveedor_id);
-- El mismo documento de un proveedor se registra una sola vez mientras no se anule (criterio 72).
CREATE UNIQUE INDEX ingreso_mercaderia_documento_unico
  ON ingreso_mercaderia (empresa_id, proveedor_id, documento_tipo, documento_numero)
  WHERE anulado_en IS NULL AND documento_tipo <> 'SIN_DOCUMENTO';
${sqlTablaDeEmpresaTrazable('ingreso_mercaderia', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}
-- Toda anulación tiene autor: el usuario, o el superadministrador de una sesión de soporte (trazabilidad). Va después
-- de la trazabilidad porque usa sus columnas.
ALTER TABLE ingreso_mercaderia ADD CONSTRAINT ingreso_mercaderia_anulacion_autor_ck
  CHECK (anulado_en IS NULL OR anulado_por_usuario_id IS NOT NULL
         OR actualizado_por_superadministrador_id IS NOT NULL);

-- Un ingreso no se edita (criterio 83): lo único que cambia es su anulación, una sola vez. No mira empresa_id: un
-- intento de pasar la fila a otra empresa lo rechaza la política de seguridad por filas.
CREATE FUNCTION public.ingreso_mercaderia_solo_anulacion() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $fn$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.sucursal_id IS DISTINCT FROM OLD.sucursal_id
     OR NEW.proveedor_id IS DISTINCT FROM OLD.proveedor_id
     OR NEW.documento_tipo IS DISTINCT FROM OLD.documento_tipo
     OR NEW.documento_numero IS DISTINCT FROM OLD.documento_numero
     OR NEW.fecha_documento IS DISTINCT FROM OLD.fecha_documento
     OR NEW.observacion IS DISTINCT FROM OLD.observacion
     OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.dia_operativo IS DISTINCT FROM OLD.dia_operativo
     OR NEW.huella_entrada IS DISTINCT FROM OLD.huella_entrada
     OR NEW.creado_en IS DISTINCT FROM OLD.creado_en THEN
    RAISE EXCEPTION 'Un ingreso de mercadería no se edita: solo se anula'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.anulado_en IS NOT NULL
     AND (NEW.anulado_en IS DISTINCT FROM OLD.anulado_en
          OR NEW.motivo_anulacion IS DISTINCT FROM OLD.motivo_anulacion
          OR NEW.anulado_por_usuario_id IS DISTINCT FROM OLD.anulado_por_usuario_id) THEN
    RAISE EXCEPTION 'El ingreso de mercadería ya está anulado'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.ingreso_mercaderia_solo_anulacion() FROM PUBLIC;
CREATE TRIGGER ingreso_solo_anulacion BEFORE UPDATE ON ingreso_mercaderia
  FOR EACH ROW EXECUTE FUNCTION public.ingreso_mercaderia_solo_anulacion();

CREATE TABLE ingreso_mercaderia_linea (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  ingreso_id uuid NOT NULL,
  producto_id uuid NOT NULL,
  -- Índice de la línea en la entrada (0 a 99): se devuelven en el mismo orden.
  posicion smallint NOT NULL CHECK (posicion BETWEEN 0 AND 99),
  cantidad integer NOT NULL CHECK (cantidad BETWEEN 1 AND 99999),
  costo_total numeric(12, 2) NOT NULL CHECK (costo_total >= 0),
  costo_unitario numeric(14, 6) NOT NULL CHECK (costo_unitario >= 0),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ingreso_mercaderia_linea_ingreso_fk
    FOREIGN KEY (ingreso_id, empresa_id) REFERENCES ingreso_mercaderia (id, empresa_id),
  CONSTRAINT ingreso_mercaderia_linea_producto_fk
    FOREIGN KEY (producto_id, empresa_id) REFERENCES producto (id, empresa_id),
  -- Con empresa_id primero: una referencia a un ingreso de otra empresa debe dar 23503 (llave foránea), nunca 23505.
  CONSTRAINT ingreso_mercaderia_linea_producto_unico UNIQUE (empresa_id, ingreso_id, producto_id)
);
CREATE INDEX ingreso_mercaderia_linea_empresa_id_idx ON ingreso_mercaderia_linea (empresa_id);
CREATE INDEX ingreso_mercaderia_linea_producto_idx ON ingreso_mercaderia_linea (producto_id);
${sqlTablaDeEmpresaTrazable('ingreso_mercaderia_linea', {
  privilegiosApi: ['SELECT', 'INSERT'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

-- GET /inventario/alertas (criterio 88): los productos bajo mínimo de una sucursal, del que bajó hace más tiempo.
CREATE INDEX stock_sucursal_bajo_minimo_idx
  ON stock_sucursal (sucursal_id, bajo_minimo_desde)
  WHERE bajo_minimo_desde IS NOT NULL;
`;

const SQL_DOWN = `
DROP INDEX stock_sucursal_bajo_minimo_idx;
DROP TABLE ingreso_mercaderia_linea;
DROP TABLE ingreso_mercaderia;
DROP FUNCTION public.ingreso_mercaderia_solo_anulacion();
DROP TABLE proveedor;
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
