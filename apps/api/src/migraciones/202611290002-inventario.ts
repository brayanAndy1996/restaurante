// Historia 007 · inventario, entrega 7a (criterios 1, 11, 19, 22, 31, 35, 39 a 48 y 57 a 60): las cuatro tablas del
// módulo `inventario`.
//
// - `inventario_sucursal`: las reglas de la sucursal (RF-69). Una fila por sucursal, creada al primer cambio;
//   sin fila, `bloquear_unidades_sin_stock` es `false`.
// - `stock_sucursal`: el saldo de un producto en una sucursal. `saldo` es un entero en la unidad de venta y puede
//   quedar negativo (unidades que avisan y dejan vender). `dia_saldo` es el día operativo del último movimiento de
//   una porción (de ahí sale el cierre pendiente). `ultimo_numero` es el último correlativo del kardex. Las columnas
//   de costo promedio, stock mínimo y `bajo_minimo_desde` las llena la entrega 7b. Único por
//   `(producto_id, sucursal_id, empresa_id)`: es la llave a la que apunta el kardex.
// - `movimiento_kardex`: cada cambio del saldo. Es inmutable: `restaurante_api` solo tiene `SELECT` e `INSERT`
//   (criterio 48); un error se corrige con un movimiento nuevo. Llave foránea compuesta a la fila de stock, que ya
//   lleva la empresa, el producto y la sucursal. Índices únicos: el número es correlativo por producto y sucursal;
//   una misma operación (`ENVIO`, `CARGA`, `AJUSTE`, `MERMA`, `INGRESO`, `ANULACION_INGRESO`) registra un tipo de
//   movimiento por producto una sola vez (la red de la idempotencia, criterio 19); y un día se cierra una sola vez
//   por producto y sucursal (criterio 37). `origen_id` solo puede faltar en el cierre del día, que no nace de una
//   operación con id. Los campos de costo son de la entrega 7b (siempre `NULL` en 7a).
// - `operacion_stock`: cargas, ajustes y mermas con el `id` del cliente (clave `(empresa_id, id)`, como `envio`: el
//   mismo id puede repetirse entre empresas) y la huella de sus líneas para reconocer la réplica (criterio 33).
//   Inmutable: `SELECT` e `INSERT`. El motivo es obligatorio salvo en la carga.
// - Los `CHECK` aceptan `NULL` y los valores por defecto a propósito: la prueba de catálogo de trazabilidad
//   (002, criterio 113) inserta filas casi vacías en una copia de la tabla y solo debe rechazar por la
//   trazabilidad; la API siempre envía esos campos.
// - Tablas de empresa trazables (`sqlTablaDeEmpresaTrazable`, con `llaveDeEquipo`): el autor de cada movimiento
//   es quien creó la fila (criterio 57). Ninguna migración escribe datos.
//
// `down` borra las cuatro tablas con sus datos, en orden inverso a las llaves foráneas.
import type { ContextoMigracion } from './tipos';
import { sqlTablaDeEmpresaTrazable } from './sql-tabla-de-empresa';

const SQL_UP = `
CREATE TABLE inventario_sucursal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  sucursal_id uuid NOT NULL,
  bloquear_unidades_sin_stock boolean NOT NULL DEFAULT false,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inventario_sucursal_sucursal_fk
    FOREIGN KEY (sucursal_id, empresa_id) REFERENCES sucursal (id, empresa_id),
  CONSTRAINT inventario_sucursal_sucursal_unico UNIQUE (sucursal_id),
  CONSTRAINT inventario_sucursal_id_empresa_unico UNIQUE (id, empresa_id)
);
CREATE INDEX inventario_sucursal_empresa_id_idx ON inventario_sucursal (empresa_id);
${sqlTablaDeEmpresaTrazable('inventario_sucursal', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE stock_sucursal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  sucursal_id uuid NOT NULL,
  producto_id uuid NOT NULL,
  saldo integer NOT NULL DEFAULT 0 CHECK (saldo BETWEEN -9999999 AND 9999999),
  -- Día operativo del último movimiento de una porción; con él se calcula el cierre pendiente.
  dia_saldo date,
  ultimo_numero integer NOT NULL DEFAULT 0 CHECK (ultimo_numero >= 0),
  -- Entrega 7b: costo promedio, stock mínimo y desde cuándo está bajo el mínimo.
  costo_promedio numeric(14, 6) CHECK (costo_promedio >= 0),
  stock_minimo integer CHECK (stock_minimo BETWEEN 1 AND 9999999),
  bajo_minimo_desde timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_sucursal_sucursal_fk
    FOREIGN KEY (sucursal_id, empresa_id) REFERENCES sucursal (id, empresa_id),
  CONSTRAINT stock_sucursal_producto_fk
    FOREIGN KEY (producto_id, empresa_id) REFERENCES producto (id, empresa_id),
  CONSTRAINT stock_sucursal_unico UNIQUE (producto_id, sucursal_id, empresa_id),
  CONSTRAINT stock_sucursal_id_empresa_unico UNIQUE (id, empresa_id)
);
CREATE INDEX stock_sucursal_empresa_id_idx ON stock_sucursal (empresa_id);
CREATE INDEX stock_sucursal_sucursal_dia_idx ON stock_sucursal (sucursal_id, dia_saldo);
${sqlTablaDeEmpresaTrazable('stock_sucursal', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE movimiento_kardex (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  sucursal_id uuid NOT NULL,
  producto_id uuid NOT NULL,
  -- Correlativo por producto y sucursal, sin saltos (criterio 22).
  numero integer NOT NULL CHECK (numero >= 1),
  tipo text NOT NULL
    CHECK (tipo IN ('VENTA', 'DEVOLUCION', 'CARGA', 'AJUSTE', 'MERMA', 'INGRESO', 'ANULACION_INGRESO')),
  -- Con signo: negativa si resta.
  cantidad integer NOT NULL CHECK (cantidad <> 0),
  -- Saldo después del movimiento.
  saldo integer NOT NULL CHECK (saldo BETWEEN -9999999 AND 9999999),
  fecha timestamptz NOT NULL,
  dia_operativo date NOT NULL,
  origen text NOT NULL
    CHECK (origen IN ('ENVIO', 'ANULACION', 'CARGA', 'AJUSTE', 'MERMA', 'CIERRE_DIA', 'INGRESO',
                      'ANULACION_INGRESO')),
  origen_id uuid,
  -- Solo en el cierre del día: el día operativo que se cerró.
  dia_cerrado date,
  motivo text CHECK (motivo IS NULL OR char_length(motivo) BETWEEN 1 AND 300),
  -- Entrega 7b: costos del movimiento.
  costo_unitario numeric(14, 6) CHECK (costo_unitario >= 0),
  costo_total numeric(14, 2) CHECK (costo_total >= 0),
  costo_promedio numeric(14, 6) CHECK (costo_promedio >= 0),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT movimiento_kardex_stock_fk
    FOREIGN KEY (producto_id, sucursal_id, empresa_id)
    REFERENCES stock_sucursal (producto_id, sucursal_id, empresa_id),
  CONSTRAINT movimiento_kardex_dia_cerrado_ck CHECK ((origen = 'CIERRE_DIA') = (dia_cerrado IS NOT NULL)),
  CONSTRAINT movimiento_kardex_origen_id_ck CHECK (origen = 'CIERRE_DIA' OR origen_id IS NOT NULL),
  CONSTRAINT movimiento_kardex_numero_unico UNIQUE (producto_id, sucursal_id, numero),
  CONSTRAINT movimiento_kardex_id_empresa_unico UNIQUE (id, empresa_id)
);
CREATE INDEX movimiento_kardex_empresa_id_idx ON movimiento_kardex (empresa_id);
-- Una operación registra un tipo de movimiento por producto una sola vez: la base rechaza el doble descuento
-- (criterio 19) y la doble carga.
CREATE UNIQUE INDEX movimiento_kardex_operacion_unica
  ON movimiento_kardex (empresa_id, origen, origen_id, producto_id, tipo)
  WHERE origen IN ('ENVIO', 'CARGA', 'AJUSTE', 'MERMA', 'INGRESO', 'ANULACION_INGRESO');
-- Un día se cierra una sola vez por producto y sucursal (criterio 37).
CREATE UNIQUE INDEX movimiento_kardex_cierre_unico
  ON movimiento_kardex (producto_id, sucursal_id, dia_cerrado)
  WHERE origen = 'CIERRE_DIA';
-- Cantidades de hoy por producto y reportes por día y tipo.
CREATE INDEX movimiento_kardex_producto_dia_idx
  ON movimiento_kardex (sucursal_id, producto_id, dia_operativo);
CREATE INDEX movimiento_kardex_dia_tipo_idx ON movimiento_kardex (sucursal_id, dia_operativo, tipo);
CREATE INDEX movimiento_kardex_origen_idx ON movimiento_kardex (empresa_id, origen, origen_id);
${sqlTablaDeEmpresaTrazable('movimiento_kardex', {
  privilegiosApi: ['SELECT', 'INSERT'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE operacion_stock (
  -- El id lo elige el cliente: único por empresa, no en toda la base.
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  sucursal_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('CARGA', 'AJUSTE', 'MERMA')),
  motivo text CHECK (motivo IS NULL OR char_length(motivo) BETWEEN 1 AND 300),
  -- SHA-256 de las líneas normalizadas y el motivo, para reconocer la réplica (criterio 33).
  huella_entrada bytea NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operacion_stock_pk PRIMARY KEY (empresa_id, id),
  CONSTRAINT operacion_stock_sucursal_fk
    FOREIGN KEY (sucursal_id, empresa_id) REFERENCES sucursal (id, empresa_id),
  CONSTRAINT operacion_stock_motivo_ck CHECK (tipo = 'CARGA' OR motivo IS NOT NULL)
);
CREATE INDEX operacion_stock_empresa_id_idx ON operacion_stock (empresa_id);
CREATE INDEX operacion_stock_sucursal_idx ON operacion_stock (sucursal_id);
${sqlTablaDeEmpresaTrazable('operacion_stock', {
  privilegiosApi: ['SELECT', 'INSERT'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}
`;

const SQL_DOWN = `
DROP TABLE operacion_stock;
DROP TABLE movimiento_kardex;
DROP TABLE stock_sucursal;
DROP TABLE inventario_sucursal;
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
