// Historia 008 · para llevar y delivery, entrega 8a, grupo C1 (criterios 1 a 3, 16, 21, 70 a 74 y 81 a 83; plan
// "Migraciones" 2): las siete tablas del módulo `delivery`, que es dueño de todas ellas.
//
// - `delivery_sucursal`: la configuración de una sucursal (una fila por sucursal): si recibe pedidos web, recojo y envío,
//   el modo del costo de envío (`FIJO`, `POR_DISTRITO` o `A_COORDINAR`) con su monto fijo, el pedido mínimo, las formas
//   de pago, el producto con el que el envío entra a la cuenta (llave compuesta hacia `producto`) y el tiempo estimado.
//   Sin fila, la API responde los valores por defecto del criterio 1.
// - `tarifa_envio`: la lista de distritos de `POR_DISTRITO` (única por distrito normalizado); se reemplaza completa.
// - `plantilla_mensaje`: el texto que la empresa cambió de un mensaje de WhatsApp; sin fila, el texto por defecto.
// - `cliente` y `cliente_direccion`: la ficha de una persona en una empresa (única por teléfono) y hasta 5 direcciones.
//   Solo existe con consentimiento, y se escribe al confirmar un pedido, nunca al crearlo (criterio 71). El mismo
//   teléfono en dos empresas son dos fichas distintas. Olvidar a un cliente borra sus direcciones (cascada) y deja las
//   entregas con `cliente_id` nulo.
// - `entrega`: los "datos de entrega" del diseño (una por orden): nombre, teléfono, dirección, forma de pago, costo de
//   envío fijado, consentimiento y, para reconocer la réplica de un pedido por teléfono, `huella_entrada` (el pedido web
//   la guarda en `pedido_web`). Se conserva aunque se olvide al cliente: es parte de la venta.
// - `pedido_web`: lo propio del pedido que hizo el cliente en la carta web: las líneas preparadas tal como las vio,
//   los totales, las huellas de la entrada y de la IP (la IP nunca se guarda), la respuesta 201 para la réplica por id y
//   quién confirmó o rechazó (usuario, equipo y sesión, con llaves compuestas), cuándo y las líneas confirmadas.
//
// Todas son tablas de empresa trazables (`sqlTablaDeEmpresaTrazable`, con `llaveDeEquipo`, sin privilegios para
// `restaurante_plataforma`). Todas las referencias son llaves foráneas compuestas con `empresa_id`; y los índices únicos
// que apuntan a una referencia (la sucursal de la configuración, la orden de la entrega y del pedido web) incluyen
// `empresa_id`, para que un id de otra empresa falle por la llave foránea y no por un error de unicidad que revelaría su
// existencia (criterio 83). Los `CHECK` dejan pasar el valor nulo de lo que no es suyo (la prueba de catálogo de 002
// inserta filas casi vacías en una copia). Privilegios de `restaurante_api` según "Cambios al modelo de datos": SELECT,
// INSERT y UPDATE en `delivery_sucursal`, `entrega` y `pedido_web`; con DELETE en `tarifa_envio`, `plantilla_mensaje`,
// `cliente` y `cliente_direccion`. Ninguna migración escribe datos.
//
// Las migraciones están exentas de la regla de ESLint de los nombres de funciones del contexto.
import type { ContextoMigracion } from './tipos';
import { sqlTablaDeEmpresaTrazable } from './sql-tabla-de-empresa';

const SQL_UP = `
CREATE TABLE delivery_sucursal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  sucursal_id uuid NOT NULL,
  recibe_pedidos_web boolean NOT NULL DEFAULT false,
  recojo boolean NOT NULL DEFAULT true,
  envio boolean NOT NULL DEFAULT false,
  modo_costo_envio text NOT NULL DEFAULT 'A_COORDINAR'
    CHECK (modo_costo_envio IN ('FIJO', 'POR_DISTRITO', 'A_COORDINAR')),
  -- Solo con FIJO.
  costo_envio_fijo numeric(6, 2) CHECK (costo_envio_fijo BETWEEN 0 AND 999.99),
  pedido_minimo numeric(6, 2) CHECK (pedido_minimo > 0),
  formas_pago text[] NOT NULL DEFAULT ARRAY['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA']
    CHECK (
      cardinality(formas_pago) BETWEEN 1 AND 4
      AND formas_pago <@ ARRAY['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA']
    ),
  producto_envio_id uuid,
  tiempo_estimado_minutos smallint CHECK (tiempo_estimado_minutos BETWEEN 5 AND 240),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT delivery_sucursal_sucursal_fk
    FOREIGN KEY (sucursal_id, empresa_id) REFERENCES sucursal (id, empresa_id),
  CONSTRAINT delivery_sucursal_producto_envio_fk
    FOREIGN KEY (producto_envio_id, empresa_id) REFERENCES producto (id, empresa_id),
  CONSTRAINT delivery_sucursal_id_empresa_unico UNIQUE (id, empresa_id),
  -- El monto fijo existe si y solo si el modo es FIJO.
  CONSTRAINT delivery_sucursal_costo_ck CHECK ((modo_costo_envio = 'FIJO') = (costo_envio_fijo IS NOT NULL)),
  -- Quien recibe pedidos web atiende al menos una modalidad (criterio 2).
  CONSTRAINT delivery_sucursal_modalidad_ck CHECK (NOT recibe_pedidos_web OR recojo OR envio)
);
CREATE INDEX delivery_sucursal_empresa_id_idx ON delivery_sucursal (empresa_id);
CREATE UNIQUE INDEX delivery_sucursal_sucursal_unico ON delivery_sucursal (empresa_id, sucursal_id);
${sqlTablaDeEmpresaTrazable('delivery_sucursal', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE tarifa_envio (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  sucursal_id uuid NOT NULL,
  distrito text NOT NULL CHECK (char_length(distrito) BETWEEN 1 AND 60),
  distrito_normalizado text NOT NULL CHECK (char_length(distrito_normalizado) BETWEEN 1 AND 60),
  costo numeric(6, 2) NOT NULL CHECK (costo BETWEEN 0 AND 999.99),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tarifa_envio_sucursal_fk
    FOREIGN KEY (sucursal_id, empresa_id) REFERENCES sucursal (id, empresa_id),
  CONSTRAINT tarifa_envio_id_empresa_unico UNIQUE (id, empresa_id)
);
CREATE INDEX tarifa_envio_empresa_id_idx ON tarifa_envio (empresa_id);
CREATE UNIQUE INDEX tarifa_envio_distrito_unico
  ON tarifa_envio (empresa_id, sucursal_id, distrito_normalizado);
${sqlTablaDeEmpresaTrazable('tarifa_envio', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE plantilla_mensaje (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  tipo text NOT NULL CHECK (tipo IN ('CONFIRMADO', 'RECHAZADO', 'LISTO_PARA_RECOGER', 'EN_CAMINO')),
  texto text NOT NULL CHECK (char_length(texto) BETWEEN 1 AND 500),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plantilla_mensaje_id_empresa_unico UNIQUE (id, empresa_id)
);
CREATE INDEX plantilla_mensaje_empresa_id_idx ON plantilla_mensaje (empresa_id);
CREATE UNIQUE INDEX plantilla_mensaje_tipo_unico ON plantilla_mensaje (empresa_id, tipo);
${sqlTablaDeEmpresaTrazable('plantilla_mensaje', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE cliente (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  telefono text NOT NULL CHECK (telefono ~ '^\\+51\\d{8,9}$'),
  nombre text NOT NULL CHECK (char_length(nombre) BETWEEN 1 AND 80),
  consentimiento_en timestamptz NOT NULL,
  consentimiento_canal text NOT NULL CHECK (consentimiento_canal IN ('WEB', 'TELEFONO')),
  consentimiento_version text NOT NULL CHECK (char_length(consentimiento_version) BETWEEN 1 AND 20),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cliente_id_empresa_unico UNIQUE (id, empresa_id)
);
CREATE INDEX cliente_empresa_id_idx ON cliente (empresa_id);
CREATE UNIQUE INDEX cliente_telefono_unico ON cliente (empresa_id, telefono);
${sqlTablaDeEmpresaTrazable('cliente', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE cliente_direccion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  cliente_id uuid NOT NULL,
  direccion text NOT NULL CHECK (char_length(direccion) BETWEEN 1 AND 200),
  referencia text NOT NULL CHECK (char_length(referencia) BETWEEN 1 AND 200),
  distrito text CHECK (distrito IS NULL OR char_length(distrito) BETWEEN 1 AND 60),
  -- Dirección y distrito normalizados: con ella se reconoce una dirección que ya estaba (criterio 71).
  clave_normalizada text NOT NULL CHECK (char_length(clave_normalizada) BETWEEN 1 AND 400),
  usada_en timestamptz NOT NULL DEFAULT now(),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cliente_direccion_cliente_fk
    FOREIGN KEY (cliente_id, empresa_id) REFERENCES cliente (id, empresa_id) ON DELETE CASCADE,
  CONSTRAINT cliente_direccion_id_empresa_unico UNIQUE (id, empresa_id)
);
CREATE INDEX cliente_direccion_empresa_id_idx ON cliente_direccion (empresa_id);
CREATE UNIQUE INDEX cliente_direccion_clave_unica
  ON cliente_direccion (empresa_id, cliente_id, clave_normalizada);
CREATE INDEX cliente_direccion_usada_idx ON cliente_direccion (empresa_id, cliente_id, usada_en);
${sqlTablaDeEmpresaTrazable('cliente_direccion', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE entrega (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  orden_id uuid NOT NULL,
  sucursal_id uuid NOT NULL,
  nombre text NOT NULL CHECK (char_length(nombre) BETWEEN 1 AND 80),
  telefono text NOT NULL CHECK (telefono ~ '^\\+51\\d{8,9}$'),
  -- Solo en un delivery.
  direccion text CHECK (direccion IS NULL OR char_length(direccion) BETWEEN 1 AND 200),
  referencia text CHECK (referencia IS NULL OR char_length(referencia) BETWEEN 1 AND 200),
  distrito text CHECK (distrito IS NULL OR char_length(distrito) BETWEEN 1 AND 60),
  forma_pago text NOT NULL CHECK (forma_pago IN ('EFECTIVO', 'YAPE', 'PLIN', 'TARJETA')),
  -- Con cuánto pagará el cliente: solo en efectivo.
  paga_con numeric(10, 2) CHECK (paga_con > 0),
  ruc char(11) CHECK (ruc ~ '^\\d{11}$'),
  nota text CHECK (nota IS NULL OR char_length(nota) BETWEEN 1 AND 140),
  -- El modo de la sucursal al crear el pedido y el costo fijado ("a coordinar" lo deja nulo hasta confirmar).
  modo_costo_envio text NOT NULL CHECK (modo_costo_envio IN ('FIJO', 'POR_DISTRITO', 'A_COORDINAR')),
  costo_envio numeric(6, 2) CHECK (costo_envio BETWEEN 0 AND 999.99),
  tiempo_estimado_minutos smallint CHECK (tiempo_estimado_minutos BETWEEN 5 AND 240),
  cliente_id uuid,
  consentimiento boolean NOT NULL,
  consentimiento_version text CHECK (consentimiento_version IS NULL OR char_length(consentimiento_version) BETWEEN 1 AND 20),
  consentimiento_en timestamptz,
  -- SHA-256 de la entrada normalizada: reconoce la réplica de un pedido por teléfono (el web la guarda en pedido_web).
  huella_entrada bytea CHECK (huella_entrada IS NULL OR octet_length(huella_entrada) = 32),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT entrega_sucursal_fk
    FOREIGN KEY (sucursal_id, empresa_id) REFERENCES sucursal (id, empresa_id),
  -- La orden es de la misma sucursal y de la misma empresa.
  CONSTRAINT entrega_orden_fk
    FOREIGN KEY (orden_id, sucursal_id, empresa_id) REFERENCES orden (id, sucursal_id, empresa_id),
  -- Olvidar a un cliente deja la entrega sin cliente (es parte de la venta): solo la columna del cliente queda nula.
  CONSTRAINT entrega_cliente_fk
    FOREIGN KEY (cliente_id, empresa_id) REFERENCES cliente (id, empresa_id) ON DELETE SET NULL (cliente_id),
  CONSTRAINT entrega_id_empresa_unico UNIQUE (id, empresa_id),
  CONSTRAINT entrega_paga_con_ck CHECK (paga_con IS NULL OR forma_pago = 'EFECTIVO'),
  -- El consentimiento y su versión y su instante van juntos.
  CONSTRAINT entrega_consentimiento_ck CHECK (
    (consentimiento = (consentimiento_version IS NOT NULL))
    AND (consentimiento = (consentimiento_en IS NOT NULL))
  )
);
CREATE INDEX entrega_empresa_id_idx ON entrega (empresa_id);
CREATE UNIQUE INDEX entrega_orden_unica ON entrega (empresa_id, orden_id);
-- Un pendiente por teléfono (criterio 26) y la búsqueda del cliente que ya pidió.
CREATE INDEX entrega_telefono_idx ON entrega (empresa_id, sucursal_id, telefono);
CREATE INDEX entrega_cliente_idx ON entrega (empresa_id, cliente_id) WHERE cliente_id IS NOT NULL;
${sqlTablaDeEmpresaTrazable('entrega', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}

CREATE TABLE pedido_web (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES empresa (id),
  orden_id uuid NOT NULL,
  sucursal_id uuid NOT NULL,
  -- Las líneas preparadas al crear, tal como las vio el cliente (nombre, modificadores y precios); nunca cambian.
  lineas jsonb NOT NULL CHECK (jsonb_typeof(lineas) = 'array' AND jsonb_array_length(lineas) BETWEEN 1 AND 30),
  subtotal numeric(10, 2) NOT NULL CHECK (subtotal >= 0),
  total numeric(10, 2) NOT NULL CHECK (total >= 0),
  -- SHA-256 de la entrada normalizada y HMAC-SHA256 de la IP del cliente; la IP nunca se guarda.
  huella_entrada bytea NOT NULL CHECK (octet_length(huella_entrada) = 32),
  huella_ip bytea CHECK (huella_ip IS NULL OR octet_length(huella_ip) = 32),
  -- La respuesta 201 de la creación, para la réplica por id (criterio 25).
  respuesta_creacion jsonb NOT NULL,
  confirmado_por_usuario_id uuid,
  confirmado_por_equipo_id uuid,
  confirmado_por_sesion_id uuid,
  confirmado_en timestamptz,
  lineas_confirmadas jsonb CHECK (lineas_confirmadas IS NULL OR jsonb_typeof(lineas_confirmadas) = 'array'),
  huella_confirmacion bytea CHECK (huella_confirmacion IS NULL OR octet_length(huella_confirmacion) = 32),
  respuesta_confirmacion jsonb,
  rechazado_por_usuario_id uuid,
  rechazado_por_equipo_id uuid,
  rechazado_por_sesion_id uuid,
  rechazado_en timestamptz,
  motivo_rechazo text CHECK (motivo_rechazo IS NULL OR char_length(motivo_rechazo) BETWEEN 1 AND 140),
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pedido_web_sucursal_fk
    FOREIGN KEY (sucursal_id, empresa_id) REFERENCES sucursal (id, empresa_id),
  CONSTRAINT pedido_web_orden_fk
    FOREIGN KEY (orden_id, sucursal_id, empresa_id) REFERENCES orden (id, sucursal_id, empresa_id),
  CONSTRAINT pedido_web_confirmado_por_usuario_fk
    FOREIGN KEY (confirmado_por_usuario_id, empresa_id) REFERENCES usuario (id, empresa_id),
  CONSTRAINT pedido_web_confirmado_por_equipo_fk
    FOREIGN KEY (confirmado_por_equipo_id, empresa_id) REFERENCES equipo (id, empresa_id),
  CONSTRAINT pedido_web_confirmado_por_sesion_fk
    FOREIGN KEY (confirmado_por_sesion_id, empresa_id) REFERENCES sesion (id, empresa_id),
  CONSTRAINT pedido_web_rechazado_por_usuario_fk
    FOREIGN KEY (rechazado_por_usuario_id, empresa_id) REFERENCES usuario (id, empresa_id),
  CONSTRAINT pedido_web_rechazado_por_equipo_fk
    FOREIGN KEY (rechazado_por_equipo_id, empresa_id) REFERENCES equipo (id, empresa_id),
  CONSTRAINT pedido_web_rechazado_por_sesion_fk
    FOREIGN KEY (rechazado_por_sesion_id, empresa_id) REFERENCES sesion (id, empresa_id),
  CONSTRAINT pedido_web_id_empresa_unico UNIQUE (id, empresa_id),
  -- Confirmado: el instante, las líneas, la huella y la respuesta van juntos o ninguno; la persona solo con el instante
  -- (una sesión de soporte deja usuario y equipo nulos) y el equipo solo con el usuario.
  CONSTRAINT pedido_web_confirmado_ck CHECK (
    num_nonnulls(confirmado_en, lineas_confirmadas, huella_confirmacion, respuesta_confirmacion) IN (0, 4)
    AND (confirmado_en IS NOT NULL
         OR num_nonnulls(confirmado_por_usuario_id, confirmado_por_equipo_id, confirmado_por_sesion_id) = 0)
    AND (confirmado_por_equipo_id IS NULL OR confirmado_por_usuario_id IS NOT NULL)
  ),
  -- Rechazado: el instante y el motivo van juntos o ninguno; la persona solo con el instante.
  CONSTRAINT pedido_web_rechazado_ck CHECK (
    num_nonnulls(rechazado_en, motivo_rechazo) IN (0, 2)
    AND (rechazado_en IS NOT NULL
         OR num_nonnulls(rechazado_por_usuario_id, rechazado_por_equipo_id, rechazado_por_sesion_id) = 0)
    AND (rechazado_por_equipo_id IS NULL OR rechazado_por_usuario_id IS NOT NULL)
  ),
  -- Un pedido se confirma o se rechaza, no las dos cosas.
  CONSTRAINT pedido_web_resolucion_ck CHECK (confirmado_en IS NULL OR rechazado_en IS NULL)
);
CREATE INDEX pedido_web_empresa_id_idx ON pedido_web (empresa_id);
CREATE UNIQUE INDEX pedido_web_orden_unico ON pedido_web (empresa_id, orden_id);
-- Límite por conexión (criterio 27): los pedidos recientes de una huella en una sucursal.
CREATE INDEX pedido_web_ip_creado_idx ON pedido_web (empresa_id, sucursal_id, huella_ip, creado_en)
  WHERE huella_ip IS NOT NULL;
${sqlTablaDeEmpresaTrazable('pedido_web', {
  privilegiosApi: ['SELECT', 'INSERT', 'UPDATE'],
  privilegiosPlataforma: [],
  llaveDeEquipo: true,
})}
`;

const SQL_DOWN = `
DROP TABLE pedido_web;
DROP TABLE entrega;
DROP TABLE cliente_direccion;
DROP TABLE cliente;
DROP TABLE plantilla_mensaje;
DROP TABLE tarifa_envio;
DROP TABLE delivery_sucursal;
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
